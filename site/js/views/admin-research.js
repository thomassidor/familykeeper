// Admin: research. The orchestrator's controls (pause, mode, rounds, the needs-you queue, sources and
// their limits), the research plan, and every research group per family line.
// Data: /api/admin/research (server/research.mjs); changes: server/admin-research.mjs.
import { html, raw, esc, plural, t, th } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import { api } from '../api.js';
import { loadTree } from '../data.js';
import { refreshOverlay } from '../app.js';
import { adminNav } from './admin-nav.js';

const STATE = {
  ok: [N_('Working'), 's-ok'], blocked: [N_('Blocked'), 's-bad'], login: [N_('Needs a login'), 's-off'], 'off-limits': [N_('Off limits'), 's-off'],
  ready: [N_('Ready'), 's-ok'], waiting: [N_('Waiting'), 's-wait'], 'needs-human': [N_('Needs you'), 's-wait'],
  paused: [N_('Paused'), 's-wait'], active: [N_('Running'), 's-ok'],
};
const PRIORITY = { 1: N_('First'), 2: N_('Next'), 3: N_('Later') };
// research plan (research_areas / research_leads)
const AREA = { done: [N_('Done'), 's-ok'], active: [N_('In progress'), 's-ok'], open: [N_('Not started'), 's-off'], stuck: [N_('Stuck'), 's-bad'], parked: [N_('Parked'), 's-wait'] };
const LEAD = { ready: [N_('Ready'), 's-ok'], waiting: [N_('Waiting'), 's-wait'], blocked: [N_('Blocked'), 's-bad'], 'needs-human': [N_('Needs you'), 's-wait'], done: [N_('Done'), 's-done'], dropped: [N_('Dropped'), 's-off'] };
const KIND = { branch: N_('Family branch'), person: N_('Person'), event: N_('World event'), theme: N_('Theme') };
const KIND_PLURAL = { branch: N_('Family branches'), person: N_('People'), event: N_('World events'), theme: N_('Themes') };
const LEAD_ORDER = ['ready', 'waiting', 'needs-human', 'blocked', 'done', 'dropped'];
const AREA_ORDER = ['active', 'open', 'stuck', 'parked', 'done'];
const LONG = { day: 'numeric', month: 'short', year: 'numeric' };
const day = (iso) => { if (!iso) return ''; const d = new Date(`${iso}T12:00:00`); return Number.isNaN(+d) ? iso : d.toLocaleDateString(dateLocale(), LONG); };
const when = (iso) => (iso ? new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const MODE_HELP = {
  manual: N_('An admin starts each round. Plan changes and tree fixes wait for you.'),
  supervised: N_('Rounds can be started by schedule or from Claude Code; plan changes and tree fixes wait for you.'),
  autonomous: N_('Lead states and new leads from finished tasks apply at once; tree fixes still wait for you. Stops at the budget.'),
};
const MODE = { manual: N_('manual'), supervised: N_('supervised'), autonomous: N_('autonomous') };
const modeName = (m) => (MODE[m] ? t(MODE[m]) : m);
const PROPOSAL = { 'tree-fix': N_('Tree fix'), question: N_('Question'), 'lead-state': N_('Lead'), 'new-lead': N_('New lead'), 'source-review': N_('Source'), 'check-finding': N_('Check a finding') };
const TASK = { ready: [N_('Waiting to start'), 's-wait'], running: [N_('Running'), 's-ok'], done: [N_('Done'), 's-done'], stopped: [N_('Stopped'), 's-bad'], failed: [N_('Failed'), 's-bad'] };
const SRC = { ok: [N_('Working'), 's-ok'], blocked: [N_('Blocked'), 's-bad'], new: [N_('New'), 's-wait'] };
const ACCESS = { open: N_('Fetched by the tools'), owner: N_('Owner only'), login: N_('Needs a login'), forbidden: N_('Off limits') };
const tl = (label) => (label ? t(label) : label);   // a label from the tables above

let pollGen = 0;   // each drawing of the page starts its own refresh; older ones stop

function roundBox(o) {
  const r = o.round;
  if (!r) return '';
  return html`<h3>${t('Round {id}', { id: r.id })} <span class="muted small">${t('started {when}', { when: when(r.started_at) })} · ${r.runner}</span></h3>
    <table class="rs-tasks"><thead><tr><th>${t('Task')}</th><th>${t('Lead')}</th><th>${t('State')}</th><th>${t('Requests')}</th><th>${t('Findings')}</th><th>${t('Last step')}</th><th></th></tr></thead><tbody>
    ${r.tasks.map((task) => { const [label, cls] = TASK[task.status] || [task.status, 's-off']; return html`<tr>
      <td>${task.id}</td><td>${task.lead}</td><td><span class="rs-state ${cls}">${tl(label)}</span>${task.error ? html`<br><span class="small muted">${task.error}</span>` : ''}</td>
      <td>${task.requests}</td><td>${task.recorded}</td><td class="small">${task.last_tool ? html`${task.last_tool.slice(0, 90)}<br><span class="muted">${when(task.last_tool_at)}</span>` : ''}</td>
      <td>${['ready', 'running'].includes(task.status) ? html`<button type="button" class="btn btn-quiet" data-act="stop" data-id="${task.id}">${t('Stop')}</button>` : ''}</td></tr>`; })}
    </tbody></table>
    <p><button type="button" class="btn btn-quiet" data-act="close-round">${t('End the round')}</button> <span class="muted small">${t('Stops what still runs; what the tasks recorded is kept and stored.')}</span></p>`;
}

const state = (s, extra = '') => { const [label, cls] = STATE[s] || [s, 's-off']; return html`<span class="rs-state ${cls}">${tl(label)}${extra}</span>`; };

/** Minimal, safe markdown for the group reports: escape first, then headings, lists, bold, links, tables as text. */
function markdown(md) {
  const inline = (s) => esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => `<a href="${u.replace(/"/g, '%22')}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of md.split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); const n = Math.min(6, m[1].length + 2); out.push(`<h${n}>${inline(m[2])}</h${n}>`); }
    else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\s*\d+\.\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (/^\s*\|/.test(line)) { close(); if (!/^\s*\|[\s|:-]+\|\s*$/.test(line)) out.push(`<p class="rs-row">${inline(line.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim()).join('  ·  '))}</p>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return raw(out.join('\n'));
}

export async function renderAdminResearch(app) {
  const { log, plan, groups, names, gaps = {}, orchestrator: o } = await api('/api/admin/research');
  const person = (id) => html`<a href="#/person/${id}">${names[id] || id}</a>`;
  const lines = [...(log.lines || [])];
  if (groups.some((g) => g.line === 'other')) lines.push({ id: 'other', title: t('Other'), groups: [], people: [] });
  const lineTitle = Object.fromEntries(lines.map((l) => [l.id, l.title]));
  const total = groups.reduce((a, g) => ({ f: a.f + g.findings, i: a.i + g.images, c: a.c + g.conflicts }), { f: 0, i: 0, c: 0 });
  const today = new Date().toISOString().slice(0, 10);

  const confBar = (c, n) => n ? html`<span class="rs-conf" title="${t('{confirmed} confirmed, {probable} probable, {possible} possible', c)}">${['confirmed', 'probable', 'possible'].map((k) => c[k] ? html`<span class="b-${k}" style="flex:${c[k]}"></span>` : '')}</span>` : '';

  const groupCard = (g) => html`<details class="rs-group" id="g-${g.group}">
    <summary>
      <span class="rs-date">${day(g.researchedAt)}</span>
      <span class="rs-gname">${g.group}</span>
      <span class="rs-counts">${plural(g.findings, 'finding')}${g.images ? html` · ${plural(g.images, 'image')}` : ''}${g.conflicts ? html` · <span class="rs-warn">${plural(g.conflicts, 'conflict')}</span>` : ''}</span>
      ${confBar(g.confidence, g.findings)}
    </summary>
    ${g.error ? html`<p class="rs-warn">${t('Could not read this file: {error}', { error: g.error })}</p>` : ''}
    <p>${g.summary}</p>
    ${g.people.length ? html`<p class="rs-people">${g.people.filter((p) => p.findings).map((p) => html`<a href="#/person/${p.id}">${p.name}</a><span class="muted small"> ${p.findings}</span>`)}</p>` : ''}
    ${g.openQuestions.length ? html`<details open><summary>${t('Open questions ({n})', { n: g.openQuestions.length })}</summary><ol>${g.openQuestions.map((q) => html`<li>${q}</li>`)}</ol></details>` : ''}
    ${g.searchedWithoutResult.length ? html`<details><summary>${t('Searched without result ({n})', { n: g.searchedWithoutResult.length })}</summary><ul>${g.searchedWithoutResult.map((q) => html`<li>${q}</li>`)}</ul></details>` : ''}
    ${g.report ? html`<p><button type="button" class="btn btn-quiet" data-report="${g.group}">${t('Read the full report')}</button></p><div class="rs-report" hidden></div>` : ''}
  </details>`;

  // ---------- research plan ----------
  const areas = plan?.areas || [];
  const allLeads = areas.flatMap((a) => (a.leads || []).map((l) => ({ ...l, area: a })));
  const count = (xs, key) => xs.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
  const leadCount = count(allLeads, 'state');
  const areaCount = count(areas, 'status');
  const badge = (map, s) => { const [label, cls] = map[s] || [s || '?', 's-off']; return html`<span class="rs-state ${cls}">${tl(label)}</span>`; };
  const lineName = (id) => (id === 'all' ? t('All lines') : (plan?.lines || []).find((l) => l.id === id)?.title || lineTitle[id] || id || '');
  const gapList = (id) => (gaps[id] || []).length ? html` <span class="rs-gap" title="${t('Missing in the tree')}">${t('missing: {list}', { list: gaps[id].join(', ') })}</span>` : '';
  const groupLink = (ref) => {
    // a lead's "from" may name a round ("dk-dfs-1") or a finding in it ("dk-dfs-1-12")
    const g = groups.find((x) => x.group === ref) || [...groups].sort((a, b) => b.group.length - a.group.length).find((x) => ref.startsWith(`${x.group}-`));
    return g ? html`<a href="#g-${g.group}" data-goto="${g.group}">${ref}</a>` : ref;
  };
  const leadItem = (l, withArea = false) => html`<li class="rs-lead st-${l.state} p${l.priority || 3}">
    <div class="rs-q-head">${badge(LEAD, l.state)}${l.state === 'waiting' && l.waitUntil ? html` <span class="muted small">${t('until {date}', { date: day(l.waitUntil) })}</span>` : ''} <strong>${l.title}</strong>
      ${['ready', 'waiting'].includes(l.state) ? html` <span class="rs-prio-tag">${t(PRIORITY[l.priority || 3])}</span>` : ''}</div>
    ${withArea ? html`<p class="rs-meta"><a href="#area-${l.area.id}" data-area="${l.area.id}">${l.area.title}</a></p>` : ''}
    ${l.why ? html`<p>${l.why}</p>` : ''}
    ${l.where || l.how ? html`<details><summary>${t('Where and how')}</summary>${l.where ? html`<p><strong>${t('Where:')}</strong> ${l.where}</p>` : ''}${l.how ? html`<p>${l.how}</p>` : ''}</details>` : ''}
    ${l.people?.length ? html`<p class="rs-people">${l.people.map(person)}</p>` : ''}
    ${l.from ? html`<p class="rs-meta">${th('From {groups}', { groups: String(l.from).split(/[\s,;]+/).filter(Boolean).map((g, i) => html`${i ? ', ' : ''}${groupLink(g)}`) })}</p>` : ''}
  </li>`;
  const areaCard = (a) => {
    const ls = a.leads || [];
    const c = count(ls, 'state');
    const open = ls.filter((l) => !['done', 'dropped'].includes(l.state)).length;
    const doneN = c.done || 0;
    return html`<details class="rs-area k-${a.kind || 'branch'} a-${a.status}" id="area-${a.id}" data-kind="${a.kind || 'branch'}" data-status="${a.status}">
      <summary>
        <span class="rs-area-top">${badge(AREA, a.status)} <span class="rs-kind">${KIND[a.kind] ? t(KIND[a.kind]) : a.kind || ''}</span> <span class="muted small">${lineName(a.line)}</span></span>
        <span class="rs-area-title">${a.title}</span>
        <span class="rs-area-counts">${open ? plural(open, 'open lead') : t('No open leads')}${c.ready ? html` · <span class="c-ready">${t('{n} ready', { n: c.ready })}</span>` : ''}${c['needs-human'] ? html` · <span class="c-human">${t('{n} need you', { n: c['needs-human'] })}</span>` : ''}${c.blocked ? html` · <span class="c-blocked">${t('{n} blocked', { n: c.blocked })}</span>` : ''}</span>
        ${ls.length ? html`<span class="rs-progress" title="${t('{done} of {total} leads done', { done: doneN, total: ls.length })}"><span style="width:${Math.round((doneN / ls.length) * 100)}%"></span></span>` : ''}
      </summary>
      <div class="rs-area-body">
        ${a.question ? html`<p class="rs-question">${a.question}</p>` : ''}
        ${a.summary ? html`<p>${a.summary}</p>` : ''}
        ${a.people?.length ? html`<h4>${t('People')}</h4><ul class="rs-people-list">${a.people.map((id) => html`<li>${person(id)}${gapList(id)}</li>`)}</ul>` : ''}
        ${a.established?.length ? html`<h4>${t('Established')}</h4><ul class="rs-established">${a.established.map((e) => html`<li>${e}</li>`)}</ul>` : ''}
        ${ls.length ? html`<h4>${t('Leads')}</h4><ol class="rs-leads">${[...ls].sort((x, y) => LEAD_ORDER.indexOf(x.state) - LEAD_ORDER.indexOf(y.state) || (x.priority || 3) - (y.priority || 3)).map((l) => leadItem(l))}</ol>` : ''}
        ${a.groups?.length ? html`<p class="rs-meta">${th('Research rounds: {groups}', { groups: a.groups.map((g, i) => html`${i ? ', ' : ''}${groupLink(g)}`) })}</p>` : ''}
      </div>
    </details>`;
  };
  const kinds = Object.keys(KIND).filter((k) => areas.some((a) => (a.kind || 'branch') === k));
  const nextUp = allLeads.filter((l) => l.state === 'ready' || (l.state === 'waiting' && l.waitUntil && l.waitUntil <= today)).sort((a, b) => (a.priority || 3) - (b.priority || 3));
  const needsYou = allLeads.filter((l) => l.state === 'needs-human');
  const planSection = plan ? html`
      <h2 id="plan-h">${t('Research plan')}</h2>
      ${plan.goal ? html`<p class="rs-goal">${plan.goal}</p>` : ''}
      <div class="rs-plan-stats">
        <div>${th(areas.length === 1 ? N_('{n} research area: {list}') : N_('{n} research areas: {list}'), { n: html`<strong>${areas.length}</strong>`, list: AREA_ORDER.filter((s) => areaCount[s]).map((s, i) => html`${i ? ' · ' : ''}${areaCount[s]} ${t(AREA[s][0]).toLowerCase()}`) })}</div>
        <div>${th(allLeads.length === 1 ? N_('{n} lead: {list}') : N_('{n} leads: {list}'), { n: html`<strong>${allLeads.length}</strong>`, list: LEAD_ORDER.filter((s) => leadCount[s]).map((s, i) => html`${i ? ' · ' : ''}${leadCount[s]} ${t(LEAD[s][0]).toLowerCase()}`) })}</div>
        ${plan.updated ? html`<div class="muted small">${t('Plan updated {date}', { date: day(plan.updated) })}</div>` : ''}
      </div>
      <div class="rs-filters" role="group" aria-label="${t('Show areas')}">
        <button type="button" class="chip" data-kind="" aria-pressed="true">${t('All')}</button>
        ${kinds.map((k) => html`<button type="button" class="chip" data-kind="${k}" aria-pressed="false">${t(KIND_PLURAL[k])} <span class="muted">${areas.filter((a) => (a.kind || 'branch') === k).length}</span></button>`)}
        <label class="rs-hide-done"><input type="checkbox" data-hide-done> ${t('Hide done')}</label>
      </div>
      <div class="rs-areas">${[...areas].sort((a, b) => AREA_ORDER.indexOf(a.status) - AREA_ORDER.indexOf(b.status)).map(areaCard)}</div>

      <h2>${t('Next steps')}</h2>
      ${nextUp.length ? [1, 2, 3].map((p) => { const ls = nextUp.filter((l) => (l.priority || 3) === p); return ls.length ? html`<h3 class="rs-prio">${t(PRIORITY[p])}</h3><ol class="rs-leads">${ls.map((l) => leadItem(l, true))}</ol>` : ''; }) : html`<p class="muted">${t('No ready leads.')}</p>`}
      ${needsYou.length ? html`<h2>${t('Leads that need you')}</h2><p class="muted small">${t('A letter, a visit, a call, a login or a payment: things the agents cannot do.')}</p><ol class="rs-leads">${needsYou.map((l) => leadItem(l, true))}</ol>` : ''}
  ` : '';

  app.innerHTML = String(html`<section class="adm rs" aria-labelledby="rs-h">
    <header class="adm-head">
      ${adminNav('research')}
      <h1 id="rs-h" tabindex="-1">${t('Research')}</h1>
      <p class="muted">${t('{rounds} · {findings} · {images} · {conflicts} with the tree', { rounds: plural(groups.length, 'research round'), findings: plural(total.f, 'sourced finding'), images: plural(total.i, 'image'), conflicts: plural(total.c, 'conflict') })}</p>
    </header>
    <div class="rs-body">
      <div class="rs-status ${o.paused ? 'is-paused' : ''}">
        ${state(o.paused ? 'paused' : 'active')} <strong>${o.paused ? t('Research is paused') : t('Research is on')}</strong>${o.paused && log.status?.since ? html` <span class="muted">${t('since {date}', { date: day(log.status.since) })}</span>` : ''}
        ${o.paused && log.status?.note ? html`<p>${log.status.note}</p>` : ''}
        <div class="rs-controls">
          <button type="button" class="btn" data-act="${o.paused ? 'resume' : 'pause'}">${o.paused ? t('Resume research') : t('Pause research')}</button>
          <label>${t('Mode')} <select data-act="mode">${['manual', 'supervised', 'autonomous'].map((m) => html`<option value="${m}" ${m === o.mode ? 'selected' : ''}>${modeName(m)}</option>`)}</select></label>
          <button type="button" class="btn btn-primary" data-act="round" ${o.paused || o.round ? 'disabled' : ''}>${t('Start a round')}</button>
        </div>
        <p class="muted small">${MODE_HELP[o.mode] ? t(MODE_HELP[o.mode]) : ''} ${th('A round takes up to {tasks} ready leads; it runs here with the Claude API (up to ${perTask} a task, ${perRound} a round, ${perDay} a day), or from Claude Code with {cmd}.', { tasks: o.budget.tasksPerRound, perTask: o.budget.usdPerTask, perRound: o.budget.usdPerRound, perDay: o.budget.usdPerDay, cmd: html`<code>familykeeper mcp</code>` })}</p>
        ${o.requests ? html`<p class="small">${th('Requests in the last 24 hours: {used} (the daily budget, all sources together; a round needs {need} free).', { used: html`<strong>${t('{used} of {limit}', { used: o.requests.used, limit: o.requests.limit })}</strong>`, need: o.requests.need })}${o.requests.enoughAt ? html` <strong>${t('Enough are free for a round at {when}.', { when: when(o.requests.enoughAt) })}</strong>` : ''}</p>` : ''}
        <div class="rs-out" role="status"></div>
      </div>

      <div class="rs-run">${roundBox(o)}</div>

      ${o.proposals.length ? html`<h2>${t('Needs you')} <span class="muted small">${o.proposals.length}</span></h2>
      <ul class="rs-proposals">${o.proposals.map((p) => html`<li class="rs-prop k-${p.kind}">
        <div class="rs-q-head"><span class="rs-tag">${PROPOSAL[p.kind] ? t(PROPOSAL[p.kind]) : p.kind}</span> <strong>${p.title}</strong> <span class="muted small">${when(p.created_at)}${p.from_task ? ` · ${t('task {id}', { id: p.from_task })}` : ''}</span></div>
        ${p.payload?.conflict ? html`<p>${p.payload.conflict}${p.payload.person ? html` — ${person(p.payload.person)}` : ''} <span class="muted small">(${p.payload.finding}, ${p.payload.confidence})</span></p>` : ''}
        ${p.changeText ? html`<p class="small"><strong>${t('Proposed correction:')}</strong> ${p.changeText}</p>` : ''}
        ${p.payload?.why ? html`<p class="small">${p.payload.why}</p>` : ''}${p.payload?.where ? html`<p class="small"><strong>${t('Where:')}</strong> ${p.payload.where}</p>` : ''}
        ${p.payload?.reason ? html`<p class="small">${p.payload.reason}</p>` : ''}
        <p>${p.kind === 'question' ? html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">${t('Done')}</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">${t('Not possible')}</button>`
          : p.kind === 'tree-fix' ? (p.changeText
            ? html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">${t('Accept and correct the tree')}</button>${p.payload.change.spouse && !p.payload.change.family ? html` <button type="button" class="btn btn-quiet" data-act="approve-new-family" data-id="${p.id}" title="${t('The spouse is not the parent of the children already in the tree')}">${t('Accept, spouse in a family of their own')}</button>` : ''} <button type="button" class="btn btn-quiet" data-act="accept-only" data-id="${p.id}">${t('Accept, correct it myself')}</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">${t('Keep the tree as it is')}</button>`
            : html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">${t('Accept (then correct it on the person page)')}</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">${t('Keep the tree as it is')}</button>`)
          : html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">${t('Approve')}</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">${t('Reject')}</button>`}</p>
      </li>`)}</ul>` : ''}

      <h2>${t('Next round')}</h2>
      ${o.next.length ? html`<ol class="rs-plain">${o.next.map((l) => html`<li><strong>${l.title}</strong> <span class="muted small">${l.id} · ${l.sources.join(', ') || t('no registered source')}</span></li>`)}</ol>` : html`<p class="muted">${t('No ready lead can run now.')}</p>`}
      ${o.waiting.length ? html`<details><summary>${t('Waiting ({n})', { n: o.waiting.length })}</summary><ul class="rs-plain">${o.waiting.map((w) => html`<li>${w.title} <span class="muted small">— ${w.reason}</span></li>`)}</ul></details>` : ''}
      ${o.rounds.length ? html`<details><summary>${t('Earlier rounds ({n})', { n: o.rounds.length })}</summary>${o.rounds.filter((r) => r.report_md).map((r) => html`<div class="rs-report">${markdown(r.report_md)}</div>`)}</details>` : ''}

      ${planSection}
      <h2>${t('Sources')}</h2>
      <p class="muted small">${t('The research tools enforce these limits for every agent and task together, and log every request. A source that refuses requests is blocked and its tasks stop.')}</p>
      <ul class="rs-archives">${o.sources.map((s) => { const [label, cls] = SRC[s.state] || [s.state, 's-off']; return html`<li>
        <div class="rs-q-head"><span class="rs-state ${s.access === 'open' ? cls : 's-off'}">${s.access === 'open' ? tl(label) : ACCESS[s.access] ? t(ACCESS[s.access]) : s.access}</span> <strong>${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.name}</a>` : s.name}</strong>
          <span class="muted small">${s.domains.join(', ')}${s.requestsToday ? ` · ${t('{n} of {cap} requests in 24 h', { n: s.requestsToday, cap: s.policy.dailyCap })}` : ''}${s.freeAt ? ` · ${t('more from {when}', { when: when(s.freeAt) })}` : ''}</span></div>
        <p>${s.rules}${s.blocked_until ? html` <strong>${t('Blocked until {when}.', { when: when(s.blocked_until) })}</strong>` : ''}${s.unavailable && s.access === 'open' ? html` <span class="muted">(${s.unavailable})</span>` : ''}</p>
        ${s.notes ? html`<details><summary>${t('Notes')}</summary><p class="small" style="white-space:pre-line">${s.notes}</p></details>` : ''}
        <details><summary>${t('Change')}</summary><form class="rs-src-form" data-src="${s.id}">
          <label>${t('Access')} <select name="access">${Object.entries(ACCESS).map(([k, v]) => html`<option value="${k}" ${k === s.access ? 'selected' : ''}>${t(v)}</option>`)}</select></label>
          <label>${t('State')} <select name="state">${Object.entries(SRC).map(([k, [v]]) => html`<option value="${k}" ${k === s.state ? 'selected' : ''}>${t(v)}</option>`)}</select></label>
          <label>${t('Seconds between requests')} <input name="minIntervalSec" type="number" min="1" value="${s.policy.minIntervalSec}"></label>
          <label>${t('Requests per task')} <input name="maxPerTask" type="number" min="1" value="${s.policy.maxPerTask}"></label>
          <label>${t('Tasks at once')} <input name="maxParallelTasks" type="number" min="1" max="10" value="${s.policy.maxParallelTasks}"></label>
          <label>${t('Requests a day')} <input name="dailyCap" type="number" min="1" value="${s.policy.dailyCap}"></label>
          <label>${t('Rest after use (s)')} <input name="cooldownSec" type="number" min="0" value="${s.policy.cooldownSec}"></label>
          <label class="wide">${t('Test query (checked before a blocked source is used again)')} <input name="canaryUrl" type="url" value="${s.canary?.url || ''}" placeholder="https://…"></label>
          <label class="wide">${t('The answer must contain (pattern)')} <input name="canaryMatch" value="${(s.canary?.mustMatch || []).join(' ')}"></label>
          <button class="btn btn-quiet">${t('Save')}</button>
        </form></details>
      </li>`; })}</ul>

      ${log.treeFixes?.length ? html`<h2>${t('Corrections for the tree')}</h2>
        <p class="muted small">${th('Found in the records. Applied ones live in {file} in the data folder and are re-applied every time the tree is built; the person pages show what the tree said before.', { file: html`<code>corrections.json</code>` })}</p>
        <ul class="rs-plain">${log.treeFixes.map((fix) => html`<li>${fix.state === 'applied' ? html`<span class="rs-tag ok">${t('applied {date}', { date: fix.applied || '' })}</span> ` : fix.state === 'rejected' ? html`<span class="rs-tag">${t('kept the tree')}</span> ` : html`<span class="rs-tag">${t('to decide')}</span> `}${fix.title}${fix.people?.length ? html` — ${fix.people.map(person)}` : fix.person ? html` — ${person(fix.person)}` : ''} <span class="muted small">(${fix.from || fix.group || ''})</span></li>`)}</ul>` : ''}

      <h2>${t('Research rounds by family line')}</h2>
      ${lines.map((l) => { const gs = groups.filter((g) => g.line === l.id); return gs.length ? html`<section class="rs-line">
        <h3>${l.title}</h3>
        ${l.people?.length ? html`<p class="rs-people">${l.people.map(person)}</p>` : ''}
        ${gs.map(groupCard)}
      </section>` : ''; })}

      <div class="rs-cols">
        ${log.decisions?.length ? html`<section><h2>${t('Decisions')}</h2><ul class="rs-log">${log.decisions.map((d) => html`<li><span class="rs-date">${day(d.date)}</span> ${d.text}</li>`)}</ul></section>` : ''}
        ${log.events?.length ? html`<section><h2>${t('Log')}</h2><ul class="rs-log">${log.events.map((d) => html`<li><span class="rs-date">${day(d.date)}</span> ${d.text}</li>`)}</ul></section>` : ''}
      </div>
    </div>
  </section>`);

  app.querySelectorAll('[data-goto]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const d = document.getElementById(`g-${a.dataset.goto}`);
    if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); d.querySelector('summary').focus({ preventScroll: true }); }
  }));
  const applyFilter = () => {
    const kind = app.querySelector('.rs-filters [aria-pressed="true"]')?.dataset.kind || '';
    const hideDone = app.querySelector('[data-hide-done]')?.checked;
    app.querySelectorAll('.rs-area').forEach((d) => { d.hidden = !!((kind && d.dataset.kind !== kind) || (hideDone && d.dataset.status === 'done')); });
  };
  app.querySelectorAll('.rs-filters .chip').forEach((b) => b.addEventListener('click', () => {
    app.querySelectorAll('.rs-filters .chip').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    applyFilter();
  }));
  app.querySelector('[data-hide-done]')?.addEventListener('change', applyFilter);
  app.querySelectorAll('[data-area]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const d = document.getElementById(`area-${a.dataset.area}`);
    if (d) { d.hidden = false; d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); d.querySelector('summary').focus({ preventScroll: true }); }
  }));
  app.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', async () => {
    const box = b.parentElement.nextElementSibling;
    if (!box.hidden) { box.hidden = true; b.textContent = t('Read the full report'); return; }
    if (!box.dataset.loaded) {
      b.disabled = true;
      try {
        const r = await fetch(`/api/admin/research/report/${encodeURIComponent(b.dataset.report)}`, { credentials: 'same-origin' });
        box.innerHTML = r.ok ? String(markdown(await r.text())) : String(html`<p>${t('Could not load the report.')}</p>`);
        box.dataset.loaded = '1';
      } finally { b.disabled = false; }
    }
    box.hidden = false; b.textContent = t('Hide the report');
  }));
  // the outcome is shown after the page is drawn again
  const say = (msg, bad = false) => { const out = app.querySelector('.rs-out'); if (out) { out.textContent = msg; out.classList.toggle('rs-warn', bad); } };
  const act = async (fn, okMsg) => {
    let r;
    try { r = await fn(); } catch (e) { say(e.message, true); app.querySelectorAll('button[data-act]').forEach((x) => { x.disabled = false; }); return; }
    await renderAdminResearch(app);
    const msg = typeof okMsg === 'function' ? okMsg(r) : okMsg;
    if (msg) say(msg);
  };
  app.querySelector('.rs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const { act: a, id } = b.dataset;
    b.disabled = true;
    if (a === 'pause' || a === 'resume') act(() => api(`/api/admin/research/${a}`, { method: 'POST', body: {} }));
    else if (a === 'round') act(() => api('/api/admin/research/round', { method: 'POST', body: {} }), (r) => (r.round ? t('Round {n} started.', { n: r.round }) : r.message));
    else if (a === 'close-round') { if (confirm(t('End the round? Running tasks stop; what they recorded is stored.'))) act(() => api('/api/admin/research/round/close', { method: 'POST', body: {} })); else b.disabled = false; }
    else if (a === 'stop') act(() => api(`/api/admin/research/tasks/${id}/stop`, { method: 'POST', body: {} }), t('Task {id} stopped.', { id }));
    // a tree fix that corrected the tree: load the tree again, so the person pages show it
    else if (a === 'approve' || a === 'reject') act(async () => { const r = await api(`/api/admin/research/proposals/${id}/${a}`, { method: 'POST', body: {} }); if (r?.applied?.lines?.length) { await loadTree(); await refreshOverlay(); } return r; }, (r) => (r?.applied?.lines?.length ? t('Corrected: {lines}.', { lines: r.applied.lines.join('; ') }) : r?.hint || null));
    else if (a === 'approve-new-family') act(async () => { const r = await api(`/api/admin/research/proposals/${id}/approve`, { method: 'POST', body: { family: 'new' } }); if (r?.applied?.lines?.length) { await loadTree(); await refreshOverlay(); } return r; }, (r) => (r?.applied?.lines?.length ? t('Corrected: {lines}.', { lines: r.applied.lines.join('; ') }) : r?.hint || null));
    else if (a === 'accept-only') act(() => api(`/api/admin/research/proposals/${id}/approve`, { method: 'POST', body: { apply: false } }), t('Accepted; the tree is unchanged.'));
  });
  app.querySelector('select[data-act="mode"]')?.addEventListener('change', (e) => act(() => api('/api/admin/research/mode', { method: 'PUT', body: { mode: e.target.value } }), t('Mode: {mode}.', { mode: modeName(e.target.value) })));
  app.querySelectorAll('.rs-src-form').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const body = { access: v.access, state: v.state, policy: {} };
    for (const k of ['minIntervalSec', 'maxPerTask', 'maxParallelTasks', 'dailyCap', 'cooldownSec']) body.policy[k] = Number(v[k]);
    body.canary = v.canaryUrl ? { url: v.canaryUrl, mustMatch: v.canaryMatch ? [v.canaryMatch] : [] } : null;
    act(() => api(`/api/admin/research/sources/${encodeURIComponent(f.dataset.src)}`, { method: 'PUT', body }), t('Saved.'));
  }));
  // while a round runs, refresh its box
  const gen = ++pollGen;
  if (o.round) {
    const route = location.hash;
    let last = String(roundBox(o));
    const tick = async () => {
      if (gen !== pollGen || location.hash !== route || !app.querySelector('.rs-run')) return;
      try {
        const d = await api('/api/admin/research');
        if (gen !== pollGen) return;
        if (!d.orchestrator.round) { await renderAdminResearch(app); return; }
        const box = app.querySelector('.rs-run');
        const next = String(roundBox(d.orchestrator));
        if (next !== last) { box.innerHTML = next; last = next; }   // only when something changed
      } catch { /* try again */ }
      setTimeout(tick, 5000);
    };
    setTimeout(tick, 5000);
  }
  document.title = `${t('Research')} · ${t('Admin')} · ${document.body.dataset.siteTitle}`;
}
