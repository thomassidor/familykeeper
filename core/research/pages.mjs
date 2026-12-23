// Which pages of which books the research has read, for everyone and not only for the people of one lead: a
// church book is read page by page for one person, and the next task needs the same pages for another.
// Researchers note the pages they read (record_pages) with the names of the family's surnames they saw; the
// notes are kept in the task's research group (pagesRead), go into later briefs, and are searched with find_pages.
//
//   pagesLog(db)                       every note, and every search without result, of all groups
//   pagesFor(db, lead, sources)        those that matter to a lead: the same archives, the closest first
//   findPages(db, words)               those with all these words
//   surnamesFor(db, lead, tree)        the surnames to look out for while reading for a lead

import { dbVfs } from '../vfs.mjs';
import { fold } from '../text.mjs';
import * as S from './store.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const NOT_GROUPS = new Set(['plan.json', 'log.json']);

/** All notes on pages read, newest group first: [{ group, date, read (pages were read, not only searched), source, book, pages, years, url, complete, names, note }]. */
export function pagesLog(db) {
  const vfs = dbVfs(db);
  const out = [];
  for (const f of vfs.list('research').filter((x) => x.endsWith('.json') && !NOT_GROUPS.has(x))) {
    let g;
    try { g = vfs.json(`research/${f}`); } catch { continue; }
    const base = { group: g?.group || f.replace(/\.json$/, ''), date: g?.researchedAt || '' };
    for (const p of arr(g?.pagesRead)) out.push({ ...base, read: true, ...p, names: arr(p.names) });
    for (const x of arr(g?.searchedWithoutResult)) out.push({ ...base, read: false, names: [], ...(typeof x === 'string' ? { note: x } : { source: x.source, book: x.query, note: x.note }) });
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

const nameText = (n) => (typeof n === 'string' ? n : [n?.name, n?.what && `(${n.what})`, n?.page && `p. ${n.page}`].filter(Boolean).join(' '));
const textOf = (x) => [x.source, x.book, x.pages, x.years, x.url, x.note, ...x.names.map(nameText)].filter(Boolean).join(' ');

/** One note in a line. */
export function pageLine(x) {
  const what = [x.source, x.book, x.pages && `pages ${x.pages}`, x.years].filter(Boolean).join(', ');
  return `- ${x.read ? (x.complete === false ? 'read in part' : 'read') : 'searched without result'}: ${what || x.note}${x.names.length ? `. Names seen: ${x.names.map(nameText).join('; ')}` : ''}${x.note && what ? `. ${x.note}` : ''}${x.url ? ` <${x.url}>` : ''} (group ${x.group})`;
}

const SMALL = new Set(['the', 'and', 'for', 'from', 'with', 'find', 'read', 'look', 'check', 'his', 'her', 'their', 'born', 'about', 'baptism', 'baptisms', 'marriage', 'marriages', 'death', 'deaths', 'parish', 'book', 'books', 'church', 'census']);
const telling = (s) => new Set(fold(s).split(' ').filter((w) => w.length >= 3 && !SMALL.has(w)));

/** Does a note concern this archive? By its address, else by the archive's name in what the researcher called it. */
function ofSource(x, s, db) {
  if (x.url) { try { return S.sourceForHost(db, new URL(x.url).hostname)?.id === s.id; } catch { /* not an address */ } }
  const said = fold(x.source || x.note), words = [s.name, ...s.domains, ...arr(S.KNOWN_SOURCES.find((k) => k.id === s.id)?.match)].map(fold);
  return Boolean(said) && words.some((w) => w && said.includes(w));
}

/**
 * The notes that matter to a lead, the closest first: a word few notes have says more than one many have, so a note
 * must share a rare one (a parish, a year, a surname) or several common ones.
 * The lead's own earlier group is given in full elsewhere (skip).
 */
export function pagesFor(db, lead, sources, { max = 15, skip = null } = {}) {
  if (!sources.length) return [];
  const words = telling([lead.title, lead.why, lead.where, lead.how].join(' '));
  const notes = pagesLog(db).filter((x) => x.group !== skip && sources.some((s) => ofSource(x, s, db)))
    .map((x) => ({ x, t: telling(textOf(x)) }));
  const weight = new Map([...words].map((w) => { const n = notes.filter(({ t }) => t.has(w)).length; return [w, n ? 1 / Math.sqrt(n) : 0]; }));
  return notes.map(({ x, t }) => ({ x, score: [...words].reduce((s, w) => s + (t.has(w) ? weight.get(w) : 0), 0) }))
    .filter(({ score }) => score >= 0.5).sort((a, b) => b.score - a.score).slice(0, max).map(({ x }) => x);
}

export function findPages(db, words, { max = 60 } = {}) {
  const want = fold(words).split(' ').filter(Boolean);
  const hits = want.length ? pagesLog(db).filter((x) => { const t = fold(textOf(x)); return want.every((w) => t.includes(w)); }) : [];
  return { n: hits.length, hits: hits.slice(0, max) };
}

/** The surnames of the people of a lead's area and of their partners and parents, to note when a page shows them. */
export function surnamesFor(db, lead, tree, { max = 40 } = {}) {
  const area = lead.area ? S.getArea(db, lead.area) : null;
  const ids = new Set([...arr(lead.people), ...arr(area?.people), ...(lead.area ? S.listLeads(db, lead.area).flatMap((l) => arr(l.people)) : [])]);
  for (const f of Object.values(tree.families || {})) {
    const parents = [f.husband, f.wife].filter(Boolean), kids = arr(f.children);
    if (parents.some((p) => ids.has(p)) || kids.some((k) => arr(lead.people).includes(k))) parents.forEach((p) => ids.add(p));
  }
  const names = new Map();
  for (const id of ids) { const s = String(tree.people?.[id]?.name?.surname || '').trim(); if (s && !names.has(fold(s))) names.set(fold(s), s); }
  return [...names.values()].slice(0, max);
}
