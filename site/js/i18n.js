// The site's language. The English text in the code is the key: t('Life events') gives the Danish from
// i18n/da.js when the site is in Danish, else the English as written. {name} in a text is filled from
// `vars`. tn(n, one, many) picks the form for n ({n} is the number). The language is the reader's own
// choice (the account menu, kept in this browser), else the site's setting site.locale, else English.
//
// test/i18n.test.mjs checks that every t(), tn() and plural() text in the code has its Danish.

let dict = null, lang = 'en', adminTexts = null;
export const LANGUAGES = { en: 'English', da: 'Dansk' };
const CHOICE = 'fk.lang';

export const chosenLanguage = () => { try { return localStorage.getItem(CHOICE); } catch { return null; } };
/** Load a language: 'da' or 'en'. `admin`: the admin pages' texts too (loadAdminTexts). */
export async function setLanguage(code, { admin = false } = {}) {
  lang = code === 'da' ? 'da' : 'en';
  adminTexts = null;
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
/** For toLocaleDateString and Intl: the language with a region, so dates read the local way. */
export const dateLocale = () => (lang === 'da' ? 'da-DK' : 'en-GB');

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
/** Marks a text for translation where it is defined (a table of labels), to be shown later with t(). */
export const N_ = (s) => s;
export function t(s, vars) { return fill((dict && dict[s]) || s, vars); }
/** "{n} photos": the text for one (n = 1) or for many. */
export function tn(n, one, many, vars) { return t(n === 1 ? one : many, { n, ...vars }); }
/** The Danish for a text, or undefined (tests, and messages from the server). */
export const translated = (s) => (dict ? dict[s] : s);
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
