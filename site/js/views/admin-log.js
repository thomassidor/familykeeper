// Admin → Change log: every change, who made it and what it was, newest first. Filter by person who
// made it, by kind of change, or by a person in the tree (#/admin/log?person=<id>). Data: /api/admin/log
import { html } from '../util.js';
import * as D from '../data.js';
import { api } from '../api.js';
import { adminNav } from './admin-nav.js';
import { personChange, undoHtml, bindUndo } from './person-edit.js';
import { reloadTree } from '../app.js';
import { isLive } from '../api.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const KINDS = [['', 'All changes'], ['person.', 'People'], ['tree.', 'The whole tree'], ['photo.', 'Photos'], ['media.', 'Files'], ['memory.', 'Memories and comments'], ['user.', 'Users'], ['auth.', 'Sign-in and codes'],
  ['settings.', 'Settings'], ['files', 'Data folder'], ['import.', 'Imports'], ['research.', 'Research'], ['place.', 'Places on the map'], ['backup', 'Backups']];
const ACTIONS = {
  'tree.store': 'moved the tree into the database', 'tree.store.file': 'kept a research file', 'tree.export': 'exported the tree as GEDCOM',
  'files.upload': 'uploaded a file', 'files.remove': 'removed a file', 'files.put': 'stored a file', 'import.gedcom': 'imported a GEDCOM', 'research.import': 'stored research',
  'backup.scheduled': 'made a scheduled backup', 'backup.failed': 'could not make a scheduled backup', 'backup': 'made a backup',
  'settings.set': 'changed a setting', 'settings.unset': 'removed a setting', 'auth.code.change': 'changed a shared code', 'auth.code.off': 'turned off a shared code',
  'auth.signin': 'signed in', 'backup.download': 'downloaded a backup', 'photo.tag.add': 'placed a person in a photo', 'photo.tag.update': 'changed a photo tag',
  'photo.tag.delete': 'removed a photo tag', 'photo.date.set': 'set a photo date', 'photo.date.clear': 'cleared a photo date',
  'place.set': 'placed on the map', 'place.reset': 'took off the map, to be looked up again', 'place.geocode.done': 'looked up places',
  'duplicates.dismiss': 'marked two people as not the same person', 'checks.ok': 'marked a check as right',
  'memory.add': 'wrote', 'memory.edit': 'changed', 'memory.delete': 'removed', 'memory.restore': 'put back',
  'media.add': 'added a file', 'media.update': 'changed a file', 'media.delete': 'removed a file',
  'user.add': 'added a user', 'user.update': 'changed a user', 'user.disable': 'turned off a user', 'user.enable': 'turned on a user', 'user.code.reset': 'made a new code for a user',
  'user.mail': 'changed their weekly e-mail', 'user.calendar.renew': 'made a new calendar link',
  'digest.sent': 'sent the weekly e-mail', 'digest.failed': 'could not send the weekly e-mail',
  'user.person': 'linked a user to their person', 'user.claim': 'said who they are in the tree', 'user.claim.reject': 'turned down who a user said they are',
};
const ROLE = { viewer: 'Viewer', contributor: 'Contributor', admin: 'Admin' };

function describe(r) {
  const d = r.detail || {};
  if (r.action.startsWith('person.')) {
    const p = D.person(r.entity_id);
    const c = personChange(r);
    const who = p ? html`<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a>` : html`${d.name || r.entity_id}${r.action === 'person.delete' ? '' : html` <span class="muted small">(not in the tree now)</span>`}`;
    return html`${who} ${c.what}${c.changes}${c.why}`;
  }
  const what = ACTIONS[r.action] || r.action;
  if (r.action === 'auth.signin') return html`${what}`;
  if (r.entity === 'user') {
    const ch = d.changes ? Object.entries(d.changes).map(([k, v]) => `${k}: ${k === 'role' ? ROLE[v.from] || v.from : v.from ?? '(empty)'} → ${k === 'role' ? ROLE[v.to] || v.to : v.to ?? '(empty)'}`).join(', ') : d.role ? ROLE[d.role] : '';
    if (r.action === 'user.person' || r.action === 'user.claim') {
      return html`${r.action === 'user.person' && !d.person ? 'unlinked a user from the tree' : what}: <strong>${d.name || r.entity_id}</strong>${d.person ? html` → <a href="#/person/${encodeURIComponent(d.person)}">${d.personName || d.person}</a>` : ''}`;
    }
    return html`${what}: <strong>${d.name || r.entity_id}</strong>${ch ? html` <span class="muted">(${ch})</span>` : ''}`;
  }
  if (r.entity === 'setting') return html`${what}: <code>${r.entity_id}</code>${'to' in d ? html` <span class="muted">→ ${String(d.to ?? '').slice(0, 80)}</span>` : ''}`;
  if (r.entity === 'role') return html`${what}: ${r.entity_id}`;
  if (r.entity === 'photo' || r.entity === 'photo_tag') {
    const key = r.entity === 'photo' ? r.entity_id : d.after?.media || d.before?.media;
    return html`${what}${key ? html`: <a href="#/admin/photo/${encodeURIComponent(key)}">${key}</a>` : ''}`;
  }
  if (r.entity === 'media') {
    const names = d.names || [];
    return html`${d.restored ? 'put back a file' : what}: “${d.title || r.entity_id}”${names.length ? html` <span class="muted">(${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''})</span>` : ''}`;
  }
  if (r.entity === 'check') return html`${what}${d.text ? html`: <span class="muted">${d.text}</span>` : html`: <code>${r.entity_id}</code>`}`;
  if (r.entity === 'memory') {
    const about = d.kind === 'person'
      ? html`a memory of <a href="#/person/${encodeURIComponent(d.subject)}">${d.label || d.subject}</a>`
      : html`a comment on the photo “${d.label || d.subject}”`;
    const text = d.after ?? d.body ?? '';
    return html`${what} ${about}${d.author && r.action !== 'memory.add' ? html` <span class="muted">by ${d.author}</span>` : ''}: <span class="muted">“${text.length > 140 ? `${text.slice(0, 140)}…` : text}”</span>`;
  }
  if (r.entity === 'place') {
    const a = d.after;
    const where = a?.status === 'found' ? `${a.lat}, ${a.lon}${a.source && a.source !== 'manual' ? ` (${a.source === 'osm' ? 'OpenStreetMap' : a.source === 'ai' ? "Claude's estimate" : a.source})` : ''}` : a?.status === 'missing' ? 'not found' : a?.status === 'not-a-place' ? 'not a place' : '';
    return html`${what}: <a href="#/admin/places?show=all">${d.name || r.entity_id}</a>${where ? html` <span class="muted">→ ${where}</span>` : ''}`;
  }
  if (r.action === 'digest.sent' || r.action === 'digest.failed') return html`${what}: ${d.sent ?? 0} sent, ${d.skipped ?? 0} with nothing new${d.failed?.length ? html` <span class="muted">(${d.failed.length} failed: ${d.failed[0].error})</span>` : ''}`;
  if (r.action === 'place.geocode.done') return html`${what}: ${d.looked} looked for, ${d.found} found, ${d.missing} not found${d.errors ? html` <span class="muted">(${d.errors} error${d.errors === 1 ? '' : 's'})</span>` : ''}`;
  return html`${what}${r.entity_id ? html`: <code>${r.entity_id}</code>` : ''}`;
}

export async function renderAdminLog(app, params) {
  const filter = { actor: params.get('actor') || '', action: params.get('action') || '', person: params.get('person') || '' };
  let rows = [], actors = [], more = false;

  app.innerHTML = String(html`<section class="adm adm-data adm-log" aria-labelledby="lg-h">
    <header class="adm-head">${adminNav('log')}<h1 id="lg-h" tabindex="-1">Change log</h1>
      <p class="muted">Every change to the people in the tree, the photos, the data, the settings and the users: who made it, when, and what it was. Nothing is ever taken out of this log.</p>
      <form class="adm-controls lg-filters" role="search" aria-label="Filter the log">
        <label>Who <select name="actor"><option value="">Anyone</option></select></label>
        <label>What <select name="action">${KINDS.map(([v, l]) => html`<option value="${v}" ${v === filter.action ? 'selected' : ''}>${l}</option>`)}</select></label>
        <span class="lg-person"></span>
      </form></header>
    <section class="panel"><div class="lg-body"><p class="muted">Loading…</p></div>
      <p class="dt-row"><button type="button" class="btn lg-more" hidden>Show older changes</button></p></section>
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
    $('[name=actor]').innerHTML = String(html`<option value="">Anyone</option>${actors.map((a) => html`<option value="${a.actor}" ${a.actor === filter.actor ? 'selected' : ''}>${a.name}</option>`)}`);
    const p = filter.person && D.person(filter.person);
    $('.lg-person').innerHTML = String(filter.person ? html`About <strong>${p ? D.displayName(p) : filter.person}</strong> <button type="button" class="btn btn-small btn-quiet lg-clear">Show everyone</button>` : '');
    $('.lg-clear')?.addEventListener('click', () => { filter.person = ''; load(); });
    $('.lg-body').innerHTML = String(rows.length ? html`<table class="dt-table dt-audit lg-table"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="lg-when">${when(r.at)}</td><td>${r.actorName}</td><td>${describe(r)}${undoHtml(r)}</td></tr>`)}</tbody></table>`
      : html`<p class="muted">No changes match.</p>`);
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
