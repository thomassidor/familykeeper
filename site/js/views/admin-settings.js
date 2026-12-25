// Admin → Settings: the name of the site, and every setting with what it does, in groups. The server checks a value
// and says what it does to the tree. Data: /api/admin/data (settings, known), /api/admin/data/settings/<key>
import { html, t, th } from '../util.js';
import { N_, language } from '../i18n.js';
import { api } from '../api.js';
import * as D from '../data.js';
import { defaultName, showName } from '../site-name.js';
import { reportView } from './admin-data.js';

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

/** The groups of the page, by how a setting's key begins; what fits none is under Other. */
const GROUPS = [
  ['site', N_('The site and the tree'), ['site.', 'tree.', 'privacy.']],
  ['mail', N_('E-mail'), ['mail.', 'digest.']],
  ['research', N_('Research and AI'), ['research.', 'ai.']],
  ['files', N_('Backups and files'), ['backup.', 'storage.']],
  ['import', N_('Import'), ['pipeline.']],
];
const groupOf = (k) => GROUPS.find(([, , starts]) => starts.some((x) => k.startsWith(x)))?.[0] || 'other';

export async function renderAdminSettings(app) {
  const status = await api('/api/admin/data');
  // what the settings do is written on the server, in English
  const said = language() === 'da' ? (await import('../i18n/da-settings.js')).default : {};
  app.innerHTML = String(html`<section class="adm adm-data" aria-labelledby="st-h">
    <header class="adm-head"><h1 id="st-h" tabindex="-1">${t('Settings')}</h1></header>
    <form class="panel adm-name"><label class="pe-field"><span>${t('The name of the site')}</span><input name="title" maxlength="120" value="${D.site().title || ''}" placeholder="${defaultName()}" autocomplete="off"></label>
      <button class="btn btn-primary">${t('Save')}</button><p class="muted small">${t('It is in the header, the browser tab and the e-mails. Empty: {name}.', { name: defaultName() })}</p><p class="adm-name-out" role="status"></p></form>
    <div class="dt-settings"></div>
  </section>`);

  const form = app.querySelector('.adm-name');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = form.elements.title.value.trim(), out = form.querySelector('.adm-name-out');
    try {
      // without a name of its own the site goes back to the family's
      if (title) await api('/api/admin/data/settings/site.title', { method: 'PUT', body: { value: title } });
      else if (D.site().title) await api('/api/admin/data/settings/site.title', { method: 'DELETE' });
      D.site().title = title || null;
      showName();
      out.textContent = t('Saved.');
    } catch (err) { out.textContent = err.message; }
  });

  const box = app.querySelector('.dt-settings');
  let saved = null;   // the setting just saved, with what to say about it: { key, said }
  const open = new Set(['site']);
  const refresh = async () => draw(await api('/api/admin/data'));

  function draw(s) {
    // what is typed in other fields and not saved yet stays
    const rows = () => [...box.querySelectorAll('tr[data-k]')];
    const typed = new Map(rows().map((tr) => [tr.dataset.k, tr.querySelector('.dt-value')]).filter(([, x]) => x.value !== x.defaultValue).map(([k, x]) => [k, x.value]));
    // the name has its own field above
    const keys = [...new Set([...Object.keys(s.known), ...Object.keys(s.settings)])].filter((k) => k !== 'site.title').sort();
    const field = (k) => { const v = settingText(s.settings[k] ?? ''), lines = linesOf(v);
      return lines > 1 ? html`<textarea class="dt-value" rows="${Math.min(lines, 24)}" aria-label="${k}" spellcheck="false">${v}</textarea>` : html`<input class="dt-value" value="${v}" aria-label="${k}" placeholder="${t('(not set)')}">`; };
    const row = (k) => html`<tr data-k="${k}">
        <th scope="row"><code>${k}</code>${said[k] || s.known[k] ? html`<div class="muted small">${said[k] || s.known[k]}</div>` : ''}</th>
        <td>${field(k)}<div class="dt-set-out" aria-live="polite">${saved?.key === k ? saved.said : ''}</div></td>
        <td class="dt-actions"><button class="btn btn-small dt-save">${t('Save')}</button>${k in s.settings ? html` <button class="btn btn-small btn-quiet dt-unset">${t('Remove')}</button>` : ''}</td></tr>`;
    const fresh = html`<tr class="dt-new"><th scope="row"><input placeholder="new.setting" aria-label="${t('New setting name')}"></th><td><textarea class="dt-value" rows="1" placeholder="${t('value')}" aria-label="${t('New setting value')}" spellcheck="false"></textarea><div class="dt-set-out" aria-live="polite"></div></td><td class="dt-actions"><button class="btn btn-small dt-add">${t('Add')}</button></td></tr>`;
    if (saved) open.add(groupOf(saved.key));
    box.innerHTML = String(html`${[...GROUPS, ['other', N_('Other settings')]].map(([id, title]) => {
      const own = keys.filter((k) => groupOf(k) === id), set = own.filter((k) => k in s.settings).length;
      return html`<details class="panel st-group" data-g="${id}" ${open.has(id) ? 'open' : ''}><summary><h2>${t(title)}</h2>${set ? html` <span class="muted small">${t('{n} set', { n: set })}</span>` : ''}</summary>
        <div class="dt-settings-body"><table class="dt-table"><tbody>${own.map(row)}${id === 'other' ? fresh : ''}</tbody></table></div></details>`;
    })}`);
    saved = null;
    box.querySelectorAll('.st-group').forEach((d) => d.addEventListener('toggle', () => { if (d.open) open.add(d.dataset.g); else open.delete(d.dataset.g); }));
    const put = async (key, value, tr) => {
      try {
        const r = await api(`/api/admin/data/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: { value: settingValue(value) } });
        saved = { key, said: html`<p>${th('Saved {key}.', { key: html`<code>${key}</code>` })}</p>${reportView(r, { dryRun: false })}` };
        tr.querySelectorAll('.dt-value').forEach((x) => { x.defaultValue = x.value; });
        refresh();
      } catch (e) { tr.querySelector('.dt-set-out').innerHTML = String(html`<p class="dt-bad">${e.message}</p>`); }
    };
    for (const tr of rows()) {
      const key = tr.dataset.k, input = tr.querySelector('.dt-value');
      if (typed.has(key)) input.value = typed.get(key);
      tr.querySelector('.dt-save').addEventListener('click', () => put(key, input.value, tr));
      tr.querySelector('.dt-unset')?.addEventListener('click', async () => {
        if (!confirm(t('Remove the setting {key}?', { key }))) return;
        try { await api(`/api/admin/data/settings/${encodeURIComponent(key)}`, { method: 'DELETE' }); input.defaultValue = input.value; refresh(); } catch (e) { tr.querySelector('.dt-set-out').innerHTML = String(html`<p class="dt-bad">${e.message}</p>`); }
      });
    }
    const added = box.querySelector('.dt-new');
    added.querySelector('.dt-add').addEventListener('click', () => { const k = added.querySelector('input').value.trim(); if (k) put(k, added.querySelector('.dt-value').value.trim(), added); });
  }
  draw(status);
}
