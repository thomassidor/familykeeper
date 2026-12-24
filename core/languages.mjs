// The languages of a site. The interface has those of site/js/i18n.js; what people and the research write is
// in the one it was written in, and is translated into the others (core/research/translate.mjs).
//
//   site.languages   the languages everything should be in: "da, en" (codes or names). Not set: the site's
//                    own (site.locale) and the one the research is written in (research.language)

import { LANGUAGES } from '../site/js/i18n.js';

const NAMES = new Map(Object.entries(LANGUAGES).flatMap(([code, own]) => [
  [own.toLowerCase(), code],
  ...Object.keys(LANGUAGES).map((l) => [new Intl.DisplayNames([l], { type: 'language' }).of(code).toLowerCase(), code]),
]));
/** "da", "da-DK", "Danish", "Dansk" -> "da"; null for one the site does not have. */
export function languageCode(x) {
  const s = String(x || '').trim().toLowerCase();
  return NAMES.get(s) || (LANGUAGES[s.split(/[-_]/)[0]] ? s.split(/[-_]/)[0] : null);
}
/** "da" -> "Danish". */
export const languageName = (code) => new Intl.DisplayNames(['en'], { type: 'language' }).of(code);

export function siteLanguages(db) {
  const s = db.settings(), list = String(s['site.languages'] || '').split(/[^\p{L}_-]+/u).map(languageCode).filter(Boolean);
  if (list.length) return [...new Set(list)];
  return [...new Set([languageCode(s['site.locale']) || 'en', languageCode(s['research.language'] || 'English')].filter(Boolean))];
}

// words only one of them has (not "for", "at", "i", "by", "her", "to" …)
const ONLY = {
  en: 'the and of was were with from his born died who which that is as married this not are has had their she he it but been'.split(' '),
  da: 'og af var blev med fra hans hendes født døde som der er til det et på gift ikke den har hun han de en efter ved'.split(' '),
};
/** The language a text is surely in, or null: a short one, or names only. */
export function guessLanguage(text) {
  const words = String(text).toLowerCase().match(/\p{L}+/gu) || [];
  const n = Object.entries(ONLY).map(([code, list]) => [code, words.filter((w) => list.includes(w)).length]).sort((a, b) => b[1] - a[1]);
  return n[0][1] >= 2 && n[0][1] >= n[1][1] * 4 ? n[0][0] : null;
}
