// /api/admin/research/… changes: the controls on Admin → Research runs. Reads are in server/research.mjs.
//
//   POST   pause | resume                 the pause switch
//   PUT    mode            {mode}         manual | supervised | autonomous
//   PUT    budget          {key: value}   research.budget.* settings
//   POST   round                          start a round with the built-in runner (Claude API), in the background
//   POST   round/close                    end the running round (tasks stop, what they recorded is kept)
//   POST   tasks/:id/stop                 stop one task
//   POST   proposals/:id/approve|reject   the needs-you queue   {note, apply?: false (a tree fix: only record it), story?: the text as the admin wants it, family?: 'new' | id (where its spouse goes)}
//   PUT    proposals/:id/photos?name=     a photo with the answer to a question; the body is the file
//   POST   proposals/:id/aside            a tree fix about somebody who may be in the tree already: the research finds out first
//   POST   proposals/:id/research         a question that is research after all: it becomes a lead
//   POST   proposals/:id/confirm|reopen   what an agent decided: it stands, or it goes back to the queue
//                                         (or the cross-check answered: back to the queue)
//   POST   together        {items: [{id, stamp}]}  approve the tree fixes the owner ticked, as the page showed them
//   POST   certain         {ids}          approve the tree fixes the plain rules are certain of (those the page showed)
//   POST   confirm         {ids}          confirm several decisions of an agent
//   PUT    focus           {focus: ['area:<id>' | 'line:<id>']}  the directions of the plan that go first, in this order
//   POST   pictures | pictures/stop       fetch the pictures of sources that older findings lack, in the background
//   PUT    sources/:id     {state, access, policy, canary, notes}
//   GET    records-fetch                  the records the site can fetch itself, and how far it is
//   POST   records-fetch   {pack, sets, agree}   fetch these sets, once the terms are agreed to; DELETE stops it
//   GET    likely                         the households that may be somebody's (core/research/census-match.mjs);
//          likely/household?record=       one of them, with everybody in it
//   POST   likely/run                     compare the tree with the censuses now
//   POST   likely/lead | likely/no | likely/undo   {record, people?}  it becomes a lead; it is not them; it may be them after all
//   PUT    stories         {share}  the percentage of the tasks that goes to stories (core/research/gaps.mjs)
//   PUT    leads/:id       {state, note?, answer? (what the owner tells the research about it)}

import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { addAnswerPhoto, questionToLead } from '../core/research/questions.mjs';
import { ToolError } from '../core/research/fetcher.mjs';
import { recordSets, removeSet, takePart, PART } from '../core/research/records.mjs';
import { fetchPacks, fetchState, fetchProblem, interrupted, clearFetched, starts } from '../core/research/records-fetch.mjs';
import { likely, household, answerMatch, matchToLead, censuses } from '../core/research/census-match.mjs';
import { censusMatcher } from './census-match.mjs';
import { APP_ROOT } from '../core/config.mjs';
import { uploadKind } from '../core/media-edit.mjs';
import { undoCrossCheck, isCrossChecked } from '../core/research/crosscheck.mjs';
import { startPictures, stopPictures, pictureJob } from '../core/research/source-images.mjs';
import { setFocus } from '../core/research/focus.mjs';
import { policy, MODES } from '../core/research/policy.mjs';

const BUDGET_KEYS = ['tasksPerRound', 'requestsPerRound', 'requestsPerDay', 'usdPerTask', 'usdPerRound', 'usdPerDay'];
/** A budget value that can be saved: whole numbers for tasks and requests, any amount above 0 for dollars. */
const okBudget = (k, v) => { const n = Number(v); return n > 0 && n <= 100000 && (k.startsWith('usd') || Number.isInteger(n)); };
const LEAD_STATES = ['ready', 'waiting', 'someday', 'blocked', 'needs-human', 'done', 'dropped'];
const ACCESS = ['open', 'owner', 'login', 'forbidden'];
const POLICY_KEYS = { minIntervalSec: [1, 3600], maxPerTask: [1, 2000], maxParallelTasks: [1, 10], cooldownSec: [0, 86400 * 7], dailyCap: [1, 100000] };

export function createResearchApi({ svc, json, readJson }) {
  const db = svc.db;
  let running = null;   // the round the built-in runner is working on
  let fetching = null;  // the process that fetches records
  const matcher = censusMatcher(db);
  interrupted(db);
  const fetchInfo = () => ({ packs: fetchPacks(), state: fetchState(db) });
  function startFetch({ pack, sets, actor }) {
    const child = fetching = spawn(process.execPath, ['--max-old-space-size=448', path.join(APP_ROOT, 'bin', 'familykeeper.mjs'), 'records', 'fetch', pack, '--sets', sets.join(','), '--agree', '--by', actor, '--db', db.file], { stdio: ['ignore', 'ignore', 'pipe'] });
    // the site itself goes first
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not here */ }
    if (child.pid) starts(db, { pack, sets, pid: child.pid });
    let said = '';
    child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
    const over = () => {
      if (fetching !== child) return;
      fetching = null;
      setTimeout(matcher.whenDue, 1000).unref();   // the tree has new censuses to be looked for in
      if (!child.stopped && said.trim()) console.warn(`records: ${said.trim()}`);
      try {
        interrupted(db, { phase: child.stopped ? 'stopped' : 'failed' });
        const s = fetchState(db);
        for (const x of (s && s.pid === child.pid && s.finished) || []) {
          db.audit(actor, 'research.records.add', 'records', x.set, { records: x.records, bytes: x.bytes });
          S.logEvent(db, 'records', `${s.title}, ${x.set}: ${x.records} people are kept on the site now.`);
        }
      } catch (e) { console.warn(`records: ${e.message}`); }
    };
    child.on('error', over);
    child.on('exit', over);
  }
  // given: the body, when the caller has read it (server/review.mjs)
  return async function handle(req, res, seg, who, given = null) {
    const actor = who?.actor || 'admin';
    const m = req.method;
    const [, a, b, c] = seg;
    // a photo with an answer: the body is the file
    if (a === 'proposals' && b && c === 'photos' && m === 'PUT') {
      const name = new URL(req.url, 'http://x').searchParams.get('name') || '', max = 40 * 1048576;
      if (uploadKind(name) !== 'photo') return json(res, 415, { error: `"${name || 'This file'}" is not a photo (jpg, png, gif or webp).` });
      if (Number(req.headers['content-length']) > max) return json(res, 413, { error: 'The file is larger than 40 MB.' });
      const up = await svc.vfs.store.putStream(req, { maxBytes: max });
      try {
        if (!up.size) throw new ToolError('The file is empty.');
        return json(res, 200, { files: db.transaction(() => addAnswerPhoto(db, Number(b), { name, sha: up.sha, by: actor })) });
      } catch (e) { svc.vfs.store.dropOrphans(); if (e instanceof ToolError) return json(res, 409, { error: e.message }); throw e; }
    }
    // records kept on the site: a finished set comes in parts, the body is the part (core/research/records.mjs)
    if (a === 'records' && b && (m === 'PUT' || m === 'DELETE')) {
      if (who.role !== 'admin') return json(res, 403, { error: 'Only admins change the records kept on the site.' });
      try {
        if (m === 'DELETE') {
          if (!recordSets(db, { problems: true }).some((s) => s.set === b)) return json(res, 404, { error: 'There is no such set of records.' });
          removeSet(db, b);
          db.audit(actor, 'research.records.remove', 'records', b);
          return json(res, 200, { removed: b });
        }
        const q = new URL(req.url, 'http://x').searchParams, parts = [];
        let size = 0;
        for await (const x of req) { size += x.length; if (size > PART) return json(res, 413, { error: 'This part of the file does not fit.' }); parts.push(x); }
        const set = takePart(db, b, { n: Number(q.get('n') || NaN), of: Number(q.get('of') || NaN), bytes: Buffer.concat(parts) });
        if (!set) return json(res, 200, { more: true });
        db.audit(actor, 'research.records.add', 'records', set.set, { records: set.records, bytes: set.bytes });
        S.logEvent(db, 'records', `${set.title}: ${set.records} people are kept on the site now.`);
        setTimeout(matcher.whenDue, 1000).unref();
        return json(res, 200, { set: set.set });
      } catch (e) { if (e instanceof ToolError) return json(res, 409, { error: e.message }); throw e; }
    }
    // records the site fetches itself from an archive that gives them away (core/research/records-fetch.mjs), in a process of its own
    if (a === 'records-fetch') {
      if (m === 'GET') return json(res, 200, fetchInfo());
      if (who.role !== 'admin') return json(res, 403, { error: 'Only admins change the records kept on the site.' });
      if (m === 'DELETE') {
        if (fetching) { fetching.stopped = true; fetching.kill(); } else clearFetched(db);
        return json(res, 200, { stopped: true });
      }
      const { pack, sets, agree } = m === 'POST' ? await readJson(req).catch(() => ({})) : {};
      if (m !== 'POST') return json(res, 405, { error: 'method not allowed' });
      if (fetching) return json(res, 409, { error: 'Records are being fetched already.' });
      if (agree !== true) return json(res, 400, { error: 'Read the terms and agree to them first.' });
      const wrong = fetchProblem(db, { pack, sets });
      if (wrong) return json(res, 409, { error: wrong });
      db.audit(actor, 'research.records.fetch', 'records', pack, { sets, agreedToTerms: true });
      matcher.stop();   // one at a time: each takes much memory
      startFetch({ pack, sets, actor });
      return json(res, 200, fetchInfo());
    }
    if (a === 'likely' && m === 'GET') {
      try {
        if (b === 'household') return json(res, 200, household(db, new URL(req.url, 'http://x').searchParams.get('record') || ''));
        if (b === 'state') return json(res, 200, { state: matcher.state() });
        return b ? null : json(res, 200, { ...likely(db), state: matcher.state() });
      } catch (e) { if (e instanceof ToolError) return json(res, 404, { error: e.message }); throw e; }
    }
    const body = given || (m === 'POST' || m === 'PUT' ? await readJson(req).catch(() => ({})) : {});

    // how much it may do and where it reads stays with the admins
    if (['mode', 'budget', 'sources'].includes(a) && who.role !== 'admin') return json(res, 403, { error: 'Only admins change the limits, the sources and how much the research decides itself.' });
    if ((a === 'pause' || a === 'resume') && m === 'POST') {
      db.setSetting('research.paused', a === 'pause' ? '1' : '0');
      if (a === 'pause') db.setSetting('research.pausedSince', new Date().toISOString().slice(0, 10));
      db.audit(actor, `research.${a}`);
      S.logEvent(db, a, `Research ${a === 'pause' ? 'paused' : 'resumed'} on the admin page.`);
      return json(res, 200, { paused: a === 'pause' });
    }
    if (a === 'mode' && m === 'PUT') {
      if (!MODES.includes(body.mode)) return json(res, 400, { error: `mode is one of ${MODES.join(', ')}` });
      db.setSetting('research.mode', body.mode);
      db.audit(actor, 'settings.set', 'setting', 'research.mode', { value: body.mode });
      return json(res, 200, { mode: body.mode });
    }
    if (a === 'budget' && m === 'PUT') {
      // all of them are checked before any is saved
      for (const [k, v] of Object.entries(body)) {
        if (!BUDGET_KEYS.includes(k)) return json(res, 400, { error: `${k} is not a limit that can be changed here.` });
        if (!okBudget(k, v)) return json(res, 400, { error: `${k}: ${k.startsWith('usd') ? 'an amount' : 'a whole number'} from ${k.startsWith('usd') ? 'above 0' : '1'} to 100000` });
      }
      const was = policy(db).budget;
      const changed = Object.entries(body).filter(([k, v]) => Number(v) !== was[k]);
      for (const [k, v] of changed) {
        db.audit(actor, 'settings.set', 'setting', `research.budget.${k}`, { from: db.setting(`research.budget.${k}`), to: String(Number(v)) });
        db.setSetting(`research.budget.${k}`, String(Number(v)));
      }
      return json(res, 200, policy(db).budget);
    }
    if (a === 'round' && !b && m === 'POST') {
      if (running) return json(res, 409, { error: 'A round is running already.' });
      const { runRound } = await import('../core/research/runner-api.mjs');
      let started;
      const ready = new Promise((resolve) => { started = resolve; });
      running = runRound(db, { trigger: 'admin', actor, max: body.max ? Number(body.max) : null, onStart: started })
        .catch((e) => { started({ error: e.message }); S.logEvent(db, 'round-failed', `The built-in runner stopped: ${e.message}`); })
        .finally(() => { running = null; });
      const r = await ready;
      if (r.error) return json(res, 409, { error: r.error });
      if (!r.round) return json(res, 200, { round: null, message: r.message, skipped: r.skipped.map((x) => ({ lead: x.lead.id, reason: x.reason })) });
      return json(res, 202, { round: r.round, tasks: r.tasks });
    }
    if (a === 'round' && b === 'close' && m === 'POST') {
      const r = O.runningRound(db);
      if (!r) return json(res, 404, { error: 'No round is running.' });
      const md = O.closeRound(db, r.id, { reason: 'closed on the admin page' });
      db.audit(actor, 'research.round.close', 'research_round', r.id);
      return json(res, 200, { report: md });
    }
    if (a === 'tasks' && b && c === 'stop' && m === 'POST') {
      O.stopTask(db, Number(b), 'stopped on the admin page');
      db.audit(actor, 'research.task.stop', 'research_task', b);
      return json(res, 200, { ok: true });
    }
    if (a === 'stories' && m === 'PUT') {
      if (!Number.isInteger(body.share) || body.share < 0 || body.share > 100) return json(res, 400, { error: 'The share is a whole number from 0 to 100.' });
      db.audit(actor, 'settings.set', 'setting', 'research.storyShare', { from: db.setting('research.storyShare'), to: String(body.share) });
      db.setSetting('research.storyShare', String(body.share));
      return json(res, 200, { share: body.share });
    }
    if (a === 'likely' && b === 'run' && m === 'POST') {
      if (fetching) return json(res, 409, { error: 'Records are being fetched already.' });
      if (!censuses(db).length) return json(res, 409, { error: 'There is no census on the site to compare the tree with.' });
      matcher.start();
      return json(res, 202, { state: matcher.state() });
    }
    if (a === 'likely' && ['lead', 'no', 'undo'].includes(b) && m === 'POST') {
      const x = { record: String(body.record || ''), people: Array.isArray(body.people) ? body.people.map(String) : null };
      try { return json(res, 200, b === 'lead' ? matchToLead(db, x, { by: actor }) : answerMatch(db, { ...x, no: b === 'no' }, { by: actor })); }
      catch (e) { if (e instanceof ToolError || e instanceof O.OrchestratorError) return json(res, 409, { error: e.message }); throw e; }
    }
    if (a === 'focus' && m === 'PUT') {
      try { return json(res, 200, { focus: setFocus(db, body.focus, { by: actor }) }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (a === 'pictures' && m === 'POST') {
      if (b === 'stop') stopPictures(db);
      else { try { startPictures(db, { by: actor }); } catch (e) { return json(res, 409, { error: e.message }); } }
      return json(res, 200, { job: pictureJob(db) });
    }
    if (a === 'together' && !b && m === 'POST') {
      const items = Array.isArray(body.items) ? body.items.filter((x) => Number.isInteger(x?.id) && typeof x.stamp === 'string') : [];
      if (!items.length || items.length > 100) return json(res, 400, { error: 'items: the corrections to make, at most 100' });
      try { return json(res, 200, await O.decideTogether(db, items, { by: actor })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if ((a === 'certain' || a === 'confirm') && !b && m === 'POST') {
      const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isInteger) : [];
      if (!ids.length || ids.length > 500) return json(res, 400, { error: 'ids: the items to answer' });
      try { return json(res, 200, a === 'certain' ? await O.decideCertain(db, { by: actor, ids }) : O.confirmDecisions(db, ids, { by: actor })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if (a === 'proposals' && b && c === 'confirm' && m === 'POST') {
      try { return json(res, 200, O.confirmDecision(db, Number(b), { by: actor, note: body.note || null })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if (a === 'proposals' && b && c === 'reopen' && m === 'POST') {
      try { return json(res, 200, (isCrossChecked(S.getProposal(db, Number(b))) ? undoCrossCheck : O.reopenDecision)(db, Number(b), { by: actor })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if (a === 'proposals' && b && c === 'aside' && m === 'POST') {
      try { return json(res, 200, O.putAside(db, Number(b), { by: actor })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if (a === 'proposals' && b && c === 'research' && m === 'POST') {
      try { return json(res, 200, { lead: questionToLead(db, Number(b), { by: actor }).id }); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if (a === 'proposals' && b && (c === 'approve' || c === 'reject') && m === 'POST') {
      // a life story may be put right before it is approved
      const story = typeof body.story === 'string' && S.getProposal(db, Number(b))?.payload?.change?.fields?.story != null ? { fields: { story: body.story } } : null;
      try { return json(res, 200, O.decide(db, Number(b), c === 'approve', { by: actor, note: body.note || null, family: body.family || null, apply: body.apply !== false, keep: typeof body.keep === 'string' ? body.keep : null, take: body.take && typeof body.take === 'object' ? body.take : null, change: c === 'approve' ? story : null })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }
    if (a === 'sources' && b && m === 'PUT') {
      const s = S.getSource(db, b);
      if (!s) return json(res, 404, { error: 'No such source' });
      const patch = {};
      if (body.state) { if (!['ok', 'blocked', 'new'].includes(body.state)) return json(res, 400, { error: 'state: ok, blocked or new' }); patch.state = body.state; if (body.state !== 'blocked') patch.blocked_until = null; }
      if (body.blocked_until !== undefined) patch.blocked_until = body.blocked_until || null;
      if (body.access) { if (!ACCESS.includes(body.access)) return json(res, 400, { error: `access: ${ACCESS.join(', ')}` }); patch.access = body.access; }
      if (body.policy) {
        patch.policy = { ...s.policy };
        for (const [k, v] of Object.entries(body.policy)) {
          const r = POLICY_KEYS[k];
          if (!r || !(Number(v) >= r[0] && Number(v) <= r[1])) return json(res, 400, { error: `${k}: a number from ${r?.[0]} to ${r?.[1]}` });
          patch.policy[k] = Number(v);
        }
      }
      if (body.canary !== undefined) {
        if (body.canary && body.canary.url && !/^https?:\/\//.test(body.canary.url)) return json(res, 400, { error: 'canary url: an http(s) address' });
        for (const r of body.canary?.mustMatch || []) { try { new RegExp(r); } catch { return json(res, 400, { error: `not a valid pattern: ${r}` }); } }
        patch.canary = body.canary;
      }
      if (body.notes !== undefined) patch.notes = String(body.notes);
      const v = S.upsertSource(db, { ...s, ...patch });
      // opened by hand: the question about its sign-in is answered with that
      const asked = patch.state && patch.state !== 'blocked' && S.signInQuestion(db, b);
      if (asked) S.decideProposal(db, asked, 'approved', actor, null);
      db.audit(actor, 'research.source.update', 'source', b, patch);
      return json(res, 200, v);
    }
    if (a === 'leads' && b && m === 'PUT') {
      if (!LEAD_STATES.includes(body.state)) return json(res, 400, { error: `state: ${LEAD_STATES.join(', ')}` });
      if (!S.getLead(db, b)) return json(res, 404, { error: 'No such lead' });
      S.setLeadState(db, b, body.state, { note: body.note || null, waitUntil: body.waitUntil || null });
      const answer = String(body.answer || '').trim().slice(0, 4000);
      if (answer) S.setLeadFields(db, b, { ownerNote: answer, ownerNoteAt: new Date().toISOString().slice(0, 10) });
      db.audit(actor, 'research.lead.state', 'lead', b, { state: body.state, ...(answer ? { answer } : {}) });
      return json(res, 200, S.getLead(db, b));
    }
    return null;
  };
}
