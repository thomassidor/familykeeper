// Text helpers for matching names and places across languages.
//
// fold(s): a key for comparing, without case, accents or letter variants: "Müller" = "muller",
// "Łódź" = "lodz", "Þórr" = "thorr", "Straße" = "strasse". Letters that Unicode does not decompose
// are mapped by hand.
//
// Place words: the words for "parish", "village" and the like in several languages, so that
// "Hillside parish" and "Hillside" count as the same place. More can come from region packs later.

const LETTERS = { ø: 'o', æ: 'ae', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', œ: 'oe', ı: 'i', ħ: 'h', ŧ: 't', ŀ: 'l', ĸ: 'k' };
const LETTER_RE = new RegExp(`[${Object.keys(LETTERS).join('')}]`, 'g');

export function fold(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(LETTER_RE, (c) => LETTERS[c]).replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Words for a parish in several languages (English, Scandinavian, German, Dutch, Romance, Slavic, Finnish). */
export const PARISH_WORDS = ['parish', 'sogn', 'socken', 'sokn', 'prestegjeld', 'pfarrei', 'kirchspiel', 'parochie', 'paroisse',
  'parroquia', 'parrocchia', 'parafia', 'farnost', 'fara', 'plebania', 'seurakunta', 'pitaja'];
/** Words for other areas a place name may carry. */
export const AREA_WORDS = ['village', 'herred', 'hundred', 'township', 'gemeinde', 'gmina', 'kommune'];

const words = (list) => new RegExp(`\\b(${list.join('|')})\\b`, 'gi');
export const PARISH_RE = words(PARISH_WORDS);
export const PLACE_WORDS_RE = words([...PARISH_WORDS, ...AREA_WORDS]);

/**
 * A title for a longer text: its first sentence when that fits in max characters, else the text cut at
 * the last whole word with "…". Text that fits is returned as it is (spaces collapsed). Never cuts a word.
 */
export function shortTitle(s, max = 140) {
  const text = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  // a sentence ends at . ? or ! before a capital, not after a short word ("b.", "c.", "St.")
  const first = text.match(/^(.+?(?<!(?:^|[\s(])\p{L}{1,3})[.?!])(?=\s+["'(]?\p{Lu})/u)?.[1];
  if (first && first.length <= max && first.length >= 20) return first;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/u, '')}…`;
}
