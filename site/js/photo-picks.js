// A few photos drawn at random for the start page, each with a text: what is written about it, or else who is in it, and
// under it the year, the place and those the text does not name.
//
//   pickPhotos(list, n, random)   n of [{ caption, people: [{ id }], … }]: those with something to say, not the same people twice
//   textOf(photo)                 { text, names, year, place } of { caption, people: [{ id, name, given }], year, place }

/** A caption that says something: not the name a camera or a scanner gave the file. */
export const says = (c) => { const s = String(c || '').trim(); return s.length > 2 && /\p{L}{2}/u.test(s) && !/\.(jpe?g|png|gif|webp|tiff?|bmp|heic)$/i.test(s) && !/^(img|dsc|dscn|pxl|scan|image|photo|picture|screenshot|unnamed|foto)?[\s_-]*[\d_\s().-]*$/i.test(s); };

export function pickPhotos(list, n, random = Math.random) {
  const able = list.filter((x) => says(x.caption) || x.people.length);
  // one with a text of its own comes more often than one with only names
  const order = able.map((x) => [random() * (says(x.caption) ? 1 : 0.5), x]).sort((a, b) => b[0] - a[0]).map(([, x]) => x);
  const out = [], seen = new Set();
  for (const x of order) {
    if (out.length === n) break;
    if (x.people.some((p) => seen.has(p.id))) continue;
    x.people.forEach((p) => seen.add(p.id)); out.push(x);
  }
  // a small family has not enough different people: then the same ones again
  for (const x of order) { if (out.length === n) break; if (!out.includes(x)) out.push(x); }
  return out;
}

const plain = (s) => ` ${String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
export function textOf({ caption, people, year = null, place = null }) {
  const own = says(caption), said = own ? plain(caption) : '';
  const has = (w) => Boolean(w) && said.includes(plain(w));
  return { text: own ? String(caption).trim() : null,
    names: people.filter((p) => !own || !has(String(p.given || p.name || '').split(/\s+/)[0])).map((p) => p.name),
    year: year && !has(String(year)) ? year : null, place: place && !has(String(place).split(',')[0]) ? place : null };
}
