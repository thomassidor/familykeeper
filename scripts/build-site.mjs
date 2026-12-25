#!/usr/bin/env node
// Build a deployable static site into dist/.
//
//   node scripts/build-site.mjs              private build (default): everything, living people included.
//                                            The site is for the family only; do not host it openly.
//   node scripts/build-site.mjs --public     privacy-filtered data, for a site anyone could see
//   node scripts/build-site.mjs --private    same as the default
//   options: --out <dir> (default: the "dist" setting in familykeeper.json, else dist/)  --no-thumbs (skip thumbnail generation)  --db <file>
//
// The tree and the photos come from the database (core/config.mjs says which one);
// thumbnails are cached by content hash in the cache folder next to it.
// What it does:
//   1. copies site/ to <out>/
//   2. writes a filtered <out>/data/tree.json (minified), data/site.json and data/places.json (the map)
//   3. copies only the photos that are still referenced after filtering, plus small thumbnails, and the
//      face of each person that is marked on a photo of theirs and confirmed (media.face)
//
// Public mode:
//   - removes contact data (emails, phones, addresses) for everyone
//   - people who are (or may be) living keep only first name + surname, sex and family links;
//     no dates, places, events, photos, attributes, about text, notes, sources, other names
//   - marriage/divorce details are removed from families where a spouse may be living
//   - photos and files that show someone who may be living are left out, whether the tree says so or someone marked
//     them on the site
//   - remote media URLs (often signed links) and street-level event addresses are dropped
//   - who added or edited a person on the site is dropped

import { makeThumb, thumbFile, THUMB_SIZES } from '../server/thumbs.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig, buildOutRefusal } from '../core/config.mjs';
import { pipeline } from 'node:stream/promises';
import { openDb } from '../core/db.mjs';
import { siteConfig } from '../core/site-config.mjs';
import { siteLanguages } from '../core/languages.mjs';
import { treeTranslations } from '../core/research/translate.mjs';
import { placesJson } from '../core/places.mjs';
import { livingCutoff } from '../core/research/policy.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import { mediaId } from '../core/tree-shape.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const MODE = args.includes('--public') ? 'public' : 'private';
const CONFIG = resolveConfig();
// --out is relative to the familykeeper folder, as it always was; else the "dist" setting (core/config.mjs)
const OUT = opt('out') ? path.resolve(ROOT, opt('out')) : CONFIG.distDir;
const THUMBS = !args.includes('--no-thumbs');
const THUMB_SIZE = THUMB_SIZES.md;
const SITE = path.join(ROOT, 'site');
const DB = openDb(CONFIG.db);
const vfs = dbVfs(DB);
const CACHE = path.join(CONFIG.cacheDir, 'thumbs');

const refusal = buildOutRefusal(OUT, CONFIG);
if (refusal) {
  console.error(`Refusing to build into ${OUT}: ${refusal}`); process.exit(1);
}

const arr = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

// ---------- load ----------
const tree = JSON.parse(treeJson(DB).json);
const people = obj(tree.people);
const families = obj(tree.families);

// ---------- living heuristic (conservative) ----------
// Someone is treated as possibly living unless we have evidence they are not:
//   - a death/burial event or isDeceased flag, or
//   - a known birth year before BORN_BEFORE_DECEASED (default: this year − privacy.assumeDeceasedAfterYears, 100), or
//   - an estimated latest-possible birth year (from relatives) before that year.
// Override with --born-before <year>.
const bbIdx = process.argv.indexOf('--born-before');
const BORN_BEFORE_DECEASED = bbIdx >= 0 ? Number(process.argv[bbIdx + 1]) : livingCutoff(DB);
const byear = (p) => p?.birth?.date?.year ?? arr(p?.events).find((e) => e?.type === 'birth')?.date?.year ?? null;
const deceased = (p) => Boolean(p?.isDeceased || p?.death || arr(p?.events).some((e) => ['death', 'burial', 'cremation'].includes(e?.type)));
const famsAsChild = (p) => arr(p?.childOf).map((id) => families[id]).filter(Boolean);
const famsAsSpouse = (p) => arr(p?.spouseIn).map((id) => families[id]).filter(Boolean);

// latest plausible birth year for each person, derived from relatives (iterated to propagate)
const latest = new Map();
for (const p of Object.values(people)) { const y = byear(p); if (y) latest.set(p.id, y); }
for (let pass = 0; pass < 6; pass++) {
  let changed = false;
  for (const p of Object.values(people)) {
    if (byear(p)) continue;
    const cands = [];
    // a parent was born at least 12 years before any child
    for (const f of famsAsSpouse(p)) for (const c of arr(f.children)) if (latest.has(c)) cands.push(latest.get(c) - 12);
    // a child was born at most 60 years after a parent's (latest possible) birth
    for (const f of famsAsChild(p)) for (const par of [f.husband, f.wife]) if (latest.has(par)) cands.push(latest.get(par) + 60);
    // a spouse is within ~30 years
    for (const f of famsAsSpouse(p)) for (const s of [f.husband, f.wife]) if (s !== p.id && latest.has(s)) cands.push(latest.get(s) + 30);
    if (!cands.length) continue;
    const v = Math.min(...cands);
    if (latest.get(p.id) !== v && (!latest.has(p.id) || v < latest.get(p.id))) { latest.set(p.id, v); changed = true; }
  }
  if (!changed) break;
}
function mayBeLiving(p) {
  if (deceased(p)) return false;
  const y = byear(p) ?? latest.get(p.id) ?? null;
  if (y == null) return true;               // no evidence at all -> treat as living
  return y >= BORN_BEFORE_DECEASED;
}

// ---------- filter ----------
const out = structuredClone(tree);
let redacted = 0, contactsRemoved = 0;
const livingIds = new Set(Object.values(people).filter(mayBeLiving).map((p) => p.id));
// who is in a photo: the names the tree has with it, and those given on the site (photo_tags), also a name that is only
// suggested. A name someone said is wrong does not count
const marked = new Map(), inFile = new Map();   // photo -> people; the content of a file -> people, as the same photo can be here twice
const note = (map, k, ids) => { if (k) { if (!map.has(k)) map.set(k, new Set()); for (const id of ids) map.get(k).add(id); } };
const contentOf = (m) => (m.local && vfs.meta(m.local)?.sha256) || null;
for (const t of DB.allTags()) if (t.person_id && t.status !== 'rejected') note(marked, t.media_key, [t.person_id]);
for (const m of [...Object.values(people), ...Object.values(obj(tree.families)), ...Object.values(obj(tree.albums)).flatMap((s) => arr(s?.albums).map((a) => ({ media: a.photos })))].flatMap((x) => arr(x.media))) {
  note(inFile, contentOf(m), [...arr(m.tagged), ...(marked.get(mediaId(m)) || [])]);
}
const peopleIn = (m) => [...arr(m.tagged), ...(marked.get(mediaId(m)) || []), ...(inFile.get(contentOf(m)) || [])];
const showsLiving = (m) => peopleIn(m).some((id) => livingIds.has(id));

for (const p of Object.values(obj(out.people))) {
  if (MODE === 'public') {
    const c = obj(p.contact);
    if (arr(c.emails).length || arr(c.phones).length || arr(c.addresses).length) contactsRemoved++;
    delete p.contact;
    // who changed what on the site names the family's own accounts
    delete p.edited; delete p.addedBy;
    if (livingIds.has(p.id)) {
      redacted++;
      const first = String(p?.name?.given || '').trim().split(/\s+/)[0] || '';
      const sur = String(p?.name?.surname || '').trim();
      out.people[p.id] = {
        id: p.id,
        name: { full: [first, sur].filter(Boolean).join(' ') || 'Living person', given: first, surname: sur },
        sex: p.sex || 'U',
        redacted: true,
        probablyLiving: true,
        isDeceased: false,
        birth: null, death: null, events: [], otherNames: [], about: null, attributes: {}, notes: [], media: [], sources: [],
        childOf: arr(p.childOf), spouseIn: arr(p.spouseIn),
      };
      continue;
    }
    for (const e of arr(p.events)) delete e.address;
    for (const k of ['birth', 'death']) if (p[k]) delete p[k].address;
    // uploader/album name living contributors; the URL may be a signed link to the source site
    p.media = arr(p.media).map((m) => { const { url, uploadedBy, album, ...rest } = m; return rest; });
    p.media = p.media.filter((m) => m.kind !== 'file' || m.local); // remote-only files are useless publicly
    p.media = p.media.filter((m) => !showsLiving(m));               // a photo of a living relative stays private
    if (p.geni) p.geni = { documents: arr(p.geni.documents) }; // a capture's infoText can hold current locations etc.
    for (const k of ['occupations', 'residences']) if (p[k]) { p[k] = arr(p[k]).filter((x) => !x.privateDetails); if (!p[k].length) delete p[k]; }
  }
}
for (const f of Object.values(obj(out.families))) {
  if (MODE === 'public') {
    if ([f.husband, f.wife].some((id) => livingIds.has(id))) { f.events = []; f.media = []; }
    delete f.addedBy;
    for (const e of arr(f.events)) delete e.address;
    f.media = arr(f.media).map((m) => { const { url, uploadedBy, album, ...rest } = m; return rest; }).filter((m) => !showsLiving(m));
  }
}

// the photographs from the research stay with their findings in a public build, where the rules for those hold
if (MODE === 'public' && out.albums) delete out.albums.research;

// photo albums (tree.albums): a public build keeps only photos whose tagged people are all deceased
for (const set of Object.values(obj(out.albums))) {
  for (const al of arr(set?.albums)) {
    al.photos = arr(al.photos).map((m) => {
      const n = arr(m.tagged).filter((id) => out.people[id]);
      return { ...m, tagged: n };
    });
    if (MODE === 'public') {
      al.photos = al.photos.filter((m) => peopleIn(m).some((id) => out.people[id]) && !showsLiving(m))
        .map((m) => { const { uploadedBy, uploadedByActor, fileName, ...rest } = m; return m.origin === 'upload' ? rest : m; });
      delete al.by; delete al.byActor;   // who made an album on the site names the family's own accounts
    }
  }
  if (MODE === 'public' && set?.albums) set.albums = arr(set.albums).filter((al) => al.photos.length);
}

// research working notes (open questions, negative searches) stay out of public builds;
// research on living people is already gone because their records were replaced above
if (MODE === 'public' && out.research && typeof out.research === 'object') {
  for (const g of Object.values(obj(out.research.groups))) {
    delete g.openQuestions;
    delete g.searchedWithoutResult;
    g.people = arr(g.people).filter((id) => !livingIds.has(id));
  }
}

// Research on a deceased person can still mention a living relative ("their daughter Ann, born 5 May 1955").
// In public builds, drop findings that name a living close relative, and cut such sentences from free text.
let researchImagesHidden = 0, researchScrubbed = 0, textsCut = 0;
if (MODE === 'public') {
  const fams = obj(tree.families);
  const relIds = (id) => {
    const p = people[id] || {}, ids = new Set();
    for (const fid of arr(p.spouseIn)) { const f = fams[fid] || {}; [f.husband, f.wife, ...arr(f.children)].forEach((x) => x && ids.add(x));
      for (const c of arr(f.children)) for (const cf of arr(people[c]?.spouseIn)) arr(fams[cf]?.children).forEach((g) => ids.add(g)); }
    for (const fid of arr(p.childOf)) { const f = fams[fid] || {}; [f.husband, f.wife, ...arr(f.children)].forEach((x) => x && ids.add(x)); }
    ids.delete(id);
    return ids;
  };
  const nameRe = (ids) => {
    const names = [...ids].filter((x) => livingIds.has(x)).flatMap((x) => [String(people[x]?.name?.given || '').trim().split(/\s+/)[0], String(people[x]?.name?.nickname || '').trim()]).filter((n) => n.length > 2);
    return wordsRe(names);
  };
  // "Ann", and also "Ann's", "Anns"
  const wordsRe = (names) => (names.length ? new RegExp(`(^|[^\\p{L}])(${[...new Set(names)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:['’]?s)?(?![\\p{L}])`, 'u') : null);
  // anybody who may be living, by first name and surname, in a text about anybody
  const anyLiving = wordsRe([...livingIds].flatMap((id) => {
    const n = people[id]?.name || {}, first = String(n.given || '').trim().split(/\s+/)[0];
    return [n.full, ...(first ? [n.surname, n.marriedSurname].filter(Boolean).map((s) => `${first} ${s}`) : [])].map((x) => String(x || '').trim()).filter((x) => /\s/.test(x));
  }));
  /** What somebody wrote, wherever it is in `x`, without the sentences that name a living person: one of `re` (the closest relatives), or anybody by full name. */
  const TEXT = new Set(['about', 'story', 'note', 'notes', 'caption', 'title', 'text', 'description', 'value', 'comment', 'album', 'location', 'infoText']);
  const cutTexts = (x, re) => {
    const cut = (s) => {
      const before = researchScrubbed, r = scrubText(s, re);
      textsCut += researchScrubbed - before; researchScrubbed = before;
      return r;
    };
    if (Array.isArray(x)) { for (let i = x.length - 1; i >= 0; i--) if (x[i] && typeof x[i] === 'object') cutTexts(x[i], re); return; }
    for (const [k, v] of Object.entries(obj(x))) {
      if (k === 'research') continue;   // its own rules, below
      if (TEXT.has(k) && typeof v === 'string') { const r = cut(v); if (r) x[k] = r; else if (v) delete x[k]; }
      else if (TEXT.has(k) && Array.isArray(v) && v.some((s) => typeof s === 'string')) { x[k] = v.map((s) => (typeof s === 'string' ? cut(s) : s)).filter((s) => s !== ''); cutTexts(x[k], re); }
      else if (v && typeof v === 'object') cutTexts(v, re);
    }
  };
  const scrubText = (t, re) => cutNamed(cutNamed(t, re), anyLiving);
  const cutNamed = (t, re) => {
    if (!re || typeof t !== 'string') return t;
    return t.split(/\n{2,}/).map((para) => para.split(/(?<=[.!?])\s+/).filter((s) => { const hit = re.test(s); if (hit) researchScrubbed++; return !hit; }).join(' ')).filter(Boolean).join('\n\n');
  };
  const mentions = (f, re) => [re, anyLiving].some((r) => r?.test(JSON.stringify([f.title, f.description, f.quote, f.relative?.name, f.conflictsWith, f.tell, f.note])));
  for (const p of Object.values(obj(out.people))) if (!p.redacted) cutTexts(p, nameRe(relIds(p.id)));
  for (const f of Object.values(obj(out.families))) cutTexts(f, nameRe(new Set([f.husband, f.wife].filter(Boolean).flatMap((id) => [...relIds(id)]))));
  for (const set of Object.values(obj(out.albums))) {
    const all = arr(set?.albums);
    // an album called after somebody living goes; its photos are still on the pages of those in them
    if (set?.albums) set.albums = all.filter((al) => !nameRe(new Set(arr(al.photos).flatMap((m) => peopleIn(m)).flatMap((id) => [...relIds(id)])))?.test(String(al.title || '')) && !anyLiving?.test(String(al.title || '')));
    textsCut += all.length - arr(set?.albums).length;
    for (const al of arr(set?.albums)) {
      for (const m of arr(al.photos)) cutTexts(m, nameRe(new Set(peopleIn(m).flatMap((id) => [...relIds(id)]))));
      const { photos, ...own } = al;
      cutTexts(own, null);
      for (const k of Object.keys(al)) if (k !== 'photos' && !(k in own)) delete al[k];
      Object.assign(al, own);
    }
  }
  for (const p of Object.values(obj(out.people))) {
    if (!p.research) continue;
    const re = nameRe(relIds(p.id));
    const before = arr(p.research.findings).length;
    p.research.findings = arr(p.research.findings).filter((f) => !f.privateDetails && !mentions(f, re)
      && !(f.relative?.inTreeId && livingIds.has(f.relative.inTreeId)));
    researchScrubbed += before - p.research.findings.length;
    p.research.narrative = scrubText(p.research.narrative, re);
    // record images: anything from the cut-off year on may show living people unless the agent said it does not
    for (const f of p.research.findings) {
      const n = arr(f.images).length;
      f.images = arr(f.images).filter((im) => {
        const y = parseInt(String(im.date || f.date?.iso || ''), 10);
        return im.showsLivingPeople !== true && (im.showsLivingPeople === false || (y && y < BORN_BEFORE_DECEASED));
      });
      researchImagesHidden += n - f.images.length;
    }
  }
  if (out.corrections) cutTexts(out.corrections, null);
  if (out.research?.places) cutTexts(out.research.places, null);
  for (const g of Object.values(obj(out.research?.groups))) {
    const ids = new Set(arr(g.people).flatMap((id) => [...relIds(id)]));
    g.summary = scrubText(g.summary, nameRe(ids));
  }
  for (const c of arr(out.research?.context)) {
    const ids = new Set(arr(c.appliesTo).flatMap((id) => [...relIds(id)]));
    c.text = scrubText(c.text, nameRe(ids));
  }
}

// ---------- copy site ----------
// An earlier build's photos and thumbnails are kept when their content is the same (the manifest names
// each file's content hash), so a rebuild writes only what changed instead of every photo again.
// Everything else in <out> is removed first, as before.
const MANIFEST = '.familykeeper-build.json';
let previous = {};
try {
  const m = JSON.parse(fs.readFileSync(path.join(OUT, MANIFEST), 'utf8'));
  // only from a build of the same kind: a public build never starts from a private one's photos
  if (m.mode === MODE) previous = m.files || {};
} catch { /* a fresh build */ }
if (fs.existsSync(OUT)) {
  const sweep = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { sweep(abs, r); if (!fs.readdirSync(abs).length) fs.rmdirSync(abs); }
      else if (!previous[r]) fs.rmSync(abs, { force: true });
    }
  };
  sweep(OUT, '');
}
fs.cpSync(SITE, OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
const written = {};   // data/... -> content hash, for the next build's manifest
/** Whether <out>/<rel> holds this content from the last build already. */
const kept = (rel, sha) => previous[rel] === sha && fs.existsSync(path.join(OUT, rel));

// ---------- photos + thumbnails ----------
const media = [...Object.values(obj(out.people)), ...Object.values(obj(out.families))].flatMap((x) => arr(x.media));
// images saved by research agents (record scans, gravestones, photos)
for (const p of Object.values(obj(out.people))) for (const f of arr(p.research?.findings)) media.push(...arr(f.images));
// photo albums: the same photo also sits on every tagged person, so each file is copied once
for (const set of Object.values(obj(out.albums))) for (const al of arr(set?.albums)) media.push(...arr(al.photos));
let copied = 0, reused = 0, missing = 0, bytes = 0;
const thumbJobs = [];
const done = new Set();
for (const m of media) {
  if (!m.local) continue;
  const meta = vfs.meta(m.local);
  if (!meta) { delete m.local; missing++; continue; }
  if (!done.has(m.local)) {
    done.add(m.local);
    const rel = `data/${m.local}`;
    written[rel] = meta.sha256;
    if (kept(rel, meta.sha256)) { reused++; } else {
      const dest = path.join(OUT, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // large files (videos) a chunk at a time, never whole in memory
      if (meta.size > 8 * 1048576) await pipeline(vfs.stream(m.local), fs.createWriteStream(dest));
      else fs.writeFileSync(dest, vfs.read(m.local));
      copied++; bytes += meta.size;
    }
  }
  if (THUMBS && /\.(jpe?g|png|gif|bmp|webp)$/i.test(m.local)) {
    // named by the photo's content: two photos with the same file name in different folders get a
    // thumbnail each, and one photo in two places shares one
    const cached = thumbFile(CONFIG.cacheDir, meta.sha256, THUMB_SIZE);
    thumbJobs.push({ m, src: m.local, sha: meta.sha256, cached, rel: `media/thumbs/${meta.sha256.slice(0, 32)}.jpg` });
  }
}

// each person's face, cut out of the photos on their page where it is marked (as portraitUrl() in site/js/data.js)
if (THUMBS) {
  const faces = new Map(DB.allTags().filter((t) => t.status === 'confirmed' && t.person_id && t.x != null && t.w > 0 && t.h > 0).reverse()
    .map((t) => [`${t.person_id}|${t.media_key}`, t]));
  for (const p of Object.values(obj(out.people))) for (const m of arr(p.media)) {
    const t = m.local && (!m.kind || m.kind === 'photo') && /\.(jpe?g|png|gif|bmp|webp)$/i.test(m.local) && faces.get(`${p.id}|${mediaId(m)}`);
    if (!t) continue;
    const { sha256 } = vfs.meta(m.local), box = { x: t.x, y: t.y, w: t.w, h: t.h };
    const cached = thumbFile(CONFIG.cacheDir, sha256, THUMB_SIZE, box);
    thumbJobs.push({ m, src: m.local, sha: path.basename(cached, '.jpg'), cached, box, rel: `media/thumbs/${path.basename(cached).replace(sha256, sha256.slice(0, 32))}` });
  }
}

let thumbsMade = 0;
if (thumbJobs.length) {
  fs.mkdirSync(CACHE, { recursive: true });
  const todo = [...new Map(thumbJobs.filter((j) => !fs.existsSync(j.cached)).map((j) => [j.cached, j])).values()];
  if (todo.length) await makeThumbs(todo.map((j) => ({ src: j.src, dest: j.cached, size: THUMB_SIZE, box: j.box })));
  for (const j of thumbJobs) {
    if (!fs.existsSync(j.cached)) continue;
    const rel = `data/${j.rel}`, tag = `thumb-${THUMB_SIZE}:${j.sha}`;
    if (!written[rel]) {
      written[rel] = tag;
      if (!kept(rel, tag)) {
        const dest = path.join(OUT, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(j.cached, dest);
      }
      thumbsMade++;
    }
    if (j.box) j.m.face = { thumb: j.rel, size: j.box.w * j.box.h };
    else j.m.thumb = j.rel;
  }
}

/** Make the missing thumbnails, a few at a time (sharp works on other threads). */
async function makeThumbs(jobs) {
  let failed = 0, next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      try { await makeThumb(vfs.read(j.src), j.dest, j.size, j.box); }
      catch (e) { failed++; console.warn(`thumbnail failed: ${j.src}: ${e.message}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, os.availableParallelism() - 1)) }, worker));
  if (failed) console.warn(`${failed} thumbnails failed; those photos are shown full size.`);
}

// ---------- write data ----------
out.meta = {
  ...obj(out.meta),
  build: { mode: MODE, builtAt: new Date().toISOString(), redactedPeople: redacted },
};
if (MODE === 'public') { delete out.meta.problems; }
fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'data', 'tree.json'), JSON.stringify(out));
fs.writeFileSync(path.join(OUT, 'data', 'site.json'), JSON.stringify(siteConfig(DB)));
for (const l of siteLanguages(DB)) fs.writeFileSync(path.join(OUT, 'data', `texts-${l}.json`), JSON.stringify(treeTranslations(DB, out, l)));
// only the places still named in the filtered tree: a public build shows none of the living's places
fs.writeFileSync(path.join(OUT, 'data', 'places.json'), JSON.stringify(placesJson(DB, out)));
// what the next build may keep; a photo no longer in the tree is left out and so removed next time
for (const rel of Object.keys(previous)) if (!written[rel]) fs.rmSync(path.join(OUT, rel), { force: true });
fs.writeFileSync(path.join(OUT, MANIFEST), JSON.stringify({ mode: MODE, files: written }));

// ---------- report ----------
const size = (n) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
console.log(`Built ${MODE} site into ${OUT.startsWith(ROOT) ? path.relative(ROOT, OUT) : OUT}/`);
console.log(`  people: ${Object.keys(obj(out.people)).length}, families: ${Object.keys(obj(out.families)).length}`);
if (MODE === 'public') {
  console.log(`  living/possibly living people redacted: ${redacted}`);
  console.log(`  people with contact data removed: ${contactsRemoved}`);
  console.log(`  research findings/sentences hidden for naming living relatives: ${researchScrubbed}`);
  console.log(`  sentences, captions and albums left out for naming a living person: ${textsCut}`);
  console.log(`  research images kept private (may show living people): ${researchImagesHidden}`);
} else {
  console.log('  PRIVATE build: contains contact details and full data for living people. Do not publish openly.');
}
console.log(`  photos copied: ${copied} (${size(bytes)})${reused ? `, ${reused} unchanged from the last build` : ''}, thumbnails: ${thumbsMade}${missing ? `, referenced but missing locally: ${missing}` : ''}`);
