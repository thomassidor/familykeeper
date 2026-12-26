// The top of Admin → Research runs: when research can go on (requests that are free, when the used ones come
// back, which archives rest until when), and how much has been done since the start. Drawn from what
// /api/admin/research gives: orchestrator.requests, .sources and .history, and the finding groups with their dates.
import { html, t, plural } from '../util.js';
import { N_, tn, dateLocale } from '../i18n.js';

const DAY = 864e5;
const at = (iso) => (iso ? new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const num = (n) => Number(n || 0).toLocaleString(dateLocale());

// ---------- through time ----------

const iso = (d) => d.toISOString().slice(0, 10);
const utcDay = (s) => new Date(`${s}T00:00:00Z`);
const START = {
  day: (d) => d,
  week: (d) => new Date(+d - ((d.getUTCDay() + 6) % 7) * DAY),   // Monday
  month: (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)),
  year: (d) => new Date(Date.UTC(d.getUTCFullYear(), 0, 1)),
};
const NEXT = {
  day: (d) => new Date(+d + DAY), week: (d) => new Date(+d + 7 * DAY),
  month: (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)), year: (d) => new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1)),
};

/**
 * What was done in each day, week, month or year, whichever makes a chart of a readable width: from the first
 * day anything was done (at least two weeks) until today, periods where nothing happened included.
 * -> { unit, rows: [{ from, to, findings, requests }] }, or null when nothing has been done.
 */
export function periods(groups, days, today) {
  const done = [...groups.filter((g) => /^\d{4}-\d\d-\d\d/.test(g.researchedAt || '')).map((g) => ({ day: g.researchedAt.slice(0, 10), findings: g.findings || 0, requests: 0 })),
    ...(days || []).map((d) => ({ day: d.day, findings: 0, requests: d.requests }))].filter((x) => x.day <= today && (x.findings || x.requests));
  if (!done.length) return null;
  const first = done.reduce((a, x) => (x.day < a ? x.day : a), today);
  const span = (utcDay(today) - utcDay(first)) / DAY + 1;
  const unit = span <= 31 ? 'day' : span <= 26 * 7 ? 'week' : span <= 3 * 366 ? 'month' : 'year';
  const from = unit === 'day' && span < 14 ? new Date(+utcDay(today) - 13 * DAY) : utcDay(first);
  const rows = [];
  for (let d = START[unit](from); d <= utcDay(today); d = NEXT[unit](d)) rows.push({ from: iso(d), to: iso(new Date(+NEXT[unit](d) - DAY)), findings: 0, requests: 0 });
  for (const x of done) { const r = rows.find((p) => x.day >= p.from && x.day <= p.to); r.findings += x.findings; r.requests += x.requests; }
  return { unit, rows };
}

const UNIT = { day: N_('Findings a day'), week: N_('Findings a week'), month: N_('Findings a month'), year: N_('Findings a year') };
function periodName(unit, r) {
  const f = (s, o) => utcDay(s).toLocaleDateString(dateLocale(), { timeZone: 'UTC', ...o });
  if (unit === 'year') return r.from.slice(0, 4);
  if (unit === 'month') return f(r.from, { month: 'short', year: 'numeric' });
  const d = { day: 'numeric', month: 'short' };
  return unit === 'week' ? `${f(r.from, d)} – ${f(r.to, d)}` : f(r.from, d);
}

// ---------- bars ----------

/** Columns of one series, with the highest named; each says its own on hover, and all are in the table below. rows: [{ label, n, tip }] */
function bars(rows, { title, head, from, to }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  const top = rows.findIndex((r) => r.n === max);
  const side = (i) => (i < rows.length / 3 ? 'tip-l' : i > (rows.length * 2) / 3 ? 'tip-r' : '');
  return html`<figure class="rs-chart"><figcaption>${title}</figcaption>
    <div class="rs-cols-plot" aria-hidden="true">${rows.map((r, i) => html`<span class="rs-col ${side(i)}" data-tip="${r.tip}">${i === top ? html`<b>${num(r.n)}</b>` : ''}<i style="height:${r.n ? Math.max(3, Math.round((r.n / max) * 100)) : 0}%"></i></span>`)}</div>
    <div class="rs-axis" aria-hidden="true"><span>${from}</span><span>${to}</span></div>
    <details class="rs-how"><summary>${t('Show as a table')}</summary><div class="rs-table-wrap"><table class="rs-lines"><thead><tr>${head.map((h) => html`<th>${h}</th>`)}</tr></thead>
      <tbody>${rows.filter((r) => r.n || r.more).map((r) => html`<tr><th scope="row">${r.label}</th><td>${num(r.n)}</td>${head.length > 2 ? html`<td>${num(r.more)}</td>` : ''}</tr>`)}</tbody></table></div></details></figure>`;
}

// ---------- when research can go on ----------

/** The archives that cannot be used for now but will be, the first one back first: [{ id, name, until, why }] */
export function restingSources(sources, now = Date.now()) {
  return sources.map((s) => {
    const blocked = s.state === 'blocked' && s.blocked_until ? s.blocked_until : null;
    // the last of its reasons to end is when it is back
    const [until, why] = [[blocked, 'blocked'], [s.restUntil, 'rest'], [s.silentUntil, 'silent'], [s.freeAt, 'cap']].filter(([x]) => x && Date.parse(x) > now).sort((a, b) => Date.parse(b[0]) - Date.parse(a[0]))[0] || [];
    return until && s.access !== 'forbidden' ? { id: s.id, name: s.name, until, why } : null;
  }).filter(Boolean).sort((a, b) => Date.parse(a.until) - Date.parse(b.until));
}
const WHY = { blocked: N_('refused requests'), rest: N_('rests after use'), silent: N_('does not answer'), cap: N_('its requests for a day are used') };

/** One sentence: can a round start, and if not, when. */
export function nextStart(o, resting) {
  if (o.round) return t('Round {id} is running.', { id: o.round.id });
  if (o.paused) return t('No round starts while research is paused.');
  if (o.requests.enoughAt) return t('The next round can start {when}.', { when: at(o.requests.enoughAt) });
  if (o.next.length && o.moreAt) return `${tn(o.next.length, 'A round can start now, with one lead.', 'A round can start now, with {n} leads.')} ${t('More are ready {when}.', { when: at(o.moreAt) })}`;
  if (o.next.length) return t('A round can start now.');
  return o.waiting.length && resting.length ? t('Nothing can run now. The first archive is back {when}.', { when: at(resting[0].until) }) : t('No ready lead can run now.');
}

export function researchTop(o, groups, now = Date.now()) {
  const r = o.requests, resting = restingSources(o.sources, now);
  const share = r.limit ? Math.round((r.left / r.limit) * 100) : 0;
  const hour = (x) => new Date(x).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
  const back = (r.back || []).map((b) => ({ label: at(b.at), n: b.n, tip: t('{n} back by {when}', { n: num(b.n), when: hour(b.at) }) }));
  const archive = (s) => html`<li><a href="#src-${s.id}" data-src="${s.id}">${s.name}</a> <span>${t('back {when}', { when: at(s.until) })}</span> <span class="muted small">${t(WHY[s.why])}</span></li>`;

  // what each archive that was used lately has left today, the fullest day first
  const used = o.sources.filter((s) => s.requestsToday && s.access !== 'forbidden' && s.state !== 'new' && s.policy?.dailyCap).sort((a, b) => a.requestsLeft / a.policy.dailyCap - b.requestsLeft / b.policy.dailyCap);
  const room = (s) => html`<li><a href="#src-${s.id}" data-src="${s.id}">${s.name}</a> <span>${t('{n} of {cap} left', { n: num(s.requestsLeft), cap: num(s.policy.dailyCap) })}</span>
    <span class="muted small">${s.requestsLeft < s.needs ? t('too few for a task (about {n})', { n: num(s.needs) }) : t('a task needs about {n}', { n: num(s.needs) })}</span></li>`;

  const sum = groups.reduce((a, g) => ({ f: a.f + (g.findings || 0), i: a.i + (g.images || 0) }), { f: 0, i: 0 });
  const time = periods(groups, o.history?.days, new Date(now).toISOString().slice(0, 10));
  const rows = (time?.rows || []).map((p) => ({ label: periodName(time.unit, p), n: p.findings, more: p.requests,
    tip: `${periodName(time.unit, p)}: ${plural(p.findings, 'finding')}, ${plural(p.requests, 'request')}` }));
  const tile = (n, label) => html`<div><dt>${label}</dt><dd>${num(n)}</dd></div>`;

  return html`<div class="rs-top">
    <section aria-labelledby="rs-can"><h2 id="rs-can">${t('Requests')}</h2>
      <p class="rs-next">${nextStart(o, resting)}</p>
      <p class="rs-free"><strong>${num(r.left)}</strong> ${t('of {limit} requests are free', { limit: num(r.limit) })}</p>
      <div class="rs-meter ${r.enoughAt ? 'is-low' : ''}" aria-hidden="true"><span style="width:${share}%"></span></div>
      <p class="muted small">${t('Each look-up in an archive uses one, and it is free again 24 hours later. A round needs {need}.', { need: num(r.need) })}${r.allAt ? ` ${t('All are free again {when}, if nothing runs before.', { when: at(r.allAt) })}` : ''}</p>
      ${back.length ? bars(back, { title: t('Requests that come back, hour by hour'), head: [t('Back by'), t('Requests')], from: t('Now'), to: at(r.back.at(-1).at) }) : ''}
      ${resting.length ? html`<details class="rs-how"><summary>${tn(resting.length, 'One archive rests, until {when}', '{n} archives rest, the first until {when}', { when: at(resting[0].until) })}</summary><ul class="rs-resting">${resting.map(archive)}</ul></details>` : ''}
      ${used.length ? html`<details class="rs-how"><summary>${t('What each archive has left today')}</summary><ul class="rs-resting">${used.map(room)}</ul>
        <p class="muted small">${t('A round spreads its leads over the archives. When half of an archive’s day is used, leads for other archives go first, except those of priority 1.')}</p></details>` : ''}
    </section>
    <section aria-labelledby="rs-done"><h2 id="rs-done">${t('Done so far')}</h2>
      ${time ? html`<dl class="rs-tiles">${tile(sum.f, t('Findings'))}${tile(sum.i, t('Record images'))}${tile(o.leads.done, t('Leads finished'))}${tile(o.history?.requests, t('Requests'))}</dl>
        ${sum.f ? bars(rows, { title: t(UNIT[time.unit]), head: [t('When'), t('Findings'), t('Requests')], from: rows[0].label, to: rows.at(-1).label }) : ''}` : html`<p class="muted">${t('Nothing yet. What the rounds find is counted here.')}</p>`}
    </section>
  </div>`;
}
