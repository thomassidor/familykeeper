// Builds the tree document from the data folder (disk or database, see core/vfs.mjs).
//
// The steps, in this order (each one is skipped when its input is missing):
//   1. GEDCOM            importers/gedcom              people, families, media links (sources/*.ged)
//   2. media files       importers/gedcom/media-files  media[].local for files in the data folder
//   3. adapters          core/adapters.mjs             one family's own sources (private code), in their order
//   4. enrichment        importers/enrichment          photo details, tags, links (enrichment/*.json)
//   5. external trees    importers/external-tree       another family tree joined on (external/*.json)
//   6. research          core/research/merge           additions, corrections, findings, life facts, photo dates
//   7. tree shape        core/tree-shape               media ids, origins, links, source names
//
// Between steps the tree goes through JSON, as it did when each step was a script writing tree.json,
// so the result is byte-for-byte what the scripts produced. Files a step generates are written to an
// in-memory overlay, never to the folder itself.

import path from 'node:path';
import { overlayVfs } from './vfs.mjs';
import { gedcomToTree } from '../importers/gedcom/gedcom.mjs';
import { linkMediaFiles } from '../importers/gedcom/media-files.mjs';
import { applyEnrichment } from '../importers/enrichment.mjs';
import { applyExternalTree } from '../importers/external-tree.mjs';
import { mergeResearch } from './research/merge.mjs';
import { adaptersFor } from './adapters.mjs';
import { finishTree } from './tree-shape.mjs';
import { attachPhotographs } from './research/photographs.mjs';
import { cutoffFor } from './research/policy.mjs';

/** Bump when a change to the pipeline code should rebuild every cached tree. */
export const PIPELINE_VERSION = 2;

export const roundTrip = (x) => JSON.parse(JSON.stringify(x));

/**
 * @param vfs the data folder
 * @param opts.gedcom   path of the GEDCOM file inside the folder (default: the first .ged in sources/),
 *                      or { name, text } for a GEDCOM kept elsewhere
 * @param opts.now      the current time (living heuristics, merge timestamps)
 * @param opts.settings the pipeline.* and tree.* settings (adapters read their own options here)
 * @param opts.adapters adapter names this data needs (setting pipeline.adapters); default: the ones whose input is there
 * @returns {{ tree, log: string[], warnings: string[], generated: Map<string, Buffer> }}
 */
export function buildTree(vfs, { gedcom, now = new Date(), settings = {}, adapters: required = null } = {}) {
  const ov = overlayVfs(vfs);
  const log = [], warnings = [];
  const options = { ...settings };
  let ged = gedcom;
  if (!ged || typeof ged === 'string') {
    const rel = ged || vfs.list('sources').filter((f) => /\.ged$/i.test(f)).map((f) => `sources/${f}`)[0];
    if (!rel || !vfs.exists(rel)) throw new Error('No GEDCOM file in the data folder (sources/*.ged).');
    ged = { name: path.posix.basename(rel), bytes: vfs.read(rel) };
  }

  let tree = gedcomToTree(ged.bytes ?? ged.text, { source: ged.name, now, dialect: options['pipeline.gedcomDialect'] || undefined });
  log.push(`GEDCOM ${ged.name}: ${tree.meta.counts.people} people, ${tree.meta.counts.families} families`);
  tree = roundTrip(tree);

  const files = linkMediaFiles(tree, vfs);
  log.push(`photo files: ${files.linked} linked, ${files.missing.length} missing`);
  tree = roundTrip(tree);

  const systems = {};
  for (const a of adaptersFor(vfs, required)) {
    a.run(tree, { vfs: ov, ov, now, log, warnings, options });
    if (a.system) systems[a.system.name || a.name] = { label: a.system.label };
    tree = roundTrip(tree);
  }

  for (const f of vfs.list('enrichment').filter((x) => x.endsWith('.json')).sort()) {
    const r = applyEnrichment(tree, vfs.json(`enrichment/${f}`), { name: f, vfs });
    log.push(`enrichment ${f}: ${r.people} people, ${r.media} photos (${r.added} added)`);
    warnings.push(...r.warnings);
    tree = roundTrip(tree);
  }

  for (const f of vfs.list('external').filter((x) => x.endsWith('.json')).sort()) {
    const r = applyExternalTree(tree, vfs.json(`external/${f}`), { name: f, vfs });
    log.push(`external tree ${f}: ${r.added} people added, ${r.matched} matched, ${r.families} families, ${r.photos} photos`);
    warnings.push(...r.warnings);
    tree = roundTrip(tree);
  }

  const r = mergeResearch(tree, { vfs: ov, livingCutoff: cutoffFor(options['privacy.assumeDeceasedAfterYears'], now) });
  log.push(...r.summary);
  warnings.push(...r.warnings);
  attachPhotographs(tree);
  finishTree(tree, { root: options['tree.rootPerson'] || null, systems });
  return { tree: roundTrip(tree), log, warnings, generated: ov.written };
}
