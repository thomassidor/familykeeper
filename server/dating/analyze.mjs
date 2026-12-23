// AI step of photo dating: shows Claude one photo plus the facts about the people who may be in
// it, and gets back structured observations (who is who and where, apparent ages, written dates,
// print type, setting). The rules engine (rules.mjs) turns those into a date.
//
// Two ways to run it, with the same prompt and the same answer format:
//   - by the server (analyzePhoto), on the Claude API or Claude Code (../llm.mjs), from the admin page or
//     `node server/cli.mjs ai-date`
//   - as task files for Claude Code agents (writeTasks / readObservationFile), no API key needed

import { openImage } from '../image.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { DEFAULT_MODEL } from 'keeperkit/llm';
import * as z from 'zod/v4';
import { askSiteAi } from '../llm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = fs.readFileSync(path.join(HERE, 'prompt.md'), 'utf8');
const DEFAULT_FAMILY_CONTEXT = 'The photos run from the late 1800s to today.';
/** The system prompt, with the family context from the setting ai.familyContext. */
export const systemPrompt = ({ familyContext } = {}) => TEMPLATE.replace('{{familyContext}}', (familyContext || DEFAULT_FAMILY_CONTEXT).trim());
const PROMPT_VERSION = 'dating-v3';
export const MODEL = process.env.DATING_MODEL || DEFAULT_MODEL;

// ---------- answer format ----------
const int = () => z.number().int().nullable();
const Period = z.object({ description: z.string(), from: int(), to: int() });
const Observations = z.object({
  isPhotograph: z.boolean().describe('false for coats of arms, flags, drawings, maps and other graphics'),
  subject: z.enum(['people', 'place_or_object', 'gravestone', 'document', 'graphic']),
  isCopyOfOlderPhoto: z.boolean().describe('a scan or re-photo of an older print, a photo of a screen, or a crop of an older picture'),
  copyEvidence: z.string().nullable(),
  writtenDates: z.array(z.object({
    text: z.string(), year: int(), where: z.string(),
    refersTo: z.enum(['photo', 'birth', 'other_event', 'unclear']).describe('what the date marks: when the photo was taken, someone\'s birth, another event, or unclear'),
    personRef: z.string().nullable().describe('for a birth or event date: the candidate it belongs to, if any'),
  })),
  otherText: z.array(z.string()).describe('studio names, towns, captions and other legible text'),
  people: z.array(z.object({
    box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable()
      .describe('head box in pixels of the image as sent: left, top, width, height'),
    sex: z.enum(['M', 'F', 'unknown']),
    ageMin: int(),
    ageMax: int(),
    ref: z.string().nullable().describe('candidate reference such as P3, or null'),
    identification: z.enum(['certain', 'likely', 'guess', 'unknown']),
    how: z.string().describe('how the person was identified, briefly'),
    description: z.string().describe('where they are and what they look like, briefly'),
  })),
  groupKind: z.enum(['portrait', 'couple', 'family_group', 'group', 'no_people']),
  occasion: z.enum(['none', 'wedding', 'christening', 'confirmation', 'school', 'military', 'funeral', 'holiday', 'other']),
  process: Period,
  setting: Period,
  sourceDateIsScanDate: z.boolean().nullable().describe('true when the source\'s date is clearly when a copy was made, not when the photo was taken'),
  overall: z.object({ year: int(), from: int(), to: int(), reasoning: z.string() }),
  notes: z.string(),
});

// ---------- the case for one photo ----------
/** Candidates with short references, the facts text, and the placed tags. */
export function buildCase(photo, ctx, imageSize) {
  const { life, familiesAsParent, people, tags = [], exif } = ctx;
  const ids = [];
  const addId = (id) => { if (id && people()[id] && !ids.includes(id)) ids.push(id); };
  const src = photo.sourceLabel || 'the source';
  // a name the AI guessed before, or that only waits for a check, is no fact about the photo
  const byHand = new Set(tags.filter((t) => t.person_id && t.status === 'confirmed').map((t) => t.person_id));
  const tagged = new Set([...photo.sourceTagged, ...byHand]);
  for (const t of tags) if (t.status === 'rejected' && t.person_id) tagged.delete(t.person_id);
  [...tagged].sort((a, b) => (life(a)?.birth ?? 9999) - (life(b)?.birth ?? 9999)).forEach(addId);
  // who the tree makes likely, best first; then close family of the tagged people: spouses, children, parents
  for (const x of ctx.likely?.() || []) addId(x.id);
  for (const id of [...tagged]) {
    for (const f of familiesAsParent(id)) { f.parents.forEach(addId); f.children.forEach((c) => addId(c.id)); }
    for (const fid of people()[id]?.childOf || []) {
      const f = ctx.families()[fid];
      if (f) { addId(f.husband); addId(f.wife); (f.children || []).forEach(addId); }
    }
    if (ids.length > 45) break;
  }
  const refs = {}; const refOf = {};
  ids.slice(0, 45).forEach((id, i) => { refs[`P${i + 1}`] = id; refOf[id] = `P${i + 1}`; });

  const sexWord = { M: 'male', F: 'female' };
  const lines = [];
  lines.push(`Photo: ${photo.title || '(no title)'}${photo.album ? ` · album "${photo.album}"` : ''}${photo.uploadedBy ? ` · uploaded by ${photo.uploadedBy}` : ''}`);
  if (photo.location) lines.push(`Location given on ${src}: ${photo.location}`);
  if (imageSize) lines.push(`Image as sent: ${imageSize.width} × ${imageSize.height} pixels.`);
  lines.push(`Date given by ${src}: ${photo.sourceDate?.raw || 'none'} · uploaded to ${src}: ${photo.uploadedYear || 'unknown'}`);
  if (exif) lines.push(`File data (EXIF): ${Object.entries(exif).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  else lines.push('File data (EXIF): none');
  lines.push('', 'Candidates:');
  for (const [ref, id] of Object.entries(refs)) {
    const L = life(id);
    lines.push(`${ref} ${L.name} — ${sexWord[L.sex] || 'sex unknown'}, born ${L.birth ?? 'unknown'}${L.death ? `, died ${L.death}` : ''} — ${photo.sourceTagged.includes(id) ? `tagged in this photo on ${src}` : byHand.has(id) ? 'named in this photo by the family' : 'relative or known from other photos, not tagged'}`);
  }
  const famLines = [];
  const seen = new Set();
  for (const id of Object.values(refs)) {
    for (const f of familiesAsParent(id)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      if (!f.parents.some((x) => tagged.has(x)) && !f.children.some((c) => tagged.has(c.id))) continue;
      const kids = f.children.filter((c) => refOf[c.id]).map((c) => `${refOf[c.id]} (${c.birth ?? '?'})`);
      if (!kids.length && f.parents.length < 2) continue;
      famLines.push(`${f.parents.map((p) => refOf[p] || life(p)?.name).join(' + ')}${f.marriage ? ` (married ${f.marriage})` : ''}: children ${kids.join(', ') || 'none listed'}`);
    }
  }
  if (famLines.length) lines.push('', 'Families among the candidates (children in birth order):', ...famLines);
  const placed = tags.filter((t) => t.status === 'confirmed' && t.x != null);
  if (placed.length && imageSize) {
    lines.push('', 'Already placed by hand (correct; boxes in pixels of the image as sent):');
    for (const t of placed) {
      const who = t.person_id ? (refOf[t.person_id] ? `${refOf[t.person_id]} ${life(t.person_id)?.name}` : life(t.person_id)?.name) : `unknown person "${t.label || ''}"`;
      const b = [t.x * imageSize.width, t.y * imageSize.height, t.w * imageSize.width, t.h * imageSize.height].map(Math.round);
      lines.push(`${who}: x ${b[0]}, y ${b[1]}, w ${b[2]}, h ${b[3]}`);
    }
  }
  // what the family said about a face: a hint when it is who they think it is, a fact when it is who it is not
  const said = imageSize ? (ctx.answers || []).filter((a) => a.answer !== 'unknown' && refOf[a.person]) : [];
  if (said.length) {
    lines.push('', 'What the family said about faces (boxes in pixels of the image as sent):');
    for (const a of said) {
      const b = [a.x * imageSize.width, a.y * imageSize.height, a.w * imageSize.width, a.h * imageSize.height].map(Math.round);
      lines.push(`x ${b[0]}, y ${b[1]}, w ${b[2]}, h ${b[3]}: ${a.answer === 'no' ? 'this is not' : 'somebody thinks this is'} ${refOf[a.person]} ${life(a.person)?.name}`);
    }
  }
  return { refs, text: lines.join('\n') };
}

// ---------- image ----------
// The size Claude processes an image at (high-resolution tier: Claude 4.7 and later models).
function fittedSize(width, height, maxEdge, maxTokens) {
  const fits = (w, h) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && Math.ceil(w / 28) * Math.ceil(h / 28) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) { const [h, w] = fittedSize(height, width, maxEdge, maxTokens); return [w, h]; }
  const aspect = width / height;
  let lo = 1, hi = width;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (fits(mid, Math.max(Math.round(mid / aspect), 1))) lo = mid; else hi = mid; }
  return [lo, Math.max(Math.round(lo / aspect), 1)];
}

/** The photo upright (EXIF orientation applied), resized so the model sees it pixel for pixel. */
export async function prepareImage(file, { maxEdge = 2576, maxTokens = 4784 } = {}) {
  const upright = await openImage(file).rotate().png().toBuffer({ resolveWithObject: true });
  const [w, h] = fittedSize(upright.info.width, upright.info.height, maxEdge, maxTokens);
  const buffer = await sharp(upright.data).resize(w, h, { fit: 'fill' }).jpeg({ quality: 88 }).toBuffer();
  return { buffer, width: w, height: h };
}

/** Pixel boxes → fractions of the image, kept inside it. */
export function normalizeObservations(obs, refs, size) {
  const clamp = (v) => Math.min(1, Math.max(0, v));
  for (const p of obs.people || []) {
    if (p.ref && !refs[p.ref]) { p.ref = null; p.identification = 'unknown'; }
    if (p.box && size?.width) {
      const x = clamp(p.box.x / size.width), y = clamp(p.box.y / size.height);
      p.boxNorm = { x, y, w: Math.min(1 - x, clamp(p.box.w / size.width)), h: Math.min(1 - y, clamp(p.box.h / size.height)) };
    }
  }
  obs.refs = refs;
  obs.imageSize = size ? { width: size.width, height: size.height } : null;   // never the image itself, which prepareImage gives with its size
  return obs;
}

// ---------- by the server ----------
// one request, the answer held to the schema; on the API, its fallback model if this one declines
let observationsSchema = null;
export async function analyzePhoto(photo, ctx) {
  observationsSchema ||= z.toJSONSchema(Observations);
  const img = await prepareImage(photo.bytes());
  const { refs, text } = buildCase(photo, ctx, img);
  let r;
  try {
    r = await askSiteAi({ backend: ctx.backend, model: ctx.model || MODEL, effort: 'high', maxTokens: 16000 }, { system: systemPrompt(ctx), prompt: text, images: [{ mediaType: 'image/jpeg', buffer: img.buffer }], schema: observationsSchema });
  } catch (e) {
    if (e.code === 'refused') throw new Error(`${e.message.replace(/^The model declined/, 'The model declined to analyse this photo').replace(/\.$/, '')}.`);
    if (e.code === 'cut_off') throw new Error('The answer was cut off (max_tokens); try again.');
    if (e.code === 'bad_answer') throw new Error('The answer did not match the expected format.');
    throw e;
  }
  const parsed = Observations.safeParse(r.data);
  if (!parsed.success) throw new Error('The answer did not match the expected format.');
  return {
    model: r.model,
    promptVersion: PROMPT_VERSION,
    imageSize: { width: img.width, height: img.height },
    observations: normalizeObservations(parsed.data, refs, img),
    usage: r.usage,
  };
}

// ---------- as task files for Claude Code agents ----------
const TASK_IMAGE = { maxEdge: 1000, maxTokens: 1300 };   // small enough that no tool resizes it again

export async function writeTask(photo, ctx, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const img = await prepareImage(photo.bytes(), TASK_IMAGE);
  const { refs, text } = buildCase(photo, ctx, img);
  const safe = photo.key.replace(/[^\w.-]+/g, '_');
  fs.writeFileSync(path.join(dir, `${safe}.jpg`), img.buffer);
  fs.writeFileSync(path.join(dir, `${safe}.json`), JSON.stringify({ key: photo.key, image: `${safe}.jpg`, imageSize: { width: img.width, height: img.height }, refs, promptVersion: PROMPT_VERSION }, null, 2));
  fs.writeFileSync(path.join(dir, `${safe}.md`), `${text}\n`);
  return safe;
}

export function answerSchema() {
  return z.toJSONSchema(Observations);
}

/** Read an agent's answer file; checks it against the schema. */
export function readObservationFile(answerFile, taskDir) {
  const raw = JSON.parse(fs.readFileSync(answerFile, 'utf8'));
  if ('geniDateIsScanDate' in raw && !('sourceDateIsScanDate' in raw)) raw.sourceDateIsScanDate = raw.geniDateIsScanDate;   // answers written before dating-v2
  const safe = path.basename(answerFile, '.json');
  const task = JSON.parse(fs.readFileSync(path.join(taskDir, `${safe}.json`), 'utf8'));
  const parsed = Observations.safeParse(raw);
  if (!parsed.success) throw new Error(`${safe}: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return {
    key: task.key,
    model: raw._model || 'claude-code-agent',
    promptVersion: task.promptVersion,
    imageSize: task.imageSize,
    observations: normalizeObservations(parsed.data, task.refs, task.imageSize),
  };
}
