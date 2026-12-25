// Admin → Change log: every change, who made it and what it was, newest first. Filter by person who
// made it, by kind of change, or by a person in the tree (#/admin/log?person=<id>). Data: /api/admin/log
import { html, dayAndTime, t, tn, th, cap } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import { api, isAdmin, isLive, may, roleName } from '../api.js';
import { personChange, undoHtml, bindUndo } from './person-edit.js';
import { reloadTree } from '../app.js';

const KINDS = [['', N_('All changes')], ['person.', N_('People')], ['tree.', N_('The whole tree')], ['photo.', N_('Photos')], ['media.', N_('Files')], ['album.', N_('Albums')], ['memory.', N_('Memories and comments')], ['user.', N_('Users')], ['auth.', N_('Sign-in and codes')],
  ['settings.', N_('Settings')], ['files', N_('Data folder')], ['import.', N_('Imports')], ['research.', N_('Research')], ['place.', N_('Places on the map')], ['backup', N_('Backups')]];
const ACTIONS = {
  'tree.store': N_('moved the tree into the database'), 'tree.store.file': N_('kept a research file'), 'tree.export': N_('exported the tree as GEDCOM'),
  'files.upload': N_('uploaded a file'), 'files.remove': N_('removed a file'), 'files.put': N_('stored a file'), 'import.gedcom': N_('imported a GEDCOM'), 'media.link': N_('put photos on their people'), 'setup.done': N_('hid the setup list'), 'research.import': N_('stored research'),
  'research.lead.add': N_('wrote a research lead'), 'research.lead.edit': N_('changed a research lead'), 'research.lead.state': N_('changed the state of a research lead'),
  'research.area.add': N_('added an area to the research plan'), 'research.area.edit': N_('changed an area of the research plan'),
  'research.crosscheck': N_('took off the research list, as answered already'), 'research.crosscheck.undo': N_('put back on the research list'), 'research.compare': N_('compared the findings of a family'),
  'backup.scheduled': N_('made a scheduled backup'), 'backup.failed': N_('could not make a scheduled backup'), 'backup': N_('made a backup'),
  'settings.set': N_('changed a setting'), 'settings.unset': N_('removed a setting'), 'auth.code.change': N_('changed a shared code'), 'auth.code.off': N_('turned off a shared code'),
  'auth.signin': N_('signed in'), 'backup.download': N_('downloaded a backup'), 'photo.tag.add': N_('placed a person in a photo'), 'photo.tag.update': N_('changed a photo tag'),
  'photo.tag.delete': N_('removed a photo tag'), 'photo.date.set': N_('set a photo date'), 'photo.date.clear': N_('cleared a photo date'), 'photo.date.reject': N_('rejected an estimated photo date'),
  'place.set': N_('placed on the map'), 'place.reset': N_('took off the map, to be looked up again'), 'place.geocode.done': N_('looked up places'),
  'duplicates.dismiss': N_('marked two people as not the same person'), 'checks.ok': N_('marked a check as right'),
  'suggestion.add': N_('suggested a change'), 'suggestion.answer': N_('answered a suggestion'), 'offer.add': N_('sent a photo'), 'offer.decline': N_('left out a photo someone sent'), 'ask.send': N_('asked someone in the family'),
  'media.add': N_('added a file'), 'media.update': N_('changed a file'), 'media.delete': N_('removed a file'),
  'research.photo.add': N_('put a picture from the research among the photos'), 'research.photo.remove': N_('took a picture from the research off the photos'),
  'album.add': N_('made an album'), 'album.update': N_('changed an album'), 'album.delete': N_('removed an album'),
  'user.add': N_('added a user'), 'user.update': N_('changed a user'), 'user.disable': N_('turned off a user'), 'user.enable': N_('turned on a user'), 'user.code.reset': N_('made a new code for a user'), 'user.sign-in': N_('chose a user name and password'), 'user.sign-in.reset': N_('started the sign-in of a user over'), 'auth.setup': N_('signed in with a setup code'),
  'user.mail': N_('changed their weekly e-mail'), 'user.calendar.renew': N_('made a new calendar link'), 'user.rights': N_('changed what a user looks after'), 'user.review-line': N_('changed whose family a reviewer sees'), 'user.owner': N_('made someone the owner of the site'), 'user.sign-out-all': N_('signed everyone out'),
  'digest.sent': N_('sent the weekly e-mail'), 'digest.failed': N_('could not send the weekly e-mail'),
  'user.person': N_('linked a user to their person'), 'user.claim': N_('said who they are in the tree'), 'user.claim.reject': N_('turned down who a user said they are'),
  'connect.allow': N_('connected an app to run research'), 'connect.decline': N_('declined an app'), 'connect.end': N_('disconnected an app'), 'connect.end-all': N_('disconnected the apps of a user'),
};
// memories and comments: what was done to {about} ("a memory of …", "a comment on the photo …")
const MEMORY = { 'memory.add': N_('wrote {about}'), 'memory.edit': N_('changed {about}'), 'memory.delete': N_('removed {about}'), 'memory.restore': N_('put back {about}') };
const FIELD = { name: N_('name'), login: N_('user name'), role: N_('role'), note: N_('note') };
// who made a change, when it was not a user (the server names these in English); the shared codes
// are gone, but older log entries were made with them
const ACTOR = { crosscheck: N_('The cross-check'), viewer: N_('Shared viewer code'), admin: N_('Shared admin code'), cli: N_('Command line'), server: N_('The server') };
const actorName = (actor, name) => (ACTOR[actor] ? t(ACTOR[actor]) : name);

const photoName = (key) => { const m = D.photoByKey(key)?.m; return m?.caption || m?.title || t('a photo'); };

export function describe(r) {
  const d = r.detail || {};
  if (r.action.startsWith('person.')) {
    const p = D.person(r.entity_id);
    const c = personChange(r);
    const who = p ? html`<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a>` : html`${d.name || r.entity_id}${r.action === 'person.delete' ? '' : html` <span class="muted small">${t('(not in the tree now)')}</span>`}`;
    return html`${who} ${c.what}${c.changes}${c.why}`;
  }
  if (r.action === 'family.update') { const c = personChange(r); return html`${cap(c.what)}${c.changes}${c.why}`; }
  const what = ACTIONS[r.action] ? t(ACTIONS[r.action]) : r.action;
  if (r.action === 'auth.signin' || r.action === 'auth.setup') return html`${what}`;
  if (r.entity === 'user') {
    const val = (k, v) => (k === 'role' ? roleName(v) : v ?? t('(empty)'));
    const ch = d.changes ? Object.entries(d.changes).map(([k, v]) => `${FIELD[k] ? t(FIELD[k]) : k}: ${val(k, v.from)} → ${val(k, v.to)}`).join(', ') : d.role ? roleName(d.role) : '';
    if (r.action === 'user.person' || r.action === 'user.claim') {
      return html`${r.action === 'user.person' && !d.person ? t('unlinked a user from the tree') : what}: <strong>${d.name || r.entity_id}</strong>${d.person ? html` → <a href="#/person/${encodeURIComponent(d.person)}">${d.personName || d.person}</a>` : ''}`;
    }
    return html`${what}: <strong>${d.name || r.entity_id}</strong>${ch ? html` <span class="muted">(${ch})</span>` : ''}`;
  }
  if (r.entity === 'setting') return html`${what}: <code>${r.entity_id}</code>${'to' in d ? html` <span class="muted">→ ${String(d.to ?? '').slice(0, 80)}</span>` : ''}`;
  if (r.entity === 'role') return html`${what}: ${r.entity_id}`;
  if (r.entity === 'photo' || r.entity === 'photo_tag') {
    const key = r.entity === 'photo' ? r.entity_id : d.after?.media || d.before?.media;
    return html`${what}${key ? html`: <a href="${may('tree') ? `#/admin/photo/${encodeURIComponent(key)}` : D.photoHref(key)}">${isAdmin() ? key : photoName(key)}</a>` : ''}`;
  }
  if (r.entity === 'media') {
    const names = d.names || [];
    const list = names.length > 4 ? t('{names} and {n} more', { names: names.slice(0, 4).join(', '), n: names.length - 4 }) : names.join(', ');
    return html`${d.restored ? t('put back a file') : what}: “${d.title || r.entity_id}”${names.length ? html` <span class="muted">(${list})</span>` : ''}`;
  }
  if (r.entity === 'suggestion') return html`${what}${d.label ? html`: ${d.label}` : ''}${d.body ? html` <span class="muted">“${String(d.body).slice(0, 140)}”</span>` : ''}`;
  if (r.entity === 'offer') return html`${what}${d.title ? html`: “${d.title}”` : ''}`;
  if (r.entity === 'album') return html`${d.restored ? t('put back an album') : what}: “${d.title || r.entity_id}”`;
  if (r.entity === 'check') return html`${what}${d.text ? html`: <span class="muted">${d.text}</span>` : html`: <code>${r.entity_id}</code>`}`;
  if (r.entity === 'memory') {
    const about = d.kind === 'person'
      ? th('a memory of {person}', { person: html`<a href="#/person/${encodeURIComponent(d.subject)}">${d.label || d.subject}</a>` })
      : t('a comment on the photo “{photo}”', { photo: d.label || d.subject });
    const text = d.after ?? d.body ?? '';
    const done = MEMORY[r.action] ? th(MEMORY[r.action], { about }) : html`${r.action} ${about}`;
    return html`${done}${d.author && r.action !== 'memory.add' ? html` <span class="muted">${t('by {author}', { author: d.author })}</span>` : ''}: <span class="muted">“${text.length > 140 ? `${text.slice(0, 140)}…` : text}”</span>`;
  }
  if (r.entity === 'place') {
    const a = d.after;
    const src = a?.source === 'osm' ? 'OpenStreetMap' : a?.source === 'ai' ? t("Claude's estimate") : a?.source;
    const where = a?.status === 'found' ? `${a.lat}, ${a.lon}${a.source && a.source !== 'manual' ? ` (${src})` : ''}` : a?.status === 'missing' ? t('not found') : a?.status === 'not-a-place' ? t('not a place') : '';
    return html`${what}: <a href="#/admin/places?show=all">${d.name || r.entity_id}</a>${where ? html` <span class="muted">→ ${where}</span>` : ''}`;
  }
  if (r.action === 'digest.sent' || r.action === 'digest.failed') {
    return html`${what}: ${t('{sent} sent, {skipped} with nothing new', { sent: d.sent ?? 0, skipped: d.skipped ?? 0 })}${d.failed?.length ? html` <span class="muted">(${t('{n} failed: {error}', { n: d.failed.length, error: d.failed[0].error })})</span>` : ''}`;
  }
  if (r.action === 'place.geocode.done') {
    return html`${what}: ${t('{looked} looked for, {found} found, {missing} not found', { looked: d.looked, found: d.found, missing: d.missing })}${d.errors ? html` <span class="muted">(${tn(d.errors, '{n} error', '{n} errors')})</span>` : ''}`;
  }
  if (r.action.startsWith('research.crosscheck')) return html`${r.action === 'research.crosscheck' && d.state === 'approved' ? t('applied to the research plan') : what}: “${d.title}”`;
  if (r.entity === 'lead' && d.title) {
    const st = d.changes?.state;
    return html`${what}: “${d.title}” <span class="muted"><code>${r.entity_id}</code>${st ? ` (${st.from} → ${st.to})` : ''}</span>`;
  }
  return html`${what}${r.entity_id ? html`: <code>${r.entity_id}</code>` : ''}`;
}

export async function renderAdminLog(app, params) {
  const filter = { actor: params.get('actor') || '', action: params.get('action') || '', person: params.get('person') || '' };
  let rows = [], actors = [], more = false;

  app.innerHTML = String(html`<section class="adm adm-data adm-log" aria-labelledby="lg-h">
    <header class="adm-head"><h1 id="lg-h" tabindex="-1">${t('Change log')}</h1>
      <p class="muted">${t('Every change to the people in the tree, the photos, the data, the settings and the users: who made it, when, and what it was. Nothing is ever taken out of this log.')}</p>
      <form class="adm-controls lg-filters" role="search" aria-label="${t('Filter the log')}">
        <label>${t('Who')} <select name="actor"><option value="">${t('Anyone')}</option></select></label>
        <label>${t('What')} <select name="action">${KINDS.map(([v, l]) => html`<option value="${v}" ${v === filter.action ? 'selected' : ''}>${t(l)}</option>`)}</select></label>
        <span class="lg-person"></span>
      </form></header>
    <section class="panel"><div class="lg-body"><p class="muted">${t('Loading…')}</p></div>
      <p class="dt-row"><button type="button" class="btn lg-more" hidden>${t('Show older changes')}</button></p></section>
  </section>`);
  const $ = (s) => app.querySelector(s);

  const query = (before) => {
    const q = new URLSearchParams({ limit: '100' });
    for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v);
    if (before) q.set('before', before);
    return `/api/admin/log?${q}`;
  };
  function syncHash() {
    const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v));
    history.replaceState(null, '', `#/admin/log${q.toString() ? `?${q}` : ''}`);
  }
  function render() {
    $('[name=actor]').innerHTML = String(html`<option value="">${t('Anyone')}</option>${actors.map((a) => html`<option value="${a.actor}" ${a.actor === filter.actor ? 'selected' : ''}>${actorName(a.actor, a.name)}</option>`)}`);
    const p = filter.person && D.person(filter.person);
    $('.lg-person').innerHTML = String(filter.person ? html`${th('About {name}', { name: html`<strong>${p ? D.displayName(p) : filter.person}</strong>` })} <button type="button" class="btn btn-small btn-quiet lg-clear">${t('Show everyone')}</button>` : '');
    $('.lg-clear')?.addEventListener('click', () => { filter.person = ''; load(); });
    $('.lg-body').innerHTML = String(rows.length ? html`<table class="dt-table dt-audit lg-table"><thead><tr><th>${t('When')}</th><th>${t('Who')}</th><th>${t('What')}</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="lg-when">${dayAndTime(r.at)}</td><td>${actorName(r.actor, r.actorName)}</td><td>${describe(r)}${undoHtml(r)}</td></tr>`)}</tbody></table>`
      : html`<p class="muted">${t('No changes match.')}</p>`);
    $('.lg-more').hidden = !more;
    bindUndo($('.lg-body'), async () => { if (isLive()) await reloadTree(location.hash); else await load(); });
  }
  async function load(append = false) {
    const r = await api(query(append && rows.length ? rows.at(-1).id : null));
    actors = r.actors;
    rows = append ? [...rows, ...r.log] : r.log;
    more = r.log.length === 100;
    syncHash();
    render();
  }
  $('.lg-filters').addEventListener('change', (e) => { filter[e.target.name] = e.target.value; load(); });
  $('.lg-more').addEventListener('click', () => load(true));
  await load();
}
