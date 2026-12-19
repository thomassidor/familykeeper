// External trees (external/<name>.json): another family tree, such as a relative's website, joined
// to this one. People already in the tree are matched by hand ("sameAs"); the rest are added with
// ids "<system>:<id>". Photos go on every tagged person and into an album set. Format (docs/formats.md):
//
// {
//   "format": "familykeeper-external-tree", "version": 1,
//   "system": "smith-site", "label": "The Smith family site", "url": "https://…", "attribution": "Jane Smith",
//   "people": [{ "id": "P1", "sameAs": "<tree person id>" }                     // a match: adds a link
//            | { "id": "P2", "name": "Anna Smith" | { "given", "surname" }, "sex": "F",
//                "birth": { "date": "1850", "place": "…" }, "death": {…}, "events": [{ "type", "date", "place", "value" }],
//                "notes": ["…"], "url": "https://…" }],
//   "families": [{ "id": "F1", "husband": "P2" | "<tree id>", "wife": …, "children": […], "marriage": { "date", "place" } }],
//   "albums": [{ "id": "a1", "title": "…", "url": "…" }],
//   "media": [{ "id": "M1", "file": "media/…", "title", "caption", "date": "1931" | "ca. 1930", "album": "a1",
//               "tagged": ["P1", "P2", "<tree id>"], "url": "…" }]
// }
// Re-applying is safe: what an earlier run added is taken out first.

import { z } from 'zod';
import { parseDate } from './gedcom/gedcom.mjs';
import { looseDate } from './enrichment.mjs';

const str = z.string().optional();
const ev = z.looseObject({ date: str, place: str, type: str, value: str }).optional();
export const externalTreeSchema = z.looseObject({
  format: z.literal('familykeeper-external-tree'),
  version: z.literal(1),
  system: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and dashes'),
  label: z.string().min(1),
  url: str, attribution: str,
  people: z.array(z.looseObject({
    id: z.string().min(1), sameAs: str, name: z.union([z.string(), z.looseObject({ given: str, surname: str })]).optional(),
    sex: z.enum(['M', 'F', 'U', 'X']).optional(), birth: ev, death: ev, events: z.array(ev).optional(), notes: z.array(z.string()).optional(), url: str,
  })),
  families: z.array(z.looseObject({ id: z.string().min(1), husband: z.string().nullable().optional(), wife: z.string().nullable().optional(), children: z.array(z.string()).optional(), marriage: ev })).optional(),
  albums: z.array(z.looseObject({ id: z.string().min(1), title: z.string(), url: str })).optional(),
  media: z.array(z.looseObject({ id: z.string().min(1), file: z.string().min(1), title: str, caption: str, date: str, album: str, tagged: z.array(z.string()).optional(), url: str })).optional(),
});

const dateOf = (s) => (s ? parseDate(s) : null);
function event(type, e) {
  if (!e) return null;
  const out = { type: e.type || type };
  if (e.value) out.value = e.value;
  const d = dateOf(e.date); if (d) out.date = d;
  if (e.place) { out.place = e.place; out.placeLabel = e.place; }
  return out;
}

export function applyExternalTree(tree, data, { name = data.system, vfs = null } = {}) {
  const S = data.system;
  const prefix = `${S}:`;
  const warnings = [];
  const arr = (x) => (Array.isArray(x) ? x : []);
  (tree.meta.systems ||= {})[S] = { label: data.label, url: data.url || null, attribution: data.attribution || null };

  // take out an earlier run
  for (const id of Object.keys(tree.people)) if (id.startsWith(prefix)) delete tree.people[id];
  for (const id of Object.keys(tree.families)) if (id.startsWith(prefix)) delete tree.families[id];
  for (const p of Object.values(tree.people)) {
    p.childOf = arr(p.childOf).filter((f) => !f.startsWith(prefix));
    p.spouseIn = arr(p.spouseIn).filter((f) => !f.startsWith(prefix));
    p.media = arr(p.media).filter((m) => m.origin !== S);
    if (p.links) p.links = p.links.filter((l) => l.system !== S);
  }
  for (const f of Object.values(tree.families)) if (f.addedBy?.[S]) { f.children = f.children.filter((c) => !f.addedBy[S].includes(c)); delete f.addedBy[S]; }
  if (tree.albums) delete tree.albums[S];

  const idOf = {};
  for (const x of data.people) idOf[x.id] = x.sameAs && tree.people[x.sameAs] ? x.sameAs : `${prefix}${x.id}`;
  const ref = (id) => (id == null ? null : idOf[id] || (tree.people[id] ? id : null));
  let added = 0, matched = 0;
  for (const x of data.people) {
    if (x.sameAs) {
      const p = tree.people[x.sameAs];
      if (!p) { warnings.push(`${name}: ${x.id} sameAs ${x.sameAs}, who is not in the tree`); }
      else {
        matched++;
        if (x.url) (p.links ||= []).push({ system: S, label: data.label, url: x.url });
        continue;
      }
    }
    const n = typeof x.name === 'string' ? { full: x.name } : { given: x.name?.given, surname: x.name?.surname };
    if (typeof x.name === 'string') { const parts = x.name.trim().split(/\s+/); n.surname = parts.length > 1 ? parts.pop() : null; n.given = parts.join(' ') || null; }
    n.full ||= [n.given, n.surname].filter(Boolean).join(' ') || '(unknown)';
    const birth = event('birth', x.birth), death = event('death', x.death);
    const id = `${prefix}${x.id}`;
    tree.people[id] = {
      id, source: S, name: Object.fromEntries(Object.entries(n).filter(([, v]) => v)), otherNames: [], sex: x.sex || 'U',
      birth, death, isDeceased: Boolean(death), probablyLiving: false,
      events: [birth, death, ...arr(x.events).map((e) => event('event', e))].filter(Boolean),
      about: null, attributes: {}, notes: arr(x.notes), contact: { emails: [], phones: [], addresses: [] },
      media: [], sources: [{ title: data.label, url: x.url || data.url || null, text: [], page: null, date: null }],
      childOf: [], spouseIn: [], changed: null,
      links: x.url ? [{ system: S, label: data.label, url: x.url }] : [],
    };
    added++;
  }

  let families = 0;
  for (const f of data.families || []) {
    const h = ref(f.husband), w = ref(f.wife);
    const children = arr(f.children).map(ref).filter(Boolean);
    // both parents already in the tree as a couple: add the new children to that family
    const existing = h && w && Object.values(tree.families).find((x) => x.husband === h && x.wife === w);
    if (existing) {
      const extra = children.filter((c) => !existing.children.includes(c));
      existing.children.push(...extra);
      (existing.addedBy ||= {})[S] = extra;
      for (const c of extra) if (!tree.people[c].childOf.includes(existing.id)) tree.people[c].childOf.push(existing.id);
      continue;
    }
    const id = `${prefix}${f.id}`;
    const marriage = event('marriage', f.marriage);
    tree.families[id] = { id, source: S, husband: h, wife: w, children, events: marriage ? [marriage] : [], media: [] };
    for (const pid of [h, w].filter(Boolean)) tree.people[pid].spouseIn.push(id);
    for (const c of children) tree.people[c].childOf.push(id);
    families++;
  }

  // photos: on every tagged person, and all of them in the album set
  const albums = Object.fromEntries(arr(data.albums).map((a) => [a.id, { id: a.id, title: a.title, url: a.url || null, photos: [] }]));
  let photos = 0;
  for (const m of data.media || []) {
    if (vfs && !vfs.exists(m.file)) warnings.push(`${name}: ${m.file} is not in the data folder`);
    const d = m.date ? looseDate(m.date) : null;
    const item = Object.fromEntries(Object.entries({
      kind: 'photo', format: (m.file.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || null, local: m.file, origin: S,
      title: m.title || null, caption: m.caption || null, taken: d ? { ...d, origin: S } : null,
      album: m.album ? albums[m.album]?.title || m.album : null, attribution: data.attribution || null, sourceUrl: m.url || null,
      tagged: arr(m.tagged).map(ref).filter(Boolean),
    }).filter(([, v]) => v != null));
    for (const pid of item.tagged) tree.people[pid].media.push({ ...item });
    const a = albums[m.album] || (albums[''] ||= { id: 'other', title: 'Other photos', url: null, photos: [] });
    a.photos.push(item);
    photos++;
  }
  if (photos) (tree.albums ||= {})[S] = { title: data.label, url: data.url || null, attribution: data.attribution || null, albums: Object.values(albums).filter((a) => a.photos.length) };
  return { added, matched, families, photos, warnings };
}
