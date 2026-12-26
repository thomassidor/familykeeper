// Names and places as search keys, so that one spelling finds the others in transcribed records (records.mjs).
//
//   soundKey(word)       letters that were written for one another become one: Kjøbing = Købing, Christoffer = Kristoffer,
//                        Wiborg = Viborg, Lauritz = Laurits, Aarhus = Århus, Anna = Ane
//   nameKeys(text)       the keys of a name: "n" and the key for each word, or for a patronymic "p" and the key of the
//                        father's name, so Iversdatter, Iversdtr., Iversen and Iverssøn are one
//   placeKeys(text)      the keys of a place, without the words for parish, county and so on
//   otherNames(key, use) the keys of names that stand for the same one (packs/records/names-*.json: Peder, Peter, Per);
//                        use 'books': also the lists that are only for the books read whole (Wojciech, Adalbertus)
//   sameFamily(a, b)     are two keys one surname in Polish: Kowalowa, Kowalówna, Kowalów and Kowal, Nowicka, Nowickich and Nowicki
//   wordsOf(text)        the words of a name or a place, in small letters
//   nearKey(a, b)        letters that differ between two keys, 3 when they are further apart
//
// The key of a word is in the index (records-import.mjs), so a change to soundKey needs KEYS raised: a set made with
// other keys has to be imported again. The lists of names are read when searching, and can change at any time.

import { recordPacks } from './record-packs.mjs';

export const KEYS = 1;

const seen = new Map();   // the same words come back all the time, in an import of millions of rows above all
const remember = (k, v) => { if (seen.size > 200000) seen.clear(); seen.set(k, v); return v; };

export function soundKey(word) {
  const had = seen.get(word);
  if (had !== undefined) return had;
  const s = String(word).toLowerCase().normalize('NFC')
    .replace(/[æä]/g, 'e').replace(/[øöœ]/g, 'o').replace(/å/g, 'a').replace(/ü/g, 'y').replace(/ß/g, 'ss').replace(/ł/g, 'l').replace(/[ðđ]/g, 'd').replace(/þ/g, 't')
    .normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/sch(?=[mlnw])/g, 's').replace(/sch/g, 'sk').replace(/ph/g, 'f').replace(/th|dt/g, 't').replace(/ch|ck/g, 'k').replace(/gh/g, 'g').replace(/hv/g, 'v')
    .replace(/qu|qv/g, 'kv').replace(/x/g, 'ks').replace(/z/g, 's').replace(/w/g, 'v').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
    .replace(/ae/g, 'e').replace(/oe/g, 'o').replace(/([kg])j(?=[aeou])/g, '$1').replace(/[jy]/g, 'i').replace(/ie/g, 'i').replace(/([kg])i(?=[aou])/g, '$1').replace(/ai/g, 'ei')
    .replace(/(.)\1+/gu, '$1');
  const end = s.length > 2 ? s.replace(/s$/, '').replace(/nd$/, 'n').replace(/ld$/, 'l').replace(/a$/, 'e') : s;
  return remember(word, end || s);
}

const PATRONYM = /^(.{2,}?)s?(?:s[eoø]n|datt?er|daatt?er|dott?er|dt+r|dt|datr)$/u;
export const wordsOf = (text) => String(text ?? '').toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The father's name in a patronymic ("iversdatter" gives "iver"), or null. */
const father = (w) => w.match(PATRONYM)?.[1] ?? w.match(/^(.{2,})sdr?$/)?.[1] ?? null;

function wordKey(w) {
  const had = seen.get(`:${w}`);
  if (had !== undefined) return had;
  const f = father(w);
  return remember(`:${w}`, f ? `p${soundKey(f)}` : `n${soundKey(w)}`);
}

export function nameKeys(text) {
  const out = [];
  for (const w of wordsOf(text)) {
    // "Ivers Datter", "Ivers Dtr."
    if (/^(datter|dtr|søn|sen)$/.test(w) && out.length) out[out.length - 1] = `p${out.at(-1).slice(1)}`;
    else out.push(wordKey(w));
  }
  return out;
}

const PLACE_WORDS = new Set(['sogn', 'sogne', 's', 'amt', 'a', 'herred', 'h', 'købstad', 'kjøbstad', 'landdistrikt', 'landsogn', 'by', 'parish', 'county', 'district', 'town', 'city', 'village', 'socken', 'sokn', 'län', 'fylke', 'kreis', 'kirchspiel', 'gmina', 'parafia', 'powiat', 'in', 'i', 'of', 'the']);
export function placeKeys(text) {
  const all = wordsOf(text), own = all.filter((w) => !PLACE_WORDS.has(w));
  return [...new Set((own.length ? own : all).map(soundKey))];
}

const same = {};
/** The keys that stand for the same name as this one ("npeder": itself, "npeter", "nper" …), itself first. */
export function otherNames(key, use = 'records') {
  if (!same[use]) {
    const all = same[use] = new Map();
    for (const list of recordPacks().filter((p) => !p.only || p.only === use).flatMap((p) => p.names || [])) {
      const keys = [...new Set(list.map((n) => soundKey(n)))];
      for (const k of keys) all.set(k, [...new Set([...(all.get(k) || []), ...keys])]);
    }
  }
  const kind = key[0], k = key.slice(1);
  return [key, ...(same[use].get(k) || []).filter((x) => x !== k).map((x) => `${kind}${x}`)];
}

// what a Polish surname gets for a wife (-owa, -ka, -icha), a daughter (-ówna) or a couple (-ów), as soundKey writes it
const ENDINGS = ['ovne', 'ove', 'ike', 'ke', 'ov'];
/** Two keys of one surname, one with such an ending beside the plain one or another. The key of the first kind only, never a patronymic's. */
export function sameFamily(a, b) {
  if (a[0] !== 'n' || b[0] !== 'n' || a === b) return false;
  const adjective = (k) => k.match(/^(.{4,}k)(?:[ei]|ik)$/)?.[1];   // -ski, -ska, -skich; -cki, -cka, -ckich
  if (adjective(a) && adjective(a) === adjective(b)) return true;
  const men = (k) => [k, `${k}s`, k.replace(/e$/, ''), k.replace(/ek$/, 'k')];   // Tokarz (soundKey drops the end), Tokarzowa; Sikora, Sikorowa; Dudek, Dudkowa
  const plain = (k) => ENDINGS.filter((x) => k.endsWith(x) && k.length - x.length >= 4).map((x) => k.slice(0, -x.length));
  const [wa, wb] = [plain(a), plain(b)];
  return wa.some((x) => men(b).includes(x) || wb.includes(x)) || wb.some((x) => men(a).includes(x));
}

export function nearKey(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (next[j] < least) least = next[j];
    }
    if (least > max) return max + 1;
    row = next;
  }
  return Math.min(row[b.length], max + 1);
}
