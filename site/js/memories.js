// Memories about a person (on the person page) and comments on a photo (in the photo viewer), from
// /api/memories. Everyone signed in can write; with a shared code the writer gives a name, kept in
// this browser. The author (or an admin) changes or removes their own.
import { html, t } from './util.js';
import { dateLocale } from './i18n.js';
import { api } from './api.js';

const NAME_KEY = 'fk.memoryName';
const when = (iso) => new Date(iso).toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', day: 'numeric' });

/** Fill `el` with the memories of { person } or { photo }, and a form to add one. */
export async function mountMemories(el, subject, { compact = false } = {}) {
  const word = subject.photo ? 'comment' : 'memory';
  const q = subject.person ? `person=${encodeURIComponent(subject.person)}` : `photo=${encodeURIComponent(subject.photo)}`;
  let state;
  try { state = await api(`/api/memories?${q}`); }
  catch (e) { el.innerHTML = String(html`<p class="muted small">${word === 'memory' ? t('Memories could not be loaded: {error}', { error: e.message }) : t('Comments could not be loaded: {error}', { error: e.message })}</p>`); return; }
  let editing = null;

  const item = (x) => html`<li class="mem" data-id="${x.id}">
    ${editing === x.id
      ? html`<form class="mem-edit"><label class="sr-only" for="mem-e-${x.id}">${word === 'memory' ? t('Change the memory') : t('Change the comment')}</label><textarea id="mem-e-${x.id}" name="body" rows="4" maxlength="5000">${x.body}</textarea>
          <p class="mem-actions"><button class="btn btn-small btn-primary">${t('Save')}</button> <button type="button" class="btn btn-small btn-quiet" data-cancel>${t('Cancel')}</button></p></form>`
      : html`<p class="mem-text">${x.body}</p>`}
    <p class="mem-by muted small">${x.author} · ${when(x.at)}${x.edited ? ` · ${t('edited')}` : ''}
      ${x.canChange && editing !== x.id ? html` · <button type="button" class="linkish" data-edit>${t('Change')}</button> · <button type="button" class="linkish" data-remove>${t('Remove')}</button>` : ''}</p>
  </li>`;

  function draw(focus = null) {
    const n = state.items.length;
    el.innerHTML = String(html`
      ${n ? html`<ol class="mem-list ${compact ? 'compact' : ''}">${state.items.map(item)}</ol>`
        : compact ? '' : html`<p class="muted">${t('No memories yet. Do you remember them, or a story about them? Write it here for the family.')}</p>`}
      <form class="mem-add">
        <label for="mem-new-${subject.person || 'photo'}" class="${compact ? 'sr-only' : ''}">${compact ? t('Add a comment') : t('Add a memory')}</label>
        <textarea id="mem-new-${subject.person || 'photo'}" name="body" rows="${compact ? 2 : 3}" maxlength="5000" placeholder="${compact ? t('Who, where, when? Add a comment…') : t('A memory, a story, something they said…')}" required></textarea>
        ${state.needName ? html`<label class="mem-name">${t('Your name')} <input name="name" maxlength="80" autocomplete="name" required value="${localStorage.getItem(NAME_KEY) || ''}"></label>` : ''}
        <p class="mem-actions"><button class="btn btn-small btn-primary">${compact ? t('Add comment') : t('Add memory')}</button> <span class="mem-out small" aria-live="polite"></span></p>
      </form>`);
    if (focus) el.querySelector(focus)?.focus();
  }

  const out = (msg) => { const o = el.querySelector('.mem-out'); if (o) o.innerHTML = String(html`<span class="dt-bad">${msg}</span>`); };
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button.btn-primary');
    btn.disabled = true;
    try {
      if (f.matches('.mem-add')) {
        const name = f.name?.value?.trim();
        if (name) localStorage.setItem(NAME_KEY, name);
        const r = await api('/api/memories', { method: 'POST', body: { ...subject, body: f.body.value, name } });
        state.items.push(r.item);
        draw();
        el.querySelector(`.mem[data-id="${r.item.id}"]`)?.scrollIntoView({ block: 'nearest' });
      } else {
        const id = Number(f.closest('.mem').dataset.id);
        const r = await api(`/api/memories/${id}`, { method: 'PATCH', body: { body: f.body.value } });
        state.items = state.items.map((x) => (x.id === id ? r.item : x));
        editing = null;
        draw(`.mem[data-id="${id}"] [data-edit]`);
      }
    } catch (err) { btn.disabled = false; out(err.message); }
  });
  el.addEventListener('click', async (e) => {
    const li = e.target.closest('.mem');
    if (!li) return;
    const id = Number(li.dataset.id);
    if (e.target.closest('[data-edit]')) { editing = id; draw(`#mem-e-${id}`); }
    if (e.target.closest('[data-cancel]')) { editing = null; draw(`.mem[data-id="${id}"] [data-edit]`); }
    if (e.target.closest('[data-remove]')) {
      if (!confirm(word === 'memory' ? t('Remove this memory?') : t('Remove this comment?'))) return;
      try { await api(`/api/memories/${id}`, { method: 'DELETE' }); state.items = state.items.filter((x) => x.id !== id); draw(); }
      catch (err) { out(err.message); }
    }
  });
  // keys typed in the viewer's comment box are for the box, not the viewer (arrows, Escape handled by the dialog)
  if (compact) el.addEventListener('keydown', (e) => { if (e.target.matches('textarea, input') && e.key !== 'Escape') e.stopPropagation(); });
  draw();
}
