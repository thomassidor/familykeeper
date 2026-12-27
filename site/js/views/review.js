// To review (#/review), what somebody in the family can answer, one kind on each tab: corrections to the tree
// (#/review), two people who may be one (people), what the tree itself hints at (tree, tree-checks.js), questions (questions), what somebody could help with (help),
// records to look at (records), and when photos were taken (photos, admin-dating.js); with a choice of whose family
// it is about (?line=<person>, line-filter.js). For admins and those they let review (server/review.mjs); a reviewer
// who is kept to one family line gets only that. The items and their answers are the needs-you queue's
// (admin-research-queue.js); how the research runs, and starting the AI on photos, are Admin's.
import { html, t, th } from '../util.js';
import { N_, tn, language } from '../i18n.js';
import { api, may, helps, whoAmI, isAdmin } from '../api.js';
import * as D from '../data.js';
import { queueParts, bindQueue, keepTyped, answering, filterQuery } from './admin-research-queue.js';
import { lineFilter, bindLineFilter } from '../line-filter.js';
import { familyLine } from '../family-line.js';
import { treeChecksHtml, bindTreeChecks } from './tree-checks.js';
import { suggestedRoles, rolesHtml, bindRoles } from './roles-review.js';
import { refreshInbox } from '../header.js';

// each kind of item: its address, and what a yes does, in a line
const PAGES = [
  ['tree-fix', '', N_('Nothing changes in the tree before somebody says yes.')],
  ['same-person', 'people', N_('The research thinks these may be in the tree twice. Nothing changes before somebody says yes.')],
  ['checks', 'tree', N_('Hints from the tree itself, such as a date that cannot be right. Put it right on the person\'s page, or say that it is right as it is.')],
  ['roles', 'roles', N_('Claude found these on the pages of the family. A yes puts them under World events and on the page of the person.')],
  ['question', 'questions', N_('What the family may know, remember or have at home.')],
  ['human', 'help', N_('What the research cannot do itself: it may take a sign-in, a payment, a letter or a visit.')],
  ['check-finding', 'records', N_('Did the research read these records right? The tree does not change.')],
];
const findings = () => may('review') || may('research');
const photos = () => may('review') || may('tree');
const address = (page, id) => `#/review${page ? `/${page}` : ''}${id ? `?line=${encodeURIComponent(id)}` : ''}`;
/** The person whose family this reader is kept to on a page, as the server has it, or null. */
const keptTo = (page) => (isAdmin() || may(page === 'photos' || page === 'tree' ? 'tree' : 'research') ? null : whoAmI()?.reviewLine || null);

/** The heading with whose family it is about, and the tabs: the same above all of them. counts: [[kind, label, n]]. */
function head(page, line, about, counts = []) {
  const kept = keptTo(page), chosen = kept || line, person = D.person(chosen), n = person ? familyLine(D.treeDoc(), chosen).size : 0;
  const tab = (id, label, many) => html`<a href="${address(id, line)}" ${id === page ? 'aria-current="page"' : ''}>${label}${many ? html` <span class="pt-n">${many}</span>` : ''}</a>`;
  // the tabs with something in them, and the one that is open
  const shown = PAGES.map(([kind, id]) => [id, counts.find(([k]) => k === kind)]).filter(([id, c]) => c || id === page).map(([id, c]) => tab(id, c ? t(c[1]) : t(LABEL[id]), c?.[2]));
  return html`<div class="rv-top"><h1 id="rv-h" tabindex="-1">${t('To review')}</h1>${kept && person ? '' : lineFilter({ chosen })}</div>
    ${kept && person ? html`<p class="rv-kept">${th('You see what is about the family of {name}: ancestors, everyone who descends from them, and their partners.', { name: html`<a href="#/person/${encodeURIComponent(person.id)}">${D.displayName(person)}</a>` })}</p>` : ''}
    <nav class="rv-tabs" aria-label="${t('What to review')}">${shown}${photos() ? tab('photos', t('Photo dates')) : ''}</nav>
    <p class="muted rv-about">${about}${!kept && person ? html` ${tn(n, 'The family is one person.', 'The family is {n} people: ancestors, everyone who descends from them, and their partners.')}` : ''}</p>`;
}
const LABEL = { '': N_('Correct the tree'), people: N_('The same person?'), tree: N_('Mistakes in the tree?'), roles: N_('World events'), questions: N_('Questions for you'), help: N_('Can you help?'), records: N_('Look at a record') };

/** On a phone the tabs scroll sideways: the open one in sight. */
function showTab(app) {
  const now = app.querySelector('.rv-tabs [aria-current]'), bar = now?.parentElement;
  if (bar && now.offsetLeft + now.offsetWidth > bar.clientWidth) bar.scrollLeft = now.offsetLeft - bar.offsetLeft - 24;
}

/**
 * What stands on the page while a tab loads: the heading and the tabs, with the one that was chosen marked. The photo
 * dates fill the window and the lists do not, so between those the list that was there goes at once.
 */
function waiting(app, page, line) {
  const nav = app.querySelector('.rv-tabs'), was = nav?.querySelector('[aria-current]')?.getAttribute('href');
  if (was === address(page, line)) return null;   // the same list again, after an answer
  const load = html`<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span> ${t('Loading…')}</div>`;
  if (!nav) { app.innerHTML = String(load); return null; }
  for (const a of nav.children) { if (a.getAttribute('href').split('?')[0] === address(page)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  const top = app.querySelector('.rv-top'), wide = page === 'photos';
  const clear = () => {
    const box = document.createElement('section');
    box.className = wide ? 'adm adm-dating' : 'adm rs rv';
    box.innerHTML = String(html`<header class="adm-head"></header>${load}`);
    box.firstElementChild.append(top, nav);
    app.replaceChildren(box);
    showTab(app);
  };
  if (wide || app.querySelector('.adm-dating')) { clear(); return null; }
  return setTimeout(clear, 150);   // no flash for a quick load
}

export async function renderReview(app, params, arg) {
  const line = params.get('line') || '', wants = arg === 'photos' || !(findings() || helps()), here = location.hash;
  const slow = waiting(app, wants && photos() ? 'photos' : PAGES.some(([, id]) => id === arg) ? arg : '', line);
  const dates = wants && photos() ? Promise.all([import('./admin-dating.js'), api(`/api/admin/photos${line ? `?line=${encodeURIComponent(line)}` : ''}`)]) : null;
  dates?.catch(() => {});   // told below, where it is waited for
  let data, all, roles;
  try { [data, all, roles] = await Promise.all([findings() ? api(`/api/review?lang=${language()}${line ? `&line=${encodeURIComponent(line)}` : ''}`) : null, helps() ? api('/api/checks') : null, findings() ? suggestedRoles(line) : null]); } finally { clearTimeout(slow); }
  if (location.hash !== here) return;   // another page was opened meanwhile
  const inLine = keptTo('tree') || line, family = inLine ? familyLine(D.treeDoc(), inLine) : null;
  const checks = (all?.items || []).filter((x) => !family || family.has(x.person));
  const parts = (only) => queueParts({ plan: { areas: [{ id: '', title: '', leads: data.leads }] }, groups: [], orchestrator: { proposals: data.proposals }, queue: data.queue, help: data.help }, { review: true, only });
  const counts = [...(data ? parts(null).todo : []), ...(checks.length ? [['checks', LABEL.tree, checks.length]] : [])];
  if (roles?.roles.length) counts.push(['roles', LABEL.roles, roles.roles.length]);
  if (wants && photos()) {
    const [{ renderPhotoDates }, list] = await dates;
    if (location.hash !== here) return;
    await renderPhotoDates(app, params, { line, list, head: head('photos', line, t('When a photo was probably taken. Approve a date that looks right, or open the photo to see why and set another.'), counts) });
    bindLineFilter(app, (id) => address('photos', id));
    showTab(app);
    return;
  }
  // the plain address opens the first tab with something in it
  const first = PAGES.find(([kind]) => counts.some(([k]) => k === kind)) || PAGES[0];
  const [kind, page, about] = PAGES.find(([, id]) => id && id === arg) || (counts.some(([k]) => k === 'tree-fix') ? PAGES[0] : first);
  const restore = keepTyped(app);
  app.innerHTML = String(html`<section class="adm rs rv" aria-labelledby="rv-h">
    <header class="adm-head">${head(page, line, t(about), counts)}</header>
    <div class="rs-out" role="status"></div>
    ${kind === 'checks' ? html`<div class="rv-checks">${treeChecksHtml(checks)}</div>` : kind === 'roles' ? html`<div class="rv-roles">${roles ? rolesHtml(roles) : ''}</div>` : data ? parts(kind).html : html`<p class="muted">${t('Nothing waits for you.')}</p>`}
    ${may('research') && kind !== 'checks' ? html`<p class="muted small rv-more"><a href="#/admin/research/queue">${t('Changes to the plan are on Research runs')}</a></p>` : ''}
  </section>`);
  restore();
  showTab(app);
  if (kind === 'checks' || kind === 'roles') {
    const left = (n) => { const el = app.querySelector('.rv-tabs [aria-current] .pt-n'); if (el) el.textContent = n || ''; refreshInbox(true); };
    if (kind === 'checks') bindTreeChecks(app.querySelector('.rv-checks'), checks, left); else bindRoles(app.querySelector('.rv-roles'), left);
    bindLineFilter(app, (id) => address(page, id));
    return;
  }
  bindQueue(app.querySelector('.rv'), answering(app, () => renderReview(app, params, page || arg)), { base: '/api/review' });
  // another family line keeps what was chosen to see
  bindLineFilter(app, (id) => { const kinds = kind === 'tree-fix' ? filterQuery() : ''; return `${address(page, id)}${kinds ? `${id ? '&' : '?'}${kinds}` : ''}`; });
}
