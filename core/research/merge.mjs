// Merge research results (research/*.json in the data folder, format in core/research/brief.md)
// into the tree. Safe to re-run: research data is replaced, not appended.
//
// mergeResearch(tree, { vfs }) -> { summary, warnings }
//
// Adds:
//   people[id].research = { narrative, findings[], groups[] }
//   tree.research = { groups: {id: {summary, researchedAt, openQuestions, searchedWithoutResult}},
//                     context[], places[] }
// Findings are never merged into the GEDCOM-derived fields; the site shows them
// separately with their confidence and sources.
// Also applies additions.json and corrections.json, builds occupations and residences, and
// attaches the photo-dating estimates (photo-dating/results-*.json).
//
// Two parts: the fixes to the imported data (additions, corrections), which change the people and
// families themselves, and attachResearch, which only adds what is worked out from the research
// files. A tree kept in the database (core/tree-store.mjs) has the fixes stored and runs only
// attachResearch on every build.

import { isPhotograph, RESEARCH_SET } from './photographs.mjs';
import path from 'node:path';
import { mediaId, primarySystemOf } from '../tree-shape.mjs';

const systemLabelOf = (tree) => (primarySystemOf(tree) === 'geni' ? 'Geni' : tree.meta?.sourceName || tree.meta?.sourceSystem || 'GEDCOM');
import { loadCorrections, applyCorrections, correctionRules } from './corrections.mjs';
import { buildLifeFacts } from './life-facts.mjs';
import { loadAdditions, applyAdditions } from './additions.mjs';

export function mergeResearch(tree, { vfs, livingCutoff = 1926 } = {}) {
  clearResearch(tree);

  // people and families found only by the research (data/additions.json), before corrections and research
  const added = applyAdditions(tree, loadAdditions(vfs.json('additions.json')), { livingCutoff });

  // corrections to the imported data first, so research attaches to the corrected people (data/corrections.json)
  const { aliases, warnings: corrWarnings, resolved, noteRules } = applyCorrections(tree, loadCorrections(vfs.json('corrections.json')));

  const r = attachResearch(tree, { vfs, aliases, resolved, noteRules, cleared: true });
  r.warnings.unshift(...added.warnings, ...corrWarnings);
  const summary = [
    r.summary[0],
    `Added ${added.people} people and ${added.families} families found by the research (additions.json).`,
    `Applied ${tree.corrections.length} corrections to the ${systemLabelOf(tree)} data (corrections.json).`,
    r.summary[1],
  ];
  return { summary, warnings: r.warnings };
}

/** The fields attachResearch adds, removed (so it can run again on the same tree). */
export function clearResearch(tree) {
  for (const p of Object.values(tree.people)) {
    delete p.research; delete p.dataNotes; delete p.occupations; delete p.residences;
    for (const m of p.media || []) delete m.dateEstimate;
  }
  tree.research = { groups: {}, context: [], places: [], dataNotes: [] };
  if (tree.albums?.[RESEARCH_SET]) { delete tree.albums[RESEARCH_SET]; if (!Object.keys(tree.albums).length) delete tree.albums; }
}

/**
 * Attach what is worked out from the research files: findings, data notes, context and places, the
 * occupations and residences, and the photo-dating estimates. The people and families themselves
 * are not changed. aliases, resolved and noteRules come from the corrections (correctionRules for a
 * tree whose corrections are already applied). Returns { summary: [research line, life facts line], warnings }.
 */
export function attachResearch(tree, { vfs, aliases = null, resolved = null, noteRules = null, cleared = false } = {}) {
  // people merged on the site (core/merge-people.mjs) are found under the id they kept, as are the
  // duplicates merged by corrections.json
  const merged = tree.merged && typeof tree.merged === 'object' ? tree.merged : {};
  const DIR = 'research';
  if (!cleared) clearResearch(tree);
  if (!aliases) ({ aliases, resolved, noteRules } = correctionRules(loadCorrections(vfs.json('corrections.json'))));
  const alias = (id) => {
    for (let i = 0; i < 20; i++) { const next = merged[id] || aliases[id]; if (!next || next === id) break; id = next; }
    return id;
  };

  const CONF = new Set(['confirmed', 'probable', 'possible']);
  const warnings = [];
  let findings = 0, imageCount = 0;

  const files = vfs.list(DIR).filter((f) => f.endsWith('.json') && f !== 'log.json' && f !== 'plan.json').sort();
  for (const file of files) {
    let r;
    try { r = vfs.json(`${DIR}/${file}`); }
    catch (e) { warnings.push(`${file}: invalid JSON (${e.message})`); continue; }
    if (!r || typeof r.people !== 'object' || !r.group) { warnings.push(`${file}: not a research file (needs "group" and "people") — skipped`); continue; }
    const group = r.group;
    tree.research.groups[group] = {
      summary: r.summary || null,
      researchedAt: r.researchedAt || null,
      openQuestions: r.openQuestions || [],
      searchedWithoutResult: r.searchedWithoutResult || [],
      people: Object.keys(r.people || {}),
    };
    for (const [pid0, pr] of Object.entries(r.people || {})) {
      const pid = alias(pid0);
      const p = tree.people[pid];
      if (!p) { warnings.push(`${group}: unknown person id ${pid}`); continue; }
      const res = (p.research ||= { narrative: null, findings: [], groups: [] });
      if (pr.narrative) res.narrative = res.narrative ? `${res.narrative}\n\n${pr.narrative}` : pr.narrative;
      res.groups.push(group);
      for (const f of pr.findings || []) {
        if (!CONF.has(f.confidence)) warnings.push(`${group}/${f.id}: bad confidence "${f.confidence}"`);
        if (!Array.isArray(f.sources) || !f.sources.length) warnings.push(`${group}/${f.id}: no sources — skipped`);
        if (!Array.isArray(f.sources) || !f.sources.length) continue;
        if (f.relative?.inTreeId) f.relative.inTreeId = alias(f.relative.inTreeId);
        if (f.relative?.inTreeId && !tree.people[f.relative.inTreeId]) f.relative.inTreeId = null;
        // images saved by the agent: keep the ones whose file exists, as paths under data/
        const images = [];
        for (const im of Array.isArray(f.images) ? f.images : []) {
          const rel = String(im?.file || '').replace(/\\/g, '/').replace(/^\.?\/?(data\/)?(research\/)?/, '');
          const local = rel ? path.posix.normalize(`${DIR}/${rel}`) : '';
          if (!rel || !local.startsWith(`${DIR}/`) || !vfs.exists(local)) { warnings.push(`${group}/${f.id}: image not found: ${im?.file}`); continue; }
          // the whole page a crop was cut from, when it was kept
          const page = im.page ? path.posix.normalize(`${DIR}/${im.page}`) : null;
          images.push({ ...im, ...(isPhotograph(im, f) ? { photograph: true } : {}), local, ...(page?.startsWith(`${DIR}/`) && vfs.exists(page) ? { pageLocal: page } : {}) });
          imageCount++;
        }
        // what a page of text showed is long, and only wanted when the finding is opened (GET /api/review/finding/:id)
        const { noPicture: _, ...shown } = f;
        res.findings.push({ ...shown, sources: f.sources.map((s) => { if (!s?.excerpt) return s; const { excerpt: __, ...rest } = s; return rest; }), images, group, ...(resolved.has(f.id) ? { conflictResolved: resolved.get(f.id) } : {}) });
        findings++;
      }
    }
    for (const c of r.context || []) tree.research.context.push({ ...c, group });
    for (const pl of r.places || []) tree.research.places.push({ ...pl, group });
    // problems in the imported data itself: duplicates, conflicting parents
    for (const d of r.duplicatesInTree || r.dataNotes || []) {
      const wasMerged = (d.ids || []).some((id) => alias(id) !== id);
      const ids = [...new Set((d.ids || []).map(alias))].filter((id) => tree.people[id]);
      if (!ids.length || !d.note) { continue; }   // about people who are not in the tree
      const rule = noteRules.find((r) => ids.includes(r.person) && r.test.test(d.note));
      const entry = { ids, note: d.note, group, ...(d.resolved || wasMerged || rule ? { resolved: d.resolved || rule?.title || 'The duplicate records have been merged.' } : {}) };
      tree.research.dataNotes.push(entry);
      for (const id of ids) (tree.people[id].dataNotes ||= []).push(entry);
    }
  }

  // sort each person's findings chronologically (undated last)
  for (const p of Object.values(tree.people)) {
    p.research?.findings.sort((a, b) => (a.date?.iso || '9999').localeCompare(b.date?.iso || '9999'));
  }

  // people from data/additions.json: resolve the findings they rest on to { id, title, on, confidence }
  const findingIndex = new Map();
  for (const p of Object.values(tree.people)) for (const f of p.research?.findings || []) findingIndex.set(f.id, { id: f.id, title: f.title, on: p.id, confidence: f.confidence || null });
  for (const x of [...Object.values(tree.people), ...Object.values(tree.families)]) {
    if (x.source !== 'research' || !x.addedFrom) continue;
    x.addedFrom.findings = (x.addedFrom.findings || []).map((id) => (typeof id === 'string' ? id : id.id)).map((id) => {
      const hit = findingIndex.get(id);
      if (!hit) warnings.push(`additions: ${x.id} cites unknown finding ${id}`);
      return hit || { id, title: id, on: null, confidence: null };
    });
  }

  // structured occupations and residences (the import's events + findings' "facts"), see life-facts.mjs
  const life = buildLifeFacts(tree, { alias });

  // de-duplicate places by name
  const byName = new Map();
  for (const pl of tree.research.places) {
    const k = (pl.name || '').toLowerCase();
    const prev = byName.get(k);
    byName.set(k, prev ? { ...prev, ...pl, asWrittenInTree: [...new Set([...(prev.asWrittenInTree || []), ...(pl.asWrittenInTree || [])])] } : pl);
  }
  tree.research.places = [...byName.values()];

  // ---------- photo dates (photo-dating/results-*.json: { batch, photos: { <media id>: { year, from, to, confidence, basis, … } } }) ----------
  const DATING = 'photo-dating';
  const mediaByKey = new Map();
  for (const p of Object.values(tree.people)) for (const m of p.media || []) {
    delete m.dateEstimate;
    const key = mediaId(m);
    if (key) (mediaByKey.get(key) || mediaByKey.set(key, []).get(key)).push(m);
  }
  let dated = 0;
  const datingFiles = vfs.list(DATING).filter((f) => /^results-.*\.json$/.test(f)).sort();
  for (const file of datingFiles) {
    let r;
    try { r = vfs.json(`${DATING}/${file}`); } catch (e) { warnings.push(`photo-dating/${file}: invalid JSON (${e.message})`); continue; }
    for (const [key, est] of Object.entries(r.photos || {})) {
      const ms = mediaByKey.get(key);
      if (!ms) { warnings.push(`photo-dating/${file}: unknown photo ${key}`); continue; }
      if (!est || !(Number.isInteger(est.year) || est.year === null)) { warnings.push(`photo-dating/${file}/${key}: no year`); continue; }
      if (est.year && !CONF.has(est.confidence)) warnings.push(`photo-dating/${file}/${key}: bad confidence "${est.confidence}"`);
      for (const m of ms) m.dateEstimate = { ...est, batch: r.batch || file };
      if (est.year) dated++;
    }
  }

  const summary = [
    `Merged ${files.length} research files, ${dated} photo dates, ${findings} findings, ${imageCount} images, ${tree.research.context.length} context entries, ${tree.research.places.length} places, ${tree.research.dataNotes.length} data notes.`,
    `Occupations and residences: ${life.facts} facts from findings, on ${life.people} people${life.unlinked ? ` (${life.unlinked} about people who are not in the tree, or could be several)` : ''}.`,
  ];
  return { summary, warnings };
}
