// World events (#/events, #/events/<id>): what people in the family did in the great events of their time, or what these
// did to them; and apart from that, folded, who lived then.
import { html, t, tn, placeName } from '../util.js';
import * as D from '../data.js';
import { loadRoles, roleLines, byDate, openRoleForm, ROLES, eventTitle, eventText, eventYears } from '../roles.js';

/** Who lived during an event without a role in it: [{ p, age, place }], the oldest first. */
export function livedThen(people, event, has = new Set()) {
  const to = event.to || event.from, out = [];
  for (const p of people) {
    const born = D.birthEvent(p)?.date?.year, died = D.deathEvent(p)?.date?.year;
    if (has.has(p.id) || D.isPrivate(p) || !born || born > to || (died ? died < event.from : born < event.from - 90)) continue;
    const home = (p.residences || []).find((r) => (r.from ?? r.years?.[0]) <= to && (r.to ?? r.from ?? r.years?.at(-1)) >= event.from);
    out.push({ p, age: Math.max(0, event.from - born), place: home?.place || null });
  }
  return out.sort((a, b) => b.age - a.age || D.displayName(a.p).localeCompare(D.displayName(b.p)));
}

export async function renderEvents(app, id) {
  const { events, roles, may, waiting = {} } = await loadRoles(true);
  const count = (e) => new Set(roles.filter((r) => r.event === e.id).map((r) => r.person)).size;
  // an event nobody has a role in is for those who can add one
  const shown = events.filter((e) => count(e) || waiting[e.id] || may.add || e.id === id);
  const event = shown.find((e) => e.id === id) || [...shown].sort((a, b) => count(b) - count(a))[0];
  if (!event) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('World events')}</h1><p>${t('Nobody has a role here yet.')}</p></section>`); return; }
  const here = roles.filter((r) => r.event === event.id), order = Object.keys(ROLES);
  const by = new Map();
  for (const r of [...here].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))) (by.get(r.person) || by.set(r.person, []).get(r.person)).push(r);
  const lived = livedThen(Object.values(D.treeDoc().people), event, new Set(by.keys()));
  const asked = waiting[event.id] || 0;
  app.innerHTML = String(html`<section class="wev" aria-labelledby="wev-h">
    <header class="wev-head"><h1 id="wev-h" tabindex="-1">${t('World events')}</h1><p class="muted">${t('What the family took part in, and what hit them.')}</p>
      <nav class="wev-tabs" aria-label="${t('Events')}">${shown.map((e) => html`<a class="chip" href="#/events/${encodeURIComponent(e.id)}" ${e.id === event.id ? 'aria-current="page"' : ''}>${eventTitle(e)}${count(e) ? html` <span class="chip-n">${count(e)}</span>` : ''}</a>`)}</nav></header>
    <section class="panel"><h2>${eventTitle(event)} <span class="muted wev-years">${eventYears(event)}</span></h2>
      ${eventText(event) ? html`<p>${eventText(event)}</p>` : ''}
      ${asked ? html`<p class="wev-wait no-print">${tn(asked, 'A role is suggested for {n} person here, and waits for a yes or a no.', 'Roles are suggested for {n} people here, and wait for a yes or a no.')} <a class="btn" href="#/review/roles">${t('Look at them')}</a></p>` : ''}
      ${by.size ? html`<ul class="wev-people">${[...by].map(([pid, rs]) => { const p = D.person(pid), ph = D.ownPhoto(p); return html`<li>
        <a class="wev-pic" href="#/person/${encodeURIComponent(pid)}" tabindex="-1" aria-hidden="true"><img src="${ph ? D.portraitUrl(p, ph, 'sm') : D.silhouette(p)}" alt="" loading="lazy" width="64" height="64"></a>
        <div class="wev-who"><h3><a class="wev-name" href="#/person/${encodeURIComponent(pid)}">${D.displayName(p)}</a> <span class="muted">${D.lifeYears(p)}</span></h3>
          <ul class="role-list">${byDate(rs).map((r) => html`<li class="role">${roleLines(r, { edit: may.add })}</li>`)}</ul></div></li>`; })}</ul>`
    : asked ? '' : html`<p class="muted">${t('Nobody has a role here yet.')}</p>`}
      ${may.add ? html`<p class="muted small no-print">${t('Add a role on the page of the person, under More.')}</p>` : ''}
    </section>
    ${lived.length ? html`<details class="panel wev-lived"><summary>${tn(lived.length, '{n} person in the family lived at the time', '{n} people in the family lived at the time')}</summary>
      <p class="muted small">${t('Their age is from when it began. Nothing says that they had a part in it.')}</p>
      <ul>${lived.map(({ p, age, place }) => html`<li><a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a> <span class="muted">${place ? t('was {age} and lived in {place}', { age, place: placeName(place) }) : t('was {age}', { age })}</span></li>`)}</ul></details>` : ''}
  </section>`);
  document.title = `${eventTitle(event)} · ${document.body.dataset.siteTitle || t('Family tree')}`;
  const tab = app.querySelector('.wev-tabs [aria-current]'), bar = tab?.parentElement;
  if (bar && tab.offsetLeft + tab.offsetWidth > bar.clientWidth) bar.scrollLeft = tab.offsetLeft - bar.offsetLeft - 24;
  app.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', () => {
    const r = here.find((x) => x.id === Number(b.dataset.role));
    openRoleForm(D.person(r.person), { role: r, opener: b, done: () => renderEvents(app, event.id) });
  }));
}
