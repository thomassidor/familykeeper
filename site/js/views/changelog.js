// Changes to the site (#/changelog): what was added or changed, release by release (../site-news.js). The family's own
// news are on What's new (whats-new.js).
import { html, t, th } from '../util.js';
import { dateLocale } from '../i18n.js';
import { hasServer, may } from '../api.js';
import { SITE_NEWS } from '../site-news.js';

const dayOf = (d) => new Date(`${d}T12:00`).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

/** The entries somebody has any use of: can(right) says what they may do. */
export const newsFor = (can) => SITE_NEWS.map((r) => ({ ...r, items: r.items.filter((x) => !x.can || can(x.can)) })).filter((r) => r.items.length);

export function renderChangelog(app) {
  const list = newsFor((right) => hasServer() && (may(right) || (right === 'review' && may('research'))));
  app.innerHTML = String(html`<section class="panel cl">
    <h1 tabindex="-1">${t('Changes to the site')}</h1>
    <p class="muted">${hasServer() ? th('What was added or changed on the site itself. What is new in the family is under {page}.', { page: html`<a href="#/whats-new">${t("What's new")}</a>` }) : t('What was added or changed on the site itself.')}</p>
    ${list.map((r) => html`<section class="cl-release"><h2>${dayOf(r.date)} <span class="muted small">${t('version {v}', { v: r.version })}</span></h2>
      <ul>${r.items.map((x) => html`<li>${t(x.text)}${x.href ? html` <a href="${x.href}">${t('Open it')}</a>` : ''}</li>`)}</ul></section>`)}
  </section>`);
}
