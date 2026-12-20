// The family photos and the facts about the people in them, read from the tree.
// The tree is generated from the files in the database (core/materialize.mjs), so it is
// read-only here and re-read when its inputs change. Photo bytes come from the data folder (vfs).

import { exif } from './exif.mjs';
import { mediaId } from '../core/tree-shape.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const yr = (ev) => ev?.date?.year ?? null;

/** The key a photo is known by everywhere: its media id (core/tree-shape.mjs; same rule as the site). */
export const mediaKey = (m) => mediaId(m);

/** tree: () => { hash, json } (core/materialize.mjs treeJson); vfs: the data folder. */
export function createCatalog({ tree, vfs }) {
  let version = null, T = null, photos = null, exifCache = new Map();

  function load() {
    const t = tree();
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
        const key = mediaKey(m);
        if (!byKey.has(key)) byKey.set(key, { key, m, owners: new Set() });
        byKey.get(key).owners.add(p.id);
      }
    }
    // photo albums (tree.albums): photos nobody is tagged in are only there
    for (const set of Object.values(T.albums || {})) {
      for (const al of arr(set?.albums)) {
        for (const m of arr(al.photos)) {
          const key = mediaKey(m);
          if (m.local && key && !byKey.has(key)) byKey.set(key, { key, m, owners: new Set() });
        }
      }
    }
    photos = [...byKey.values()].map(({ key, m, owners }) => ({
      key,
      local: m.local,
      thumb: m.thumb || null,
      bytes: () => vfs.read(m.local),
      title: m.title || m.caption || null,
      album: m.album || null,
      uploadedBy: m.uploadedBy || null,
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
    return photos;
  }

  const get = (key) => list().find((p) => p.key === key) || null;

  function exifOf(photo) {
    if (!exifCache.has(photo.key)) exifCache.set(photo.key, exif(photo.bytes()));
    return exifCache.get(photo.key);
  }

  return { list, get, life, familiesAsParent, exifOf, people, families, merged, systemLabel, version: () => { load(); return version; } };
}
