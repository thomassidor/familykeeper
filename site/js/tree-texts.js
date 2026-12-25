// Every text of the tree that somebody wrote in words: life stories, notes (those on events too), findings, the
// background of the research, captions, albums and occupations. Names, places, dates and quotes from records are left out: they are shown as they are.
// Used by the server to see what has no translation yet and to pick what a page needs (core/research/
// translate.mjs), and by the site to put the translations in (data.js).

const arr = (x) => (Array.isArray(x) ? x : []);
const values = (x) => Object.values(x && typeof x === 'object' ? x : {});
const WORDS = ['occupation', 'education'];   // events whose value is words

/**
 * Calls f(text, { kind, people, near }) on each text and puts what it gives in its place; where that differs, the
 * object keeps the text as it was in `written`. kind: 'story', 'finding', 'photo', 'word' or 'open' (the open questions of a research group); people: the ids
 * of whom it is about; near: the texts it stands with (a title with its description). Changes `tree` in place.
 */
export function mapTreeTexts(tree, f) {
  const put = (o, keys, kind, people = []) => {
    if (!o || typeof o !== 'object') return;
    const near = keys.map((k) => o[k]).flat().filter((s) => typeof s === 'string').join(' ');
    for (const k of keys) {
      const v = o[k], one = (s) => (typeof s === 'string' && s.trim() ? f(s, { kind, people, near }) : s);
      const to = Array.isArray(v) ? v.map(one) : one(v);
      if (Array.isArray(v) ? to.every((x, i) => x === v[i]) : to === v) continue;
      (o.written ??= {})[k] ??= v;
      o[k] = to;
    }
  };
  const photo = (m, people = []) => put(m, m?.caption ? ['caption'] : ['title'], 'photo', [...people, ...arr(m?.tagged)]);
  for (const p of values(tree.people)) {
    const who = [p.id];
    put(p, ['story', 'about', 'notes'], 'story', who);
    arr(p.occupations).forEach((x) => put(x, ['title'], 'word', who));
    arr(p.events).forEach((e) => { if (WORDS.includes(e?.type)) put(e, ['value'], 'word', who); put(e, ['note'], 'story', who); });
    arr(p.media).forEach((m) => photo(m, who));
    put(p.research, ['narrative'], 'finding', who);
    for (const x of arr(p.research?.findings)) {
      put(x, ['title', 'description', 'tell', 'conflictsWith', 'conflictResolved'], 'finding', who);
      arr(x?.images).forEach((m) => put(m, ['caption'], 'finding', who));
    }
    arr(p.dataNotes).forEach((x) => put(x, ['note'], 'finding', who));
    arr(p.corrections).forEach((x) => put(x, ['title', 'why'], 'finding', who));
  }
  for (const g of values(tree.research?.groups)) { put(g, ['summary'], 'finding', arr(g?.people)); put(g, ['openQuestions'], 'open', arr(g?.people)); }
  for (const f of values(tree.families)) arr(f?.events).forEach((e) => put(e, ['note'], 'story', [f.husband, f.wife].filter(Boolean)));
  for (const c of arr(tree.research?.context)) put(c, ['title', 'text'], 'finding', arr(c?.appliesTo));
  for (const x of arr(tree.research?.places)) put(x, ['note', 'text'], 'finding', arr(x?.appliesTo));
  for (const set of values(tree.albums)) {
    put(set, ['title', 'about'], 'photo');
    for (const a of arr(set?.albums)) { put(a, ['title', 'about'], 'photo'); arr(a?.photos).forEach((m) => photo(m)); }
  }
  return tree;
}
