// Memories about a person (on the person page) and comments on a photo (in the photo viewer), from
// /api/memories. Everyone signed in can write, but not a guest of the public demo (canWrite). The author (or an admin) changes or removes their own.
import { html, t } from './util.js';
import { dateLocale } from './i18n.js';
import { api, at } from './api.js';
import { voiceBox, clock } from './voice.js';

const when = (iso) => new Date(iso).toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', day: 'numeric' });

/** Fill `el` with the memories of { person } or { photo }, and a form to add one. */
export async function mountMemories(el, subject, { compact = false } = {}) {
  const word = subject.photo ? 'comment' : 'memory';
  const q = subject.person ? `person=${encodeURIComponent(subject.person)}` : `photo=${encodeURIComponent(subject.photo)}`;
  let state;
  try { state = await api(`/api/memories?${q}`); }
  catch (e) { el.innerHTML = String(html`<p class="muted small">${word === 'memory' ? t('Memories could not be loaded: {error}', { error: e.message }) : t('Comments could not be loaded: {error}', { error: e.message })}</p>`); return; }
  let editing = null, answering = null, voice = null;

  // answers stand under what they answer; one whose start was removed stands by itself
  const has = (id) => state.items.some((x) => x.id === id);
  const answersTo = (id) => state.items.filter((x) => x.replyTo === id);
  const item = (x) => html`<li class="mem" data-id="${x.id}">
    ${editing === x.id
      ? html`<form class="mem-edit"><label class="sr-only" for="mem-e-${x.id}">${word === 'memory' ? t('Change the memory') : t('Change the comment')}</label><textarea id="mem-e-${x.id}" name="body" rows="4" maxlength="5000">${x.body}</textarea>
          <p class="mem-actions"><button class="btn btn-small btn-primary">${t('Save')}</button> <button type="button" class="btn btn-small btn-quiet" data-cancel>${t('Cancel')}</button></p></form>`
      : x.body ? html`<p class="mem-text">${x.body}</p>` : ''}
    ${x.audio ? html`<p class="mem-voice"><audio controls preload="none" src="${at(`/data/${x.audio.split('/').map(encodeURIComponent).join('/')}`)}" aria-label="${t('{name} tells it', { name: x.author })}"></audio>${x.seconds ? html` <span class="muted small">${clock(x.seconds)}</span>` : ''}</p>` : ''}
    <p class="mem-by muted small">${x.author} · ${when(x.at)}${x.edited ? ` · ${t('edited')}` : ''}
      ${x.canChange && editing !== x.id ? html` · <button type="button" class="linkish" data-edit>${t('Change')}</button> · <button type="button" class="linkish" data-remove>${t('Remove')}</button>` : ''}${state.canWrite && editing !== x.id ? html` · <button type="button" class="linkish" data-answer>${t('Answer')}</button>` : ''}</p>
    ${answersTo(x.id).length ? html`<ol class="mem-list mem-answers">${answersTo(x.id).map(item)}</ol>` : ''}
    ${answering === x.id ? html`<form class="mem-answer"><label class="sr-only" for="mem-a-${x.id}">${t('Your answer to {name}', { name: x.author })}</label><textarea id="mem-a-${x.id}" name="body" rows="2" maxlength="5000" placeholder="${t('Your answer to {name}', { name: x.author })}"></textarea>
      <p class="mem-actions"><button class="btn btn-small btn-primary">${t('Answer')}</button> <button type="button" class="btn btn-small btn-quiet" data-cancel>${t('Cancel')}</button></p></form>` : ''}
  </li>`;

  function draw(focus = null) {
    // what is typed or recorded for a new one stays when the list is drawn again
    const kept = el.querySelector('.mem-voice-box'), typed = el.querySelector('.mem-add textarea')?.value || '';
    const n = state.items.length;
    el.innerHTML = String(html`
      ${n ? html`<ol class="mem-list ${compact ? 'compact' : ''}">${state.items.filter((x) => !x.replyTo || !has(x.replyTo)).map(item)}</ol>`
        : compact ? '' : html`<p class="muted">${state.canWrite ? t('No memories yet. Do you remember them, or a story about them? Write it here for the family.') : t('No memories yet.')}</p>`}
      ${state.canWrite ? html`<form class="mem-add">
        <label for="mem-new-${subject.person || 'photo'}" class="${compact ? 'sr-only' : ''}">${compact ? t('Add a comment') : t('Add a memory')}</label>
        <textarea id="mem-new-${subject.person || 'photo'}" name="body" rows="${compact ? 2 : 3}" maxlength="5000" placeholder="${compact ? t('Who, where, when? Add a comment…') : t('A memory, a story, something they said…')}"></textarea>
        <div class="mem-voice-box"></div>
        <p class="mem-actions"><button class="btn btn-small btn-primary">${compact ? t('Add comment') : t('Add memory')}</button> <span class="mem-out small" aria-live="polite"></span></p>
      </form>` : ''}`);
    const box = el.querySelector('.mem-voice-box');
    if (box && kept) box.replaceWith(kept); else voice = box ? voiceBox(box) : null;
    if (typed) el.querySelector('.mem-add textarea').value = typed;
    if (focus) el.querySelector(focus)?.focus();
  }

  async function sendVoice({ blob, seconds }) {
    const res = await fetch(at(`/api/memories/voice?${q}${seconds ? `&seconds=${seconds}` : ''}`), { method: 'PUT', headers: { 'Content-Type': blob.type || 'audio/mpeg' }, body: blob, credentials: 'same-origin' });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error ? t(data.error) : `HTTP ${res.status}`);
    return data;
  }
  const out = (msg) => { const o = el.querySelector('.mem-out'); if (o) o.innerHTML = String(html`<span class="dt-bad">${msg}</span>`); };
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button.btn-primary');
    const told = f.matches('.mem-add') ? voice?.get() : null;
    if (f.matches('.mem-add') && voice?.recording()) { out(t('Stop the recording first.')); return; }
    if (!told && f.matches('.mem-add') && !f.body.value.trim()) { f.body.focus(); return; }
    btn.disabled = true;
    try {
      if (told) {
        const r = await sendVoice(told);
        voice.clear();
        state.items.push(r.item);
        const words = f.body.value.trim();
        draw();
        // the words typed with it: they stay in the box when they did not get through
        if (words) {
          state.items[state.items.length - 1] = (await api(`/api/memories/${r.item.id}`, { method: 'PATCH', body: { body: words } })).item;
          el.querySelector('.mem-add textarea').value = '';
          draw();
        }
        el.querySelector(`.mem[data-id="${r.item.id}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (f.matches('.mem-add, .mem-answer')) {
        const r = await api('/api/memories', { method: 'POST', body: { ...subject, body: f.body.value, ...(f.matches('.mem-answer') ? { replyTo: answering } : {}) } });
        state.items.push(r.item);
        if (f.matches('.mem-add')) f.body.value = '';
        answering = null;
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
    if (e.target.closest('[data-edit]')) { editing = id; answering = null; draw(`#mem-e-${id}`); }
    if (e.target.closest('[data-answer]')) { answering = id; editing = null; draw(`#mem-a-${id}`); }
    if (e.target.closest('[data-cancel]')) { const back = answering === id ? 'data-answer' : 'data-edit'; editing = answering = null; draw(`.mem[data-id="${id}"] [${back}]`); }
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
