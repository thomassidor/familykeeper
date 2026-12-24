// Search in what is written on the site, beside names and facts (data.js): photo captions, the stories about
// people, and what the research found. Memories and comments are on the server (/api/memories/search). Every word typed must be in the
// text, as the start of a word (or anywhere in one, from three letters on).
//
//   searchTexts(query)   { photos: [ph], stories: [{ p, excerpt }], findings: [{ p, f, excerpt }] }
//   excerpt(text, query) a piece of the text around the first word found
import { fold } from './util.js';
import * as D from './data.js';
import { storyPlain } from './story.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const wordsOf = (q) => fold(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const matches = (hay, words) => words.every((w) => hay.startsWith(w) || hay.includes(` ${w}`) || (w.length >= 3 && hay.includes(w)));
const plain = (s) => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

let index = null, version = null;
function build() {
  if (index && version === D.version()) return index;
  index = { photos: [], stories: [], findings: [] };
  for (const ph of D.allPhotos()) {
    const { m } = ph;
    // the names of who is in it are found through the people
    const text = [m.caption, m.title, m.written?.caption, m.written?.title, m.location, m.event, ...ph.albums.map((a) => a.title)].filter(Boolean).join(' · ');
    if (text) index.photos.push({ hay: plain(text), ph });
  }
  for (const p of D.allPeople()) {
    if (D.isPrivate(p)) continue;
    const story = [].concat(storyPlain(p.story) || [], p.about || [], arr(p.notes), storyPlain(p.written?.story) || [], p.written?.about || [], arr(p.written?.notes)).filter((x) => typeof x === 'string').join('\n');
    if (story.trim()) index.stories.push({ hay: plain(story), p, text: story });
    for (const f of arr(p.research?.findings)) {
      if (f.rejected) continue;
      const text = [f.title, f.description, f.relative?.name, f.written?.title, f.written?.description].filter(Boolean).join(' · ');
      index.findings.push({ hay: plain(text), p, f, text: f.description || f.title || '' });
    }
  }
  version = D.version();
  return index;
}

export function searchTexts(query) {
  const words = wordsOf(query);
  if (!words.length || (words.length === 1 && words[0].length < 2)) return { photos: [], stories: [], findings: [] };
  const ix = build();
  const hits = (list) => list.filter((x) => matches(x.hay, words));
  return {
    photos: hits(ix.photos).map((x) => x.ph),
    stories: hits(ix.stories).map(({ p, text }) => ({ p, excerpt: excerpt(text, query) })),
    findings: hits(ix.findings).map(({ p, f, text }) => ({ p, f, excerpt: excerpt(text, query) })),
  };
}

export function excerpt(text, query, size = 180) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= size) return s;
  const words = wordsOf(query);
  // the first word of the text that one of the typed ones is found in
  let at = 0;
  for (const m of s.matchAll(/[\p{L}\p{N}]+/gu)) { const w = fold(m[0]); if (words.some((q) => w.startsWith(q) || (q.length >= 3 && w.includes(q)))) { at = m.index; break; } }
  let from = Math.max(0, at - Math.round(size / 3));
  if (from) from = s.indexOf(' ', from) + 1;
  const cut = s.slice(from, from + size);
  const end = from + size < s.length ? cut.replace(/\s+\S*$/, '') : cut;
  return `${from ? '… ' : ''}${end}${from + size < s.length ? ' …' : ''}`;
}
