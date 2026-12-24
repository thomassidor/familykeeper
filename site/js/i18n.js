// The site's language. The English text in the code is the key: t('Life events') gives the Danish from
// i18n/da.js when the site is in Danish, else the English as written. {name} in a text is filled from
// `vars`. tn(n, one, many) picks the form for n ({n} is the number). The language is the reader's own
// choice (on their account and in this browser), else the site's setting site.locale, else English.
//
// test/i18n.test.mjs checks that every t(), tn() and plural() text in the code has its Danish.

let dict = null, lang = 'en', adminTexts = null;
export const LANGUAGES = { en: 'English', da: 'Dansk' };
const CHOICE = 'fk.lang';

export const chosenLanguage = () => { try { return localStorage.getItem(CHOICE); } catch { return null; } };
/** Load a language: 'da' or 'en'. `admin`: the admin pages' texts too (loadAdminTexts). */
export async function setLanguage(code, { admin = false } = {}) {
  lang = LANGUAGES[code] ? code : 'en';
  adminTexts = null; regions = null;
  // the parts of i18n/da.js, fetched side by side; the admin pages' part only when one opens
  dict = lang === 'da' ? Object.assign({}, ...(await Promise.all([import('./i18n/da-site.js'), import('./i18n/da-pages.js'), import('./i18n/da-more.js')])).map((m) => m.default)) : null;
  if (admin) await loadAdminTexts();
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  return lang;
}
/** The admin pages' texts (i18n/da-admin.js, the biggest part): loaded before an admin page is shown. */
export function loadAdminTexts() {
  if (!dict) return Promise.resolve();
  const into = dict;
  adminTexts ??= import('./i18n/da-admin.js').then((m) => { Object.assign(into, m.default); });
  return adminTexts;
}
/** The reader picked a language (the account menu): keep it in this browser. */
export function chooseLanguage(code) { try { localStorage.setItem(CHOICE, code); } catch { /* private mode */ } }
/** The language to start in: the reader's choice, else the site's (site.locale "da", "da-DK" …), else English. */
export const startLanguage = (siteLocale) => {
  const c = chosenLanguage();
  if (c && LANGUAGES[c]) return c;
  return /^da\b/i.test(siteLocale || '') ? 'da' : 'en';
};
export const language = () => lang;
let regions = null;
/** A place with its country in the reader's language: "Odense, Denmark" -> "Odense, Danmark" (the browser knows them). */
export function placeWords(s) {
  const at = s.lastIndexOf(','), last = s.slice(at + 1).trim();
  if (!regions) {
    regions = new Map();
    const own = new Intl.DisplayNames([lang], { type: 'region' }), all = Object.keys(LANGUAGES).map((l) => new Intl.DisplayNames([l], { type: 'region', fallback: 'none' }));
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
      const code = String.fromCharCode(a, b);
      for (const d of all) { const n = d.of(code); if (n && !regions.has(n.toLowerCase())) regions.set(n.toLowerCase(), own.of(code)); }
    }
    const usa = own.of('US');
    for (const x of ['usa', 'united states of america', 'u.s.a.']) regions.set(x, usa);
  }
  const to = regions.get(last.toLowerCase());
  return !to || to === last ? s : at < 0 ? to : `${s.slice(0, at + 1)} ${to}`;
}
/** For toLocaleDateString and Intl: the language with a region, so dates read the local way. */
export const dateLocale = () => (lang === 'da' ? 'da-DK' : 'en-GB');

let errors = null;
/** A message from the server, in the reader's language: with names and numbers filled in too. */
export async function sayError(s) {
  if (!dict || dict[s]) return t(s);
  errors ??= import('./i18n/da-errors.js').then((m) => {
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // the longest first: "{a} is not there any more." fits many
    const parts = Object.entries(m.default).filter(([k]) => /\{\w\}/.test(k)).sort((a, b) => b[0].length - a[0].length)
      .map(([k, to]) => ({ to, names: [...k.matchAll(/\{(\w)\}/g)].map((x) => x[1]), re: new RegExp(`^${k.split(/\{\w\}/).map(esc).join('([^]+?)')}$`) }));
    return { all: m.default, parts };
  });
  const { all, parts } = await errors;
  const say = (x) => {
    if (dict[x] || all[x]) return dict[x] || all[x];
    for (const p of parts) { const m = p.re.exec(x); if (m) return fill(p.to, Object.fromEntries(p.names.map((n, i) => [n, say(m[i + 1])]))); }
    return x;
  };
  return say(s);
}

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
/** Marks a text for translation where it is defined (a table of labels), to be shown later with t(). */
export const N_ = (s) => s;
export function t(s, vars) { return fill((dict && dict[s]) || s, vars); }
/** "{n} photos": the text for one (n = 1) or for many. */
export function tn(n, one, many, vars) { return t(n === 1 ? one : many, { n, ...vars }); }
/** Static text in the HTML pages: elements marked data-i18n get their text translated. */
export function translatePage(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.dataset.i18nKey ??= el.textContent.trim();
    el.textContent = t(el.dataset.i18nKey);
  }
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    for (const a of el.dataset.i18nAttr.split(',')) {
      const k = `i18n${a.trim().replace(/(^|-)(\w)/g, (m, d, c) => c.toUpperCase())}`;   // aria-label -> i18nAriaLabel
      el.dataset[k] ??= el.getAttribute(a) || '';
      el.setAttribute(a, t(el.dataset[k]));
    }
  }
}
