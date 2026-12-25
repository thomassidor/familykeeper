// The family photos and the facts about the people in them, read from the tree.
// The tree is generated from the files in the database (core/materialize.mjs), so it is
// read-only here and re-read when its inputs change. Photo bytes come from the data folder (vfs).

import { exif, exifFromHead, EXIF_HEAD } from './exif.mjs';
import { mediaId } from '../core/tree-shape.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const yr = (ev) => ev?.date?.year ?? null;

/**
 * tree: () => { hash, json } (core/materialize.mjs treeJson); vfs: the data folder; exifStore: camera
 * data by content hash ({ has, get, set }, server/service.mjs), optional.
 */
export function createCatalog({ tree, vfs, exifStore = null }) {
  let version = null, T = null, photos = null, photoByKey = null, exifCache = new Map();

  // Whether the tree changed is asked of the database at most once per turn of the event loop: a
  // page (the overlay dates every photo) asks for people thousands of times in one go.
  let checked = false;
  function load() {
    if (checked && T) return;
    const t = tree();
    if (!checked) { checked = true; queueMicrotask(() => { checked = false; }); }
    if (T && t.hash === version) return;
    T = JSON.parse(t.json);
    version = t.hash;
    photos = null;
    exifCache = new Map();
  }

  const people = () => { load(); return T.people; };
  /** The name of a system the data came from ("Geni", an adapter's or enrichment file's label). */
  const systemLabel = (s) => { load(); return T.meta?.systems?.[s]?.label || (s === 'gedcom' ? 'the GEDCOM file' : s || 'the source'); };
  const families = () => { load(); return T.families; };
  /** Ids merged into others (Duplicates): { removed id: kept id }. */
  const merged = () => { load(); return T.merged || {}; };

  function life(id) {
    const p = people()[id];
    if (!p) return null;
    return {
      id,
      name: p.name?.full?.replace(/\//g, '').replace(/\s+/g, ' ').trim() || id,
      sex: p.sex || null,
      birth: yr(p.birth) ?? yr(arr(p.events).find((e) => e.type === 'birth')),
      death: yr(p.death) ?? yr(arr(p.events).find((e) => e.type === 'death')),
      deceased: Boolean(p.isDeceased || p.death),
    };
  }

  /** Families where the person is a parent, with every child and the marriage year. */
  function familiesAsParent(id) {
    const p = people()[id];
    return arr(p?.spouseIn).map((fid) => families()[fid]).filter(Boolean).map((f) => ({
      id: f.id,
      parents: [f.husband, f.wife].filter(Boolean),
      marriage: yr(arr(f.events).find((e) => e.type === 'marriage')),
      children: arr(f.children).map(life).filter(Boolean).sort((a, b) => (a.birth ?? 9999) - (b.birth ?? 9999)),
    }));
  }

  function list() {
    load();
    if (photos) return photos;
    const byKey = new Map();
    for (const p of Object.values(T.people)) {
      for (const m of arr(p.media)) {
        if (!m.local || (m.kind && m.kind !== 'photo')) continue;
        const key = mediaId(m);   // the key a photo is known by everywhere (same rule as the site)
        if (!byKey.has(key)) byKey.set(key, { key, m, owners: new Set() });
        byKey.get(key).owners.add(p.id);
      }
    }
    // photo albums (tree.albums): photos nobody is tagged in are only there
    for (const set of Object.values(T.albums || {})) {
      for (const al of arr(set?.albums)) {
        for (const m of arr(al.photos)) {
          const key = mediaId(m);
          if (m.local && key && !byKey.has(key)) byKey.set(key, { key, m, owners: new Set() });
        }
      }
    }
    photos = [...byKey.values()].map(({ key, m, owners }) => ({
      key,
      local: m.local,
      thumb: m.thumb || null,
      bytes: () => vfs.read(m.local),
      head: (n) => vfs.head?.(m.local, n) ?? null,
      title: m.title || m.caption || null,
      album: m.album || null,
      uploadedBy: m.uploadedBy || null, uploadedByActor: m.uploadedByActor || null, uploadedAt: m.uploadedAt || null,
      location: m.location || null,
      // the date the source gave (Geni's date, a caption's year …): often when a copy was made
      sourceDate: m.taken ? { raw: m.taken.raw, year: m.taken.year ?? null, origin: m.taken.origin || m.origin || null } : null,
      origin: m.origin || null,
      sourceLabel: systemLabel(m.taken?.origin || m.origin),
      uploadedYear: m.uploaded?.year ?? null,
      owners: [...owners],
      // people tagged at the source (no position there); owners are the profiles the photo sits on
      sourceTagged: [...new Set([...arr(m.tagged), ...owners])].filter((id) => T.people[id]),
      legacyEstimate: m.dateEstimate || null,
    }));
    photoByKey = new Map(photos.map((p) => [p.key, p]));
    return photos;
  }

  /** Every photo album: { id, photos: [key] }. The photographs from the research are no album: they have nothing in common. */
  const albums = () => { load(); return Object.entries(T.albums || {}).filter(([sid]) => sid !== 'research').flatMap(([sid, set]) => arr(set?.albums).map((a) => ({ id: `${sid}/${a.id}`, photos: arr(a.photos).map(mediaId) }))); };

  const get = (key) => { list(); return photoByKey.get(key) || null; };

  // Camera data depends only on the photo's bytes: kept by content hash, so a change to the tree
  // does not read every photo again.
  function exifOf(photo) {
    if (exifCache.has(photo.key)) return exifCache.get(photo.key);
    const sha = exifStore && vfs.meta?.(photo.local)?.sha256;
    let e;
    if (sha && exifStore.has(sha)) e = exifStore.get(sha);
    else {
      const head = photo.head?.(EXIF_HEAD);
      e = head ? exifFromHead(head) : undefined;
      if (e === undefined) e = exif(photo.bytes());
      if (sha) exifStore.set(sha, e);
    }
    exifCache.set(photo.key, e);
    return e;
  }

  /**
   * Read the camera data of every photo it is not known for yet, a few at a time with a pause in
   * between, so the server goes on answering while it works through a newly imported collection.
   */
  let readingExif = null;
  function readExif() {
    readingExif ||= (async () => {
      let since = performance.now();
      for (const p of list()) {
        if (exifCache.has(p.key)) continue;
        exifOf(p);
        if (performance.now() - since > 25) { await new Promise((r) => setImmediate(r)); since = performance.now(); }
      }
    })().finally(() => { readingExif = null; });
    return readingExif;
  }

  /** Look at the tree again on the next read (after a change in this same turn). */
  const refresh = () => { checked = false; };

  return { list, get, albums, life, familiesAsParent, exifOf, readExif, people, families, merged, systemLabel, refresh, version: () => { load(); return version; } };
}
