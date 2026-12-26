// Questions to the owner: only what nobody else can answer, with steps anyone can follow, and answers
// that may come with photos. Opening websites and reading old records is the researchers' work.

import sharp from 'sharp';
import * as S from './store.mjs';
import { dbVfs } from '../vfs.mjs';
import { ToolError, cropImage } from './fetcher.mjs';
import { uploadKind, uploadPath } from '../media-edit.mjs';

/** Why only the owner can answer. */
export const ONLY = {
  knows: 'someone in the family may know or remember it',
  has: 'the family may have it at home: a photo, a letter, a certificate, a gravestone nearby',
  decides: 'it is the owner\'s choice',
  pays: 'it takes money, an order, a letter to an archive, or a sign-in of their own',
};
const WEB = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|org|net|info|gov|edu|eu|uk|us|dk|se|no|fi|is|de|pl|nl|fr|ie|ca|au|example)\b/i;

/** A question about a picture: nobody can answer it without seeing the picture. */
export const asksOfPicture = (q) => /\b(?:photo(?:graph)?|picture|drawing|portrait)s?\b/i.test(String(q || ''));
export const SHOWS_SCHEMA = { type: 'array', items: { type: 'string' }, description: 'The ids of the findings of this task whose pictures they have to see to answer (who is in a photograph, whose handwriting it is): record the finding with its images first. The pictures are shown with the question. Empty when you ask about a picture you have not found.' };

export const ONLY_SCHEMA = { type: 'string', enum: Object.keys(ONLY), description: `Why nobody but the owner can answer. ${Object.entries(ONLY).map(([k, v]) => `${k}: ${v}`).join('; ')}. When none fits, it is research, not a question: do it, or leave it as an open question.` };
export const STEPS_SCHEMA = { type: 'array', items: { type: 'string' }, description: 'What they do, one action in each step, in order, in plain words, ending with what to write or photograph. Needed for has and pays. Explain every foreign word, and what they will see. Leave out for knows and decides unless it helps.' };

const text = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * The findings a question shows the pictures of: ids. One from before questions could say so: the findings of its group
 * about a photograph. docOf: a research group's file by its id.
 */
export function shownIn(x, docOf) {
  if (x?.shows) return x.shows;
  if (x?.only !== 'knows' || !x.group || !asksOfPicture(x.question)) return [];
  return Object.values(docOf(x.group)?.people || {}).flatMap((p) => p?.findings || []).filter((f) => f.images?.length && asksOfPicture(f.title)).map((f) => f.id);
}
export const groupOf = (finding) => String(finding).replace(/-f\d+$/, '');

/** The findings whose pictures are shown with a question: of this task, with a picture. null: not said. */
export function checkShows(db, taskId, { question, only, shows = null }) {
  const own = db.raw.prepare("SELECT json_extract(payload, '$.finding') f FROM research_staging WHERE task_id = ? AND kind = 'finding'").all(taskId).map((r) => JSON.parse(r.f)).filter((f) => f?.images?.length);
  if (shows == null) {
    if (only === 'knows' && own.length && asksOfPicture(question)) throw new ToolError(`They do not see the picture you ask about. Say in shows which findings have it (with images here: ${own.map((f) => `${f.id}, "${f.title}"`).join('; ')}), or shows: [] when it is none of these.`);
    return null;
  }
  // a session that has not read the tools again since an update sends what it knows: one id, or the list as text
  const list = Array.isArray(shows) ? shows : String(shows).split(/[\s,"'[\]]+/);
  const ids = [...new Set(list.map(String).filter(Boolean))], wrong = ids.filter((id) => !own.some((f) => f.id === id));
  if (wrong.length) throw new ToolError(`No finding with an image in this task: ${wrong.join(', ')}. Record the finding first, with its images.`);
  return ids;
}

/** The question as it is kept, or a ToolError that says what to do instead. browser: the researchers have one. */
export function checkQuestion({ question, why = null, only, steps = [] }, { browser = false } = {}) {
  const q = text(question), list = (Array.isArray(steps) ? steps : [steps]).map(text).filter(Boolean);
  if (!q) throw new ToolError('Give the question.');
  if (!ONLY[only]) throw new ToolError(`Say why only the owner can answer (only): ${Object.entries(ONLY).map(([k, v]) => `${k} (${v})`).join('; ')}. When none fits, do not ask: it is research.`);
  if (only !== 'pays' && WEB.test([q, ...list].join(' '))) throw new ToolError(`Not asked: the owner is not sent to websites, and does not read records for the research. ${browser ? 'Open the page yourself in the browser (browser_visit), or leave' : 'Leave'} it as an open question in finish_task that names the archive.`);
  if ((only === 'has' || only === 'pays') && !list.length) throw new ToolError('Say in steps what they do, one action in each, in plain words.');
  return { question: q, why: why ? text(why) : null, only, ...(list.length ? { steps: list.slice(0, 8) } : {}) };
}

// ---------- photos with an answer ----------

export const MAX_ANSWER_FILES = 10;

/** Keep a photo with an open question: under research/answers/, where only the research uses it. store: a stored upload { sha }. */
export function addAnswerPhoto(db, id, { name, sha, by }) {
  const p = S.getProposal(db, id);
  if (p?.kind !== 'question') throw new ToolError(`There is no question ${id}.`);
  if (p.state !== 'open') throw new ToolError(`Question ${id} is answered already.`);
  if (uploadKind(name) !== 'photo') throw new ToolError(`"${name || 'This file'}" is not a photo (jpg, png, gif or webp).`);
  const file = `research/answers/${id}/${uploadPath(name, sha).split('/').pop()}`;
  const files = p.payload?.files || [];
  if (files.some((f) => f.file === file)) return files;
  if (files.length >= MAX_ANSWER_FILES) throw new ToolError(`An answer can have ${MAX_ANSWER_FILES} photos.`);
  dbVfs(db).link(file, sha);
  const next = [...files, { file, name: text(name).slice(0, 200) }];
  S.setProposalPayload(db, id, { ...p.payload, files: next });
  db.audit(by, 'research.answer.photo', 'proposal', id, { file });
  return next;
}

/** An answer of the owner for a researcher: the words, and one of its photos. */
export async function answerFor(db, id, { photo = 1, crop = null } = {}) {
  const a = S.answeredQuestions(db, { max: 1000 }).find((x) => x.id === id);
  if (!a) throw new ToolError(`There is no answer to a question ${id}.`);
  const head = `Asked: "${a.question}"\nAnswer (${a.date}): ${a.answer || 'only photos'}`;
  if (!a.files.length) return { text: head };
  const f = a.files[photo - 1], bytes = f && dbVfs(db).read(f.file);
  if (!bytes) throw new ToolError(`The answer has ${a.files.length} photo(s); there is no photo ${photo}.`);
  const copy = await sharp(crop ? await cropImage(bytes, crop) : bytes, { failOn: 'none' }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { text: `${head}\nPhoto ${photo} of ${a.files.length}${crop ? ', the part you asked for' : ''}. It is the family's own: cite it as "sent by the owner".`, image: { data: copy.toString('base64'), mimeType: 'image/jpeg' } };
}

/** A question that is research after all: it leaves the queue and becomes a lead, beside the one it came from. */
export function questionToLead(db, id, { by }) {
  const p = S.getProposal(db, id), from = p?.payload?.lead && S.getLead(db, p.payload.lead);
  if (p?.kind !== 'question') throw new ToolError(`There is no question ${id}.`);
  if (p.state !== 'open') throw new ToolError(`Question ${id} is answered already.`);
  if (!from?.area) throw new ToolError('The question belongs to no lead, so it cannot become one.');
  const x = p.payload, lead = `question-q${id}`;
  db.transaction(() => {
    S.upsertLead(db, from.area, { id: lead, title: text(x.question || p.title).slice(0, 200), state: 'ready', priority: Math.min(from.priority || 2, 2), why: ['The owner was asked this, and leaves it to the research.', x.why].filter(Boolean).join(' '), from: x.group || null, people: from.people || [], ...(x.where ? { where: x.where } : {}) }, 999);
    S.decideProposal(db, id, 'rejected', by, 'left to the research');
    db.audit(by, 'research.question.lead', 'proposal', id, { lead });
  });
  return S.getLead(db, lead);
}

/** What a note about the tree can be (tree-notes.mjs). Here, in a file that imports nothing of the research, so the planner's form can name them. */
export const NOTE_KINDS = ['same-person', 'correction', 'lead', 'explains', 'solved'];
/** The forms a change to one person can take (core/tree-edit.mjs checkChange), as the tools and the planner's material tell them. */
export const CHANGE_FORMS = 'One of: { fields: { birthDate, birthPlace, deathDate, deathPlace, given, surname, marriedSurname, sex, occupation, … } }, only what changes; { spouse: "<id>" or { given, surname, sex, birthDate, birthPlace, deathDate, deathPlace, … }, marriage: { date, place } }; { relative: { as: "parent" or "child", person: "<id>" or { given, surname, sex, birthDate, birthPlace, deathDate, deathPlace, occupation } } }; { notParents: ["<id>", …] } for somebody the tree has as a parent by mistake (only the link goes). Dates as 1871-03-02, 1871, "about 1870", "before 1871" or "after 1869".';
