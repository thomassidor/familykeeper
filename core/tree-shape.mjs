// The last pipeline step: source-neutral fields every reader of the tree can rely on, whatever the
// data came from.
//
//   media[].id        a stable id for photo tags, dates and AI runs. For data imported before ids
//                     existed it is the old key (the Geni media id, the Geni photo id, or the file's
//                     path), so everything stored against those keys still attaches.
//   media[].origin    the system the photo and its details came from ('geni', 'gedcom', an adapter's
//                     or an enrichment file's system name)
//   person.links[]    { system, label, url }: the person's pages elsewhere
//   meta.systems      { <system>: { label } } names for the UI ("Shared on <label> by …")
//   meta.primarySystem  the system of the GEDCOM import
//   meta.root         the person the tree starts from: setting tree.rootPerson, else the import's choice

import crypto from 'node:crypto';

export const mediaId = (m) => m?.id || m?.geniMediaId || m?.geniPhotoId || m?.local
  || (m?.url ? `u-${crypto.createHash('sha256').update(m.url).digest('hex').slice(0, 16)}` : null);

/** The system of the GEDCOM import: its dialect ('geni'), or 'gedcom' for the generic rules. */
export const primarySystemOf = (tree) => (!tree.meta?.dialect ? 'geni' : tree.meta.dialect === 'generic' ? 'gedcom' : tree.meta.dialect);

export function finishTree(tree, { root = null, systems = {} } = {}) {
  const primary = primarySystemOf(tree);
  tree.meta.primarySystem = primary;
  tree.meta.systems = {
    [primary]: { label: primary === 'gedcom' ? (tree.meta.sourceName || tree.meta.sourceSystem || 'GEDCOM') : primary === 'geni' ? 'Geni' : primary },
    ...systems,
    ...(tree.meta.systems || {}),
  };
  const finish = (m) => {
    if (!m || typeof m !== 'object') return;
    const id = mediaId(m);
    if (id) m.id = id;
    m.origin ||= m.source && tree.meta.systems[m.source] ? m.source : primary;
  };
  for (const x of [...Object.values(tree.people), ...Object.values(tree.families)]) (x.media || []).forEach(finish);
  for (const set of Object.values(tree.albums || {})) for (const a of set?.albums || []) (a.photos || []).forEach(finish);
  for (const p of Object.values(tree.people)) p.links ||= [];
  if (root && tree.people[root]) tree.meta.root = root;
  return tree;
}

/**
 * The tree as it was before the neutral fields (for comparing with a tree saved then).
 * Removes what finishTree, the dialect hooks and the adapters' neutral additions put in. Nothing here
 * calls it: the scripts of a private copy do.
 */
export function legacyView(tree) {
  const t = JSON.parse(JSON.stringify(tree));
  delete t.meta.systems; delete t.meta.primarySystem; delete t.meta.textFixes;
  const strip = (m) => { if (m && typeof m === 'object') { delete m.id; delete m.origin; } };
  for (const x of [...Object.values(t.people), ...Object.values(t.families)]) (x.media || []).forEach(strip);
  for (const set of Object.values(t.albums || {})) for (const a of set?.albums || []) (a.photos || []).forEach(strip);
  for (const p of Object.values(t.people)) {
    delete p.links;
    if (p.source === 'research' && !('geniUrl' in p)) p.geniUrl = null;
  }
  return t;
}
