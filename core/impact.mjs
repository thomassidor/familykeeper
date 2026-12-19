// What a change to the data folder does to the tree: shown before (preview) and after every
// import, upload and research import, so nothing changes the family tree unseen.

import { overlayVfs, dbVfs } from './vfs.mjs';
import { buildTree } from './pipeline.mjs';
import { pipelineOptions, treeJson, treeStatus, materialize } from './materialize.mjs';

function summarize(tree, warnings) {
  const people = new Map(Object.values(tree.people).map((p) => [p.id, p]));
  let findings = 0;
  for (const p of people.values()) findings += p.research?.findings?.length || 0;
  return { tree, people, families: new Set(Object.keys(tree.families)), findings, warnings: warnings || [] };
}

/** Compare two trees. Returns plain data for the command line and the admin page. */
export function compareTrees(before, after) {
  const name = (p) => p?.name?.full || p?.id;
  const added = [...after.people.keys()].filter((id) => !before.people.has(id));
  const removed = [...before.people.keys()].filter((id) => !after.people.has(id));
  let changed = 0;
  const changedPeople = [];
  for (const [id, p] of after.people) {
    const q = before.people.get(id);
    if (q && JSON.stringify(q) !== JSON.stringify(p)) { changed++; if (changedPeople.length < 25) changedPeople.push({ id, name: name(p) }); }
  }
  const wb = new Set(before.warnings), wa = new Set(after.warnings);
  return {
    people: { before: before.people.size, after: after.people.size },
    families: { before: before.families.size, after: after.families.size },
    findings: { before: before.findings, after: after.findings },
    peopleAdded: added.slice(0, 50).map((id) => ({ id, name: name(after.people.get(id)) })),
    peopleRemoved: removed.slice(0, 50).map((id) => ({ id, name: name(before.people.get(id)) })),
    addedCount: added.length,
    removedCount: removed.length,
    changedCount: changed,
    changedPeople,
    warningsAdded: [...wa].filter((w) => !wb.has(w)),
    warningsGone: [...wb].filter((w) => !wa.has(w)),
    // meta holds build times; everything else must be equal for "unchanged"
    unchanged: !added.length && !removed.length && !changed && JSON.stringify({ ...before.tree, meta: null }) === JSON.stringify({ ...after.tree, meta: null }),
  };
}

const EMPTY = { meta: {}, people: {}, families: {} };
function current(db) {
  // a new database has no GEDCOM yet: everything a change brings is new
  if (!dbVfs(db).list('sources').some((f) => /\.ged$/i.test(f))) return summarize(EMPTY, []);
  const tree = JSON.parse(treeJson(db).json);
  return summarize(tree, treeStatus(db)?.warnings);
}

/**
 * The tree as it would be after applying `change(overlay)` to the data folder, without storing
 * anything. Returns { report, tree, warnings, vfs } where vfs is the overlay (for validation).
 */
export function preview(db, change, opts = {}) {
  const before = current(db);
  const ov = overlayVfs(dbVfs(db));
  change(ov);
  const r = buildTree(ov, { ...pipelineOptions(db), ...opts });
  return { report: withOrphans(db, compareTrees(before, summarize(r.tree, r.warnings)), r.tree, before.tree), tree: r.tree, warnings: r.warnings, vfs: ov };
}

/** Photo tags (browser edits, AI suggestions) whose person is not in the tree. */
function orphanTags(db, tree) {
  const out = [];
  for (const t of db.allTags()) if (t.person_id && !tree.people[t.person_id] && t.status !== 'rejected') out.push({ id: t.id, person: t.person_id, photo: t.media_key, status: t.status });
  return out;
}
function withOrphans(db, report, tree, beforeTree) {
  const before = new Set(orphanTags(db, beforeTree).map((t) => t.id));
  const now = orphanTags(db, tree);
  report.tagsDetached = now.filter((t) => !before.has(t.id));
  return report;
}

/** Run `fn` (which writes to the database) and report what it did to the tree. */
export function withImpact(db, fn) {
  const before = current(db);
  const result = db.transaction(fn);
  const after = materialize(db);
  return { result, report: withOrphans(db, compareTrees(before, summarize(after.tree, after.warnings)), after.tree, before.tree) };
}

/** A few lines for the command line. */
export function formatReport(r) {
  if (r.unchanged) return 'The tree is unchanged.';
  const d = (x) => (x.after === x.before ? `${x.after}` : `${x.before} -> ${x.after}`);
  const out = [`people ${d(r.people)}, families ${d(r.families)}, research findings ${d(r.findings)}; ${r.changedCount} people changed`];
  if (r.addedCount) out.push(`added: ${r.peopleAdded.map((p) => `${p.name} (${p.id})`).join(', ')}${r.addedCount > r.peopleAdded.length ? ', …' : ''}`);
  if (r.removedCount) out.push(`REMOVED: ${r.peopleRemoved.map((p) => `${p.name} (${p.id})`).join(', ')}${r.removedCount > r.peopleRemoved.length ? ', …' : ''}`);
  if (r.tagsDetached?.length) out.push(`${r.tagsDetached.length} photo tag(s) point to people no longer in the tree (kept; they attach again if the person comes back): ${[...new Set(r.tagsDetached.map((t) => t.person))].join(', ')}`);
  if (r.warningsAdded.length) out.push(`new warnings:\n  ${r.warningsAdded.join('\n  ')}`);
  if (r.warningsGone.length) out.push(`warnings that went away:\n  ${r.warningsGone.join('\n  ')}`);
  return out.join('\n');
}
