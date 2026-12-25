// Admin → Data: the database at a glance, backups, GEDCOM import, the data folder (browse, download,
// upload, remove), settings and the latest changes (the whole log is Admin → Change log; sign-in is
// Admin → Users). Every change is checked and
// previewed first ("what it does to the tree"), then stored. Data: /api/admin/data/…
import { html, raw, plural, dayAndTime, t, tn, th } from '../util.js';
import { N_ } from '../i18n.js';
import { api, at } from '../api.js';

const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : t('{n} bytes', { n }));
const ACTIONS = {
  'files.upload': N_('uploaded'), 'files.remove': N_('removed'), 'files.put': N_('stored'), 'import.gedcom': N_('imported GEDCOM'), 'research.import': N_('research stored'),
  'research.import.remove': N_('research image removed'), 'research.brief': N_('research workspace'), 'settings.set': N_('setting changed'), 'settings.unset': N_('setting removed'),
  'person.unlink': N_('family link taken out'), 'media.link': N_('photos put on their people'), 'setup.done': N_('setup list hidden'), 'tree.store': N_('tree moved into the database'), 'tree.export': N_('tree exported as GEDCOM'),
  'auth.code.change': N_('sign-in code changed'), 'backup': N_('backup'), 'backup.download': N_('backup downloaded'), 'restore': N_('restore'),
  'photo.tag.add': N_('person placed in photo'), 'photo.tag.update': N_('photo tag changed'), 'photo.tag.delete': N_('photo tag removed'),
  'photo.date.set': N_('photo date set'), 'photo.date.clear': N_('photo date cleared'), 'photo.date.reject': N_('estimated photo date rejected'),
  'person.add': N_('person added'), 'person.update': N_('person changed'), 'person.link': N_('relative linked'), 'person.delete': N_('person removed'), 'person.revert': N_('site changes undone'),
  'user.add': N_('user added'), 'user.update': N_('user changed'), 'user.disable': N_('user turned off'), 'user.enable': N_('user turned on'), 'user.code.reset': N_('new code for a user'), 'user.sign-in': N_('user name and password chosen'), 'user.sign-in.reset': N_('sign-in of a user started over'), 'auth.setup': N_('signed in with a setup code'),
  'auth.signin': N_('signed in'), 'auth.code.off': N_('shared code turned off'),
  'connect.allow': N_('app connected'), 'connect.decline': N_('app declined'), 'connect.end': N_('app disconnected'), 'connect.end-all': N_('apps of a user disconnected'),
};
// who made a change, when it was not a user (the server names these in English); the shared codes
// are gone, but older log entries were made with them
const ACTOR = { viewer: N_('Shared viewer code'), admin: N_('Shared admin code'), cli: N_('Command line'), server: N_('The server') };

/** fetch with a raw body (uploads); same error handling as api(). */
async function send(url, { method = 'PUT', body } = {}) {
  const res = await fetch(at(url), { method, body, credentials: 'same-origin' });
  let data = null; try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401) { location.href = at('/login.html'); throw new Error(t('Signed out')); }
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

/** What a change does (or did) to the tree. */
function reportView(r, { dryRun }) {
  if (!r) return '';
  const rep = r.report || r;
  const d = (x) => (x.after === x.before ? `${x.after}` : html`${x.before} → <strong>${x.after}</strong>`);
  const people = (list, n) => html`${list.map((p, i) => html`${i ? ', ' : ''}<a href="#/person/${p.id}">${p.name}</a>`)}${n > list.length ? ` ${t('and {n} more', { n: n - list.length })}` : ''}`;
  const stored = r.written && [
    dryRun ? tn(r.written.length, 'Would store {n} file', 'Would store {n} files') : tn(r.written.length, 'Stored {n} file', 'Stored {n} files'),
    r.removed?.length ? (dryRun ? t('would remove {n}', { n: r.removed.length }) : t('removed {n}', { n: r.removed.length })) : '',
  ].filter(Boolean).join(', ');
  return html`<div class="dt-report">
    ${r.written ? html`<p>${stored}.</p>` : ''}
    ${rep.unchanged ? html`<p class="muted">${t('The tree is unchanged.')}</p>` : html`
      <p>${th('People {people} · families {families} · research findings {findings} · {changed} changed', { people: d(rep.people), families: d(rep.families), findings: d(rep.findings), changed: plural(rep.changedCount, 'person', 'people') })}</p>
      ${rep.addedCount ? html`<p>${th('Added: {people}', { people: people(rep.peopleAdded, rep.addedCount) })}</p>` : ''}
      ${rep.removedCount ? html`<p class="dt-bad">${th('Removed from the tree: {people}', { people: people(rep.peopleRemoved, rep.removedCount) })}</p>` : ''}
      ${rep.changedCount ? html`<p>${th('Changed: {people}', { people: people(rep.changedPeople, rep.changedCount) })}</p>` : ''}`}
    ${rep.tagsDetached?.length ? html`<p class="dt-bad">${tn(rep.tagsDetached.length, '{n} photo tag would point to a person no longer in the tree. It is kept and attaches again if the person comes back.', '{n} photo tags would point to people no longer in the tree. They are kept and attach again if the person comes back.')}</p>` : ''}
    ${r.warnings?.length ? html`<details open><summary>${tn(r.warnings.length, '{n} warning from the checks', '{n} warnings from the checks')}</summary><ul>${r.warnings.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
    ${rep.warningsAdded?.length ? html`<details open><summary>${tn(rep.warningsAdded.length, '{n} new tree warning', '{n} new tree warnings')}</summary><ul>${rep.warningsAdded.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
    ${rep.warningsGone?.length ? html`<details><summary>${tn(rep.warningsGone.length, '{n} tree warning that goes away', '{n} tree warnings that go away')}</summary><ul>${rep.warningsGone.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
  </div>`;
}

/** Scheduled backups: where, how often, the last one, and what is wrong (core/backup-schedule.mjs). */
function backupsHtml(b) {
  if (!b) return '';
  const at = b.last && dayAndTime(b.last.at);
  const last = !b.last ? t('No backup has been made yet.')
    : b.last.file ? th('The last backup: {when} ({file}).', { when: at, file: html`<code>${b.last.file}</code>` })
      : b.last.action === 'backup.download' ? t('The last backup: {when} (downloaded).', { when: at }) : t('The last backup: {when}.', { when: at });
  return html`<p>${b.configured
    ? th(b.everyHours === 1 ? N_('Every hour the server writes a backup to {dir} and keeps the newest {keep}.') : N_('Every {n} hours the server writes a backup to {dir} and keeps the newest {keep}.'), { n: b.everyHours, dir: html`<code>${b.dir}</code>`, keep: b.keep })
    : th('No backups are scheduled. Set {key} below to a folder on another disk (or a folder that syncs to the cloud), and the server writes one every day.', { key: html`<code>backup.dir</code>` })} ${last}</p>
    ${b.warning ? html`<p class="dt-bad">${b.warning}</p>` : ''}`;
}

const LINE = 60;   // a value longer than this gets a field of several lines
/** A setting as the page shows it: a long list with each part on its own line. */
export function settingText(v) {
  if (v.length <= LINE || !/^\s*[[{]/.test(v)) return v;
  try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return v; }
}
/** The same to store: without the lines and spaces the page put in. What is no list goes as it is, for the server to judge. */
export function settingValue(v) {
  if (!v.includes('\n') || !/^\s*[[{]/.test(v)) return v;
  try { return JSON.stringify(JSON.parse(v)); } catch { return v; }
}
/** About how many lines it takes in a field. */
const linesOf = (v) => v.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 80)), 0);

export async function renderAdminData(app, params = {}) {
  let dir = params.dir || '';
  const status = await api('/api/admin/data');

  app.innerHTML = String(html`<section class="adm adm-data" aria-labelledby="dt-h">
    <header class="adm-head"><h1 id="dt-h" tabindex="-1">${t('Data')}</h1>
      <p class="muted">${t('Everything lives in one database file. Changes are checked and previewed before they are stored, and every change is logged.')}</p></header>
    <div class="dt-grid">
      <section class="panel dt-status" aria-labelledby="dt-s"><h2 id="dt-s">${t('Database')}</h2><div class="dt-status-body"></div></section>
      <section class="panel" aria-labelledby="dt-b"><h2 id="dt-b">${t('Backup')}</h2>
        <p>${t('A consistent copy of the whole database, made while the site keeps running. Keep copies on another disk or in the cloud.')}</p>
        ${backupsHtml(status.backups)}
        <p class="dt-row"><a class="btn btn-primary" href="api/admin/data/backup" download>${t('Download backup')}</a></p>
        ${status.owner ? html`<details class="small"><summary>${t('A backup with the sign-in secrets')}</summary><p>${t('It also has the passwords (scrambled), the key that signs people in, and the calendar links, so the whole site can be put back without new invitations. Whoever has it can get in as anybody: keep it where only you can reach it.')}
          <a href="api/admin/data/backup?secrets=1" download>${t('Download with the sign-in secrets')}</a></p></details>` : ''}
        ${status.media?.outside?.n ? html`<p class="dt-bad">${th(status.media.outside.n === 1
          ? N_('{n} media file ({size}) is kept outside the database file (storage.media = {mode}), so it is not in this download. Back it up on the server with {backup}{withMedia}.')
          : N_('{n} media files ({size}) are kept outside the database file (storage.media = {mode}), so they are not in this download. Back them up on the server with {backup}{withMedia}.'), {
          n: status.media.outside.n, size: mb(status.media.outside.bytes), mode: status.media.mode,
          backup: html`<code>familykeeper backup &lt;file&gt;</code>`,
          withMedia: status.media.mode === 'folder' ? html` ${th('and {option}', { option: html`<code>--with-media &lt;folder&gt;</code>` })}` : '',
        })}</p>` : ''}
        <p class="muted small">${th('"Without sign-in secrets" leaves out the code hashes and session key, for a copy you hand to someone else. Restore with {restore}.', { restore: html`<code>familykeeper restore &lt;file&gt;</code>` })}</p>
      </section>
      ${status.stored && !status.stored.empty ? html`<section class="panel" aria-labelledby="dt-g"><h2 id="dt-g">GEDCOM</h2>
        <p>${th('The tree is kept in the database since {when}: people are added and changed on their own pages, and every change is in the {log}. The imported files stay in the data folder as the record of where the tree came from; a new GEDCOM import would no longer change it.', { when: dayAndTime(status.stored.at), log: html`<a href="#/admin/log?action=person.">${t('change log')}</a>` })}</p>
        <p class="dt-row"><a class="btn" href="api/admin/data/export.ged" download>${t('Download the tree as GEDCOM')}</a></p>
        <p class="muted small">${t('For another genealogy program: people, names, events, notes, photo references and families. Research findings stay here.')}</p>
      </section>` : html`<section class="panel" aria-labelledby="dt-g"><h2 id="dt-g">${status.stored ? t('Import your tree') : t('Import a new GEDCOM export')}</h2>
        <p>${status.stored ? t('Export your tree as a GEDCOM file (.ged) from the program or website you keep it in, and choose that file here. You see what it brings before anything is stored. This works while nobody has been added; after it, the tree is kept and changed here.')
          : t('Replaces the imported tree. Corrections, people added by research, research findings, photo tags and dates stay; the preview shows anything that no longer attaches.')}</p>
        <p class="dt-row"><input type="file" accept=".ged" class="dt-ged" aria-label="${t('GEDCOM file')}"></p>
        <div class="dt-ged-out" aria-live="polite"></div>
        ${status.stored ? '' : html`<p class="muted small">${th('To add and change people on the site, keep the tree in the database: {cmd}. {download}.', { cmd: html`<code>familykeeper tree store</code>`, download: html`<a href="api/admin/data/export.ged" download>${t('Download the tree as GEDCOM')}</a>` })}</p>`}
      </section>`}
      <section class="panel dt-settings" aria-labelledby="dt-set"><h2 id="dt-set">${t('Settings')}</h2><div class="dt-settings-body"></div></section>
      <section class="panel" aria-labelledby="dt-c"><h2 id="dt-c">${t('Sign-in')}</h2>
        <p>${th('Who can sign in, and their roles, is on {users}.', { users: html`<a href="#/admin/users">${t('Users')}</a>` })}</p>
      </section>
    </div>
    <section class="panel dt-files" aria-labelledby="dt-f"><h2 id="dt-f">${t('Data folder')}</h2><div class="dt-files-body"></div><div class="dt-files-out" aria-live="polite"></div></section>
    <section class="panel" aria-labelledby="dt-l"><h2 id="dt-l">${t('Recent changes')}</h2><div class="dt-log-body"><p class="muted">${t('Loading…')}</p></div>
      <p><a href="#/admin/log">${t('The whole change log')}</a></p></section>
  </section>`);
  const $ = (s) => app.querySelector(s);

  // ---------- status ----------
  function renderStatus(s) {
    const tree = s.tree;
    const stale = s.site.mode === 'dist' && s.site.lastDataChange && (!s.site.dist || s.site.lastDataChange > s.site.dist.builtAt);
    $('.dt-status-body').innerHTML = String(html`<dl class="dt-dl">
      <dt>${t('File')}</dt><dd><code>${s.db.file}</code> · ${mb(s.db.bytes)} · ${t('schema {n}', { n: s.db.schema })}</dd>
      <dt>${t('Data folder')}</dt><dd>${plural(s.files.count, 'file')}, ${mb(s.files.bytes)}${s.files.distinct !== s.files.count ? html` (${t('{n} distinct, {size}', { n: s.files.distinct, size: mb(s.files.distinctBytes) })})` : ''}</dd>
      <dt>${t('Kept')}</dt><dd>${s.stored ? t('in the database since {when} ({changes} since)', { when: dayAndTime(s.stored.at), changes: plural(s.stored.revision - 1, 'change') }) : t('built from the imported files')}</dd>
      <dt>${t('Tree')}</dt><dd>${tree ? html`${t('built {when}', { when: dayAndTime(tree.builtAt) })}${tree.fresh ? '' : html` <span class="dt-bad">${t('(out of date: rebuilds on the next page load)')}</span>`}` : t('not built yet')}</dd>
      <dt>${t('Site')}</dt><dd>${s.site.mode === 'live' ? t('served straight from the database: changes show at once')
        : html`${s.site.dist ? t('served from the build in dist/ (--static), made {when}', { when: dayAndTime(s.site.dist.builtAt) }) : t('served from the build in dist/ (--static)')}${stale ? html`. <span class="dt-bad">${th('The data changed since: run {cmd} to show it.', { cmd: html`<code>familykeeper build</code>` })}</span>` : ''}`}</dd>
    </dl>
    ${tree?.warnings?.length ? html`<details><summary>${tn(tree.warnings.length, '{n} warning from the last build of the tree', '{n} warnings from the last build of the tree')}</summary><ul>${tree.warnings.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
    ${tree?.log?.length ? html`<details><summary>${t('How the tree was built')}</summary><ul class="dt-log">${tree.log.map((l) => html`<li>${l}</li>`)}</ul></details>` : ''}
    ${s.imports?.length ? html`<details><summary>${t('Import history')}</summary><ul class="dt-log">${s.imports.map((i) => html`<li>${dayAndTime(i.imported_at)} · ${i.kind} · ${i.label || ''} · ${i.actor}${i.stats ? ` · ${Object.entries(i.stats).map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}</li>`)}</ul></details>` : ''}`);
  }
  renderStatus(status);
  const refresh = async () => { const s = await api('/api/admin/data'); renderStatus(s); renderSettings(s); loadLog(); };

  /**
   * Preview a change, show what it does, and store it on confirmation.
   * run(dryRun) -> Promise<result>; out: the element for the outcome.
   */
  async function previewThen(out, run, { what = t('Store it'), onDone } = {}) {
    out.innerHTML = String(html`<p class="muted">${t('Checking…')}</p>`);
    const show = (r, dry) => String(reportView(r, { dryRun: dry }));
    const fail = (e, retry) => {
      const errs = e.data?.errors;
      out.innerHTML = String(html`<div class="dt-report dt-bad"><p>${e.message}</p>${errs?.length ? html`<ul>${errs.map((x) => html`<li>${x}</li>`)}</ul>` : ''}
        ${e.data?.warnings?.length ? html`<details><summary>${t('Warnings')}</summary><ul>${e.data.warnings.map((x) => html`<li>${x}</li>`)}</ul></details>` : ''}
        ${retry && errs?.length ? html`<p><button class="btn btn-small dt-force">${t('Store it anyway')}</button></p>` : ''}</div>`);
      out.querySelector('.dt-force')?.addEventListener('click', () => store(true));
    };
    const store = async (force = false) => {
      out.querySelector('.dt-go')?.setAttribute('disabled', '');
      try { const r = await run(false, force); out.innerHTML = show(r, false); if (onDone?.(r) !== 'left') refresh(); }
      catch (e) { fail(e, false); }
    };
    try {
      const r = await run(true, false);
      out.innerHTML = String(html`${raw(show(r, true))}<p class="dt-row"><button class="btn btn-primary dt-go">${what}</button> <button class="btn btn-quiet dt-cancel">${t('Cancel')}</button></p>`);
      out.querySelector('.dt-go').addEventListener('click', () => store(false));
      out.querySelector('.dt-cancel').addEventListener('click', () => { out.innerHTML = ''; });
    } catch (e) { fail(e, true); }
  }

  // ---------- GEDCOM ----------
  $('.dt-ged')?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const q = (dry) => `/api/admin/data/import-gedcom?name=${encodeURIComponent(file.name)}${dry ? '&dryRun=1' : ''}`;
    previewThen($('.dt-ged-out'), (dry) => send(q(dry), { method: 'POST', body: file }), { what: t('Import it'),
      // a new site's first tree: the pages have the people from now on
      onDone: status.stored ? () => { import('../app.js').then((a) => a.reloadTree('#/')); return 'left'; } : undefined });
  });

  // ---------- settings ----------
  let saved = null;   // the setting just saved, with what to say about it: { key, said }
  function renderSettings(s) {
    // what is typed in other fields and not saved yet stays
    const typed = new Map([...app.querySelectorAll('.dt-settings tr[data-k]')].map((tr) => [tr.dataset.k, tr.querySelector('.dt-value')]).filter(([, x]) => x.value !== x.defaultValue).map(([k, x]) => [k, x.value]));
    const keys = [...new Set([...Object.keys(s.known), ...Object.keys(s.settings)])].sort();
    const field = (k) => { const v = settingText(s.settings[k] ?? ''), lines = linesOf(v);
      return lines > 1 ? html`<textarea class="dt-value" rows="${Math.min(lines, 24)}" aria-label="${k}" spellcheck="false">${v}</textarea>` : html`<input class="dt-value" value="${v}" aria-label="${k}" placeholder="${t('(not set)')}">`; };
    $('.dt-settings-body').innerHTML = String(html`<table class="dt-table"><tbody>${keys.map((k) => html`<tr data-k="${k}">
        <th scope="row"><code>${k}</code>${s.known[k] ? html`<div class="muted small">${s.known[k]}</div>` : ''}</th>
        <td>${field(k)}<div class="dt-set-out" aria-live="polite">${saved?.key === k ? saved.said : ''}</div></td>
        <td class="dt-actions"><button class="btn btn-small dt-save">${t('Save')}</button>${k in s.settings ? html` <button class="btn btn-small btn-quiet dt-unset">${t('Remove')}</button>` : ''}</td></tr>`)}
      <tr class="dt-new"><th scope="row"><input placeholder="new.setting" aria-label="${t('New setting name')}"></th><td><textarea class="dt-value" rows="1" placeholder="${t('value')}" aria-label="${t('New setting value')}" spellcheck="false"></textarea><div class="dt-set-out" aria-live="polite"></div></td><td class="dt-actions"><button class="btn btn-small dt-add">${t('Add')}</button></td></tr>
      </tbody></table>`);
    saved = null;
    const put = async (key, value, tr) => {
      try {
        const r = await api(`/api/admin/data/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: { value: settingValue(value) } });
        saved = { key, said: html`<p>${th('Saved {key}.', { key: html`<code>${key}</code>` })}</p>${reportView(r, { dryRun: false })}` };
        tr.querySelectorAll('.dt-value').forEach((x) => { x.defaultValue = x.value; });
        refresh();
      } catch (e) { tr.querySelector('.dt-set-out').innerHTML = String(html`<p class="dt-bad">${e.message}</p>`); }
    };
    app.querySelectorAll('.dt-settings tr[data-k]').forEach((tr) => {
      const box = tr.querySelector('.dt-value');
      if (typed.has(tr.dataset.k)) box.value = typed.get(tr.dataset.k);
      tr.querySelector('.dt-save').addEventListener('click', () => put(tr.dataset.k, box.value, tr));
      tr.querySelector('.dt-unset')?.addEventListener('click', async () => {
        if (!confirm(t('Remove the setting {key}?', { key: tr.dataset.k }))) return;
        try { await api(`/api/admin/data/settings/${encodeURIComponent(tr.dataset.k)}`, { method: 'DELETE' }); box.defaultValue = box.value; refresh(); } catch (e) { tr.querySelector('.dt-set-out').innerHTML = String(html`<p class="dt-bad">${e.message}</p>`); }
      });
    });
    const fresh = $('.dt-new');
    $('.dt-add').addEventListener('click', () => { const k = fresh.querySelector('input').value.trim(); if (k) put(k, fresh.querySelector('.dt-value').value.trim(), fresh); });
  }
  renderSettings(status);

  // ---------- data folder ----------
  async function loadFiles() {
    const { items } = await api(`/api/admin/data/files?dir=${encodeURIComponent(dir)}`);
    const parts = dir ? dir.split('/') : [];
    const files = items.filter((i) => !i.folder);
    const shown = files.slice(0, 300);
    $('.dt-files-body').innerHTML = String(html`<nav class="dt-crumbs" aria-label="${t('Folder')}"><button class="btn-link" data-dir="">data</button>${parts.map((p, i) => html` / <button class="btn-link" data-dir="${parts.slice(0, i + 1).join('/')}">${p}</button>`)}</nav>
      <ul class="dt-list">${items.filter((i) => i.folder).map((i) => html`<li><button class="btn-link dt-folder" data-dir="${i.path}">📁 ${i.name}/</button></li>`)}
      ${shown.map((i) => html`<li data-p="${i.path}"><span class="dt-name">${i.name}</span><span class="muted small">${mb(i.size)} · ${dayAndTime(i.updated)}</span>
        <span class="dt-actions"><a class="btn btn-small btn-quiet" href="api/admin/data/file?path=${encodeURIComponent(i.path)}" download>${t('Download')}</a>
        <label class="btn btn-small btn-quiet">${t('Replace')}<input type="file" class="dt-replace" hidden></label>
        <button class="btn btn-small btn-quiet dt-rm">${t('Remove')}</button></span></li>`)}</ul>
      ${files.length > shown.length ? html`<p class="muted small">${t('Showing {shown} of {n} files.', { shown: shown.length, n: files.length })}</p>` : ''}
      ${!items.length ? html`<p class="muted">${t('This folder is empty.')}</p>` : ''}
      <p class="dt-row"><label class="btn">${t('Upload a file into {folder}/', { folder: dir || 'data' })}<input type="file" class="dt-upload" hidden></label></p>`);
    const out = $('.dt-files-out');
    const upload = (path, file) => previewThen(out,
      (dry, force) => send(`/api/admin/data/file?path=${encodeURIComponent(path)}${dry ? '&dryRun=1' : ''}${force ? '&force=1' : ''}`, { body: file }),
      { what: t('Store {path}', { path }), onDone: loadFiles });
    app.querySelectorAll('.dt-files [data-dir]').forEach((b) => b.addEventListener('click', () => { dir = b.dataset.dir; loadFiles(); }));
    app.querySelectorAll('.dt-files li[data-p]').forEach((li) => {
      li.querySelector('.dt-replace').addEventListener('change', (e) => e.target.files[0] && upload(li.dataset.p, e.target.files[0]));
      li.querySelector('.dt-rm').addEventListener('click', () => previewThen(out,
        (dry) => send(`/api/admin/data/file?path=${encodeURIComponent(li.dataset.p)}${dry ? '&dryRun=1' : ''}`, { method: 'DELETE' }),
        { what: t('Remove {path}', { path: li.dataset.p }), onDone: loadFiles }));
    });
    $('.dt-upload').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const name = prompt(t('Store it as'), `${dir ? `${dir}/` : ''}${file.name}`);
      if (name) upload(name.trim(), file);
    });
  }
  loadFiles();

  // ---------- log ----------
  async function loadLog() {
    const { log } = await api('/api/admin/data/log?limit=30');
    const shown = log.filter((r) => !r.action.endsWith('.done'));
    $('.dt-log-body').innerHTML = String(shown.length ? html`<table class="dt-table dt-audit"><thead><tr><th>${t('When')}</th><th>${t('Who')}</th><th>${t('What')}</th><th>${t('Which')}</th></tr></thead><tbody>
      ${shown.map((r) => html`<tr><td>${dayAndTime(r.at)}</td><td>${ACTOR[r.actor] ? t(ACTOR[r.actor]) : r.actorName || r.actor}</td><td>${ACTIONS[r.action] ? t(ACTIONS[r.action]) : r.action}</td><td><code>${r.entity_id || ''}</code></td></tr>`)}</tbody></table>`
      : html`<p class="muted">${t('No changes recorded yet.')}</p>`);
  }
  loadLog();
}
