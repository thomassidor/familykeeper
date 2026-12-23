// Checks for the files the pipeline reads, run before anything is stored: by `files put`, the
// import commands, `research import` and uploads on the admin page.
//
// validateFile(rel, bytes, { vfs }) -> { errors: [], warnings: [] }
//   errors stop the write; warnings are shown and the write goes ahead.
// `vfs` (optional) is the data folder as it will be after the change: used for checks across
// files, such as finding ids that must be unique over all research groups.

import { z } from 'zod';
import { adapterFileKind } from './adapters.mjs';
import { decodeGedcom } from '../importers/gedcom/gedcom.mjs';
import { enrichmentSchema } from '../importers/enrichment.mjs';
import { externalTreeSchema } from '../importers/external-tree.mjs';

const CONF = ['confirmed', 'probable', 'possible'];
const GROUP_ID = /^[a-z0-9][a-z0-9-]*$/;
const NOT_GROUPS = new Set(['plan.json', 'log.json']);

const source = z.looseObject({ title: z.string().optional(), url: z.string().optional(), citation: z.string().optional() });
const finding = z.looseObject({
  id: z.string().min(1),
  title: z.string().optional(),
  confidence: z.string().optional(),
  sources: z.array(source).optional(),
  images: z.array(z.looseObject({ file: z.string().min(1) })).optional(),
  facts: z.array(z.looseObject({ type: z.string() })).optional(),
});
const researchGroup = z.looseObject({
  group: z.string().regex(GROUP_ID, 'lower-case letters, digits and dashes'),
  researchedAt: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  people: z.record(z.string(), z.looseObject({ narrative: z.string().nullable().optional(), findings: z.array(finding).optional() })),
  context: z.array(z.union([z.looseObject({}), z.string()])).optional(),
  places: z.array(z.looseObject({ name: z.string().optional() })).optional(),
  openQuestions: z.array(z.any()).optional(),
  duplicatesInTree: z.array(z.looseObject({ ids: z.array(z.string()).optional(), note: z.string().optional() })).optional(),
  searchedWithoutResult: z.array(z.any()).optional(),
  pagesRead: z.array(z.looseObject({ source: z.string().optional(), book: z.string(), pages: z.string().optional(), names: z.array(z.any()).optional() })).optional(),
});
const CORRECTION_OPS = ['date', 'removeChild', 'merge', 'name', 'otherName', 'place'];
const corrections = z.looseObject({
  corrections: z.array(z.looseObject({
    id: z.string().min(1),
    title: z.string().optional(),
    ops: z.array(z.looseObject({ op: z.enum(CORRECTION_OPS) })).min(1),
    resolves: z.array(z.string()).optional(),
  })),
});
const additions = z.looseObject({
  people: z.array(z.looseObject({ id: z.string().min(1), name: z.looseObject({}) })).optional(),
  families: z.array(z.looseObject({ id: z.string().min(1) })).optional(),
});

const issues = (e) => e.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(top)'}: ${i.message}`);

/** Which kind of file a path is, or null for files without a check. */
export function kindOf(rel) {
  if (/^sources\/[^/]+\.ged$/i.test(rel)) return 'gedcom';
  if (rel === 'corrections.json') return 'corrections';
  if (rel === 'additions.json') return 'additions';
  if (/^enrichment\/[^/]+\.json$/.test(rel)) return 'enrichment';
  if (/^external\/[^/]+\.json$/.test(rel)) return 'external-tree';
  const a = adapterFileKind(rel);
  if (a) return a.kind;
  const m = /^research\/([^/]+\.json)$/.exec(rel);
  if (m) return NOT_GROUPS.has(m[1]) ? 'json' : 'research-group';
  if (/\.json$/i.test(rel)) return 'json';
  return null;
}

export function validateFile(rel, bytes, { vfs = null } = {}) {
  const errors = [], warnings = [];
  const kind = kindOf(rel);
  if (!kind) return { kind, errors, warnings };
  const text = kind === 'gedcom' ? decodeGedcom(Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes))) : Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);

  if (kind === 'gedcom') {
    if (!/^﻿?\s*0 HEAD/.test(text)) errors.push('not a GEDCOM file (it should start with "0 HEAD")');
    else if (!/\n0 @[^@]+@ INDI/.test(text)) errors.push('the GEDCOM file has no people');
    return { kind, errors, warnings };
  }

  let data;
  try { data = JSON.parse(text); } catch (e) { errors.push(`not valid JSON: ${e.message}`); return { kind, errors, warnings }; }
  const check = (schema) => { const r = schema.safeParse(data); if (!r.success) errors.push(...issues(r.error)); return r.success; };

  if (kind === 'corrections' && check(corrections)) {
    const ids = data.corrections.map((c) => c.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`correction id used twice: ${id}`);
  }
  if (kind === 'additions' && check(additions)) {
    for (const p of data.people || []) if (!/^R-/.test(p.id)) warnings.push(`added person ${p.id}: ids of people found by research start with "R-"`);
  }
  if (kind === 'enrichment') check(enrichmentSchema);
  if (kind === 'external-tree') check(externalTreeSchema);
  const a = adapterFileKind(rel);
  if (a?.check) errors.push(...a.check(data));
  if (kind === 'research-group' && check(researchGroup)) checkGroup(rel, data, { vfs, errors, warnings });
  return { kind, errors, warnings };
}

function checkGroup(rel, r, { vfs, errors, warnings }) {
  const file = rel.split('/').pop().replace(/\.json$/, '');
  if ((r.context || []).some((c) => typeof c === 'string')) warnings.push('context entries should be objects ({ title, text, appliesTo, sources }), not plain text');
  if (r.group !== file) errors.push(`"group" is "${r.group}" but the file is ${file}.json`);
  const ids = new Set();
  for (const [pid, pr] of Object.entries(r.people)) {
    for (const f of pr.findings || []) {
      if (ids.has(f.id)) errors.push(`finding id used twice: ${f.id}`);
      ids.add(f.id);
      if (!f.sources?.length) errors.push(`${f.id} (${pid}): no sources; every finding needs at least one`);
      else if (f.sources.some((s) => !s.url && !s.citation)) warnings.push(`${f.id}: a source has neither a URL nor a citation`);
      if (!CONF.includes(f.confidence)) warnings.push(`${f.id}: confidence "${f.confidence ?? ''}" is not ${CONF.join(' / ')}`);
      for (const im of f.images || []) {
        const local = imageLocal(im.file);
        if (!local) warnings.push(`${f.id}: image path ${im.file} is outside research/`);
        else if (vfs && !vfs.exists(local)) warnings.push(`${f.id}: image not found: ${im.file}`);
      }
    }
  }
  // finding ids must be unique over all groups: additions and corrections refer to them
  if (vfs) {
    for (const other of vfs.list('research').filter((f) => f.endsWith('.json') && !NOT_GROUPS.has(f) && f !== `${file}.json`)) {
      let o; try { o = vfs.json(`research/${other}`); } catch { continue; }
      for (const pr of Object.values(o?.people || {})) for (const f of pr.findings || []) {
        if (ids.has(f.id)) errors.push(`finding id ${f.id} is used in ${other} too`);
      }
    }
  }
}

/** The data-folder path of a finding's image, as the research merge resolves it; null if outside research/. */
export function imageLocal(file) {
  const rel = String(file || '').replace(/\\/g, '/').replace(/^\.?\/?(data\/)?(research\/)?/, '');
  if (!rel) return null;
  const parts = [];
  for (const seg of `research/${rel}`.split('/')) {
    if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg);
  }
  const local = parts.join('/');
  return local.startsWith('research/') ? local : null;
}
