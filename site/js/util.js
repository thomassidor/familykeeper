// Small shared helpers: escaping, text normalisation, dates.
import { t, N_, language, dateLocale, placeWords } from './i18n.js';

export { t, tn } from './i18n.js';

// ---------- HTML escaping / templating ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));

/** Tagged template: interpolations are escaped unless wrapped in raw() or are arrays of raw. */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return raw(out);
}
/** A translated text with markup in its {placeholders}: th('See the {link}.', {link: html`<a …>…</a>`}).
 *  The text is escaped; a value is escaped unless it is raw (html``). */
export function th(s, vars = {}) {
  return raw(esc(t(s)).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? render(vars[k]) : m)));
}
function render(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

// ---------- text normalisation ----------
// Some old data was typed through a Nordic DOS code page (CP865) and shows up as CP437 glyphs:
// "¥" is really "Ø", "¢" is "ø". Only repaired when the import says its data has
// this slip (tree meta.textFixes includes "dos-nordic"; the Geni GEDCOM dialect sets it).
let dosNordic = false;
export function setTextFixes(list) { dosNordic = Array.isArray(list) && list.includes('dos-nordic'); for (const m of remembered) m.clear(); }
const remembered = [];
/**
 * `fn(text)`, worked out once per text: the same names and places come back on every page and in every
 * search. For the tree's own texts only; forgotten when a tree is loaded (setTextFixes).
 */
export function once(fn) {
  const known = new Map();
  remembered.push(known);
  return (s) => { let v = known.get(s); if (v === undefined) known.set(s, v = fn(s)); return v; };
}
export function fixMojibake(s) {
  if (!s || !dosNordic) return s;
  return String(s).replace(/¥/g, 'Ø').replace(/¢/g, 'ø');
}

/** A place as it is shown: tidied, its country in the reader's language. */
export const placeName = (s) => (s ? placeWords(tidy(s)) : s);
/** Under a text shown translated: what was written, folded away. Nothing when it is not translated. */
export function asWritten(text) {
  const list = [].concat(text ?? []).filter((x) => typeof x === 'string' && x.trim());
  if (!list.length) return '';
  return html`<details class="as-written"><summary>${t('Translated. Show what was written')}</summary>${list.flatMap((x) => x.split(/\n{2,}/)).map((x) => html`<p lang="und">${x}</p>`)}</details>`;
}

/** Title-case words that are written in ALL CAPS (GEDCOM convention for surnames/places). */
export function tidy(s) {
  if (!s) return s;
  const t = fixMojibake(String(s));
  const shouting = t === t.toUpperCase();   // all of it in capitals: every word gets tidied
  return t.replace(/[\p{L}][\p{L}'’]*/gu, (w) => {
    if (w.length < 2 || w !== w.toUpperCase() || w === w.toLowerCase()) return w;
    if (/^[IVXLC]+$/.test(w) && w.length <= 4) return w; // roman numerals
    if (!shouting && w.length <= 3) return w;            // an abbreviation among normal words: USA, UK, NY
    return w[0] + w.slice(1).toLowerCase();
  });
}

/** Accent/variant-insensitive key for searching: "Møller" -> "moller", "Ærø" -> "aro". */
export function fold(s) {
  if (!s) return '';
  let t = fixMojibake(String(s)).toLowerCase()
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/å/g, 'aa').replace(/ł/g, 'l')
    .replace(/đ/g, 'd').replace(/ð/g, 'd').replace(/þ/g, 'th').replace(/ß/g, 'ss').replace(/œ/g, 'oe').replace(/ı/g, 'i').replace(/ħ/g, 'h').replace(/ŧ/g, 't');
  t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
  // collapse common Scandinavian transliterations so "Aarhus"/"Århus", "Moeller"/"Møller" meet
  t = t.replace(/aa/g, 'a').replace(/ae/g, 'a').replace(/oe/g, 'o');
  return t.replace(/[^a-z0-9]+/g, ' ').trim();
}

export function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
export function humanize(key) { return cap(String(key).replace(/_/g, ' ')); }

// ---------- dates ----------
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  da: ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'],
};
const QUAL = { about: N_('c.'), estimated: N_('est.'), calculated: N_('calc.'), before: N_('before'), after: N_('after') };

const GED_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** The two ends of a date that spans a time ("BET 1900 AND 1905", "FROM MAR 1900 TO 1905"): { between, ends }; null when it does not say both. */
function spanOf(d) {
  const m = /^(BET|FROM)\s.*\s(?:AND|TO)\s+(?:(?:ABT|EST|CAL|BEF|AFT)\.?\s+)?(?:(\d{1,2})\s+)?(?:([A-Z]{3})\s+)?(\d{3,4})\s*$/i.exec(d.raw || '');
  const to = m ? { year: +m[4], month: m[3] ? GED_MONTHS.indexOf(m[3].toUpperCase()) + 1 || undefined : undefined, day: m[2] ? +m[2] : undefined } : d.to ? { year: d.to } : null;
  return to && { between: !m || m[1].toUpperCase() === 'BET', ends: [{ year: d.year, month: d.month, day: d.day }, to] };
}

export function formatDate(d, { short = false } = {}) {
  if (!d) return '';
  if (!d.year) return d.raw || '';
  const span = d.qualifier === 'between' && spanOf(d);
  if (span) {
    const [a, b] = span.ends.map((x) => formatDate(x, { short }));
    if (span.between && !short) return t('between {a} and {b}', { a, b });
    return `${a}${/ /.test(a + b) ? ' – ' : '–'}${b}`;
  }
  const parts = [], da = language() === 'da', M = MONTHS[da ? 'da' : 'en'];
  if (d.day && d.month && !short) parts.push(da ? `${d.day}. ${M[d.month - 1]} ${d.year}` : `${d.day} ${M[d.month - 1]} ${d.year}`);
  else if (d.month && !short) parts.push(`${M[d.month - 1]} ${d.year}`);
  else parts.push(String(d.year));
  const q = d.qualifier && QUAL[d.qualifier];
  return q ? `${t(q)} ${parts[0]}` : parts[0];
}

/** When something was done here (an ISO time), in the reader's own time: the day, or the day and the time. */
export const shortDay = (iso) => (iso ? new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const dayAndTime = (iso) => (iso ? new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** A date as the edit form writes it ("1842-02-23", "about 1842"), to read. */
export function dateText(s) {
  const m = /^(?:(about|before|after|estimated) )?(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(String(s ?? ''));
  if (m) return formatDate({ qualifier: m[1], year: +m[2], month: m[3] ? +m[3] : undefined, day: m[4] ? +m[4] : undefined });
  const r = /^(?:BET|FROM)\s+(?:(\d{1,2})\s+)?(?:([A-Z]{3})\s+)?(\d{3,4})\s+(?:AND|TO)\s/.exec(String(s ?? ''));   // a span, as the tree has it
  return r ? formatDate({ raw: String(s), qualifier: 'between', year: +r[3], month: r[2] ? GED_MONTHS.indexOf(r[2]) + 1 || undefined : undefined, day: r[1] ? +r[1] : undefined }) : String(s ?? '');
}

/** The name of who made a change, as the server gives it: a person's own, or Claude for what an agent did. */
export function whoDid(name) {
  const m = /^agent:.*?(?: \(for (.+)\))?$/.exec(name || '');
  return !m ? t(name) : m[1] ? t('Claude, for {name}', { name: m[1] }) : 'Claude';
}

export function yearOf(ev) { return ev?.date?.year ?? null; }

/** Sort key for an event date; undated events get null. */
export function dateKey(d) {
  if (!d?.year) return null;
  return d.year * 10000 + (d.month || 0) * 100 + (d.day || 0);
}

export function ageBetween(a, b) {
  if (!a?.year || !b?.year) return null;
  let age = b.year - a.year;
  if (a.month && b.month && (b.month < a.month || (b.month === a.month && a.day && b.day && b.day < a.day))) age--;
  return age >= 0 && age < 130 ? age : null;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** "3 photos": the number and the word for it, in the site's language. */
export function plural(n, one, many = one + 's') { return `${n} ${t(n === 1 ? one : many)}`; }
