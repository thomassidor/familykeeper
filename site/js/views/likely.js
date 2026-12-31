// Likely in the censuses (#/likely): the households in the censuses kept on the site that may be somebody's in the tree, by a
// comparison of the whole tree with them (core/research/census-match.mjs). Each opens to what fits, the household as the census
// has it, and two answers: it becomes a lead for the research, or it is not them. Nothing here changes the tree.
// For those who run the research. The address keeps what is shown: ?show= ?sure= ?line=<person>.
import { html, t } from '../util.js';
import { N_, tn, language } from '../i18n.js';
import { api, isAdmin } from '../api.js';
import * as D from '../data.js';
import { lineFilter, bindLineFilter } from '../line-filter.js';
import { familyLine } from '../family-line.js';

const API = '/api/admin/research/likely', PAGE = 60;
const SHOW = { new: [N_('New'), ['new']], lead: [N_('In the plan'), ['lead']], found: [N_('Found already'), ['found', 'known']], no: [N_('Not them'), ['no']] };
const SURE = { 90: N_('90% or more'), 50: N_('50% or more'), 10: N_('All') };
const WHY = { surname: N_('the surname'), born: N_('the year of birth'), birthday: N_('the birthday'), birthplace: N_('the place of birth'), place: N_('a place they lived') };
const KIN = { partner: [N_('the partner'), N_('{n} partners')], child: [N_('a child'), N_('{n} children')], parent: [N_('a parent'), N_('both parents')], sibling: [N_('a brother or sister'), N_('{n} brothers and sisters')] };
const BUT = { surname: N_('another surname'), born: N_('the year of birth'), birthday: N_('another birthday'), birthplace: N_('another place of birth'), place: N_('a place the tree does not know for them'),
  spelling: N_('the first name is a letter off'), married: N_('unmarried in the census'), partner: N_('the partner is not there'), family: N_('nobody of the family is with them') };

const percent = (p) => `${Math.min(99, Math.round(p * 100))}%`;
const level = (p) => (p >= 0.9 ? N_('Very likely') : p >= 0.5 ? N_('Likely') : N_('Possible'));
const nameOf = (id) => { const p = D.person(id); return p ? D.displayName(p) : id; };
const link = (id) => html`<a href="#/person/${encodeURIComponent(id)}">${nameOf(id)}</a>`;
const list = (words) => new Intl.ListFormat(language() === 'da' ? 'da' : 'en-GB', { type: 'conjunction' }).format(words);
const whyWords = (codes) => list(codes.map((c) => { const [k, n] = c.split(':'); return KIN[k] ? tn(Number(n), ...KIN[k]) : t(WHY[k] || k); }));

function card(c, i) {
  const names = c.people.map((p) => nameOf(p.id));
  return html`<li><details class="q-card lk" data-i="${i}"><summary>
    <span class="q-ask">${names.length > 4 ? `${names.slice(0, 3).join(', ')} ${t('and {n} more', { n: names.length - 3 })}` : list(names)}</span>
    <span class="q-sub">${t('Census of {year}', { year: c.year })}${c.place ? ` · ${c.place}` : ''} · <span class="lk-sure${c.prob >= 0.9 ? ' lk-high' : ''}">${t(level(c.prob))}, ${percent(c.prob)}</span></span>
  </summary><div class="q-body"></div></details></li>`;
}

function peopleList(c) {
  return html`<ul class="lk-people">${c.people.map((p) => html`<li><strong>${link(p.id)}</strong> <span class="muted">${D.lifeYears(D.person(p.id))} · ${percent(p.prob)}</span><br>
    ${t('In the census: {name}', { name: p.name })}${p.born ? `, ${t('born about {year}', { year: p.born })}` : ''}
    ${p.why.length ? html`<br><span class="lk-fits">${t('Fits: {what}', { what: whyWords(p.why) })}</span>` : ''}
    ${p.but.length ? html`<br><span class="muted">${t('Does not fit: {what}', { what: list(p.but.map((k) => t(BUT[k] || k))) })}</span>` : ''}</li>`)}</ul>`;
}

/** The household as the census has it, a line for each person, with ours marked. */
function homeHtml(h, c) {
  const ours = new Map(c.people.map((p) => [p.record, p.id])), { year, parish, district, county } = h.where;
  const about = (r) => [r.birth || (r.age ? t('age {n}', { n: r.age }) : r.born && t('born about {year}', { year: r.born })), r.marital, r.position, r.occupation, r.birthplace && t('born in {place}', { place: r.birthplace }), r.note].filter(Boolean).join(' · ');
  const others = h.people.filter((p) => p.others.length);
  return html`<h3>${t('The household in the census')}</h3>
    <p class="muted small">${[year, parish, district, county, h.reference].filter(Boolean).join(', ')}${h.url ? html` · <a href="${h.url}" target="_blank" rel="noopener">${t('See the record')} ↗</a>` : ''}</p>
    <ul class="lk-home">${h.rows.map((r) => html`<li${ours.has(r.record) ? html` class="lk-ours"` : ''}><span class="lk-name">${r.name || '–'}</span> <span class="muted small">${about(r)}</span></li>`)}</ul>
    ${h.more ? html`<p class="muted small">${tn(h.more, 'and one more', 'and {n} more')}</p>` : ''}
    ${others.length ? html`<details class="lk-others"><summary>${t('Who else it could be')}</summary><ul>${others.map((p) => html`<li>${nameOf(p.id)}: ${p.others.map((o) => `${o.name}${o.born ? ` (${o.born})` : ''}, ${o.place}, ${percent(o.prob)}`).join('; ')}</li>`)}</ul></details>` : ''}
    <p class="muted small">${[h.title, h.credit, h.terms].filter(Boolean).join('. ')}</p>`;
}

function answers(c) {
  if (c.state === 'no') return html`<div class="q-answers"><button type="button" class="q-answer" data-do="undo">${t('It may be them after all')}<small>${t('It comes back on the list.')}</small></button></div>`;
  const plan = c.lead ? html`<p>${t('It is in the research plan: {title}', { title: c.lead.title })} · <a href="#/admin/research/plan">${t('Open the plan')}</a></p>` : '';
  const known = c.state === 'found' ? html`<p>${t('The research has used this household already.')}</p>` : c.state === 'known' ? html`<p>${t('The research has found them in a census of this year already, in another household or in another copy.')}</p>` : '';
  return html`${plan}${known}<div class="q-answers">
    ${c.lead ? '' : html`<button type="button" class="q-answer${c.state === 'new' ? ' main' : ''}" data-do="lead">${t('Make it a lead')}<small>${t('A coming round looks into it. The tree does not change.')}</small></button>`}
    ${c.state === 'found' ? '' : html`<button type="button" class="q-answer" data-do="no">${t('Not them')}<small>${t('It is not suggested again. The next best household may take its place.')}</small></button>`}</div>`;
}

function stateHtml({ sets, state }, busy) {
  if (!sets.length) return html`<div class="panel"><p>${t('There is no census on the site yet, so there is nothing to compare the tree with.')}</p>
    ${isAdmin() ? html`<p><a class="btn" href="#/admin/research/sources">${t('Get censuses')}</a></p>` : ''}</div>`;
  if (busy) return html`<p class="rs-pic-run"><span class="spinner" aria-hidden="true"></span> ${state.year ? t('Comparing the tree with the census of {year} ({n} of {total})', { year: state.year, n: Math.min(state.total, state.sets.length + 1), total: state.total }) : t('Comparing the tree with the censuses')}</p>`;
  const known = (state?.sets || []).reduce((a, s) => ({ n: a.n + s.known.n, first: a.first + s.known.first }), { n: 0, first: 0 });
  return html`<p class="muted small">${state?.phase === 'done' ? t('Compared {when}.', { when: new Date(state.at).toLocaleString(language() === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) }) : state ? t('The last comparison was not finished.') : t('The tree was not compared yet.')}
    ${known.n ? t('The research had found somebody of the tree in these censuses {n} times by itself. In {first} of them, the same household came first here.', known) : ''}
    ${t('It is done again when a census is added, and within a day when the tree changes.')}
    <button type="button" class="linkish" data-run>${t('Compare now')}</button></p>`;
}

export async function renderLikely(app, params) {
  const here = location.hash, line = params.get('line') || '';
  const want = { show: SHOW[params.get('show')] ? params.get('show') : 'new', sure: SURE[params.get('sure')] ? params.get('sure') : '50' };
  const address = (more = {}) => { const x = { ...want, line, ...more }, q = new URLSearchParams(); if (x.show !== 'new') q.set('show', x.show); if (x.sure !== '50') q.set('sure', x.sure); if (x.line) q.set('line', x.line); return `#/likely${q.size ? `?${q}` : ''}`; };
  let data = await api(API), shown = [], most = PAGE, timer = null;
  if (location.hash !== here) return;   // another page was opened meanwhile
  const family = line ? familyLine(D.treeDoc(), line) : null;

  app.innerHTML = String(html`<section class="adm rs rv" aria-labelledby="lk-h">
    <header class="adm-head"><div class="rv-top"><h1 id="lk-h" tabindex="-1">${t('Likely in the censuses')}</h1>${lineFilter({ chosen: line })}</div>
      <p class="muted">${t('The tree was compared with the censuses on this site by names, years, places and family. These are places to look, not proof, and a few of the sure ones are wrong too.')}</p></header>
    <div class="lk-state" aria-live="polite"></div><div class="lk-list"></div><div class="q-said" role="status" hidden></div></section>`);
  const page = app.querySelector('section'), stateBox = page.querySelector('.lk-state'), box = page.querySelector('.lk-list'), said = page.querySelector('.q-said');
  bindLineFilter(page, (id) => address({ line: id }));

  const running = () => data.state?.phase === 'compare';
  const drawState = () => { stateBox.innerHTML = String(stateHtml(data, running())); };
  const draw = () => {
    drawState();
    if (!data.sets.length) { box.innerHTML = ''; return; }
    const mine = data.cards.filter((c) => !family || c.people.some((p) => family.has(p.id))), sure = mine.filter((c) => c.prob * 100 >= Number(want.sure));
    const of = (show, all) => all.filter((c) => SHOW[show][1].includes(c.state));
    // what is known or answered is shown however sure it was
    const listed = (show) => of(show, show === 'new' ? sure : mine);
    shown = listed(want.show);
    const chip = (key, value, label, n) => html`<a class="chip" href="${address({ [key]: value })}" ${want[key] === value ? html`aria-current="true"` : ''}>${label}${n === undefined ? '' : html` <span class="chip-n">${n}</span>`}</a>`;
    box.innerHTML = String(html`<div class="q-filter"><div role="group" aria-label="${t('What to show')}">${Object.keys(SHOW).map((k) => chip('show', k, t(SHOW[k][0]), listed(k).length))}</div>
      ${want.show === 'new' ? html`<div role="group" aria-label="${t('How sure')}">${['90', '50', '10'].map((k) => chip('sure', k, t(SURE[k])))}</div>` : ''}</div>
      ${shown.length ? html`<ul class="q-list">${shown.slice(0, most).map(card)}</ul>` : html`<p class="muted">${t('There is nothing here.')}</p>`}
      ${shown.length > most ? html`<p><button type="button" class="btn" data-more>${t('Show more')}</button></p>` : ''}`);
  };
  const load = async () => { data = await api(API); if (page.isConnected) { draw(); watch(); } };
  // while it compares, ask how far it is; the list is another one when it is done
  const watch = () => {
    clearTimeout(timer);
    if (running()) timer = setTimeout(async () => {
      if (!page.isConnected) return;
      try { const { state } = await api(`${API}/state`); data.state = state; if (running()) { drawState(); watch(); } else await load(); } catch { watch(); }
    }, 4000);
  };
  const say = (text) => { said.textContent = text; said.hidden = false; setTimeout(() => { said.hidden = true; }, 6000); };
  draw();
  watch();

  box.addEventListener('toggle', async (e) => {
    const el = e.target;
    if (!el.matches('.lk') || !el.open || el.dataset.filled) return;
    el.dataset.filled = '1';
    const c = shown[el.dataset.i], body = el.querySelector('.q-body');
    body.innerHTML = String(html`${peopleList(c)}${answers(c)}<div class="lk-in"><span class="spinner" aria-hidden="true"></span></div>`);
    const into = body.querySelector('.lk-in');
    try { into.innerHTML = String(homeHtml(await api(`${API}/household?record=${encodeURIComponent(c.people[0].record)}`), c)); } catch (err) { into.innerHTML = String(html`<p class="rs-warn" role="alert">${err.message}</p>`); }
  }, true);
  page.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-more]')) { most += PAGE; draw(); return; }
    if (b.matches('[data-run]')) {
      b.disabled = true;
      try { data.state = (await api(`${API}/run`, { method: 'POST', body: {} })).state; drawState(); watch(); } catch (err) { b.disabled = false; say(err.message); }
      return;
    }
    const what = b.dataset.do, el = b.closest('.lk');
    if (!what) return;
    const c = shown[el.dataset.i], buttons = el.querySelectorAll('button[data-do]');
    buttons.forEach((x) => { x.disabled = true; });
    try {
      await api(`${API}/${what}`, { method: 'POST', body: { record: c.people[0].record, people: c.people.map((p) => p.id) } });
      await load();
      say(what === 'lead' ? t('It is in the research plan.') : what === 'no' ? t('It is not suggested again.') : t('It is back on the list.'));
    } catch (err) {
      buttons.forEach((x) => { x.disabled = false; });
      el.querySelector('.q-refused')?.remove();
      el.querySelector('.q-answers').insertAdjacentHTML('beforebegin', String(html`<p class="q-refused rs-warn" role="alert">${err.message}</p>`));
    }
  });
}
