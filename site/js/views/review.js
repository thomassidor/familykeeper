// To review (#/review), what somebody in the family can answer, with a choice of whose family it is about
// (?line=<person>, line-filter.js): what the research found (#/review), and when photos were taken
// (#/review/photos, admin-dating.js). For admins and those they let review (server/review.mjs); a reviewer who
// is kept to one family line gets only that. The items and their answers are the needs-you queue's
// (admin-research-queue.js); how the research runs, and starting the AI on photos, are Admin's.
import { html, t, th } from '../util.js';
import { tn } from '../i18n.js';
import { api, may, whoAmI, isAdmin } from '../api.js';
import * as D from '../data.js';
import { queueParts, bindQueue, keepTyped, answering } from './admin-research-queue.js';
import { lineFilter, bindLineFilter } from '../line-filter.js';
import { familyLine } from '../family-line.js';

const findings = () => may('review') || may('research');
const photos = () => may('review') || may('tree');
const address = (page, id) => `#/review${page ? `/${page}` : ''}${id ? `?line=${encodeURIComponent(id)}` : ''}`;
/** The person whose family this reader is kept to on a page, as the server has it, or null. */
const keptTo = (page) => (isAdmin() || may(page === 'photos' ? 'tree' : 'research') ? null : whoAmI()?.reviewLine || null);

/** The heading, the two pages as tabs, and whose family: the same above both. */
function head(page, line, about) {
  const kept = keptTo(page), chosen = kept || line, person = D.person(chosen), n = person ? familyLine(D.treeDoc(), chosen).size : 0;
  const tab = (id, label) => html`<a href="${address(id, line)}" ${id === page ? 'aria-current="page"' : ''}>${label}</a>`;
  return html`<h1 id="rv-h" tabindex="-1">${t('To review')}</h1>
    ${findings() && photos() ? html`<nav class="rv-tabs" aria-label="${t('What to review')}">${tab('', t('From the research'))}${tab('photos', t('Photo dates'))}</nav>` : ''}
    <p class="muted rv-about">${about}</p>
    ${kept && person ? html`<p class="rv-kept">${th('You see what is about the family of {name}: ancestors, everyone who descends from them, and their partners.', { name: html`<a href="#/person/${encodeURIComponent(person.id)}">${D.displayName(person)}</a>` })}</p>`
      : lineFilter({ chosen, to: (id) => address(page, id) })}
    ${!kept && person ? html`<p class="muted small rv-about">${tn(n, 'The family is one person.', 'The family is {n} people: ancestors, everyone who descends from them, and their partners.')}</p>` : ''}`;
}

export async function renderReview(app, params, arg) {
  const line = params.get('line') || '', page = photos() && (arg === 'photos' || !findings()) ? 'photos' : '';
  if (page === 'photos') {
    const { renderPhotoDates } = await import('./admin-dating.js');
    await renderPhotoDates(app, params, { line, head: head(page, line, t('When a photo was probably taken. Approve a date that looks right, or open the photo to see why and set another.')) });
  } else {
    const data = await api(`/api/review${line ? `?line=${encodeURIComponent(line)}` : ''}`);
    const restore = keepTyped(app);
    const { html: list } = queueParts({ plan: { areas: [{ id: '', title: '', leads: data.leads }] }, groups: [], orchestrator: { proposals: data.proposals }, queue: data.queue }, { review: true });
    app.innerHTML = String(html`<section class="adm rs rv" aria-labelledby="rv-h">
      <header class="adm-head">${head(page, line, t('What the research found, and what it asks the family. Nothing changes in the tree before somebody says yes.'))}</header>
      <div class="rs-out" role="status"></div>
      ${list}
      ${may('research') ? html`<p class="muted small rv-more"><a href="#/admin/research/queue">${t('The plan, the sources and what only you can do are on Research runs')}</a></p>` : ''}
    </section>`);
    restore();
    const root = app.querySelector('.rv');
    bindQueue(root, answering(app, () => renderReview(app, params, arg)), { base: '/api/review' });
    root.querySelectorAll('[data-to]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); document.getElementById(a.dataset.to)?.scrollIntoView(); }));
  }
  bindLineFilter(app, (id) => address(page, id));
}
