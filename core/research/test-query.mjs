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
/** The names in a text: words with a capital, of four letters or more. */
const names = (x) => [...new Set(String(x || '').split(/[^\p{L}]+/u).filter((w) => /^\p{Lu}\p{L}{3,}$/u.test(w)))];

export const needsTestQuery = (s) => s.state === 'blocked' && s.access === 'open' && Boolean(s.canary) && !s.canary.url;

export function testQueries(db, source, { max = 3, tree = JSON.parse(treeJson(db).json) } = {}) {
  const out = [];
  for (const [person, p] of Object.entries(tree.people)) for (const f of arr(p.research?.findings)) {
    if (f.rejected || !['confirmed', 'probable'].includes(f.confidence)) continue;
    // a title starts with what the record is ("Baptism of …", "Son … married …"), which is no name
    const title = String(f.title || '').replace(/^\P{L}*\p{L}+/u, ''), about = ` ${fold([f.title, p.name?.full, f.relative?.name].join(' '))} `;
    for (const s of arr(f.sources)) {
      let u;
      try { u = new URL(s.url); } catch { continue; }
      if (!u.search || arr(f.unverifiedSources).includes(s.url) || S.sourceForHost(db, u.hostname)?.id !== source.id || out.some((x) => x.url === s.url)) continue;
      // a finding may cite searches for other people too: this one must be about whom the finding is about
      const values = [...u.searchParams.values()].join(' ');
      if (!names(values).length || !names(values).every((w) => about.includes(` ${fold(w)} `))) continue;
      const known = fold([values, source.name, ...source.domains].join(' '));
      const unasked = (x) => names(x).filter((w) => !known.includes(fold(w))).slice(0, 3);
      // the title says it as the archive does more often than a quote, which may be from the scan
      const fromTitle = unasked(title), mustMatch = fromTitle.length ? fromTitle : unasked(f.quote);
      if (mustMatch.length) out.push({ url: s.url, mustMatch, finding: f.id, title: f.title, person, rank: (f.confidence === 'confirmed' ? 1 : 0) + (fromTitle.length ? 2 : 0) + mustMatch.length });
    }
  }
  return out.sort((x, y) => y.rank - x.rank).slice(0, max).map(({ rank, ...x }) => x);
}
