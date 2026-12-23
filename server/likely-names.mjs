// Who a face most likely is, from what the tree knows: no comparing of faces. Used by "Who is this?", the page where
// people are marked and the case the AI gets, so all three offer the same names in the same order.
//
//   createLikely({ catalog, tags, answers, dating })   reads everything once
//     .forFace({ key, face, without })   -> { names: [{ id, name, birth, death, reasons: [{ why, … }], score }], strong }
//     .forPhoto(key)                     the likely people of a photo, for whichever face
//
// What speaks for someone: named with the photo but not yet on a face; named in its caption; close family of who is in
// it; often in photos with them; in other photos of the same album; what a relative or the AI said. Against: the
// wrong sex; an age that does not fit how old the face looks; not born yet, or dead. Only a date somebody decided
// rules anyone out; an estimate moves them down. Someone already on another face there, or somebody said it is not,
// is left out.
// reasons (why): named, caption, child, parent, spouse, sibling (with `of`), together (n, of), album (n), said (by), ai

import { aboutFace, notThem, sameFace } from '../core/face-answers.mjs';

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
const push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
export const STRONG = 6, LEAD = 3;

/** Sex and apparent age of a face, from what the AI wrote about it ("Man/boy about 30–40"). */
export function looksLike(tag) {
  const s = `${tag.label || ''} ${tag.note || ''}`;
  const age = /(?:looks )?about (\d{1,3})(?:[–-](\d{1,3}))?/.exec(s);
  return { sex: /Man\/boy/.test(s) ? 'M' : /Woman\/girl/.test(s) ? 'F' : null, age: age ? [Number(age[1]), Number(age[2] || age[1])] : null };
}

export function createLikely({ catalog, tags, answers = new Map(), dating = () => null, contentOf = (p) => p.local }) {
  const list = catalog.list(), people = catalog.people(), byKey = new Map(list.map((p) => [p.key, p]));
  // the same picture can be here twice: what is known from the one is no evidence for the other
  const copies = new Map();
  for (const p of list) push(copies, contentOf(p), p.key);
  // who is in each photo, and the photos of each person and album
  const inPhoto = new Map(), photosOf = new Map(), albumsOf = new Map(), inAlbum = new Map();
  for (const p of list) {
    const on = new Set(p.sourceTagged);
    for (const t of tags(p.key)) if (t.person_id) { if (t.status === 'confirmed') on.add(t.person_id); if (t.status === 'rejected') on.delete(t.person_id); }
    inPhoto.set(p.key, on);
    for (const id of on) push(photosOf, id, p.key);
    if (p.album) push(albumsOf, p.key, `source|${p.album}`);
  }
  for (const a of catalog.albums()) for (const key of a.photos) if (byKey.has(key)) push(albumsOf, key, a.id);
  for (const [key, al] of albumsOf) for (const a of al) push(inAlbum, a, key);
  let names = null;   // folded full names, made when a caption is first looked at
  const read = new Map();
  const named = (text) => { if (!read.has(text)) read.set(text, inText(text)); return read.get(text); };
  const inText = (text) => {
    names ||= Object.keys(people).map((id) => [id, fold(catalog.life(id)?.name)]).filter(([, n]) => n.includes(' '));
    const hay = ` ${fold(text)} `;
    return hay.length < 5 ? [] : names.filter(([, n]) => hay.includes(` ${n} `)).map(([id]) => id);
  };
  const family = (id) => {
    const out = [];
    for (const f of catalog.familiesAsParent(id)) { for (const x of f.parents) if (x !== id) out.push([x, 'spouse']); for (const c of f.children) out.push([c.id, 'child']); }
    for (const fid of people[id]?.childOf || []) {
      const f = catalog.families()[fid];
      if (!f) continue;
      for (const x of [f.husband, f.wife]) if (x) out.push([x, 'parent']);
      for (const c of f.children || []) if (c !== id) out.push([c, 'sibling']);
    }
    return out;
  };

  /**
   * without: names to act as if nobody had given them, to measure how good this is (measure() below).
   * 'all' hides every name in the photo, an id only that one, and { place: id } only which face is theirs.
   */
  function rank({ key, face = null, without = null }) {
    const p = byKey.get(key);
    if (!p) return { names: [], strong: false };
    const hidden = (id) => without === 'all' || without === id || (without?.place === id && !p.sourceTagged.includes(id));
    const own = tags(key), same = new Set(copies.get(contentOf(p)));
    const here = [...inPhoto.get(key)].filter((id) => !hidden(id));
    const other = own.filter((t) => t.x != null && t.status === 'confirmed' && t.person_id && !hidden(t.person_id) && !(face && sameFace(t, face)));
    const taken = new Set(other.map((t) => t.person_id));
    const gone = new Set(own.filter((t) => t.status === 'rejected' && t.person_id).map((t) => t.person_id));
    const said = face ? aboutFace(answers.get(key) || [], face) : [], no = face ? notThem(answers.get(key) || [], face) : new Set();
    const found = new Map();
    const add = (id, points, reason) => {
      if (!id || !people[id] || taken.has(id) || no.has(id) || gone.has(id)) return;
      const c = found.get(id) || found.set(id, { id, score: 0, reasons: [] }).get(id);
      if (c.reasons.some((r) => r.why === reason.why && r.of === reason.of)) return;
      c.score += points; c.reasons.push(reason);
    };
    for (const id of here) add(id, 6, { why: 'named' });
    for (const id of named(p.title)) add(id, 5, { why: 'caption' });
    if (!without) {
      for (const a of said) if (a.answer === 'yes') add(a.person, 5, { why: 'said', by: a.name });
      if (face?.source === 'ai' && face.person_id && face.status === 'suggested') add(face.person_id, /^certain/.test(face.note || '') ? 4 : /^likely/.test(face.note || '') ? 3 : 1, { why: 'ai' });
    }
    const close = new Map();   // counts for at most two of the people in it
    for (const id of here.slice(0, 12)) for (const [x, why] of family(id)) if ((close.get(x) || 0) < 2) { close.set(x, (close.get(x) || 0) + 1); add(x, 2, { why, of: id }); }
    const together = new Map();
    for (const id of here.slice(0, 12)) for (const k of photosOf.get(id) || []) if (!same.has(k)) for (const x of inPhoto.get(k)) if (x !== id) { const n = together.get(x) || { n: 0, of: id }; n.n++; together.set(x, n); }
    for (const [x, { n, of }] of together) add(x, Math.min(2.5, 0.8 * Math.log2(1 + n)), { why: 'together', n, of });
    const album = new Map();
    for (const a of albumsOf.get(key) || []) for (const k of inAlbum.get(a)) if (!same.has(k)) for (const x of inPhoto.get(k)) album.set(x, (album.get(x) || 0) + 1);
    for (const [x, n] of album) add(x, Math.min(2, 0.6 * Math.log2(1 + n)), { why: 'album', n });

    const look = face ? looksLike(face) : { sex: null, age: null };
    // an estimate is made with the names in the photo too: measuring goes by dates somebody decided
    const d = dating(key), sure = d?.status === 'manual', when = without && !sure ? null : d?.estimate;
    const out = [];
    for (const c of found.values()) {
      const L = catalog.life(c.id);
      if (look.sex && L.sex && L.sex !== 'U' && L.sex !== look.sex) c.score -= 5;
      if (when) {
        const from = when.from ?? when.year, to = when.to ?? when.year;
        const never = (L.birth != null && to < L.birth) || (L.death != null && from > L.death);
        if (never && sure) continue;
        if (never) c.score -= 4;
        else if (look.age && L.birth != null) {
          const off = Math.max(0, look.age[0] - (to - L.birth), (from - L.birth) - look.age[1]);
          c.score += off <= 2 ? 1.5 : off <= 8 ? 0 : off <= 15 ? -2 : -4;
        }
      }
      if (c.score > 0) out.push({ ...c, name: L.name, birth: L.birth, death: L.death });
    }
    out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return { names: out, strong: Boolean(out.length && out[0].score >= STRONG && out[0].score - (out[1]?.score ?? 0) >= LEAD) };
  }
  const nameOf = (id) => catalog.life(id)?.name || id;
  const view = (r, n) => ({ strong: r.strong, names: r.names.slice(0, n).map((c) => ({ ...c, score: Math.round(c.score * 10) / 10, reasons: c.reasons.slice(0, 3).map((x) => (x.of ? { ...x, ofName: nameOf(x.of) } : x)) })) });
  return { forFace: (o, n = 3) => view(rank(o), n), forPhoto: (key, n = 12) => view(rank({ key }), n), rank };
}

const pct = (n, of) => (of ? Math.round((1000 * n) / of) / 10 : null);
/**
 * How often the right name is offered: every name somebody confirmed is hidden and guessed again, once with all
 * names of the photo hidden (`alone`), once with only that one hidden (`others`: the rest are known), and, for someone
 * the photo came with a name for, with only their face hidden (`which`: the names are known, not who is where). Names the
 * AI suggested first are counted apart, as they were easier. Returns counts and percentages, and nothing about who.
 */
export function measure({ likely, tags, catalog, dating }) {
  const groups = {};
  const count = (g, r) => { const x = (groups[g] ||= { n: 0, first: 0, top3: 0, strong: 0, wrongStrong: 0, none: 0 }); x.n++; if (r.at === 0) x.first++; if (r.at >= 0 && r.at < 3) x.top3++; if (r.strong) { x.strong++; if (r.at !== 0) x.wrongStrong++; } if (!r.offered) x.none++; };
  for (const p of catalog.list()) for (const t of tags(p.key)) {
    if (t.status !== 'confirmed' || !t.person_id || t.x == null || !catalog.life(t.person_id)) continue;
    // as the face was before it had a name; what the AI saw in it stays
    const face = { ...t, person_id: null, status: 'confirmed' };
    const L = catalog.life(t.person_id), year = dating(p.key)?.estimate?.year ?? null, age = year != null && L.birth != null ? year - L.birth : null;
    for (const [mode, without] of [['alone', 'all'], ['others', t.person_id], ...(p.sourceTagged.includes(t.person_id) ? [['which', { place: t.person_id }]] : [])]) {
      const r = likely.rank({ key: p.key, face, without });
      const res = { at: r.names.findIndex((x) => x.id === t.person_id), strong: r.strong, offered: r.names.length > 0 };
      count(`${mode}`, res);
      count(`${mode}: ${t.source === 'ai' ? 'suggested by the AI first' : 'marked by hand'}`, res);
      if (age != null && age < 10) count(`${mode}: under 10 years old`, res);
      if (year != null && year < 1950) count(`${mode}: before 1950`, res);
      if (t.w * t.h < 0.005) count(`${mode}: small faces`, res);
    }
  }
  return Object.fromEntries(Object.entries(groups).map(([g, x]) => [g, { ...x, firstPct: pct(x.first, x.n), top3Pct: pct(x.top3, x.n), wrongStrongPct: pct(x.wrongStrong, x.strong), nonePct: pct(x.none, x.n) }]));
}
