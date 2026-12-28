// Whole pages of church books and the like, read once into an index: every entry on a scan that is kept here, and not only
// the one a task was after. The next task finds them by name (find_records), whoever they are, and asks no archive again.
//
//   bookOf(url)                       { book, page }: a scan's address without its page number, and the number
//   keptScans(db)                     the whole scans kept here, by book
//   wholeScan(db, url)                the kept bytes of the scan at this address, or null
//   books(db)                         the books there are scans of: how many are kept, how many read
//   startPages(db, { book, max })     hand out pages to read: { pages: [{ id, page }], prompts }
//   pageJob(db, id, { crop })         what a reader gets: the scan, and what to write down
//   recordPage(db, id, reading)       the entries of a page
//   findEntries(db, query)            the entries that name somebody, best first
//   checkBook(db, book)               how the entries compare with what research found on the same scans before
//   booksBrief(db)                    what a researcher's brief says about it, or ''
//
// A printed book (printed-books.mjs) stands in the same table: its rows hold a few pages of text each instead of a scan.
//
// A reader is the sub-agent that makes the second readings (familykeeper-reader): a page is a reading too, with an id from
// FIRST up, so that get_reading and record_reading can tell them apart. An entry is one reading by a model, never seen by
// a second: it says where to look, and whoever uses it looks at the scan, which is kept.

import sharp from 'sharp';
import { mediaStore } from '../media-store.mjs';
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { cropImage, ToolError } from './fetcher.mjs';
import { policy } from './policy.mjs';
import { subjectOf } from './review.mjs';
import { nameKeys, placeKeys, otherNames, sameFamily, nearKey, wordsOf } from './record-names.mjs';
import { partJob, checkEntries, textOf, treeMatches, mayLive, pageUrl } from './printed-books.mjs';
import * as S from './store.mjs';

export const FIRST = 1000001;
export const isPage = (id) => Number(id) >= FIRST;
const BATCH = 4;           // pages for one reader: enough to share what it learns about a hand, few enough to stay careful
const MOST = 60;           // entries of one page; a list with more is no church book
const MOST_TEXT = 150;     // of a few pages of a printed book: a list of members has many
const GIVEN_FOR = 6e7;     // ms after which a page handed out and never answered is free again (some 17 hours)
const arr = (x) => (Array.isArray(x) ? x : []);
const now = () => new Date().toISOString();
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The page number is the last number of the address ("…&plik=0450-0453.jpg"). null: an address without one is of no book. */
export function bookOf(url) {
  const m = String(url || '').replace(/#.*$/, '').match(/^(https?:\/\/.*?[^\d_-])(\d[\d_-]*)(\.(?:jpe?g|png|tiff?|webp)|[^\d]*)$/i);
  return m && /[=/]/.test(m[1].slice(8)) ? { book: `${m[1]}*${m[3]}`, page: m[2] } : null;
}

/** Whole scans, one for each address: { url, sha, book, page }. A cut-out counts by the page kept beside it. */
function scansKept(db) {
  const out = new Map();
  for (const r of db.raw.prepare("SELECT kind, payload, sha256 sha FROM research_staging WHERE kind IN ('image', 'page') AND sha256 IS NOT NULL ORDER BY id").all()) {
    const p = JSON.parse(r.payload);
    if (r.kind === 'image' && (p.meta?.crop || p.meta?.photograph)) continue;
    for (const url of new Set([p.meta?.image, p.url, p.meta?.source].filter(Boolean))) {
      const at = bookOf(url);
      if (at && !out.has(url)) out.set(url, { url, sha: r.sha, ...at });
    }
  }
  return out;
}
export function keptScans(db) {
  const by = new Map(), had = new Set();
  for (const s of scansKept(db).values()) {
    const key = `${s.book} ${s.page}`;
    if (had.has(key) || had.has(s.sha)) continue;
    had.add(key).add(s.sha);
    if (!by.has(s.book)) by.set(s.book, []);
    by.get(s.book).push(s);
  }
  for (const list of by.values()) list.sort((a, b) => a.page.localeCompare(b.page, 'en', { numeric: true }));
  return by;
}
/** The bytes of a scan that is kept whole, so that nobody asks the archive for it again. */
export function wholeScan(db, url) {
  const s = scansKept(db).get(url);
  return s ? mediaStore(db).get(s.sha) : null;
}

const rowsOf = (db, where = '1', ...args) => db.raw.prepare(`SELECT * FROM book_pages WHERE ${where} ORDER BY id`).all(...args);
const entriesOf = (row) => { try { return arr(JSON.parse(row.reading || '{}').entries); } catch { return []; } };

/** Some archives give each scan a number of its own, which says nothing about its book: then the "book" is all their scans. */
const loose = (page) => /^\d{6,}$/.test(page);
/** A citation without what is about one entry: "Northford, Deaths 1805–1844 (unit 12), scan 055, left page" is the book up to the scan. */
const bookPart = (s) => clip(String(s).split(/[,;]?\s+\(?(?:scan|image|page|pages|p\.|pp\.|no\.|nr\.|entry|folio|fol\.|act|\d{4} no)\b/i)[0].replace(/[\s,;(]+$/, ''), 160);

/** What a book is called: as the last researcher noted it (pagesRead), or cited it. */
function titles(db) {
  const vfs = dbVfs(db), out = new Map();
  for (const f of vfs.list('research').filter((x) => x.endsWith('.json'))) {
    let g; try { g = vfs.json(`research/${f}`); } catch { continue; }
    for (const p of arr(g?.pagesRead)) { const at = bookOf(p.url); if (at && p.book && !loose(at.page)) out.set(at.book, clip([p.source, p.book].filter(Boolean).join(', '), 160)); }
    for (const x of Object.values(g?.people || {})) for (const y of arr(x?.findings)) for (const im of arr(y.images)) {
      const at = bookOf(im?.image) || bookOf(im?.source), src = arr(y.sources).find((s) => s.title);
      if (at && src && !out.has(at.book)) { const title = loose(at.page) ? `Scans of ${new URL(im.image || im.source).host}, of several books` : bookPart(src.title); if (title) out.set(at.book, title); }
    }
  }
  return out;
}

export function books(db) {
  const kept = keptScans(db), read = new Map();
  for (const r of rowsOf(db)) { const b = read.get(r.book) || { read: 0, entries: 0 }; if (r.status === 'done') { b.read++; b.entries += entriesOf(r).length; } read.set(r.book, b); }
  const names = titles(db), text = new Map();
  for (const r of rowsOf(db)) {
    const t = textOf(r);
    if (!t) continue;
    const b = text.get(r.book) || { title: t.title, text: true, kept: 0, read: 0 };
    b.kept += t.parts.length; if (r.status === 'done') b.read += t.parts.length;
    text.set(r.book, b);
  }
  return [...new Set([...kept.keys(), ...read.keys()])].map((book) => ({ book, title: names.get(book) || null, kept: kept.get(book)?.length || 0, read: 0, entries: 0, ...read.get(book), ...text.get(book) }))
    .sort((a, b) => b.kept - a.kept || a.book.localeCompare(b.book));
}
/** A book by its number in the list of books(), or its address. */
const findBook = (db, which) => { const list = books(db), n = Number(which); return Number.isInteger(n) ? list[n - 1] : list.find((b) => b.book === which); };

export function startPages(db, { book, max = 10, from: first = 1, by = 'mcp' }) {
  const b = findBook(db, book);
  if (!b) throw new ToolError('There is no such book: give its number in the list, which read_books shows without book.');
  const old = new Date(Date.now() - GIVEN_FOR).toISOString();
  if (b.text) return startText(db, b, { max, first, old, by });
  db.raw.prepare("DELETE FROM book_pages WHERE status = 'open' AND reading IS NULL AND created_at < ?").run(old);
  const had = new Set(rowsOf(db, 'book = ?', b.book).map((r) => r.page));
  const next = (keptScans(db).get(b.book) || []).filter((s) => !had.has(s.page)).slice(0, Math.max(1, Math.min(200, Math.trunc(Number(max)) || 10)));
  const from = Math.max(FIRST - 1, db.raw.prepare('SELECT MAX(id) n FROM book_pages').get().n || 0);
  const put = db.raw.prepare("INSERT INTO book_pages (id, book, page, url, sha256, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)");
  const pages = next.map((s, i) => { put.run(from + 1 + i, s.book, s.page, s.url, s.sha, now()); return { id: from + 1 + i, page: s.page }; });
  if (pages.length) S.logEvent(db, 'books', `${pages.length} pages of a book were handed out to be read.`, {});
  db.audit(by, 'research.book', 'research', b.title || b.book, { pages: pages.length });
  const prompts = [];
  for (let i = 0; i < pages.length; i += BATCH) prompts.push(pagePrompt(pages.slice(i, i + BATCH).map((p) => p.id)));
  return { book: b, pages, prompts };
}
/** Portions of a printed book that nobody has read: whole ones, until there are max pages. */
function startText(db, b, { max, first, old, by }) {
  const most = Math.max(1, Math.min(200, Math.trunc(Number(max)) || 10)), pages = [];
  let n = 0;
  for (const r of rowsOf(db, "book = ? AND status = 'open'", b.book)) {
    const t = textOf(r);
    if (n >= most) break;
    if (t.parts.at(-1)[0] < first || t.given > old) continue;
    db.raw.prepare('UPDATE book_pages SET reading = ? WHERE id = ?').run(JSON.stringify({ ...t, given: now() }), r.id);
    pages.push({ id: r.id, page: r.page });
    n += t.parts.length;
  }
  if (pages.length) S.logEvent(db, 'books', `${n} pages of a printed book were handed out to be read.`, {});
  db.audit(by, 'research.book', 'research', b.title || b.book, { pages: n });
  const prompts = [];
  for (let i = 0; i < pages.length; i += BATCH) prompts.push(textPrompt(pages.slice(i, i + BATCH).map((p) => p.id)));
  return { book: b, pages, prompts, n };
}
const textPrompt = (ids) => `Read a part of a printed book for familykeeper. For ${ids.length === 1 ? `reading_id ${ids[0]}` : `each reading_id, one after the other: ${ids.join(', ')}`}: call the familykeeper tool get_reading, read all of the text it gives, and answer with record_reading as it says, with entries: a list of everybody the text tells something about, each with a quote copied exactly from it.`;
const pagePrompt = (ids) => `Read ${ids.length === 1 ? 'one page' : `${ids.length} pages`} of an old book for familykeeper. For ${ids.length === 1 ? `reading_id ${ids[0]}` : `each reading_id, one after the other: ${ids.join(', ')}`}: call the familykeeper tool get_reading, look at every part of the page up close (get_reading with crop), and answer with record_reading as it says, with entries: a list of every entry on the page. Your tool descriptions may be from before an update and not show "entries", "kind", "years" and "complete": give them all the same.`;

export async function pageJob(db, id, { crop = null } = {}) {
  const r = rowsOf(db, 'id = ?', Number(id))[0];
  if (!r) throw new ToolError(`There is no page ${id} to read.`);
  if (r.status !== 'open') throw new ToolError(`Page ${id} is read already.`, { stop: true });
  if (textOf(r)) return { text: partJob(r, policy(db).language) };
  const bytes = mediaStore(db).get(r.sha256);
  if (!bytes) throw new ToolError(`The scan of page ${id} is gone.`, { stop: true });
  const copy = await sharp(crop ? await cropImage(bytes, crop) : bytes, { failOn: 'none' }).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const image = { data: copy.toString('base64'), mimeType: 'image/jpeg' };
  if (crop) return { text: `Page ${id}: the part you asked for. Answer with record_reading as described before.`, image };
  return { text: `# Page ${id}

A scan of an old book (a church book, a register, a list). Write down **every entry on it**, so that others can find people in it later.
Do not look for anybody in particular. The writing is small here: call get_reading again with crop (fractions of the image), so that you see each entry up close.

Answer once with record_reading:
- reading_id: ${id}; found: true when there is at least one entry you can read
- kind: what the entries are: baptisms, marriages, burials, confirmations, census, index, mixed or other
- years: the year or years of the page, as far as it shows
- entries: one for each entry, in the order of the page:
  - no: its number, when it has one
  - event: baptism, birth, marriage, death, burial, …
  - date: { raw: as written, iso: YYYY-MM-DD, YYYY-MM or YYYY }: of the event itself
  - place: the village, farm or house, as written
  - people: everybody named: { name, role, age }. role: child, father, mother, groom, bride, deceased, spouse, witness, godparent, … First whom it is about.
    Write names as they stand, in Latin letters. A name you are not sure of gets a ? after it; one you cannot read is left out
  - note: only what helps to tell them apart (occupation, widow of, born where), in ${policy(db).language}, in a few words
- complete: false when there are entries you could not read; then say in notes how many and where
- notes: what is odd about the page

Write only what the page shows. A name guessed from what is usual does more harm than a gap.`, image };
}

/** An entry as it is kept, or null when it names nobody. */
function cleanEntry(e) {
  const people = arr(e?.people).map((p) => (typeof p === 'string' ? { name: clip(p, 120) } : { name: clip(p?.name, 120), ...(p?.role ? { role: clip(p.role, 40) } : {}), ...(p?.age ? { age: clip(p.age, 30) } : {}) })).filter((p) => wordsOf(p.name).length).slice(0, 30);
  if (!people.length) return null;
  const iso = /^\d{4}(-\d\d){0,2}$/.test(e.date?.iso || '') ? e.date.iso : null, raw = clip(typeof e.date === 'string' ? e.date : e.date?.raw, 80);
  return { ...(e.no != null && clip(e.no, 20) ? { no: clip(e.no, 20) } : {}), event: clip(e.event, 40) || 'entry', ...(iso || raw ? { date: { ...(raw ? { raw } : {}), ...(iso ? { iso } : {}) } } : {}), ...(e.place ? { place: clip(e.place, 120) } : {}), people, ...(e.note ? { note: clip(e.note, 200) } : {}), ...(e.quote && e.page ? { quote: e.quote, page: e.page } : {}) };
}

export function recordPage(db, id, { entries, kind = null, years = null, complete = true, notes = null, found = true }, { by = 'agent:reader' } = {}) {
  const r = rowsOf(db, 'id = ?', Number(id))[0];
  if (!r) throw new ToolError(`There is no page ${id} to read.`);
  if (r.status !== 'open') throw new ToolError(`Page ${id} is read already.`, { stop: true });
  if (typeof entries === 'string') try { entries = JSON.parse(entries); } catch { /* said below */ }
  if (String(found) !== 'false' && !Array.isArray(entries)) throw new ToolError('This is a whole page: give entries, a list of { no, event, date, place, people, note }, one for each entry. When there is nothing to read on it, found: false and why in notes.');
  const text = textOf(r), most = text ? MOST_TEXT : MOST;
  let gone = 0;
  if (text) {
    const { good: found, wrong } = checkEntries(r, arr(entries).slice(0, most));
    // told once, so that a slip of the pen can be put right; what is wrong again is left out
    if (wrong.length && !text.asked) {
      db.raw.prepare('UPDATE book_pages SET reading = ? WHERE id = ?').run(JSON.stringify({ ...text, asked: true }), r.id);
      throw new ToolError(`Nothing is recorded yet. ${wrong.length} of ${arr(entries).length} entries are not backed up by the text:\n${wrong.slice(0, 12).map((w) => `- entry ${w.i + 1}: ${w.why}`).join('\n')}\nCopy each quote from the text letter by letter, in one piece, also where the text has a misprint, and write the names as they stand. Then send all entries again, the good ones too. What is not in the text then is left out.`);
    }
    gone = wrong.length;
    if (arr(entries).length > most) complete = false;
    entries = found;
  }
  const list = arr(entries).slice(0, most).map(cleanEntry), good = list.filter(Boolean);
  if (list.length && !good.length) throw new ToolError('No entry names anybody. Each needs people: [{ name, role }].');
  const reading = { kind: clip(kind, 40) || null, years: clip(years, 40) || null, complete: String(complete) !== 'false' && arr(entries).length <= most, notes: clip(notes, 500) || null, entries: good, ...(text ? { title: text.title, parts: text.parts, ...(gone ? { gone } : {}) } : {}) };
  db.raw.prepare("UPDATE book_pages SET status = 'done', reading = ?, read_at = ?, read_by = ? WHERE id = ?").run(JSON.stringify(reading), now(), by, r.id);
  return { entries: good.length, without: list.length - good.length, gone };
}

// ---------- searching ----------

const yearOf = (e, reading) => Number((e.date?.iso || e.date?.raw || reading.years || '').match(/1[4-9]\d\d|20\d\d/)?.[0]) || null;
/** How well one name fits the words asked for: 1 as written or by sound, less when a letter or two differ, 0 when a word is not there. */
function nameFit(keys, name) {
  const has = nameKeys(name.replace(/\?/g, ''));
  let sum = 0;
  for (const key of keys) {
    const same = has.includes(key) ? 1 : otherNames(key, 'books').some((k) => has.includes(k)) ? 0.8 : has.some((k) => sameFamily(key, k)) ? 0.7 : 0;
    // one letter in five may be read wrong; a patronymic stays one, and a first name does not become another short one
    const near = same || (key.length > 5 && has.some((k) => k[0] === key[0] && nearKey(k, key, 2) <= (key.length > 8 ? 2 : 1)) ? 0.6 : 0);
    if (!near) return 0;
    sum += near;
  }
  return sum / keys.length;
}
const entryLine = (e) => [[e.no && `no. ${e.no}`, e.event, e.date?.iso || e.date?.raw, e.place].filter(Boolean).join(', '), e.people.map((p) => `${p.name}${p.role || p.age ? ` (${[p.role, p.age].filter(Boolean).join(', ')})` : ''}`).join('; '), e.note].filter(Boolean).join(' | ');

/** query: { name, born, year, place, household (others named), max }. Returns { n, text }; text '' when no page has been read. */
export function findEntries(db, { name, born = null, year = null, place = '', household = [], max = 8 } = {}) {
  const rows = rowsOf(db, "status = 'done'");
  if (!rows.length) return { n: 0, text: '' };
  const keys = nameKeys(name), others = (Array.isArray(household) ? household : [household]).map(nameKeys).filter((k) => k.length), where = placeKeys(place);
  if (!keys.length) return { n: 0, text: '' };
  const hits = [];
  let entries = 0;
  for (const r of rows) {
    const reading = JSON.parse(r.reading);
    for (const e of arr(reading.entries)) {
      if (e.quote && mayLive(e)) continue;
      entries++;
      const fit = Math.max(...e.people.map((p) => nameFit(keys, p.name)));
      if (!fit) continue;
      const y = yearOf(e, reading);
      if ((year && y && Math.abs(y - year) > 1) || (born && y && (y < born - 3 || y > born + 100))) continue;
      const at = placeKeys(e.place), score = fit + others.filter((o) => e.people.some((p) => nameFit(o, p.name))).length * 0.5 + (where.length && where.some((w) => at.includes(w)) ? 0.3 : 0);
      hits.push({ e, r, score });
    }
  }
  if (!hits.length) return { n: 0, text: `Nobody of that name is among the ${entries} entries of the ${rows.length} pages of books that were read whole here.` };
  hits.sort((a, b) => b.score - a.score || a.r.id - b.r.id);
  const names = titles(db);
  const lines = hits.slice(0, Math.max(1, Math.min(20, Math.trunc(Number(max)) || 8))).map(({ e, r }) => (e.quote
    ? `- ${entryLine(e)}\n  “${e.quote}”\n  ${textOf(r)?.title || 'a printed book'}, page ${e.page} of the file: <${pageUrl(r.url, e.page)}>`
    : `- ${entryLine(e)}\n  ${names.get(r.book) || 'a book'}, page ${r.page}: <${r.url}>`));
  return { n: hits.length, text: `## In books that were read whole here\n\n${hits.length} ${hits.length === 1 ? 'entry names' : 'entries name'} somebody who fits${hits.length > lines.length ? `; the ${lines.length} that fit best` : ''}:\n\n${lines.join('\n')}\n\nThese were read once, by a program: never cite them as they stand. For a printed book, read the page with fetch_page and the address given (its text is kept here) and cite that address. Else look at the scan with fetch_image and the address given (it is kept here, so it costs no request), read the entry yourself, and cite that.` };
}

export function booksBrief(db) {
  const list = books(db).filter((b) => b.read);
  if (!list.length) return '';
  return `
## Books read whole

Every entry on ${list.reduce((s, b) => s + b.read, 0)} pages of these books is in an index, whoever it is about. **find_records** searches it by name:

${list.slice(0, 12).map((b) => `- ${b.title || b.book}: ${b.read} pages, ${b.entries} entries`).join('\n')}${list.length > 12 ? `\n- and ${list.length - 12} more books` : ''}

Search there before you read pages of these books. An entry in it says where to look: open the scan yourself, or for a printed book the page (fetch_page with the address given); it costs no request. Cite that.
`;
}

// ---------- how good is it ----------

/**
 * What research found earlier on the same scans, for one person, against the entries: { same, name, missing, list }.
 * same: an entry has their given name and surname, and the date when both have one; name: the names, on another date;
 * missing: nobody of that name. On average a finding was read twice, so this tells how well the pages were read.
 */
export function checkBook(db, book) {
  const rows = new Map(rowsOf(db, "book = ? AND status = 'done'", book).map((r) => [r.page, r]));
  const tree = JSON.parse(treeJson(db).json), vfs = dbVfs(db), out = { same: 0, name: 0, missing: 0, list: [] };
  for (const f of vfs.list('research').filter((x) => x.endsWith('.json'))) {
    let g; try { g = vfs.json(`research/${f}`); } catch { continue; }
    for (const [pid, x] of Object.entries(g?.people || {})) for (const y of arr(x?.findings)) {
      const at = arr(y.images).map((im) => bookOf(im?.image) || bookOf(im?.source)).find((a) => a?.book === book && rows.has(a.page));
      const p = at && subjectOf(y, tree.people[pid], tree), given = p?.name?.given?.split(/\s+/)[0], surname = p?.name?.surname;
      if (!given || !surname || y.confidence === 'rejected') continue;
      const row = rows.get(at.page), named = entriesOf(row).filter((e) => e.people.some((q) => nameFit(nameKeys(given), q.name)) && e.people.some((q) => nameFit(nameKeys(surname), q.name)));
      const iso = y.date?.iso, dated = named.some((e) => !iso || !e.date?.iso || iso.startsWith(e.date.iso) || e.date.iso.startsWith(iso) || Math.abs(new Date(e.date.iso) - new Date(iso)) < 4 * 864e5);
      const how = !named.length ? 'missing' : dated ? 'same' : 'name';
      out[how]++;
      if (how !== 'same') out.list.push({ how, page: at.page, reading: row.id, finding: y.id, title: clip(y.title, 120) });
    }
  }
  return out;
}

/** What read_books says: the books, or one of them with its check. */
export function booksText(db, which = null) {
  const list = books(db);
  if (which == null) {
    return list.length ? `Books with whole scans kept here, most first (number, scans kept, read, entries):\n${list.slice(0, 40).map((b, i) => `${i + 1}. ${b.kept} ${b.text ? 'pages of a printed book' : 'kept'}, ${b.read} read, ${b.entries} entries: ${b.title || b.book}`).join('\n')}${list.length > 40 ? `\nand ${list.length - 40} more` : ''}\n\nTo have pages read: read_books with book (its number) and max. It asks no archive: only scans that are kept already are read.` : 'There are no whole scans of books here yet.';
  }
  const b = findBook(db, which);
  if (!b) throw new ToolError('There is no such book: give its number in the list, which read_books shows without book.');
  if (b.text) return printedText(db, b);
  const open = rowsOf(db, "book = ? AND status = 'open'", b.book).length, part = rowsOf(db, "book = ? AND status = 'done'", b.book).filter((r) => JSON.parse(r.reading).complete === false).length, c = checkBook(db, b.book), all = c.same + c.name + c.missing;
  return `${b.title || b.book}\n${b.kept} scans kept, ${b.read} read (${part} not completely), ${open} handed out, ${b.entries} entries.\n${all ? `Of ${all} findings that research made on these pages before, ${c.same} are among the entries, ${c.name} with another date, and ${c.missing} are not there.${c.list.map((x) => `\n- ${x.how === 'name' ? 'another date' : 'not there'}: page ${x.page} (reading ${x.reading}), ${x.finding}: ${x.title}`).slice(0, 40).join('')}` : 'Research made no findings on these pages before, so there is nothing to compare with.'}`;
}

const MATCHES = 40, SHOWN = 6;
/** What read_books says of a printed book: how far it is, and who of the tree it may tell about. */
function printedText(db, b) {
  const rows = rowsOf(db, 'book = ?', b.book), done = rows.filter((r) => r.status === 'done'), given = rows.filter((r) => r.status === 'open' && textOf(r)?.given).length;
  const says = done.map((r) => JSON.parse(r.reading)), part = says.filter((r) => r.complete === false).length, gone = says.reduce((s, r) => s + (r.gone || 0), 0);
  const all = treeMatches(db, done), years = (m) => (m.born || m.died ? ` (${m.born || '?'}–${m.died || '?'})` : '');
  const lines = all.slice(0, MATCHES).map((m, i) => `${i + 1}. ${m.name}${years(m)}, ${m.person}: ${m.why.join('; ')}${m.but.length ? `. But ${m.but.join('; ')}` : ''}\n${m.entries.slice(0, SHOWN).map(({ entry, row }) => `   - ${entryLine(entry)}\n     “${entry.quote}”\n     page ${entry.page} of the file: <${pageUrl(row.url, entry.page)}>`).join('\n')}${m.entries.length > SHOWN ? `\n   - and ${m.entries.length - SHOWN} more under that name (find_records)` : ''}`);
  return `${b.title || b.book}\n${b.kept} pages, ${b.read} read${part ? ` (${part} portions not completely)` : ''}, ${given} portion(s) handed out and not answered, ${b.entries} entries.${gone ? ` ${gone} were left out, as their quote is not in the text.` : ''}\n\n${!done.length ? 'Nothing is read yet.' : !all.length ? 'Nobody of the tree seems to be among the entries.' : `Who of the tree the entries may be about${all.length > MATCHES ? ` (the ${MATCHES} likeliest of ${all.length})` : ''}, by the name and what else fits:\n\n${lines.join('\n')}\n\nThese are places to look, no findings: nobody has compared them with the rest that is known. Tell the owner about the likely ones. When they want one looked into, write a lead with save_lead that names the page and its address.`}`;
}
