// Compares the tree with the censuses kept on the site in a process of its own (familykeeper records match), so that the site
// keeps answering: it takes a minute or so for each census and some 350 MB of memory (core/research/census-match.mjs).
//
//   censusMatcher(db)   one for each database: { start(), whenDue(), stop(), state() }

import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { APP_ROOT } from '../core/config.mjs';
import { matchState, matchDue, matchStarts, matchEnded } from '../core/research/census-match.mjs';
import { fetchState, isFetching } from '../core/research/records-fetch.mjs';

const matchers = new WeakMap();

export function censusMatcher(db) {
  if (matchers.has(db)) return matchers.get(db);
  let child = null;
  matchEnded(db);   // what ran before the site was started again does not run any more
  const it = {
    state: () => matchState(db),
    stop() { if (child) { child.stopped = true; child.kill(); } },
    start() {
      if (child) return;
      const mine = child = spawn(process.execPath, ['--max-old-space-size=448', path.join(APP_ROOT, 'bin', 'familykeeper.mjs'), 'records', 'match', '--db', db.file], { stdio: ['ignore', 'ignore', 'pipe'] });
      // the site itself goes first
      try { os.setPriority(mine.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not here */ }
      if (mine.pid) matchStarts(db, mine.pid);
      let said = '';
      mine.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
      const over = (code) => {
        if (child !== mine) return;
        child = null;
        if (code && said.trim()) console.warn(`censuses: ${said.trim()}`);
        try { matchEnded(db, mine.stopped ? 'waiting' : 'stopped'); } catch (e) { console.warn(`censuses: ${e.message}`); }
      };
      mine.on('error', () => over(1));
      mine.on('exit', over);
    },
    whenDue() {
      try { if (!child && !isFetching(fetchState(db)) && matchDue(db)) it.start(); } catch (e) { console.warn(`censuses: ${e.message}`); }
    },
  };
  matchers.set(db, it);
  return it;
}
