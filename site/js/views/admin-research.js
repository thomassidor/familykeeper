// Admin: research. The orchestrator's controls (pause, mode, rounds, the needs-you queue, sources and
// their limits), the research plan, and every research group per family line.
// Data: /api/admin/research (server/research.mjs); changes: server/admin-research.mjs.
import { html, raw, esc, plural } from '../util.js';
import { api } from '../api.js';
import { loadTree } from '../data.js';
import { refreshOverlay } from '../app.js';
import { adminNav } from './admin-nav.js';

const STATE = {
  ok: ['Working', 's-ok'], blocked: ['Blocked', 's-bad'], login: ['Needs a login', 's-off'], 'off-limits': ['Off limits', 's-off'],
  ready: ['Ready', 's-ok'], waiting: ['Waiting', 's-wait'], 'needs-human': ['Needs you', 's-wait'],
  paused: ['Paused', 's-wait'], active: ['Running', 's-ok'],
};
const PRIORITY = { 1: 'First', 2: 'Next', 3: 'Later' };
// research plan (research_areas / research_leads)
const AREA = { done: ['Done', 's-ok'], active: ['In progress', 's-ok'], open: ['Not started', 's-off'], stuck: ['Stuck', 's-bad'], parked: ['Parked', 's-wait'] };
const LEAD = { ready: ['Ready', 's-ok'], waiting: ['Waiting', 's-wait'], blocked: ['Blocked', 's-bad'], 'needs-human': ['Needs you', 's-wait'], done: ['Done', 's-done'], dropped: ['Dropped', 's-off'] };
const KIND = { branch: 'Family branch', person: 'Person', event: 'World event', theme: 'Theme' };
const KIND_PLURAL = { branch: 'Family branches', person: 'People', event: 'World events', theme: 'Themes' };
const LEAD_ORDER = ['ready', 'waiting', 'needs-human', 'blocked', 'done', 'dropped'];
const AREA_ORDER = ['active', 'open', 'stuck', 'parked', 'done'];
const LONG = { day: 'numeric', month: 'short', year: 'numeric' };
const day = (iso) => { if (!iso) return ''; const d = new Date(`${iso}T12:00:00`); return Number.isNaN(+d) ? iso : d.toLocaleDateString('en-GB', LONG); };
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const MODE_HELP = {
  manual: 'An admin starts each round. Plan changes and tree fixes wait for you.',
  supervised: 'Rounds can be started by schedule or from Claude Code; plan changes and tree fixes wait for you.',
  autonomous: 'Lead states and new leads from finished tasks apply at once; tree fixes still wait for you. Stops at the budget.',
};
const PROPOSAL = { 'tree-fix': 'Tree fix', question: 'Question', 'lead-state': 'Lead', 'new-lead': 'New lead', 'source-review': 'Source' };
const TASK = { ready: ['Waiting to start', 's-wait'], running: ['Running', 's-ok'], done: ['Done', 's-done'], stopped: ['Stopped', 's-bad'], failed: ['Failed', 's-bad'] };
const SRC = { ok: ['Working', 's-ok'], blocked: ['Blocked', 's-bad'], new: ['New', 's-wait'] };
const ACCESS = { open: 'Fetched by the tools', owner: 'Owner only', login: 'Needs a login', forbidden: 'Off limits' };

let pollGen = 0;   // each drawing of the page starts its own refresh; older ones stop

function roundBox(o) {
  const r = o.round;
  if (!r) return '';
  return html`<h3>Round ${r.id} <span class="muted small">started ${when(r.started_at)} · ${r.runner}</span></h3>
    <table class="rs-tasks"><thead><tr><th>Task</th><th>Lead</th><th>State</th><th>Requests</th><th>Findings</th><th>Last step</th><th></th></tr></thead><tbody>
    ${r.tasks.map((t) => { const [label, cls] = TASK[t.status] || [t.status, 's-off']; return html`<tr>
      <td>${t.id}</td><td>${t.lead}</td><td><span class="rs-state ${cls}">${label}</span>${t.error ? html`<br><span class="small muted">${t.error}</span>` : ''}</td>
      <td>${t.requests}</td><td>${t.recorded}</td><td class="small">${t.last_tool ? html`${t.last_tool.slice(0, 90)}<br><span class="muted">${when(t.last_tool_at)}</span>` : ''}</td>
      <td>${['ready', 'running'].includes(t.status) ? html`<button type="button" class="btn btn-quiet" data-act="stop" data-id="${t.id}">Stop</button>` : ''}</td></tr>`; })}
    </tbody></table>
    <p><button type="button" class="btn btn-quiet" data-act="close-round">End the round</button> <span class="muted small">Stops what still runs; what the tasks recorded is kept and stored.</span></p>`;
}

const state = (s, extra = '') => { const [label, cls] = STATE[s] || [s, 's-off']; return html`<span class="rs-state ${cls}">${label}${extra}</span>`; };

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
  if (groups.some((g) => g.line === 'other')) lines.push({ id: 'other', title: 'Other', groups: [], people: [] });
  const lineTitle = Object.fromEntries(lines.map((l) => [l.id, l.title]));
  const total = groups.reduce((a, g) => ({ f: a.f + g.findings, i: a.i + g.images, c: a.c + g.conflicts }), { f: 0, i: 0, c: 0 });
  const today = new Date().toISOString().slice(0, 10);

  const confBar = (c, n) => n ? html`<span class="rs-conf" title="${c.confirmed} confirmed, ${c.probable} probable, ${c.possible} possible">${['confirmed', 'probable', 'possible'].map((k) => c[k] ? html`<span class="b-${k}" style="flex:${c[k]}"></span>` : '')}</span>` : '';

  const groupCard = (g) => html`<details class="rs-group" id="g-${g.group}">
    <summary>
      <span class="rs-date">${day(g.researchedAt)}</span>
      <span class="rs-gname">${g.group}</span>
      <span class="rs-counts">${plural(g.findings, 'finding')}${g.images ? html` · ${plural(g.images, 'image')}` : ''}${g.conflicts ? html` · <span class="rs-warn">${plural(g.conflicts, 'conflict')}</span>` : ''}</span>
      ${confBar(g.confidence, g.findings)}
    </summary>
    ${g.error ? html`<p class="rs-warn">Could not read this file: ${g.error}</p>` : ''}
    <p>${g.summary}</p>
    ${g.people.length ? html`<p class="rs-people">${g.people.filter((p) => p.findings).map((p) => html`<a href="#/person/${p.id}">${p.name}</a><span class="muted small"> ${p.findings}</span>`)}</p>` : ''}
    ${g.openQuestions.length ? html`<details open><summary>Open questions (${g.openQuestions.length})</summary><ol>${g.openQuestions.map((q) => html`<li>${q}</li>`)}</ol></details>` : ''}
    ${g.searchedWithoutResult.length ? html`<details><summary>Searched without result (${g.searchedWithoutResult.length})</summary><ul>${g.searchedWithoutResult.map((q) => html`<li>${q}</li>`)}</ul></details>` : ''}
    ${g.report ? html`<p><button type="button" class="btn btn-quiet" data-report="${g.group}">Read the full report</button></p><div class="rs-report" hidden></div>` : ''}
  </details>`;

  // ---------- research plan ----------
  const areas = plan?.areas || [];
  const allLeads = areas.flatMap((a) => (a.leads || []).map((l) => ({ ...l, area: a })));
  const count = (xs, key) => xs.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
  const leadCount = count(allLeads, 'state');
  const areaCount = count(areas, 'status');
  const badge = (map, s) => { const [label, cls] = map[s] || [s || '?', 's-off']; return html`<span class="rs-state ${cls}">${label}</span>`; };
  const lineName = (id) => (id === 'all' ? 'All lines' : (plan?.lines || []).find((l) => l.id === id)?.title || lineTitle[id] || id || '');
  const gapList = (id) => (gaps[id] || []).length ? html` <span class="rs-gap" title="Missing in the tree">missing: ${gaps[id].join(', ')}</span>` : '';
  const groupLink = (ref) => {
    // a lead's "from" may name a round ("dk-dfs-1") or a finding in it ("dk-dfs-1-12")
    const g = groups.find((x) => x.group === ref) || [...groups].sort((a, b) => b.group.length - a.group.length).find((x) => ref.startsWith(`${x.group}-`));
    return g ? html`<a href="#g-${g.group}" data-goto="${g.group}">${ref}</a>` : ref;
  };
  const leadItem = (l, withArea = false) => html`<li class="rs-lead st-${l.state} p${l.priority || 3}">
    <div class="rs-q-head">${badge(LEAD, l.state)}${l.state === 'waiting' && l.waitUntil ? html` <span class="muted small">until ${day(l.waitUntil)}</span>` : ''} <strong>${l.title}</strong>
      ${['ready', 'waiting'].includes(l.state) ? html` <span class="rs-prio-tag">${PRIORITY[l.priority || 3]}</span>` : ''}</div>
    ${withArea ? html`<p class="rs-meta"><a href="#area-${l.area.id}" data-area="${l.area.id}">${l.area.title}</a></p>` : ''}
    ${l.why ? html`<p>${l.why}</p>` : ''}
    ${l.where || l.how ? html`<details><summary>Where and how</summary>${l.where ? html`<p><strong>Where:</strong> ${l.where}</p>` : ''}${l.how ? html`<p>${l.how}</p>` : ''}</details>` : ''}
    ${l.people?.length ? html`<p class="rs-people">${l.people.map(person)}</p>` : ''}
    ${l.from ? html`<p class="rs-meta">From ${String(l.from).split(/[\s,;]+/).filter(Boolean).map((g, i) => html`${i ? ', ' : ''}${groupLink(g)}`)}</p>` : ''}
  </li>`;
  const areaCard = (a) => {
    const ls = a.leads || [];
    const c = count(ls, 'state');
    const open = ls.filter((l) => !['done', 'dropped'].includes(l.state)).length;
    const doneN = c.done || 0;
    return html`<details class="rs-area k-${a.kind || 'branch'} a-${a.status}" id="area-${a.id}" data-kind="${a.kind || 'branch'}" data-status="${a.status}">
      <summary>
        <span class="rs-area-top">${badge(AREA, a.status)} <span class="rs-kind">${KIND[a.kind] || a.kind || ''}</span> <span class="muted small">${lineName(a.line)}</span></span>
        <span class="rs-area-title">${a.title}</span>
        <span class="rs-area-counts">${open ? plural(open, 'open lead') : 'No open leads'}${c.ready ? html` · <span class="c-ready">${c.ready} ready</span>` : ''}${c['needs-human'] ? html` · <span class="c-human">${c['needs-human']} need you</span>` : ''}${c.blocked ? html` · <span class="c-blocked">${c.blocked} blocked</span>` : ''}</span>
        ${ls.length ? html`<span class="rs-progress" title="${doneN} of ${ls.length} leads done"><span style="width:${Math.round((doneN / ls.length) * 100)}%"></span></span>` : ''}
      </summary>
      <div class="rs-area-body">
        ${a.question ? html`<p class="rs-question">${a.question}</p>` : ''}
        ${a.summary ? html`<p>${a.summary}</p>` : ''}
        ${a.people?.length ? html`<h4>People</h4><ul class="rs-people-list">${a.people.map((id) => html`<li>${person(id)}${gapList(id)}</li>`)}</ul>` : ''}
        ${a.established?.length ? html`<h4>Established</h4><ul class="rs-established">${a.established.map((e) => html`<li>${e}</li>`)}</ul>` : ''}
        ${ls.length ? html`<h4>Leads</h4><ol class="rs-leads">${[...ls].sort((x, y) => LEAD_ORDER.indexOf(x.state) - LEAD_ORDER.indexOf(y.state) || (x.priority || 3) - (y.priority || 3)).map((l) => leadItem(l))}</ol>` : ''}
        ${a.groups?.length ? html`<p class="rs-meta">Research rounds: ${a.groups.map((g, i) => html`${i ? ', ' : ''}${groupLink(g)}`)}</p>` : ''}
      </div>
    </details>`;
  };
  const kinds = Object.keys(KIND).filter((k) => areas.some((a) => (a.kind || 'branch') === k));
  const nextUp = allLeads.filter((l) => l.state === 'ready' || (l.state === 'waiting' && l.waitUntil && l.waitUntil <= today)).sort((a, b) => (a.priority || 3) - (b.priority || 3));
  const needsYou = allLeads.filter((l) => l.state === 'needs-human');
  const planSection = plan ? html`
      <h2 id="plan-h">Research plan</h2>
      ${plan.goal ? html`<p class="rs-goal">${plan.goal}</p>` : ''}
      <div class="rs-plan-stats">
        <div><strong>${areas.length}</strong> research areas: ${AREA_ORDER.filter((s) => areaCount[s]).map((s, i) => html`${i ? ' · ' : ''}${areaCount[s]} ${AREA[s][0].toLowerCase()}`)}</div>
        <div><strong>${allLeads.length}</strong> leads: ${LEAD_ORDER.filter((s) => leadCount[s]).map((s, i) => html`${i ? ' · ' : ''}${leadCount[s]} ${LEAD[s][0].toLowerCase()}`)}</div>
        ${plan.updated ? html`<div class="muted small">Plan updated ${day(plan.updated)}</div>` : ''}
      </div>
      <div class="rs-filters" role="group" aria-label="Show areas">
        <button type="button" class="chip" data-kind="" aria-pressed="true">All</button>
        ${kinds.map((k) => html`<button type="button" class="chip" data-kind="${k}" aria-pressed="false">${KIND_PLURAL[k]} <span class="muted">${areas.filter((a) => (a.kind || 'branch') === k).length}</span></button>`)}
        <label class="rs-hide-done"><input type="checkbox" data-hide-done> Hide done</label>
      </div>
      <div class="rs-areas">${[...areas].sort((a, b) => AREA_ORDER.indexOf(a.status) - AREA_ORDER.indexOf(b.status)).map(areaCard)}</div>

      <h2>Next steps</h2>
      ${nextUp.length ? [1, 2, 3].map((p) => { const ls = nextUp.filter((l) => (l.priority || 3) === p); return ls.length ? html`<h3 class="rs-prio">${PRIORITY[p]}</h3><ol class="rs-leads">${ls.map((l) => leadItem(l, true))}</ol>` : ''; }) : html`<p class="muted">No ready leads.</p>`}
      ${needsYou.length ? html`<h2>Leads that need you</h2><p class="muted small">A letter, a visit, a call, a login or a payment: things the agents cannot do.</p><ol class="rs-leads">${needsYou.map((l) => leadItem(l, true))}</ol>` : ''}
  ` : '';

  app.innerHTML = String(html`<section class="adm rs" aria-labelledby="rs-h">
    <header class="adm-head">
      ${adminNav('research')}
      <h1 id="rs-h" tabindex="-1">Research</h1>
      <p class="muted">${plural(groups.length, 'research round')} · ${plural(total.f, 'sourced finding')} · ${plural(total.i, 'image')} · ${plural(total.c, 'conflict')} with the tree</p>
    </header>
    <div class="rs-body">
      <div class="rs-status ${o.paused ? 'is-paused' : ''}">
        ${state(o.paused ? 'paused' : 'active')} <strong>${o.paused ? 'Research is paused' : 'Research is on'}</strong>${o.paused && log.status?.since ? html` <span class="muted">since ${day(log.status.since)}</span>` : ''}
        ${o.paused && log.status?.note ? html`<p>${log.status.note}</p>` : ''}
        <div class="rs-controls">
          <button type="button" class="btn" data-act="${o.paused ? 'resume' : 'pause'}">${o.paused ? 'Resume research' : 'Pause research'}</button>
          <label>Mode <select data-act="mode">${['manual', 'supervised', 'autonomous'].map((m) => html`<option value="${m}" ${m === o.mode ? 'selected' : ''}>${m}</option>`)}</select></label>
          <button type="button" class="btn btn-primary" data-act="round" ${o.paused || o.round ? 'disabled' : ''}>Start a round</button>
        </div>
        <p class="muted small">${MODE_HELP[o.mode]} A round takes up to ${o.budget.tasksPerRound} ready leads; it runs here with the Claude API (up to $${o.budget.usdPerTask} a task, $${o.budget.usdPerRound} a round, $${o.budget.usdPerDay} a day), or from Claude Code with <code>familykeeper mcp</code>.</p>
        ${o.requests ? html`<p class="small">Requests in the last 24 hours: <strong>${o.requests.used} of ${o.requests.limit}</strong> (the daily budget, all sources together; a round needs ${o.requests.need} free).${o.requests.enoughAt ? html` <strong>Enough are free for a round at ${when(o.requests.enoughAt)}.</strong>` : ''}</p>` : ''}
        <div class="rs-out" role="status"></div>
      </div>

      <div class="rs-run">${roundBox(o)}</div>

      ${o.proposals.length ? html`<h2>Needs you <span class="muted small">${o.proposals.length}</span></h2>
      <ul class="rs-proposals">${o.proposals.map((p) => html`<li class="rs-prop k-${p.kind}">
        <div class="rs-q-head"><span class="rs-tag">${PROPOSAL[p.kind] || p.kind}</span> <strong>${p.title}</strong> <span class="muted small">${when(p.created_at)}${p.from_task ? ` · task ${p.from_task}` : ''}</span></div>
        ${p.payload?.conflict ? html`<p>${p.payload.conflict}${p.payload.person ? html` — ${person(p.payload.person)}` : ''} <span class="muted small">(${p.payload.finding}, ${p.payload.confidence})</span></p>` : ''}
        ${p.changeText ? html`<p class="small"><strong>Proposed correction:</strong> ${p.changeText}</p>` : ''}
        ${p.payload?.why ? html`<p class="small">${p.payload.why}</p>` : ''}${p.payload?.where ? html`<p class="small"><strong>Where:</strong> ${p.payload.where}</p>` : ''}
        ${p.payload?.reason ? html`<p class="small">${p.payload.reason}</p>` : ''}
        <p>${p.kind === 'question' ? html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">Done</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">Not possible</button>`
          : p.kind === 'tree-fix' ? (p.changeText
            ? html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">Accept and correct the tree</button>${p.payload.change.spouse && !p.payload.change.family ? html` <button type="button" class="btn btn-quiet" data-act="approve-new-family" data-id="${p.id}" title="The spouse is not the parent of the children already in the tree">Accept, spouse in a family of their own</button>` : ''} <button type="button" class="btn btn-quiet" data-act="accept-only" data-id="${p.id}">Accept, correct it myself</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">Keep the tree as it is</button>`
            : html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">Accept (then correct it on the person page)</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">Keep the tree as it is</button>`)
          : html`<button type="button" class="btn btn-quiet" data-act="approve" data-id="${p.id}">Approve</button> <button type="button" class="btn btn-quiet" data-act="reject" data-id="${p.id}">Reject</button>`}</p>
      </li>`)}</ul>` : ''}

      <h2>Next round</h2>
      ${o.next.length ? html`<ol class="rs-plain">${o.next.map((l) => html`<li><strong>${l.title}</strong> <span class="muted small">${l.id} · ${l.sources.join(', ') || 'no registered source'}</span></li>`)}</ol>` : html`<p class="muted">No ready lead can run now.</p>`}
      ${o.waiting.length ? html`<details><summary>Waiting (${o.waiting.length})</summary><ul class="rs-plain">${o.waiting.map((w) => html`<li>${w.title} <span class="muted small">— ${w.reason}</span></li>`)}</ul></details>` : ''}
      ${o.rounds.length ? html`<details><summary>Earlier rounds (${o.rounds.length})</summary>${o.rounds.filter((r) => r.report_md).map((r) => html`<div class="rs-report">${markdown(r.report_md)}</div>`)}</details>` : ''}

      ${planSection}
      <h2>Sources</h2>
      <p class="muted small">The research tools enforce these limits for every agent and task together, and log every request. A source that refuses requests is blocked and its tasks stop.</p>
      <ul class="rs-archives">${o.sources.map((s) => { const [label, cls] = SRC[s.state] || [s.state, 's-off']; return html`<li>
        <div class="rs-q-head"><span class="rs-state ${s.access === 'open' ? cls : 's-off'}">${s.access === 'open' ? label : ACCESS[s.access]}</span> <strong>${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.name}</a>` : s.name}</strong>
          <span class="muted small">${s.domains.join(', ')}${s.requestsToday ? ` · ${s.requestsToday} of ${s.policy.dailyCap} requests in 24 h` : ''}${s.freeAt ? ` · more from ${when(s.freeAt)}` : ''}</span></div>
        <p>${s.rules}${s.blocked_until ? html` <strong>Blocked until ${when(s.blocked_until)}.</strong>` : ''}${s.unavailable && s.access === 'open' ? html` <span class="muted">(${s.unavailable})</span>` : ''}</p>
        ${s.notes ? html`<details><summary>Notes</summary><p class="small" style="white-space:pre-line">${s.notes}</p></details>` : ''}
        <details><summary>Change</summary><form class="rs-src-form" data-src="${s.id}">
          <label>Access <select name="access">${Object.entries(ACCESS).map(([k, v]) => html`<option value="${k}" ${k === s.access ? 'selected' : ''}>${v}</option>`)}</select></label>
          <label>State <select name="state">${Object.entries(SRC).map(([k, [v]]) => html`<option value="${k}" ${k === s.state ? 'selected' : ''}>${v}</option>`)}</select></label>
          <label>Seconds between requests <input name="minIntervalSec" type="number" min="1" value="${s.policy.minIntervalSec}"></label>
          <label>Requests per task <input name="maxPerTask" type="number" min="1" value="${s.policy.maxPerTask}"></label>
          <label>Tasks at once <input name="maxParallelTasks" type="number" min="1" max="10" value="${s.policy.maxParallelTasks}"></label>
          <label>Requests a day <input name="dailyCap" type="number" min="1" value="${s.policy.dailyCap}"></label>
          <label>Rest after use (s) <input name="cooldownSec" type="number" min="0" value="${s.policy.cooldownSec}"></label>
          <label class="wide">Test query (checked before a blocked source is used again) <input name="canaryUrl" type="url" value="${s.canary?.url || ''}" placeholder="https://…"></label>
          <label class="wide">The answer must contain (pattern) <input name="canaryMatch" value="${(s.canary?.mustMatch || []).join(' ')}"></label>
          <button class="btn btn-quiet">Save</button>
        </form></details>
      </li>`; })}</ul>

      ${log.treeFixes?.length ? html`<h2>Corrections for the tree</h2>
        <p class="muted small">Found in the records. Applied ones live in <code>corrections.json</code> in the data folder and are re-applied every time the tree is built; the person pages show what the tree said before.</p>
        <ul class="rs-plain">${log.treeFixes.map((t) => html`<li>${t.state === 'applied' ? html`<span class="rs-tag ok">applied ${t.applied || ''}</span> ` : t.state === 'rejected' ? html`<span class="rs-tag">kept the tree</span> ` : html`<span class="rs-tag">to decide</span> `}${t.title}${t.people?.length ? html` — ${t.people.map(person)}` : t.person ? html` — ${person(t.person)}` : ''} <span class="muted small">(${t.from || t.group || ''})</span></li>`)}</ul>` : ''}

      <h2>Research rounds by family line</h2>
      ${lines.map((l) => { const gs = groups.filter((g) => g.line === l.id); return gs.length ? html`<section class="rs-line">
        <h3>${l.title}</h3>
        ${l.people?.length ? html`<p class="rs-people">${l.people.map(person)}</p>` : ''}
        ${gs.map(groupCard)}
      </section>` : ''; })}

      <div class="rs-cols">
        ${log.decisions?.length ? html`<section><h2>Decisions</h2><ul class="rs-log">${log.decisions.map((d) => html`<li><span class="rs-date">${day(d.date)}</span> ${d.text}</li>`)}</ul></section>` : ''}
        ${log.events?.length ? html`<section><h2>Log</h2><ul class="rs-log">${log.events.map((d) => html`<li><span class="rs-date">${day(d.date)}</span> ${d.text}</li>`)}</ul></section>` : ''}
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
    if (!box.hidden) { box.hidden = true; b.textContent = 'Read the full report'; return; }
    if (!box.dataset.loaded) {
      b.disabled = true;
      try {
        const r = await fetch(`/api/admin/research/report/${encodeURIComponent(b.dataset.report)}`, { credentials: 'same-origin' });
        box.innerHTML = r.ok ? String(markdown(await r.text())) : '<p>Could not load the report.</p>';
        box.dataset.loaded = '1';
      } finally { b.disabled = false; }
    }
    box.hidden = false; b.textContent = 'Hide the report';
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
    else if (a === 'round') act(() => api('/api/admin/research/round', { method: 'POST', body: {} }), (r) => (r.round ? `Round ${r.round} started.` : r.message));
    else if (a === 'close-round') { if (confirm('End the round? Running tasks stop; what they recorded is stored.')) act(() => api('/api/admin/research/round/close', { method: 'POST', body: {} })); else b.disabled = false; }
    else if (a === 'stop') act(() => api(`/api/admin/research/tasks/${id}/stop`, { method: 'POST', body: {} }), `Task ${id} stopped.`);
    // a tree fix that corrected the tree: load the tree again, so the person pages show it
    else if (a === 'approve' || a === 'reject') act(async () => { const r = await api(`/api/admin/research/proposals/${id}/${a}`, { method: 'POST', body: {} }); if (r?.applied?.lines?.length) { await loadTree(); await refreshOverlay(); } return r; }, (r) => (r?.applied?.lines?.length ? `Corrected: ${r.applied.lines.join('; ')}.` : r?.hint || null));
    else if (a === 'approve-new-family') act(async () => { const r = await api(`/api/admin/research/proposals/${id}/approve`, { method: 'POST', body: { family: 'new' } }); if (r?.applied?.lines?.length) { await loadTree(); await refreshOverlay(); } return r; }, (r) => (r?.applied?.lines?.length ? `Corrected: ${r.applied.lines.join('; ')}.` : r?.hint || null));
    else if (a === 'accept-only') act(() => api(`/api/admin/research/proposals/${id}/approve`, { method: 'POST', body: { apply: false } }), 'Accepted; the tree is unchanged.');
  });
  app.querySelector('select[data-act="mode"]')?.addEventListener('change', (e) => act(() => api('/api/admin/research/mode', { method: 'PUT', body: { mode: e.target.value } }), `Mode: ${e.target.value}.`));
  app.querySelectorAll('.rs-src-form').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const body = { access: v.access, state: v.state, policy: {} };
    for (const k of ['minIntervalSec', 'maxPerTask', 'maxParallelTasks', 'dailyCap', 'cooldownSec']) body.policy[k] = Number(v[k]);
    body.canary = v.canaryUrl ? { url: v.canaryUrl, mustMatch: v.canaryMatch ? [v.canaryMatch] : [] } : null;
    act(() => api(`/api/admin/research/sources/${encodeURIComponent(f.dataset.src)}`, { method: 'PUT', body }), 'Saved.');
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
  document.title = `Research · Admin · ${document.body.dataset.siteTitle}`;
}
