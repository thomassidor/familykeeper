// Enrichment files (enrichment/<name>.json): details about people and photos already in the tree,
// from a site the GEDCOM export leaves out (photo dates and captions, who is tagged, albums, the
// "about" text, links). Written by hand or by an adapter. Format (docs/formats.md):
//
// {
//   "format": "familykeeper-enrichment", "version": 1,
//   "system": "example-site", "label": "Example Site",
//   "people": { "<tree person id>": { "about": "…", "links": [{ "url": "…", "label": "…" }], "notes": ["…"] } },
//   "media": [{
//     "match": "<media id, file URL or path in the GEDCOM, or data-folder path>",
//     "owner": "<person id>",            // optional: when nothing matches, add the photo to this person
//     "file": "media/…",                 // optional: the file in the data folder
//     "title", "caption", "location", "event", "attribution", "album", "uploadedBy",
//     (a photo goes on the page of everyone tagged in it; "album" puts it in that album)
//     "date": "1931-05-02" | "1931" | "ca. 1930",   "dateKind": "taken" (default) | "scan" | "upload",
//     "uploaded": "2014-03-01",
//     "tagged": ["<person id>", …]
//   }]
// }

import { z } from 'zod';
import { mediaId } from '../core/tree-shape.mjs';

const str = z.string().optional();
export const enrichmentSchema = z.looseObject({
  format: z.literal('familykeeper-enrichment'),
  version: z.literal(1),
  system: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and dashes'),
  label: z.string().min(1),
  people: z.record(z.string(), z.looseObject({ about: str, notes: z.array(z.string()).optional(), links: z.array(z.looseObject({ url: z.string().url(), label: str })).optional() })).optional(),
  media: z.array(z.looseObject({
    match: z.string().min(1), owner: str, file: str, title: str, caption: str, location: str, event: str, attribution: str,
    album: str, uploadedBy: str, date: str, dateKind: z.enum(['taken', 'scan', 'upload']).optional(), uploaded: str,
    tagged: z.array(z.string()).optional(),
  })).optional(),
});

/** "1931-05-02", "1931", "ca. 1930" → { raw, year?, iso? } */
export function looseDate(s) {
  if (!s) return null;
  const raw = String(s).trim();
  const m = raw.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (m) return { raw, year: Number(m[1]), iso: raw };
  const y = raw.match(/\b(1[5-9]\d\d|20\d\d)\b/);
  return y ? { raw, year: Number(y[1]), iso: y[1] } : { raw };
}

export function applyEnrichment(tree, data, { name = data.system, vfs = null } = {}) {
  const warnings = [];
  const label = data.label;
  (tree.meta.systems ||= {})[data.system] = { label };
  if (tree.albums) delete tree.albums[data.system];   // rebuilt below (applying the file again is safe)
  let people = 0, media = 0, added = 0;
  for (const [id, e] of Object.entries(data.people || {})) {
    const p = tree.people[id];
    if (!p) { warnings.push(`${name}: person ${id} is not in the tree`); continue; }
    if (e.about && !p.about) p.about = e.about;
    if (e.notes?.length) p.notes = [...(p.notes || []), ...e.notes];
    for (const l of e.links || []) {
      p.links ||= [];
      if (!p.links.some((x) => x.url === l.url)) p.links.push({ system: data.system, label: l.label || label, url: l.url });
    }
    people++;
  }
  // every media item, findable by id, file URL/path and data-folder path
  const index = new Map();
  for (const owner of [...Object.values(tree.people), ...Object.values(tree.families)]) {
    for (const m of owner.media || []) for (const k of [mediaId(m), m.url, m.local].filter(Boolean)) (index.get(k) || index.set(k, []).get(k)).push(m);
  }
  for (const e of data.media || []) {
    let items = index.get(e.match) || [];
    if (!items.length && e.owner) {
      const p = tree.people[e.owner];
      if (!p) { warnings.push(`${name}: owner ${e.owner} is not in the tree`); continue; }
      const file = e.file || e.match;
      if (vfs && !vfs.exists(file)) warnings.push(`${name}: ${file} is not in the data folder`);
      const m = { kind: 'photo', url: null, local: file, origin: data.system };
      p.media = [...(p.media || []), m];
      items = [m];
      index.set(e.match, items);
      added++;
    }
    if (!items.length) { warnings.push(`${name}: no photo matches ${e.match}`); continue; }
    for (const m of items) {
      for (const k of ['title', 'caption', 'location', 'event', 'attribution', 'album', 'uploadedBy']) if (e[k]) m[k] = e[k];
      if (e.file && !m.local) m.local = e.file;
      if (e.date) {
        const d = looseDate(e.date);
        if ((e.dateKind || 'taken') === 'taken') m.taken = { ...d, origin: data.system };
        else m.sourceDate = { ...d, kind: e.dateKind, origin: data.system };
      }
      if (e.uploaded) m.uploaded = looseDate(e.uploaded);
      if (e.tagged) {
        m.tagged = [...new Set([...(m.tagged || []), ...e.tagged.filter((t) => tree.people[t])])];
        const outside = e.tagged.filter((t) => !tree.people[t]).length;
        if (outside) m.taggedOutsideTree = (m.taggedOutsideTree || 0) + outside;
      }
      m.origin ||= data.system;
      media++;
    }
    // the photo also on the page of everyone tagged in it, and in its album
    const first = items[0];
    for (const pid of first.tagged || []) {
      const p = tree.people[pid];
      if (!(p.media || []).some((x) => items.includes(x) || (x.local && x.local === first.local) || mediaId(x) === mediaId(first))) {
        const copy = { ...first };
        p.media = [...(p.media || []), copy];
        items.push(copy);
      }
    }
    if (e.album) {
      const set = ((tree.albums ||= {})[data.system] ||= { title: label, url: data.url || null, attribution: data.attribution || null, albums: [] });
      let a = set.albums.find((x) => x.title === e.album);
      if (!a) set.albums.push(a = { id: e.album.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-'), title: e.album, url: null, photos: [] });
      if (!a.photos.some((x) => mediaId(x) === mediaId(first))) a.photos.push({ ...first });
    }
  }
  return { people, media, added, warnings };
}
