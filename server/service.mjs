// Ties the photo catalogue (the tree), the database and the dating engine together.
// Used by the web server and the command line.

import { createCatalog } from './catalog.mjs';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import { treeTranslations, translator } from '../core/research/translate.mjs';
import { readNote } from '../core/photo-notes.mjs';
import { datePhoto } from './dating/rules.mjs';
import { revert, tagView } from '../core/revert.mjs';
import { placesJson as buildPlacesJson } from '../core/places.mjs';
import { allAnswers, answersFor, aboutFace, forgetNo, notThem, overlap, recordAnswer, takeBack } from '../core/face-answers.mjs';
import { createLikely, measure } from './likely-names.mjs';
import crypto from 'node:crypto';

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

/**
 * Camera data (EXIF) of photos by content hash, kept in the database (the `materialized` row "exif"),
 * so it is read from each photo once, not again after every change to the tree or a restart.
 */
function exifStore(db) {
  const KEY = 'exif';
  let map = null, dirty = false;
  const load = () => {
    if (map) return map;
    let data = {};
    try { data = JSON.parse(db.raw.prepare('SELECT data FROM materialized WHERE key = ?').get(KEY)?.data || '{}'); } catch { /* start again */ }
    return (map = new Map(Object.entries(data)));
  };
  const flush = () => {
    if (!dirty) return;
    dirty = false;
    try {
      db.raw.prepare(`INSERT INTO materialized (key, inputs_hash, built_at, data) VALUES (?, '', ?, ?)
        ON CONFLICT(key) DO UPDATE SET built_at = excluded.built_at, data = excluded.data`).run(KEY, new Date().toISOString(), JSON.stringify(Object.fromEntries(map)));
    } catch { dirty = true; }   // busy: next time
  };
  return {
    has: (sha) => load().has(sha),
    get: (sha) => load().get(sha) ?? null,
    set(sha, value) {
      load().set(sha, value ?? null);
      // written once a batch of photos has been read (a page asks for many at once)
      if (!dirty) { dirty = true; setImmediate(flush); }
    },
  };
}

/** dbFile: the familykeeper database (core/config.mjs resolveConfig().db). */
export function createService(dbFile) {
  const db = openDb(dbFile);
  const vfs = dbVfs(db);
  const catalog = createCatalog({ tree: () => treeJson(db), vfs, exifStore: exifStore(db) });
  let cache = new Map(), cacheVersion = null;

  // answers about faces; one about someone who was made one with another person (Duplicates) is about who was kept
  const kept = (a) => { const merged = catalog.merged(); let id = a.person; for (let i = 0; i < 50 && merged[id]; i++) id = merged[id]; return id === a.person ? a : { ...a, person: id }; };
  const answersOf = (key) => answersFor(db, key).map(kept);
  const everyAnswer = () => new Map([...allAnswers(db)].map(([k, l]) => [k, l.map(kept)]));

  function invalidate(key) { catalog.refresh(); if (key) cache.delete(key); else cache.clear(); }

  function ctxFor(photo) {
    return {
      life: catalog.life, familiesAsParent: catalog.familiesAsParent, people: catalog.people, families: catalog.families,
      likely: () => likelyNames().forPhoto(photo.key).names, answers: answersOf(photo.key),
      tags: db.tagsFor(photo.key), exif: catalog.exifOf(photo),
      model: db.setting('ai.model') || undefined, familyContext: db.setting('ai.familyContext') || undefined,
      backend: db.setting('ai.backend') || 'auto',
    };
  }

  /** The tags, hand-set dates and AI runs of every photo, read at once: for the pages that show them all. */
  function allRows() {
    let tags = null, dates = null, runs = null;   // each read when first asked for: often the dates are all in the cache
    const byPhoto = () => {
      const m = new Map();
      for (const t of db.allTags()) (m.get(t.media_key) || m.set(t.media_key, []).get(t.media_key)).push(t);
      return m;
    };
    return {
      tags: (key) => (tags ||= byPhoto()).get(key) || [],
      date: (key) => (dates ||= new Map(db.allDates().map((d) => [d.media_key, d]))).get(key) || null,
      run: (key) => (runs ||= db.latestRuns()).get(key) || null,
    };
  }
  const rowsOf = { tags: (key) => db.tagsFor(key), date: (key) => db.dateFor(key), run: (key) => db.latestRun(key) };

  /** `rows`: where the photo's tags, date and AI run are read from (allRows() when every photo is asked for). */
  function dating(key, rows = rowsOf) {
    const v = catalog.version();
    if (v !== cacheVersion) { cache.clear(); cacheVersion = v; }
    if (cache.has(key)) return cache.get(key);
    const photo = catalog.get(key);
    if (!photo) return null;
    const r = datePhoto({
      photo, exif: catalog.exifOf(photo), tags: rows.tags(key), manual: rows.date(key), run: rows.run(key),
      life: catalog.life, familiesAsParent: catalog.familiesAsParent,
    });
    cache.set(key, r);
    return r;
  }

  const name = (id) => catalog.life(id)?.name || id;

  /** For every signed-in visitor: positions of people in photos and the current dates. */
  function overlay() {
    const tags = {}, removed = {};
    for (const t of db.allTags()) {
      if (t.status === 'rejected' && t.person_id) (removed[t.media_key] ||= []).push(t.person_id);
      if (t.status !== 'confirmed') continue;
      (tags[t.media_key] ||= []).push({ id: t.id, person: t.person_id, label: t.label, x: t.x, y: t.y, w: t.w, h: t.h });
    }
    const dates = {};
    const rows = allRows();
    for (const p of catalog.list()) {
      const r = dating(p.key, rows);
      if (!r) continue;
      if (r.status === 'not-a-photo') { dates[p.key] = { notAPhoto: true }; continue; }
      dates[p.key] = r.estimate
        ? { ...r.estimate, sourceDatePlausible: r.sourceDatePlausible }
        : { undated: true, hard: r.hard, sourceDatePlausible: r.sourceDatePlausible };
    }
    return { tags, removed, dates };
  }

  // a face someone confirmed: placed in the photo, and given a person
  const isFace = (t) => t?.status === 'confirmed' && t.person_id && t.x != null && t.w > 0 && t.h > 0;
  const boxOf = (t) => ({ x: t.x, y: t.y, w: t.w, h: t.h });
  /** The box of the confirmed face `id` on the photo stored at `rel`; null when there is no such face there. */
  function faceBox(id, rel) {
    const t = db.tag(Number(id));
    return isFace(t) && catalog.get(t.media_key)?.local === rel ? boxOf(t) : null;
  }
  /** Every confirmed face: [{ rel, box, person }], `rel` the photo's path in the data folder. */
  function confirmedFaces() {
    const local = new Map(catalog.list().map((p) => [p.key, p.local]));
    return db.allTags().filter((t) => isFace(t) && local.has(t.media_key)).map((t) => ({ rel: local.get(t.media_key), box: boxOf(t), person: t.person_id }));
  }

  /** Admin overview: every photo with its date, span and limits. */
  function photoList() {
    const rows = allRows();
    return catalog.list().map((p) => {
      const r = dating(p.key, rows);
      const tags = rows.tags(p.key), run = rows.run(p.key);
      return {
        key: p.key, title: p.title, local: p.local, thumb: p.thumb, album: p.album,
        people: p.sourceTagged.map((id) => ({ id, name: name(id), birth: catalog.life(id)?.birth })),
        sourceDate: p.sourceDate, sourceLabel: p.sourceLabel, uploadedYear: p.uploadedYear,
        status: r.status, estimate: r.estimate, rejected: Boolean(r.rejected), hard: r.hard, conflicts: r.conflicts || 0, split: Boolean(r.split), sourceDatePlausible: r.sourceDatePlausible ?? null,
        ai: run ? { at: run.created_at, model: run.model } : null,
        tags: { placed: tags.filter((t) => t.status === 'confirmed' && t.x != null).length, suggested: tags.filter((t) => t.status === 'suggested').length },
      };
    });
  }

  /** The tag with the AI's note told in parts (core/photo-notes.mjs), its reason in the reader's language. */
  function withNote(t, refs, say) {
    const said = readNote(t, { refs, tree: treeObject() });
    return said ? { ...t, said: { ...said, how: said.how && say(said.how) } } : t;
  }
  /** language: the reader's, for the AI's notes. */
  function photoDetail(key, language = 'en') {
    const p = catalog.get(key);
    if (!p) return null;
    const r = dating(key);
    const run = db.latestRun(key), set = db.dateFor(key), say = translator(db, language);
    const tags = db.tagsFor(key).map((t) => withNote({ ...t, name: t.person_id ? name(t.person_id) : null }, run?.observations?.refs, say));
    // candidates for tagging: tagged at the source first, then their close family
    const cand = new Map();
    const addC = (id, why) => { if (id && catalog.life(id) && !cand.has(id)) cand.set(id, { ...catalog.life(id), why }); };
    p.sourceTagged.forEach((id) => addC(id, 'tagged'));
    // then who it is likely to be, the same as on "Who is this?"
    const likely = likelyNames();
    for (const x of likely.forPhoto(key).names) addC(x.id, ['child', 'parent', 'spouse', 'sibling'].find((w) => x.reasons.some((r) => r.why === w)) || 'likely');
    for (const t of tags) if (t.x != null && !(t.person_id && t.status === 'confirmed')) t.likely = likely.forFace({ key, face: t }).names;
    for (const id of p.sourceTagged) {
      for (const f of catalog.familiesAsParent(id)) { f.parents.forEach((x) => addC(x, 'spouse')); f.children.forEach((c) => addC(c.id, 'child')); }
      for (const fid of catalog.people()[id]?.childOf || []) {
        const f = catalog.families()[fid];
        if (f) { addC(f.husband, 'parent'); addC(f.wife, 'parent'); (f.children || []).forEach((c) => addC(c, 'sibling')); }
      }
    }
    return {
      photo: { ...p, bytes: undefined, addedAt: p.uploadedAt || db.raw.prepare('SELECT updated_at FROM files WHERE path = ?').get(p.local)?.updated_at || null, exif: catalog.exifOf(p), sourceTaggedNames: p.sourceTagged.map((id) => ({ id, name: name(id) })) },
      dating: r, tags, manual: set?.source === 'rejected' ? null : set,
      run: run && { id: run.id, at: run.created_at, model: run.model, promptVersion: run.prompt_version, observations: run.observations, usage: run.usage },
      runs: db.runsFor(key),
      candidates: [...cand.values()],
    };
  }

  // ---------- edits ----------
  const clean = (t) => {
    const num = (v) => (v == null || v === '' ? null : Math.min(1, Math.max(0, Number(v))));
    const out = {};
    if ('person_id' in t) out.person_id = t.person_id ? String(t.person_id) : null;
    if ('label' in t) out.label = t.label ? String(t.label).slice(0, 120) : null;
    for (const k of ['x', 'y', 'w', 'h']) if (k in t) out[k] = num(t[k]);
    if ('status' in t) { if (!['confirmed', 'suggested', 'rejected'].includes(t.status)) throw bad('bad status'); out.status = t.status; }
    if ('note' in t) out.note = t.note ? String(t.note).slice(0, 500) : null;
    if (out.person_id && !catalog.life(out.person_id)) throw bad('unknown person');
    return out;
  };
  // `actor` goes to the audit log: 'admin' for the admin pages, 'cli' for the command line
  function addTag(key, t, actor = 'admin') {
    if (!catalog.get(key)) throw bad('unknown photo');
    const id = db.addTag(key, { source: 'manual', status: 'confirmed', ...clean(t) });
    db.audit(actor, 'photo.tag.add', 'photo_tag', id, { after: tagView(db.tag(id)) });
    invalidate(key);
    return id;
  }
  function updateTag(id, t, actor = 'admin') {
    const old = db.tag(id);
    if (!old) throw bad('unknown tag');
    db.updateTag(id, clean(t));
    const after = db.tag(id);
    if (after.person_id && after.x != null && after.status === 'confirmed') forgetNo(db, after.media_key, after, after.person_id);
    // a name taken off a face that stays, or changed: it is not them
    if (old.person_id && old.x != null && old.status === 'suggested' && after.status === 'confirmed' && after.person_id !== old.person_id) recordAnswer(db, old, { answer: 'no', person: old.person_id, actor });
    db.audit(actor, 'photo.tag.update', 'photo_tag', id, { before: tagView(old), after: tagView(db.tag(id)) });
    invalidate(old.media_key);
  }
  /**
   * What somebody says about a face on "Who is this?": { person }, { person, no: true } (it is not them) or { unknown: true }.
   * sure: a contributor's answer names it; a viewer's waits as a suggestion. The first suggestion by someone in the
   * family stays in front, and the others are shown with it. Returns { confirmed }.
   */
  function answerFace(id, { person = null, no = false, unknown = false }, who, sure) {
    const tag = db.tag(id), mine = { actor: who.actor, name: who.name };
    if (person && !catalog.life(String(person))) throw bad('unknown person');
    if (unknown) { recordAnswer(db, tag, { answer: 'unknown', ...mine }); return { confirmed: false }; }
    if (!person) throw bad('Say who it is: { person }.');
    if (no) {
      recordAnswer(db, tag, { answer: 'no', person: String(person), ...mine });
      if (sure && tag.person_id === String(person) && tag.status === 'suggested') updateTag(id, { person_id: null, status: 'confirmed', note: null }, who.actor);
      return { confirmed: false };
    }
    const before = aboutFace(answersOf(tag.media_key), tag).filter((a) => a.answer === 'yes' && a.actor !== who.actor);
    recordAnswer(db, tag, { answer: 'yes', person: String(person), ...mine });
    if (sure) updateTag(id, { person_id: String(person), status: 'confirmed', note: null }, who.actor);
    else if (!before.some((a) => a.person === tag.person_id)) updateTag(id, { person_id: String(person), status: 'suggested', note: `Suggested by ${who.name} on "Who is this?"` }, who.actor);
    return { confirmed: sure };
  }
  /** Undo on "Who is this?": `who` takes back what they said last about a face, and what it changed is as before. */
  function takeBackAnswer(id, who) {
    const tag = db.tag(id), mine = aboutFace(answersOf(tag.media_key), tag).filter((a) => a.actor === who.actor).pop();
    if (!mine) throw bad('You have not said anything about this face.');
    const row = db.auditQuery({ entity: 'photo_tag', entityId: String(id), limit: 50 }).find((r) => r.actor === who.actor && r.action === 'photo.tag.update' && r.at >= mine.at && !r.detail?.reverts);
    // what this answer changed goes back, unless the face was changed after it (409): then only the answer goes
    if (row) try { revert(db, row.id, { actor: who.actor, role: 'admin' }); } catch (e) { if (e.status !== 409) throw e; }
    takeBack(db, tag, who.actor);
    invalidate(tag.media_key);
    return { ok: true };
  }
  function deleteTag(id, actor = 'admin') {
    const old = db.tag(id);
    if (!old) return;
    db.deleteTag(id);
    db.audit(actor, 'photo.tag.delete', 'photo_tag', id, { before: tagView(old) });
    invalidate(old.media_key);
  }
  function setDate(key, d, actor = 'admin') {
    if (!catalog.get(key)) throw bad('unknown photo');
    const n = (v) => (v == null || v === '' ? null : Math.round(Number(v)));
    const year = n(d.year), from = n(d.from) ?? year, to = n(d.to) ?? year;
    if (![year, from, to].every((v) => v != null && v >= 1800 && v <= new Date().getFullYear())) throw bad('give a year (and optionally a range) between 1800 and now');
    if (from > to || year < from || year > to) throw bad('the year must lie within the range');
    const value = { year, from, to, note: d.note ? String(d.note).slice(0, 500) : null, source: d.source === 'accepted' ? 'accepted' : 'manual' };
    db.setDate(key, value);
    db.audit(actor, 'photo.date.set', 'photo', key, value);
    invalidate(key);
  }
  function clearDate(key, actor = 'admin') { db.clearDate(key); db.audit(actor, 'photo.date.clear', 'photo', key); invalidate(key); }

  const MAX_DECIDE = 500;   // a request
  /**
   * Decide the estimates of several photos in one go. action: 'accept' (the estimate becomes the date), 'reject'
   * (it is not used any more, until the evidence gives another one) or 'undo' (take either back). photos:
   * [{ key, year, from, to }], the estimate as it was seen: one that has changed since is left alone.
   * Returns { done: [key], skipped: [{ key, why: 'unknown' | 'decided' | 'none' | 'changed' }] }.
   */
  function decideDates({ action, photos } = {}, actor = 'admin') {
    if (!['accept', 'reject', 'undo'].includes(action)) throw bad('action must be accept, reject or undo');
    if (!Array.isArray(photos) || !photos.length) throw bad('give the photos');
    if (photos.length > MAX_DECIDE) throw bad(`at most ${MAX_DECIDE} photos at a time`);
    const done = [], skipped = [], rows = allRows(), seen = new Set();
    db.transaction(() => {
      for (const ph of photos) {
        const key = String(ph?.key ?? '');
        if (seen.has(key)) continue;
        seen.add(key);
        const skip = (why) => skipped.push({ key, why });
        if (!catalog.get(key)) { skip('unknown'); continue; }
        if (action === 'undo') {
          if (!['accepted', 'rejected'].includes(rows.date(key)?.source)) { skip('changed'); continue; }
          db.clearDate(key);
          db.audit(actor, 'photo.date.clear', 'photo', key);
        } else {
          const r = dating(key, rows), e = r.estimate;
          if (r.status === 'manual') { skip('decided'); continue; }
          if (!e) { skip('none'); continue; }
          if (e.year !== ph.year || e.from !== ph.from || e.to !== ph.to) { skip('changed'); continue; }
          const value = { year: e.year, from: e.from, to: e.to, note: e.basis ? String(e.basis).slice(0, 500) : null, source: action === 'accept' ? 'accepted' : 'rejected' };
          db.setDate(key, value);
          db.audit(actor, action === 'accept' ? 'photo.date.set' : 'photo.date.reject', 'photo', key, value);
        }
        done.push(key);
      }
    });
    for (const key of done) cache.delete(key);
    if (done.length) catalog.refresh();
    return { done, skipped };
  }

  /** Store an AI run and turn its boxes into suggested tags for review. */
  function storeRun(key, run) {
    const id = db.addRun(key, run);
    if (run.observations) suggestTags(key, run.observations);
    invalidate(key);
    return id;
  }
  function suggestTags(key, obs) {
    db.transaction(() => {
      const answers = answersOf(key);
      // the AI's own guesses are made anew; what someone in the family said or drew stays
      for (const t of db.tagsFor(key)) if (t.status === 'suggested' && t.source === 'ai' && !aboutFace(answers, t).some((a) => a.answer === 'yes' && a.person === t.person_id)) db.deleteTag(t.id);
      const existing = db.tagsFor(key);
      const placed = new Set(existing.filter((t) => t.status === 'confirmed' && t.x != null && t.person_id).map((t) => t.person_id));
      const rejected = new Set(existing.filter((t) => t.status === 'rejected' && t.person_id).map((t) => t.person_id));
      for (const p of obs.people || []) {
        const b = p.boxNorm;
        if (!b || b.w <= 0 || b.h <= 0) continue;
        if (existing.some((t) => t.x != null && overlap(t, b) > 0.3)) continue;
        let pid = p.ref && p.identification !== 'unknown' ? obs.refs?.[p.ref] || null : null;
        if (pid && (placed.has(pid) || rejected.has(pid) || notThem(answers, b).has(pid))) pid = null;
        const age = p.ageMin != null ? ` about ${p.ageMin === p.ageMax ? p.ageMin : `${p.ageMin}–${p.ageMax}`}` : '';
        db.addTag(key, {
          person_id: pid, label: pid ? null : `${p.sex === 'M' ? 'Man/boy' : p.sex === 'F' ? 'Woman/girl' : 'Person'}${age}`,
          x: b.x, y: b.y, w: b.w, h: b.h, source: 'ai', status: 'suggested',
          note: `${p.identification}${p.how ? `: ${p.how}` : ''}${age ? ` · looks${age}` : ''}`,
        });
      }
    });
  }

  async function analyze(key) {
    const photo = catalog.get(key);
    if (!photo) throw bad('unknown photo');
    const { analyzePhoto } = await import('./dating/analyze.mjs');
    try {
      const run = await analyzePhoto(photo, ctxFor(photo));
      storeRun(key, run);
      return run;
    } catch (e) {
      db.addRun(key, { error: String(e?.message || e).slice(0, 1000) });
      throw e;
    }
  }

  /** Who a face most likely is (server/likely-names.mjs), read from the tree and the answers as they are now. */
  function likelyNames() {
    const rows = allRows();
    return createLikely({ catalog, tags: rows.tags, answers: everyAnswer(), dating: (key) => dating(key, rows), contentOf: (p) => vfs.meta(p.local)?.sha256 || p.local });
  }
  /** How often that is right, on the faces that have a name (`familykeeper faces measure`). */
  function measureNames() {
    const rows = allRows();
    const all = db.allTags().filter((t) => t.x != null && t.person_id);
    const said = db.raw.prepare('SELECT answer, COUNT(*) n FROM face_answers GROUP BY answer').all();
    return { groups: measure({ likely: likelyNames(), catalog, tags: rows.tags, dating: (key) => dating(key, rows) }),
      ai: { named: all.filter((t) => t.source === 'ai' && t.status === 'confirmed').length, waiting: all.filter((t) => t.source === 'ai' && t.status === 'suggested').length },
      answers: Object.fromEntries(said.map((x) => [x.answer, x.n])) };
  }

  /**
   * "Who is this?": faces marked on photos that nobody has named yet, and names suggested (by the AI or
   * by a viewer) that wait for a contributor to check. Each: { id, key, box, label, note, person?, name?,
   * photo: { local, title, people }, answers: [{ person, name, by }], likely, strong, passed }. likely: the names that fit
   * best, with why; passed: `actor` said they don't know. count: only for the numbers (the names are left out).
   */
  function faces({ actor = null, count = false, language = 'en' } = {}) {
    const say = translator(db, language), runs = count ? null : db.latestRuns();
    const likely = count ? null : likelyNames(), answers = count ? new Map() : everyAnswer();
    const more = (t) => {
      const said = aboutFace(answers.get(t.media_key) || [], t);
      const { names, strong } = likely.forFace({ key: t.media_key, face: t });
      return { answers: said.filter((a) => a.answer === 'yes').map((a) => ({ person: a.person, name: name(a.person), by: a.name })), likely: names, strong, passed: said.some((a) => a.answer === 'unknown' && a.actor === actor) };
    };
    const byKey = new Map(catalog.list().map((p) => [p.key, p]));
    const view = (t) => {
      const p = byKey.get(t.media_key);
      return p && { id: t.id, key: t.media_key, box: [t.x, t.y, t.w, t.h], label: t.label || null, note: t.note || null, source: t.source || null, ...(count ? {} : { said: withNote(t, runs.get(t.media_key)?.observations?.refs, say).said }),
        ...(t.person_id ? { person: t.person_id, name: name(t.person_id) } : {}), ...(count ? {} : more(t)),
        photo: { local: p.local, thumb: p.thumb || null, title: p.title || null, people: p.sourceTagged.map((id) => ({ id, name: name(id) })) } };
    };
    const live = db.allTags().filter((t) => t.x != null && t.status !== 'rejected');
    return {
      unnamed: live.filter((t) => !t.person_id).map(view).filter(Boolean),
      toCheck: live.filter((t) => t.person_id && t.status === 'suggested').map(view).filter(Boolean),
    };
  }

  // The tree parsed, kept per version, for the readers that only look at it (checks, the calendar).
  // Do not change it: it is shared.
  let parsed = null;
  function treeObject() {
    const t = treeJson(db);
    if (parsed?.etag !== t.etag) parsed = { etag: t.etag, tree: JSON.parse(t.json) };
    return parsed.tree;
  }

  // data/places.json (the map): kept until the tree or anything else in the database changes
  let places = null;
  const stampSt = { dv: db.raw.prepare('PRAGMA data_version'), tc: db.raw.prepare('SELECT total_changes() AS n') };
  function placesJson() {
    const stamp = `${treeJson(db).etag}:${Object.values(stampSt.dv.get() || {})[0]}:${stampSt.tc.get()?.n}`;
    if (places?.stamp !== stamp) {
      const body = Buffer.from(JSON.stringify(buildPlacesJson(db, treeObject())), 'utf8');
      places = { stamp, body, etag: crypto.createHash('sha256').update(body).digest('hex').slice(0, 32) };
    }
    return places;
  }

  // data/texts-<language>.json: the translations of what is written in the tree, kept until one is added or the tree changes
  const texts = new Map();
  function textsJson(language) {
    const n = db.raw.prepare('SELECT COUNT(*) n, MAX(at) at FROM translations WHERE language = ?').get(language), stamp = `${treeJson(db).etag}:${n.n}:${n.at}`;
    if (texts.get(language)?.stamp !== stamp) {
      const body = Buffer.from(JSON.stringify(n.n ? treeTranslations(db, treeObject(), language) : {}), 'utf8');
      if (!n.n) return { body, etag: 'none' };
      texts.set(language, { stamp, body, etag: crypto.createHash('sha256').update(body).digest('hex').slice(0, 32) });
    }
    return texts.get(language);
  }

  return { catalog, db, vfs, tree: () => treeJson(db), treeObject, placesJson, texts: textsJson, dating, overlay, faceBox, confirmedFaces, photoList, photoDetail, addTag, updateTag, answerFace, takeBackAnswer, measureNames, likelyNames, deleteTag, setDate, clearDate, decideDates, storeRun, analyze, ctxFor, invalidate, faces };
}
