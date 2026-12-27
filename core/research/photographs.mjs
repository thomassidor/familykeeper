// The photographs among the pictures the research keeps. Most of those are scans of records; a photograph of people, a
// place or a thing belongs among the family's photos too, with the way back to the finding it came with.
//
//   isPhotograph(image, finding)     what the family said, else what the researcher said, else what is written about it
//   attachPhotographs(tree)          tree.albums.research: every one of them once, for the site and the photo catalogue
//   photographChanges(vfs, local, yes)      the family's word, it belongs there or it does not, as changes to the research files
//                                    (local: a picture or a list of them)
//   WORTH_SHOWING                    which pictures are worth looking for: said to the researchers and the planner
//
// Nothing of it is stored with the tree: it is put together from the research files on every build.

import { shortTitle } from '../text.mjs';

export const RESEARCH_SET = 'research';
const arr = (x) => (Array.isArray(x) ? x : []);

export const WORTH_SHOWING = "A picture that is no record (a photograph, painting, drawing or postcard) has to show somebody of the family, or what was theirs in their own time: their house, farm, street, workplace, school or ship, or an event they took part in. A general view of the region, the period, or how people lived then is not worth a search, a finding or a picture, however fine it is.";

const PHOTO = /\b(?:photo(?:graph)?s?|pictures?|portraits?|snapshots?|postcards?)\b/i;
// "a photo of the register page" is a record all the same
const OF_RECORD = /\b(?:photo(?:graph)?s?|pictures?) of (?:the |a |an |his |her |their )?(?:[\p{L}\d'-]+ ){0,3}(?:page|entry|register|record|certificate|letter|form|card|census|list|map|scan|document|index|protocol|book|passport|text|report|article)s?\b/iu;
const TEXT = /\b(?:page|entry|register|record|certificate|letter|form|census|list|map|scan|document|index|protocol|text|report|article|notice|obituary)s?\b/i;

export function isPhotograph(im, f = null) {
  if (typeof im?.photograph === 'boolean') return im.photograph;
  if (im?.kind) return PHOTO.test(im.kind);
  const name = String(im?.file || '').split('/').pop().replace(/\.[a-z]+$/i, '').replace(/[-_]+/g, ' ');
  const says = `${im?.caption || ''} ${im?.description || ''}`.trim();
  if (OF_RECORD.test(says)) return false;
  if (PHOTO.test(says) || PHOTO.test(name)) return true;
  // the finding is about a photograph, and this picture is not said to be anything else
  return PHOTO.test(f?.title || '') && !OF_RECORD.test(f.title) && !TEXT.test(`${says} ${name}`);
}

const web = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const yearOf = (s) => Number(/^\d{4}/.exec(String(s || ''))?.[0]) || null;

export function attachPhotographs(tree) {
  if (tree.albums) delete tree.albums[RESEARCH_SET];
  const photos = new Map();
  for (const p of Object.values(tree.people || {})) {
    for (const f of arr(p.research?.findings)) {
      if (f.rejected) continue;
      for (const im of arr(f.images)) {
        if (!im.photograph || !im.local || photos.has(im.local)) continue;
        const iso = String(im.date || f.date?.iso || ''), year = yearOf(iso) || f.date?.year || null;
        photos.set(im.local, { kind: 'photo', local: im.local, origin: RESEARCH_SET, caption: shortTitle(im.caption || im.description || f.title, 160),
          ...(year ? { taken: { raw: iso || f.date?.raw || String(year), year, ...(iso ? { iso } : {}) } } : {}),
          ...(f.place ? { location: f.place } : {}),
          ...(web(im.sourceUrl || im.source) ? { sourceUrl: web(im.sourceUrl || im.source) } : {}),
          found: { finding: f.id, person: p.id } });
      }
    }
  }
  if (photos.size) tree.albums = { ...(tree.albums || {}), [RESEARCH_SET]: { albums: [{ id: 'found', photos: [...photos.values()] }] } };
  return photos.size;
}

/** Everywhere the picture is used: another finding may show the same one. For applyChanges (core/imports.mjs). */
export function photographChanges(vfs, local, yes) {
  const files = new Set([local].flat().map((x) => String(x || '').replace(/^research\//, ''))), changes = [];
  for (const name of vfs.list('research').filter((x) => x.endsWith('.json') && !['log.json', 'plan.json'].includes(x))) {
    let doc;
    try { doc = vfs.json(`research/${name}`); } catch { continue; }
    let hit = false;
    for (const pr of Object.values(doc?.people || {})) for (const f of arr(pr?.findings)) for (const im of arr(f.images)) {
      if (!files.has(String(im?.file || '').replace(/^\.?\/?(data\/)?(research\/)?/, ''))) continue;
      hit = true; im.photograph = Boolean(yes);
    }
    if (hit) changes.push({ path: `research/${name}`, bytes: JSON.stringify(doc, null, 2) });
  }
  return changes;
}
