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
const PARISH_WORDS = ['parish', 'sogn', 'socken', 'sokn', 'prestegjeld', 'pfarrei', 'kirchspiel', 'parochie', 'paroisse',
  'parroquia', 'parrocchia', 'parafia', 'farnost', 'fara', 'plebania', 'seurakunta', 'pitaja'];
/** Words for other areas a place name may carry. */
const AREA_WORDS = ['village', 'herred', 'hundred', 'township', 'gemeinde', 'gmina', 'kommune'];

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

// words that say nothing about which question a lead asks
const STOP = new Set(['the', 'and', 'for', 'from', 'with', 'his', 'her', 'their', 'who', 'what', 'where', 'when', 'which', 'was', 'were', 'are', 'did', 'does', 'that', 'this', 'into', 'about', 'find', 'search', 'look', 'check', 'any', 'other', 'more']);
const keyWords = (s) => new Set(fold(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w)));

/** How many words with a meaning two texts share, and what part of the shorter one that is. */
export function sharedWords(a, b) {
  const x = keyWords(a), y = keyWords(b), n = [...x].filter((w) => y.has(w)).length;
  return { n, part: n / Math.max(1, Math.min(x.size, y.size)) };
}

/**
 * Do two lead titles or questions ask the same thing? Their telling words overlap: 60% of all of them,
 * or 80% of the shorter one's (when it has three or more; not with `whole`, for when a wrong yes costs more
 * than a wrong no: a short title's words can all be in a longer one that asks something else). "Find Anna's baptism in Hillside 1850" ≈ "Anna baptism Hillside parish 1850".
 */
export function similarText(a, b, { whole = false } = {}) {
  const x = keyWords(a), y = keyWords(b);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  const small = Math.min(x.size, y.size);
  return both / (x.size + y.size - both) >= 0.6 || (!whole && small >= 3 && both / small >= 0.8);
}

// Every country by its name in English, in Danish and in its own main language (Sweden, Sverige; Germany, Tyskland,
// Deutschland), folded. Made when first asked for. Not the smallest parts of the world, whose names are also in the names of other places.
let countries = null;
function countryNames() {
  const out = new Set(['usa', 'u s a', 'united states of america', 'uk', 'great britain', 'dk', 'england', 'scotland', 'skotland', 'wales', 'northern ireland', 'nordirland', 'holland'].map(fold));
  const names = (lang) => new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' });
  const known = [names('en'), names('da')];
  for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
    const code = String.fromCharCode(a, b);
    if (!known[0].of(code) || /^(JE|GG|IM|ZZ|XA|XB|EU|EZ|UN|QO)$/.test(code)) continue;
    const own = new Intl.Locale(`und-${code}`).maximize().language;
    for (const d of [...known, ...(own && own !== 'und' ? [names(own)] : [])]) { const n = fold(d.of(code)); if (n) out.add(n); }
  }
  return out;
}
/** A place without its country: "Uppsala, Sweden" and "Uppsala Sverige" give "Uppsala", and a country alone gives "". */
export function withoutCountry(place) {
  countries ||= countryNames();
  return String(place || '').split(/[,;()]+/).map((part) => {
    const words = part.trim().split(/\s+/), last = fold(words.at(-1));
    if (countries.has(fold(part))) return '';
    return words.length > 1 && !/^new$/i.test(words[0]) && countries.has(last) ? words.slice(0, -1).join(' ') : part.trim();
  }).filter(Boolean).join(', ');
}
