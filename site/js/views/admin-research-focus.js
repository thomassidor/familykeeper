// What goes first, on the Plan tab of Research runs: the directions of the plan (areas, or whole family lines) that
// the rounds take before everything else, in the order the owner gives them (core/research/focus.mjs).
import { html, t } from '../util.js';
import { api } from '../api.js';

/** An area -> its place among the directions put first; as many as there are when it is not one of them. */
export function focusPlace(focus) {
  const at = new Map(focus.map((f, i) => [f.ref, i]));
  return (a) => Math.min(at.get(`area:${a.id}`) ?? focus.length, at.get(`line:${a.line}`) ?? focus.length);
}

const openLeads = (list) => list.reduce((n, a) => n + (a.leads || []).filter((l) => l.state === 'ready').length, 0);

export function focusPanel({ focus, areas, lineName }) {
  const chosen = new Set(focus.map((f) => f.ref));
  const lines = [...new Set(areas.map((a) => a.line))].filter((id) => id && id !== 'all');
  const under = (f) => (f.ref.startsWith('line:') ? areas.filter((a) => a.line === f.ref.slice(5)) : areas.filter((a) => a.id === f.ref.slice(5)));
  const open = areas.filter((a) => a.status !== 'done');
  const group = (id, list) => { const items = list.filter((a) => !chosen.has(`area:${a.id}`)); return html`<optgroup label="${id ? lineName(id) : t('Other')}">
    ${id && id !== 'all' && !chosen.has(`line:${id}`) ? html`<option value="line:${id}">${t('Everything about {line}', { line: lineName(id) })}</option>` : ''}
    ${items.map((a) => html`<option value="area:${a.id}">${a.title}</option>`)}</optgroup>`; };
  const move = (i, to, label, sign, off) => html`<button type="button" class="btn btn-icon" data-focus-move="${i}" data-to="${to}" aria-label="${label}" title="${label}" ${off ? 'disabled' : ''}>${sign}</button>`;
  return html`<section class="rs-focus" id="rs-focus" aria-labelledby="rs-focus-h">
    <h2 id="rs-focus-h">${t('What goes first')}</h2>
    <p class="muted small">${t('A round takes what is ready in number 1 first, then number 2, and then the rest of the plan. When an archive rests, the round goes on with what can be done elsewhere.')}</p>
    ${focus.length ? html`<ol class="rs-focus-list">${focus.map((f, i) => { const n = openLeads(under(f)); return html`<li><span class="rs-focus-n" aria-hidden="true">${i + 1}</span>
      <span class="rs-focus-t"><strong>${f.ref.startsWith('line:') ? t('Everything about {line}', { line: f.title }) : f.title}</strong> <span class="muted small">${n ? t('{n} ready', { n }) : t('nothing ready now')}</span></span>
      <span class="rs-focus-b">${move(i, i - 1, t('Move {title} up', { title: f.title }), '↑', i === 0)}${move(i, i + 1, t('Move {title} down', { title: f.title }), '↓', i === focus.length - 1)}${move(i, -1, t('Take {title} off', { title: f.title }), '×')}</span></li>`; })}</ol>`
    : html`<p>${t('Nothing is put first: the rounds follow the priority of each lead.')}</p>`}
    <form class="rs-focus-add"><label><span>${t('Put a direction on top')}</span> <select name="ref" required><option value="">${t('Choose …')}</option>
      ${[...lines, ...(open.some((a) => a.line === 'all') ? ['all'] : [])].map((id) => group(id, open.filter((a) => a.line === id)))}
      ${open.some((a) => !a.line) ? group('', open.filter((a) => !a.line)) : ''}</select></label>
      <button class="btn">${t('Add')}</button></form>
  </section>`;
}

export function bindFocus(app, focus, act) {
  const box = app.querySelector('.rs-focus');
  if (!box) return;
  const save = (refs) => act(() => api('/api/admin/research/focus', { method: 'PUT', body: { focus: refs } }), t('Saved. The next round follows it.'));
  const refs = focus.map((f) => f.ref);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-focus-move]');
    if (!b) return;
    const from = Number(b.dataset.focusMove), to = Number(b.dataset.to), next = [...refs], [x] = next.splice(from, 1);
    if (to >= 0) next.splice(to, 0, x);
    box.querySelectorAll('button').forEach((y) => { y.disabled = true; });
    save(next);
  });
  box.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ref = new FormData(e.target).get('ref');
    if (ref) save([...refs, ref]);
  });
}
