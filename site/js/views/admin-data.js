// Admin → Data: the database at a glance, backups, GEDCOM import, the data folder (browse, download,
// upload, remove), settings and the latest changes (the whole log is Admin → Change log; sign-in is
// Admin → Users). Every change is checked and
// previewed first ("what it does to the tree"), then stored. Data: /api/admin/data/…
import { html, raw, plural } from '../util.js';
import { api } from '../api.js';
import { adminNav } from './admin-nav.js';

const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const ACTIONS = {
  'files.upload': 'uploaded', 'files.remove': 'removed', 'files.put': 'stored', 'import.gedcom': 'imported GEDCOM', 'research.import': 'research stored',
  'research.import.remove': 'research image removed', 'research.brief': 'research workspace', 'settings.set': 'setting changed', 'settings.unset': 'setting removed',
  'person.unlink': 'family link taken out', 'tree.store': 'tree moved into the database', 'tree.export': 'tree exported as GEDCOM',
  'auth.code.change': 'sign-in code changed', 'backup': 'backup', 'backup.download': 'backup downloaded', 'restore': 'restore',
  'photo.tag.add': 'person placed in photo', 'photo.tag.update': 'photo tag changed', 'photo.tag.delete': 'photo tag removed',
  'photo.date.set': 'photo date set', 'photo.date.clear': 'photo date cleared',
  'person.add': 'person added', 'person.update': 'person changed', 'person.link': 'relative linked', 'person.delete': 'person removed', 'person.revert': 'site changes undone',
  'user.add': 'user added', 'user.update': 'user changed', 'user.disable': 'user turned off', 'user.enable': 'user turned on', 'user.code.reset': 'new code for a user',
  'auth.signin': 'signed in', 'auth.code.off': 'shared code turned off',
};

/** fetch with a raw body (uploads); same error handling as api(). */
async function send(url, { method = 'PUT', body } = {}) {
  const res = await fetch(url, { method, body, credentials: 'same-origin' });
  let data = null; try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401) { location.href = '/login.html'; throw new Error('Signed out'); }
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

/** What a change does (or did) to the tree. */
function reportView(r, { dryRun }) {
  if (!r) return '';
  const rep = r.report || r;
  const d = (x) => (x.after === x.before ? `${x.after}` : html`${x.before} → <strong>${x.after}</strong>`);
  const people = (list, n) => html`${list.map((p, i) => html`${i ? ', ' : ''}<a href="#/person/${p.id}">${p.name}</a>`)}${n > list.length ? ` and ${n - list.length} more` : ''}`;
  return html`<div class="dt-report">
    ${r.written ? html`<p>${dryRun ? 'Would store' : 'Stored'} ${plural(r.written.length, 'file')}${r.removed?.length ? html`, ${dryRun ? 'would remove' : 'removed'} ${r.removed.length}` : ''}.</p>` : ''}
    ${rep.unchanged ? html`<p class="muted">The tree is unchanged.</p>` : html`
      <p>People ${d(rep.people)} · families ${d(rep.families)} · research findings ${d(rep.findings)} · ${plural(rep.changedCount, 'person', 'people')} changed</p>
      ${rep.addedCount ? html`<p>Added: ${people(rep.peopleAdded, rep.addedCount)}</p>` : ''}
      ${rep.removedCount ? html`<p class="dt-bad">Removed from the tree: ${people(rep.peopleRemoved, rep.removedCount)}</p>` : ''}
      ${rep.changedCount ? html`<p>Changed: ${people(rep.changedPeople, rep.changedCount)}</p>` : ''}`}
    ${rep.tagsDetached?.length ? html`<p class="dt-bad">${plural(rep.tagsDetached.length, 'photo tag')} would point to people no longer in the tree. They are kept and attach again if the person comes back.</p>` : ''}
    ${r.warnings?.length ? html`<details open><summary>${plural(r.warnings.length, 'warning')} from the checks</summary><ul>${r.warnings.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
    ${rep.warningsAdded?.length ? html`<details open><summary>${plural(rep.warningsAdded.length, 'new tree warning')}</summary><ul>${rep.warningsAdded.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
    ${rep.warningsGone?.length ? html`<details><summary>${plural(rep.warningsGone.length, 'tree warning')} that go away</summary><ul>${rep.warningsGone.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
  </div>`;
}

/** Scheduled backups: where, how often, the last one, and what is wrong (core/backup-schedule.mjs). */
function backupsHtml(b) {
  if (!b) return '';
  const last = b.last ? html`The last backup: ${when(b.last.at)}${b.last.file ? html` (<code>${b.last.file}</code>)` : b.last.action === 'backup.download' ? ' (downloaded)' : ''}.` : 'No backup has been made yet.';
  return html`<p>${b.configured
    ? html`Every ${plural(b.everyHours, 'hour')} the server writes a backup to <code>${b.dir}</code> and keeps the newest ${b.keep}.`
    : html`No backups are scheduled. Set <code>backup.dir</code> below to a folder on another disk (or a folder that syncs to the cloud), and the server writes one every day.`} ${last}</p>
    ${b.warning ? html`<p class="dt-bad">${b.warning}</p>` : ''}`;
}

export async function renderAdminData(app, params = {}) {
  let dir = params.dir || '';
  const status = await api('/api/admin/data');

  app.innerHTML = String(html`<section class="adm adm-data" aria-labelledby="dt-h">
    <header class="adm-head">${adminNav('data')}<h1 id="dt-h" tabindex="-1">Data</h1>
      <p class="muted">Everything lives in one database file. Changes are checked and previewed before they are stored, and every change is logged.</p></header>
    <div class="dt-grid">
      <section class="panel dt-status" aria-labelledby="dt-s"><h2 id="dt-s">Database</h2><div class="dt-status-body"></div></section>
      <section class="panel" aria-labelledby="dt-b"><h2 id="dt-b">Backup</h2>
        <p>A consistent copy of the whole database, made while the site keeps running. Keep copies on another disk or in the cloud.</p>
        ${backupsHtml(status.backups)}
        <p class="dt-row"><a class="btn btn-primary" href="/api/admin/data/backup" download>Download backup</a>
          <a class="btn" href="/api/admin/data/backup?secrets=0" download>Without sign-in secrets</a></p>
        ${status.media?.outside?.n ? html`<p class="dt-bad">${plural(status.media.outside.n, 'media file')} (${mb(status.media.outside.bytes)}) ${status.media.outside.n === 1 ? 'is' : 'are'} kept outside the database file (storage.media = ${status.media.mode}), so ${status.media.outside.n === 1 ? 'it is' : 'they are'} not in this download. Back them up on the server with <code>familykeeper backup &lt;file&gt;</code>${status.media.mode === 'folder' ? html` and <code>--with-media &lt;folder&gt;</code>` : ''}.</p>` : ''}
        <p class="muted small">"Without sign-in secrets" leaves out the code hashes and session key, for a copy you hand to someone else. Restore with <code>familykeeper restore &lt;file&gt;</code>.</p>
      </section>
      ${status.stored ? html`<section class="panel" aria-labelledby="dt-g"><h2 id="dt-g">GEDCOM</h2>
        <p>The tree is kept in the database since ${when(status.stored.at)}: people are added and changed on their own pages, and every change is in the <a href="#/admin/log?action=person.">change log</a>. The imported files stay in the data folder as the record of where the tree came from; a new GEDCOM import would no longer change it.</p>
        <p class="dt-row"><a class="btn" href="/api/admin/data/export.ged" download>Download the tree as GEDCOM</a></p>
        <p class="muted small">For another genealogy program: people, names, events, notes, photo references and families. Research findings stay here.</p>
      </section>` : html`<section class="panel" aria-labelledby="dt-g"><h2 id="dt-g">Import a new GEDCOM export</h2>
        <p>Replaces the imported tree. Corrections, people added by research, research findings, photo tags and dates stay; the preview shows anything that no longer attaches.</p>
        <p class="dt-row"><input type="file" accept=".ged" class="dt-ged" aria-label="GEDCOM file"></p>
        <div class="dt-ged-out" aria-live="polite"></div>
        <p class="muted small">To add and change people on the site, keep the tree in the database: <code>familykeeper tree store</code>. <a href="/api/admin/data/export.ged" download>Download the tree as GEDCOM</a>.</p>
      </section>`}
      <section class="panel dt-settings" aria-labelledby="dt-set"><h2 id="dt-set">Settings</h2><div class="dt-settings-body"></div></section>
      <section class="panel" aria-labelledby="dt-c"><h2 id="dt-c">Sign-in</h2>
        <p>Personal codes, roles and the shared codes are on <a href="#/admin/users">Users</a>.</p>
      </section>
    </div>
    <section class="panel dt-files" aria-labelledby="dt-f"><h2 id="dt-f">Data folder</h2><div class="dt-files-body"></div><div class="dt-files-out" aria-live="polite"></div></section>
    <section class="panel" aria-labelledby="dt-l"><h2 id="dt-l">Recent changes</h2><div class="dt-log-body"><p class="muted">Loading…</p></div>
      <p><a href="#/admin/log">The whole change log</a></p></section>
  </section>`);
  const $ = (s) => app.querySelector(s);

  // ---------- status ----------
  function renderStatus(s) {
    const t = s.tree;
    const stale = s.site.mode === 'dist' && s.site.lastDataChange && (!s.site.dist || s.site.lastDataChange > s.site.dist.builtAt);
    $('.dt-status-body').innerHTML = String(html`<dl class="dt-dl">
      <dt>File</dt><dd><code>${s.db.file}</code> · ${mb(s.db.bytes)} · schema ${s.db.schema}</dd>
      <dt>Data folder</dt><dd>${plural(s.files.count, 'file')}, ${mb(s.files.bytes)}${s.files.distinct !== s.files.count ? html` (${s.files.distinct} distinct, ${mb(s.files.distinctBytes)})` : ''}</dd>
      <dt>Kept</dt><dd>${s.stored ? html`in the database since ${when(s.stored.at)} (${plural(s.stored.revision - 1, 'change')} since)` : 'built from the imported files'}</dd>
      <dt>Tree</dt><dd>${t ? html`built ${when(t.builtAt)}${t.fresh ? '' : html` <span class="dt-bad">(out of date: rebuilds on the next page load)</span>`}` : 'not built yet'}</dd>
      <dt>Site</dt><dd>${s.site.mode === 'live' ? 'served straight from the database: changes show at once'
        : html`served from the build in dist/ (--static)${s.site.dist ? html`, made ${when(s.site.dist.builtAt)}` : ''}${stale ? html`. <span class="dt-bad">The data changed since: run <code>familykeeper build</code> to show it.</span>` : ''}`}</dd>
    </dl>
    ${t?.warnings?.length ? html`<details><summary>${plural(t.warnings.length, 'warning')} from the last build of the tree</summary><ul>${t.warnings.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}
    ${t?.log?.length ? html`<details><summary>How the tree was built</summary><ul class="dt-log">${t.log.map((l) => html`<li>${l}</li>`)}</ul></details>` : ''}
    ${s.imports?.length ? html`<details><summary>Import history</summary><ul class="dt-log">${s.imports.map((i) => html`<li>${when(i.imported_at)} · ${i.kind} · ${i.label || ''} · ${i.actor}${i.stats ? ` · ${Object.entries(i.stats).map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}</li>`)}</ul></details>` : ''}`);
  }
  renderStatus(status);
  const refresh = async () => { const s = await api('/api/admin/data'); renderStatus(s); renderSettings(s); loadLog(); };

  /**
   * Preview a change, show what it does, and store it on confirmation.
   * run(dryRun) -> Promise<result>; out: the element for the outcome.
   */
  async function previewThen(out, run, { what = 'Store it', onDone } = {}) {
    out.innerHTML = '<p class="muted">Checking…</p>';
    const show = (r, dry) => String(reportView(r, { dryRun: dry }));
    const fail = (e, retry) => {
      const errs = e.data?.errors;
      out.innerHTML = String(html`<div class="dt-report dt-bad"><p>${e.message}</p>${errs?.length ? html`<ul>${errs.map((x) => html`<li>${x}</li>`)}</ul>` : ''}
        ${e.data?.warnings?.length ? html`<details><summary>Warnings</summary><ul>${e.data.warnings.map((x) => html`<li>${x}</li>`)}</ul></details>` : ''}
        ${retry && errs?.length ? html`<p><button class="btn btn-small dt-force">Store it anyway</button></p>` : ''}</div>`);
      out.querySelector('.dt-force')?.addEventListener('click', () => store(true));
    };
    const store = async (force = false) => {
      out.querySelector('.dt-go')?.setAttribute('disabled', '');
      try { const r = await run(false, force); out.innerHTML = show(r, false); onDone?.(r); refresh(); }
      catch (e) { fail(e, false); }
    };
    try {
      const r = await run(true, false);
      out.innerHTML = String(html`${raw(show(r, true))}<p class="dt-row"><button class="btn btn-primary dt-go">${what}</button> <button class="btn btn-quiet dt-cancel">Cancel</button></p>`);
      out.querySelector('.dt-go').addEventListener('click', () => store(false));
      out.querySelector('.dt-cancel').addEventListener('click', () => { out.innerHTML = ''; });
    } catch (e) { fail(e, true); }
  }

  // ---------- GEDCOM ----------
  $('.dt-ged')?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const q = (dry) => `/api/admin/data/import-gedcom?name=${encodeURIComponent(file.name)}${dry ? '&dryRun=1' : ''}`;
    previewThen($('.dt-ged-out'), (dry) => send(q(dry), { method: 'POST', body: file }), { what: 'Import it' });
  });

  // ---------- settings ----------
  function renderSettings(s) {
    const keys = [...new Set([...Object.keys(s.known), ...Object.keys(s.settings)])].sort();
    $('.dt-settings-body').innerHTML = String(html`<table class="dt-table"><tbody>${keys.map((k) => html`<tr data-k="${k}">
        <th scope="row"><code>${k}</code>${s.known[k] ? html`<div class="muted small">${s.known[k]}</div>` : ''}</th>
        <td><input value="${s.settings[k] ?? ''}" aria-label="${k}" placeholder="(not set)"></td>
        <td class="dt-actions"><button class="btn btn-small dt-save">Save</button>${k in s.settings ? html` <button class="btn btn-small btn-quiet dt-unset">Remove</button>` : ''}</td></tr>`)}
      <tr class="dt-new"><th scope="row"><input placeholder="new.setting" aria-label="New setting name"></th><td><input placeholder="value" aria-label="New setting value"></td><td><button class="btn btn-small dt-add">Add</button></td></tr>
      </tbody></table><div class="dt-set-out" aria-live="polite"></div>`);
    const out = $('.dt-set-out');
    const put = async (k, value) => {
      try { const r = await api(`/api/admin/data/settings/${encodeURIComponent(k)}`, { method: 'PUT', body: { value } }); out.innerHTML = String(html`<p>Saved <code>${k}</code>.</p>${reportView(r, { dryRun: false })}`); refresh(); }
      catch (e) { out.innerHTML = String(html`<p class="dt-bad">${e.message}</p>`); }
    };
    app.querySelectorAll('.dt-settings tr[data-k]').forEach((tr) => {
      tr.querySelector('.dt-save').addEventListener('click', () => put(tr.dataset.k, tr.querySelector('input').value));
      tr.querySelector('.dt-unset')?.addEventListener('click', async () => {
        if (!confirm(`Remove the setting ${tr.dataset.k}?`)) return;
        try { await api(`/api/admin/data/settings/${encodeURIComponent(tr.dataset.k)}`, { method: 'DELETE' }); refresh(); } catch (e) { out.innerHTML = String(html`<p class="dt-bad">${e.message}</p>`); }
      });
    });
    $('.dt-add').addEventListener('click', () => { const [k, v] = [...app.querySelectorAll('.dt-new input')].map((i) => i.value.trim()); if (k) put(k, v); });
  }
  renderSettings(status);

  // ---------- data folder ----------
  async function loadFiles() {
    const { items } = await api(`/api/admin/data/files?dir=${encodeURIComponent(dir)}`);
    const parts = dir ? dir.split('/') : [];
    const files = items.filter((i) => !i.folder);
    const shown = files.slice(0, 300);
    $('.dt-files-body').innerHTML = String(html`<nav class="dt-crumbs" aria-label="Folder"><button class="btn-link" data-dir="">data</button>${parts.map((p, i) => html` / <button class="btn-link" data-dir="${parts.slice(0, i + 1).join('/')}">${p}</button>`)}</nav>
      <ul class="dt-list">${items.filter((i) => i.folder).map((i) => html`<li><button class="btn-link dt-folder" data-dir="${i.path}">📁 ${i.name}/</button></li>`)}
      ${shown.map((i) => html`<li data-p="${i.path}"><span class="dt-name">${i.name}</span><span class="muted small">${mb(i.size)} · ${when(i.updated)}</span>
        <span class="dt-actions"><a class="btn btn-small btn-quiet" href="/api/admin/data/file?path=${encodeURIComponent(i.path)}" download>Download</a>
        <label class="btn btn-small btn-quiet">Replace<input type="file" class="dt-replace" hidden></label>
        <button class="btn btn-small btn-quiet dt-rm">Remove</button></span></li>`)}</ul>
      ${files.length > shown.length ? html`<p class="muted small">Showing ${shown.length} of ${files.length} files.</p>` : ''}
      ${!items.length ? html`<p class="muted">This folder is empty.</p>` : ''}
      <p class="dt-row"><label class="btn">Upload a file into ${dir || 'data'}/<input type="file" class="dt-upload" hidden></label></p>`);
    const out = $('.dt-files-out');
    const upload = (path, file) => previewThen(out,
      (dry, force) => send(`/api/admin/data/file?path=${encodeURIComponent(path)}${dry ? '&dryRun=1' : ''}${force ? '&force=1' : ''}`, { body: file }),
      { what: `Store ${path}`, onDone: loadFiles });
    app.querySelectorAll('.dt-files [data-dir]').forEach((b) => b.addEventListener('click', () => { dir = b.dataset.dir; loadFiles(); }));
    app.querySelectorAll('.dt-files li[data-p]').forEach((li) => {
      li.querySelector('.dt-replace').addEventListener('change', (e) => e.target.files[0] && upload(li.dataset.p, e.target.files[0]));
      li.querySelector('.dt-rm').addEventListener('click', () => previewThen(out,
        (dry) => send(`/api/admin/data/file?path=${encodeURIComponent(li.dataset.p)}${dry ? '&dryRun=1' : ''}`, { method: 'DELETE' }),
        { what: `Remove ${li.dataset.p}`, onDone: loadFiles }));
    });
    $('.dt-upload').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const name = prompt('Store it as', `${dir ? `${dir}/` : ''}${file.name}`);
      if (name) upload(name.trim(), file);
    });
  }
  loadFiles();

  // ---------- log ----------
  async function loadLog() {
    const { log } = await api('/api/admin/data/log?limit=30');
    const shown = log.filter((r) => !r.action.endsWith('.done'));
    $('.dt-log-body').innerHTML = String(shown.length ? html`<table class="dt-table dt-audit"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Which</th></tr></thead><tbody>
      ${shown.map((r) => html`<tr><td>${when(r.at)}</td><td>${r.actorName || r.actor}</td><td>${ACTIONS[r.action] || r.action}</td><td><code>${r.entity_id || ''}</code></td></tr>`)}</tbody></table>`
      : html`<p class="muted">No changes recorded yet.</p>`);
  }
  loadLog();
}
