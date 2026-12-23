// A blocked archive with a test query is used again only once the query's answer shows what it should
// (runCanary, fetcher.mjs). Somebody has to choose that query; these are suggestions for the owner, from what
// the research found there while it still worked: a search it cited for a sure finding, with words that
// the record has and the search does not name (a page that only repeats the search would show those too).
//
//   needsTestQuery(source)        blocked, wants a test query, and has none
//   testQueries(db, source)       [{ url, mustMatch: [word, …], finding, title, person }]

import { treeJson } from '../materialize.mjs';
import { fold } from '../text.mjs';
import * as S from './store.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const PLAIN = /^[A-Za-z]{4,}$/;   // no accents: a page may write those in other ways (&oacute;, \u00f3)

export const needsTestQuery = (s) => s.state === 'blocked' && s.access === 'open' && Boolean(s.canary) && !s.canary.url;

export function testQueries(db, source, { max = 3, tree = JSON.parse(treeJson(db).json) } = {}) {
  const out = [];
  for (const [person, p] of Object.entries(tree.people)) for (const f of arr(p.research?.findings)) {
    if (f.rejected || !['confirmed', 'probable'].includes(f.confidence)) continue;
    for (const s of arr(f.sources)) {
      let u;
      try { u = new URL(s.url); } catch { continue; }
      if (!u.search || arr(f.unverifiedSources).includes(s.url) || S.sourceForHost(db, u.hostname)?.id !== source.id || out.some((x) => x.url === s.url)) continue;
      const asked = fold([...u.searchParams.values()].join(' ')), site = fold([source.name, ...source.domains].join(' '));
      const words = (x) => [...new Set(String(x || '').split(/[^\p{L}]+/u))].filter((w) => PLAIN.test(w) && /^[A-Z]/.test(w) && !asked.includes(fold(w)) && !site.includes(fold(w)));
      // names in the record's own words, up to three, as made-up data can hit on one; else one the finding gives
      // (the tree may spell it another way)
      const mustMatch = words(f.quote).slice(0, 3);
      if (!mustMatch.length) mustMatch.push(...words([f.relative?.name, p.name?.full].join(' ')).slice(0, 1));
      if (mustMatch.length) out.push({ url: s.url, mustMatch, finding: f.id, title: f.title, person, sure: f.confidence === 'confirmed' });
    }
  }
  return out.sort((a, b) => Number(b.sure) - Number(a.sure)).slice(0, max).map(({ sure, ...x }) => x);
}
