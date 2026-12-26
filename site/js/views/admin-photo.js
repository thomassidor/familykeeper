// Admin: one photo. Place people in it (drag a box around a face), review the AI's suggestions,
// and see how the date was worked out — every rule, its span, and whether it was used.
import { html, t, th, cap } from '../util.js';
import { noteWords, labelWords, basisWords } from '../photo-words.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { api, may } from '../api.js';
import { originPanel } from '../photo-origin.js';
import { aiSetup } from './admin-ai.js';

const STRENGTH_LABEL = { hard: N_('fact'), decisive: N_('decisive'), strong: N_('strong'), medium: N_('medium'), weak: N_('weak') };
const strength = (s) => (STRENGTH_LABEL[s] ? t(STRENGTH_LABEL[s]) : s);
// the confidence of an estimate, as a word in a badge
const CONF_WORD = { confirmed: N_('confirmed'), probable: N_('probable'), possible: N_('possible') };
const confWord = (c) => (CONF_WORD[c] ? t(CONF_WORD[c]) : c);
// why a person is offered for a box: tagged in the source, or close family of someone tagged
const WHY = { tagged: N_('tagged'), spouse: N_('spouse'), child: N_('child'), parent: N_('parent'), sibling: N_('sibling'), likely: N_('in other photos with them') };
const pct = (v) => `${(v * 100).toFixed(3)}%`;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const yrs = (a, b) => (a == null && b == null ? '' : a === b ? `${a}` : `${a ?? '…'}–${b ?? '…'}`);

export async function renderAdminPhoto(app, key, { admin = true } = {}) {
  // contributors get the same page for marking people (/api/photos/…); the dating is for admins
  const base = admin ? '/api/admin' : '/api';
  let detail = await api(`${base}/photos/${encodeURIComponent(key)}`);
  const starts = admin && may('tree');   // the AI is started by who looks after the tree
  const status = starts ? await api('/api/admin/status') : {};
  const order = JSON.parse(sessionStorage.getItem('adm.order') || '[]');
  const at = order.indexOf(key);
  const prev = at > 0 ? order[at - 1] : null, next = at >= 0 && at < order.length - 1 ? order[at + 1] : null;
  let media = null;
  for (const p of D.allPeople()) { media = D.photos(p).find((m) => D.mediaKey(m) === key); if (media) break; }
  const src = media ? D.mediaUrl(media) : `data/${detail.photo.local}`;

  // UI state
  let selected = null;        // tag id
  let draft = null;           // {x,y,w,h} drawn but not saved
  let placing = null;         // person id waiting for a box
  let busy = '';

  app.innerHTML = String(html`<section class="adm adm-photo" aria-labelledby="ap-h">
    <nav class="ap-nav">
      ${admin ? html`<a href="#/review/photos">← ${t('Photo dates')}</a>` : html`<a href="#/faces">${t('Who is this?')}</a> <button type="button" class="btn btn-quiet ap-back">← ${t('Back')}</button>`}
      <span class="ap-pn">
        ${admin && prev ? html`<a class="btn" href="#/admin/photo/${encodeURIComponent(prev)}">‹ ${t('Previous')}</a>` : ''}
        ${admin && at >= 0 ? html`<span class="muted">${t('{n} of {total}', { n: at + 1, total: order.length })}</span>` : ''}
        ${admin && next ? html`<a class="btn" href="#/admin/photo/${encodeURIComponent(next)}">${t('Next')} ›</a>` : ''}
      </span>
    </nav>
    <h1 id="ap-h" tabindex="-1"></h1>
    <div class="ap-grid${admin ? "" : " ap-solo"}">
      <div class="ap-left">
        <div class="ap-stagewrap"><div class="ap-stage"><img src="${src}" alt="" draggable="false"><div class="ap-boxes" aria-label="${t('People placed in the photo')}"></div></div></div>
        <div class="ap-editor panel" aria-live="polite"></div>
        <div class="ap-people panel"></div>
        ${D.photoByKey(key) ? html`<div class="panel">${originPanel(D.photoByKey(key), { addedAt: detail.photo.addedAt })}</div>` : ''}
      </div>
      ${admin ? html`<div class="ap-right">
        <div class="ap-date panel"></div>
        <div class="ap-evidence panel"></div>
        <div class="ap-ai panel"></div>
      </div>` : ''}
    </div>
  </section>`);
  const $ = (s) => app.querySelector(s);
  const img = $('.ap-stage img');

  const save = async (fn) => {
    try { busy = 'saving'; const r = await fn(); if (r) detail = r.detail || r; }
    catch (e) { alert(e.message); }
    busy = '';
    D.applyOverlay(await api('/api/overlay'));
    renderAll();
  };
  const tagApi = {
    add: (t) => save(() => api(`${base}/photos/${encodeURIComponent(key)}/tags`, { method: 'POST', body: t })),
    update: (id, t) => save(() => api(`${base}/tags/${id}`, { method: 'PATCH', body: t })),
    remove: (id) => save(() => api(`${base}/tags/${id}`, { method: 'DELETE' })),
  };
  const nameOf = (id) => detail.candidates.find((c) => c.id === id)?.name || D.displayName(D.person(id));
  const tagById = (id) => detail.tags.find((t) => t.id === id);

  // ---------- the photo with boxes ----------
  function renderBoxes() {
    const boxes = detail.tags.filter((t) => t.x != null && t.status !== 'rejected');
    $('.ap-boxes').innerHTML = String(html`${boxes.map((tag) => html`<button type="button" class="ap-box s-${tag.status} ${tag.id === selected ? 'sel' : ''}" data-id="${tag.id}"
        style="left:${pct(tag.x)};top:${pct(tag.y)};width:${pct(tag.w)};height:${pct(tag.h)}"
        aria-label="${tag.status === 'suggested' ? t('Suggested: {name}', { name: tag.person_id ? tag.name : tag.label || t('Unknown person') }) : tag.person_id ? tag.name : tag.label || t('Unknown person')}">
        <span class="ap-box-name">${tag.person_id ? tag.name : tag.label || t('Unknown')}${tag.status === 'suggested' ? ' ?' : ''}</span>
        ${tag.id === selected && tag.status !== 'suggested' ? html`<span class="ap-handle" aria-hidden="true"></span>` : ''}
      </button>`)}
      ${draft ? html`<span class="ap-box s-draft" style="left:${pct(draft.x)};top:${pct(draft.y)};width:${pct(draft.w)};height:${pct(draft.h)}"></span>` : ''}`);
  }

  // ---------- the editor under the photo ----------
  function renderEditor() {
    const ed = $('.ap-editor');
    const placedIds = new Set(detail.tags.filter((t) => t.x != null && t.status === 'confirmed' && t.person_id).map((t) => t.person_id));
    const chip = (c) => html`<button type="button" class="chip" data-pick="${c.id}" title="${WHY[c.why] ? t(WHY[c.why]) : c.why}">${c.name}${c.birth ? html` <span class="muted">${c.birth}</span>` : ''}</button>`;
    const open = detail.candidates.filter((c) => !placedIds.has(c.id));
    // who this face most likely is comes first, then who the photo came with a name for
    const best = (tagById(selected)?.likely || []).map((x) => ({ ...x, why: open.find((c) => c.id === x.id)?.why || 'likely' })), isBest = new Set(best.map((x) => x.id));
    const tagged = [...best, ...open.filter((c) => c.why === 'tagged' && !isBest.has(c.id))], others = open.filter((c) => c.why !== 'tagged' && !isBest.has(c.id));
    const picker = (forWhat) => html`<div class="ap-picker">
        ${tagged.length ? html`<div class="ap-cands">${tagged.map(chip)}</div>` : ''}
        ${others.length ? html`<details ${tagged.length ? '' : 'open'}><summary>${t('Close family, and others often in photos with them ({n})', { n: others.length })}</summary><div class="ap-cands">${others.map(chip)}</div></details>` : ''}
        <label class="ap-search">${t('Someone else:')} <input type="search" placeholder="${t('Search by name')}" autocomplete="off"></label>
        <ul class="ap-results"></ul>
        <form class="ap-unknown"><label>${t('Or an unknown person:')} <input name="label" placeholder="${t('e.g. girl about 12')}" maxlength="120"></label> <button class="btn">${t('Save as unknown')}</button></form>
        <button type="button" class="btn btn-quiet" data-act="cancel">${t('Cancel')}</button>
        <input type="hidden" value="${forWhat}">
      </div>`;

    if (draft) {
      ed.innerHTML = String(html`<h2>${t('Who is this?')}</h2>${picker('draft')}`);
    } else if (placing) {
      ed.innerHTML = String(html`<p><strong>${t('Drag a box around the face of {name}.', { name: nameOf(placing) })}</strong> <button type="button" class="btn btn-quiet" data-act="cancel">${t('Cancel')}</button></p>`);
    } else if (selected && tagById(selected)) {
      const tag = tagById(selected);
      const who = tag.person_id ? html`<a href="#/person/${encodeURIComponent(tag.person_id)}">${tag.name}</a>` : html`${labelWords(tag.label) || t('Unknown person')}`;
      if (tag.status === 'suggested') {
        ed.innerHTML = String(html`<h2>${th('Suggested by the AI: {who}', { who })}</h2>${tag.note ? html`<p class="muted">${noteWords(tag)}</p>` : ''}
          <p class="ap-actions"><button type="button" class="btn btn-primary" data-act="accept" ${tag.person_id ? '' : html`disabled title="${t('Choose who it is first')}"`}>${t('Accept')}</button>
          <button type="button" class="btn" data-act="change">${t('Choose who it is')}</button>
          <button type="button" class="btn" data-act="keep-unknown">${t('Keep as unknown person')}</button>
          <button type="button" class="btn" data-act="delete">${t('Remove box')}</button></p>
          <div class="ap-change" hidden>${picker('change')}</div>`);
      } else {
        ed.innerHTML = String(html`<h2>${who}</h2><p class="muted">${t('Drag the box to move it, or its corner to resize it.')}</p>
          <p class="ap-actions"><button type="button" class="btn" data-act="change">${t('Change person')}</button>
          <button type="button" class="btn" data-act="delete">${t('Remove')}</button>
          <button type="button" class="btn btn-quiet" data-act="cancel">${t('Done')}</button></p>
          <div class="ap-change" hidden>${picker('change')}</div>`);
      }
    } else {
      ed.innerHTML = String(html`<p class="muted">${t("Drag on the photo to mark a face, then say who it is. Click a box to change or remove it. Dashed boxes are the AI's suggestions to review.")}</p>`);
    }
    const search = ed.querySelector('.ap-search input');
    if (search) {
      search.addEventListener('input', () => {
        const q = search.value.trim();
        ed.querySelector('.ap-results').innerHTML = q ? String(html`${D.search(q, 8).map((p) => html`<li><button type="button" class="linkish" data-pick="${p.id}">${D.displayName(p)} <span class="muted">${D.lifeYears(p)}</span></button></li>`)}`) : '';
      });
      if (draft) search.focus({ preventScroll: true });
    }
  }

  function pick(personId) {
    if (draft) { const b = draft; draft = null; tagApi.add({ person_id: personId, ...b }); return; }
    if (selected) { const t = tagById(selected); tagApi.update(selected, { person_id: personId, label: null, status: 'confirmed' }); if (!t) selected = null; }
  }

  $('.ap-editor').addEventListener('click', (e) => {
    const p = e.target.closest('[data-pick]');
    if (p) return pick(p.dataset.pick);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    const t = selected && tagById(selected);
    if (act === 'cancel') { draft = null; placing = null; selected = null; renderAll(); }
    if (act === 'accept' && t) tagApi.update(t.id, { status: 'confirmed' });
    if (act === 'keep-unknown' && t) tagApi.update(t.id, { status: 'confirmed', person_id: null });
    if (act === 'delete' && t) { selected = null; tagApi.remove(t.id); }
    if (act === 'change') { const c = $('.ap-change'); c.hidden = false; c.querySelector('input[type=search]').focus({ preventScroll: true }); }
  });
  $('.ap-editor').addEventListener('submit', (e) => {
    if (!e.target.matches('.ap-unknown')) return;
    e.preventDefault();
    const label = e.target.label.value.trim() || t('Unknown person');
    if (draft) { const b = draft; draft = null; tagApi.add({ person_id: null, label, ...b }); }
    else if (selected) tagApi.update(selected, { person_id: null, label, status: 'confirmed' });
  });

  // ---------- drawing, moving and resizing boxes ----------
  const frac = (e) => { const r = img.getBoundingClientRect(); return [clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height)]; };
  let drag = null;
  $('.ap-boxes').addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const boxEl = e.target.closest('.ap-box[data-id]');
    const [fx, fy] = frac(e);
    if (boxEl) {
      const t = tagById(Number(boxEl.dataset.id));
      if (selected !== t.id) { selected = t.id; draft = null; placing = null; renderAll(); return; }
      if (t.status === 'suggested') return;
      drag = { mode: e.target.closest('.ap-handle') ? 'resize' : 'move', t, sx: fx, sy: fy, orig: { x: t.x, y: t.y, w: t.w, h: t.h }, moved: false };
    } else {
      selected = null;
      drag = { mode: 'draw', sx: fx, sy: fy };
      draft = { x: fx, y: fy, w: 0, h: 0 };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  $('.ap-boxes').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [fx, fy] = frac(e);
    if (drag.mode === 'draw') {
      draft = { x: Math.min(fx, drag.sx), y: Math.min(fy, drag.sy), w: Math.abs(fx - drag.sx), h: Math.abs(fy - drag.sy) };
    } else {
      const o = drag.orig, dx = fx - drag.sx, dy = fy - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 0.003) drag.moved = true;
      if (drag.mode === 'move') Object.assign(drag.t, { x: clamp01(Math.min(1 - o.w, o.x + dx)), y: clamp01(Math.min(1 - o.h, o.y + dy)) });
      else Object.assign(drag.t, { w: Math.max(0.01, Math.min(1 - o.x, o.w + dx)), h: Math.max(0.01, Math.min(1 - o.y, o.h + dy)) });
    }
    renderBoxes();
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.mode === 'draw') {
      if (!draft || draft.w < 0.015 || draft.h < 0.015) { draft = null; renderAll(); return; }
      if (placing) { const b = draft, who = placing; draft = null; placing = null; tagApi.add({ person_id: who, ...b }); return; }
      renderAll();
    } else if (d.moved) {
      const t = d.t; tagApi.update(t.id, { x: t.x, y: t.y, w: t.w, h: t.h });
    }
  };
  $('.ap-boxes').addEventListener('pointerup', endDrag);
  $('.ap-boxes').addEventListener('pointercancel', endDrag);
  const ac = new AbortController();   // #app stays between pages: drop this page's key handler on leaving
  addEventListener('hashchange', () => ac.abort(), { once: true });
  app.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.key === 'Escape') { draft = null; placing = null; selected = null; renderAll(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { const id = selected; selected = null; tagApi.remove(id); }
  }, { signal: ac.signal });

  // ---------- people list ----------
  function renderPeople() {
    const tags = detail.tags;
    const placed = tags.filter((x) => x.status === 'confirmed' && x.x != null);
    const suggested = tags.filter((x) => x.status === 'suggested');
    const rejected = tags.filter((x) => x.status === 'rejected');
    const placedIds = new Set(placed.map((x) => x.person_id).filter(Boolean));
    const rejectedIds = new Set(rejected.map((x) => x.person_id));
    const unplaced = detail.photo.sourceTaggedNames.filter((p) => !placedIds.has(p.id) && !rejectedIds.has(p.id));
    const row = (label, actions, id) => html`<li data-tag="${id || ''}">${label}<span class="ap-row-actions">${actions}</span></li>`;
    $('.ap-people').innerHTML = String(html`<h2>${t('People in this photo')}</h2>
      ${placed.length ? html`<h3>${t('Placed')}</h3><ul class="ap-list">${placed.map((x) => row(
        html`<button type="button" class="linkish" data-select="${x.id}">${x.person_id ? x.name : x.label || t('Unknown person')}</button>`,
        html`<button type="button" class="btn btn-small" data-remove="${x.id}">${t('Remove')}</button>`, x.id))}</ul>` : ''}
      ${suggested.length ? html`<h3>${t('Suggested by the AI')}</h3><ul class="ap-list">${suggested.map((x) => row(
        html`<button type="button" class="linkish" data-select="${x.id}">${x.person_id ? x.name : labelWords(x.label)}</button> <span class="muted small">${noteWords(x)}</span>`,
        html`${x.person_id ? html`<button type="button" class="btn btn-small" data-accept="${x.id}">${t('Accept')}</button>` : ''}<button type="button" class="btn btn-small" data-remove="${x.id}">${t('Remove')}</button>`, x.id))}</ul>
        ${suggested.some((x) => x.person_id) ? html`<p><button type="button" class="btn btn-small" data-accept-all>${t('Accept all named suggestions')}</button></p>` : ''}` : ''}
      ${unplaced.length ? html`<h3>${t('Tagged on {source}, not placed yet', { source: detail.photo.sourceLabel })}</h3><ul class="ap-list">${unplaced.map((p) => row(
        html`<a href="#/person/${encodeURIComponent(p.id)}">${p.name}</a>`,
        html`<button type="button" class="btn btn-small" data-place="${p.id}">${t('Place in photo')}</button><button type="button" class="btn btn-small" data-reject="${p.id}" title="${t('{source} has them tagged, but they are not in this photo', { source: detail.photo.sourceLabel })}">${t('Not in photo')}</button>`))}</ul>` : ''}
      ${rejected.length ? html`<h3>${t('Not in this photo')}</h3><ul class="ap-list">${rejected.map((x) => row(html`${x.name || x.label}`, html`<button type="button" class="btn btn-small" data-remove="${x.id}">${t('Undo')}</button>`, x.id))}</ul>` : ''}
      ${!placed.length && !suggested.length && !unplaced.length ? html`<p class="muted">${t('Nobody is tagged in this photo yet.')}</p>` : ''}`);
  }
  $('.ap-people').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.select) { selected = Number(b.dataset.select); draft = null; placing = null; renderAll(); }
    if (b.dataset.remove) { selected = null; tagApi.remove(Number(b.dataset.remove)); }
    if (b.dataset.accept) tagApi.update(Number(b.dataset.accept), { status: 'confirmed' });
    if (b.dataset.place) { placing = b.dataset.place; selected = null; draft = null; renderAll(); $('.ap-stage').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    if (b.dataset.reject) tagApi.add({ person_id: b.dataset.reject, status: 'rejected' });
    if ('acceptAll' in b.dataset) {
      save(async () => {
        let r;
        for (const x of detail.tags.filter((t) => t.status === 'suggested' && t.person_id)) r = await api(`${base}/tags/${x.id}`, { method: 'PATCH', body: { status: 'confirmed' } });
        return r;
      });
    }
  });

  // ---------- the date ----------
  function renderDate() {
    const r = detail.dating, e = r.estimate;
    const man = detail.manual;
    $('#ap-h').textContent = detail.photo.title || detail.photo.sourceTaggedNames.map((p) => p.name).slice(0, 3).join(', ') || t('Photo');
    $('.ap-date').innerHTML = String(html`<h2>${t('Date')}</h2>
      ${r.status === 'not-a-photo' ? html`<p class="ap-big">${t('Not a photograph')}</p><p class="muted">${r.note}</p>`
        : e ? html`<p class="ap-big">${e.label} <span class="badge b-${e.confidence}">${confWord(e.confidence)}${man ? ` · ${t('set by hand')}` : ''}</span></p>
            <p>${e.from !== e.to ? html`${th('Most likely between {from} and {to}.', { from: html`<strong>${e.from}</strong>`, to: html`<strong>${e.to}</strong>` })} ` : ''}<span class="muted">${cap(basisWords(e.basis))}</span></p>`
        : html`<p class="ap-big">${t('Undated')}</p><p class="muted">${t('Only the limits are known: {years}.', { years: yrs(r.hard?.from, r.hard?.to) })}</p>${r.rejected ? html`<p class="muted">${t('The estimate {years} was rejected. It is not used unless new evidence gives another one.', { years: yrs(r.rejected.from, r.rejected.to) })}</p>` : ''}`}
      ${r.hardConflict ? html`<p class="notice warn">${t('The hard facts contradict each other — usually a wrongly tagged person. Check the people in the photo.')}</p>` : ''}
      <p class="ap-actions">
        ${starts ? html`<button type="button" class="btn btn-primary" data-act="ai" ${status.aiCredentials ? '' : 'disabled'} title="${status.aiCredentials ? t('Send the photo to {model}', { model: status.model }) : t('Claude is not set up on the server')}">${busy === 'ai' ? t('Analysing…') : detail.run ? t('Analyse again with AI') : t('Analyse with AI')}</button>` : ''}
        ${e && !man ? html`<button type="button" class="btn" data-act="accept-date">${t('Accept this estimate')}</button>
        <button type="button" class="btn" data-act="reject-date">${t('Reject this estimate')}</button>` : ''}
        ${r.rejected ? html`<button type="button" class="btn" data-act="clear-date">${t('Use the estimate again')}</button>` : ''}
        <button type="button" class="btn" data-act="set-date">${man ? t('Change the date') : t('Set the date by hand')}</button>
        ${man ? html`<button type="button" class="btn" data-act="clear-date">${t('Clear the date set by hand')}</button>` : ''}
      </p>
      ${!starts || status.aiCredentials ? '' : html`<p class="muted small">${aiSetup(status)}</p>`}
      <form class="ap-dateform" hidden>
        <label>${t('Year')} <input name="year" type="number" min="1800" max="${new Date().getFullYear()}" required value="${man?.year ?? e?.year ?? ''}"></label>
        <label>${t('From')} <input name="from" type="number" min="1800" value="${man?.from_year ?? ''}"></label>
        <label>${t('To')} <input name="to" type="number" min="1800" value="${man?.to_year ?? ''}"></label>
        <label class="wide">${t('Note')} <input name="note" value="${man?.note ?? ''}" placeholder="${t('How do you know? e.g. written on the back')}"></label>
        <button class="btn btn-primary">${t('Save')}</button>
      </form>
      <p class="ap-error" role="alert"></p>`);
  }
  $('.ap-date')?.addEventListener('click', async (ev) => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    const e = detail.dating.estimate;
    if (act === 'set-date') { const f = $('.ap-dateform'); f.hidden = !f.hidden; if (!f.hidden) f.year.focus(); }
    if (act === 'accept-date') save(() => api(`/api/admin/photos/${encodeURIComponent(key)}/date`, { method: 'PUT', body: { year: e.year, from: e.from, to: e.to, note: e.basis, source: 'accepted' } }));
    if (act === 'reject-date') save(async () => {
      await api('/api/admin/photo-dates', { method: 'POST', body: { action: 'reject', photos: [{ key, year: e.year, from: e.from, to: e.to }] } });
      return api(`/api/admin/photos/${encodeURIComponent(key)}`);
    });
    if (act === 'clear-date') save(() => api(`/api/admin/photos/${encodeURIComponent(key)}/date`, { method: 'DELETE' }));
    if (act === 'ai') {
      if (busy) return;
      busy = 'ai'; renderDate();
      try { detail = await api(`/api/admin/photos/${encodeURIComponent(key)}/analyze`, { method: 'POST' }); }
      catch (err) { if (err.data?.detail) detail = err.data.detail; busy = ''; renderAll(); $('.ap-error').textContent = err.message; return; }
      busy = '';
      D.applyOverlay(await api('/api/overlay'));
      renderAll();
    }
  });
  $('.ap-date')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    save(() => api(`/api/admin/photos/${encodeURIComponent(key)}/date`, { method: 'PUT', body: { year: f.year.value, from: f.from.value, to: f.to.value, note: f.note.value } }));
  });

  // ---------- evidence: every rule with its span ----------
  function renderEvidence() {
    const r = detail.dating;
    const C = [...(r.constraints || [])].sort((a, b) => (a.strength === 'hard') - (b.strength === 'hard') || ['decisive', 'strong', 'medium', 'weak', 'hard'].indexOf(a.strength) - ['decisive', 'strong', 'medium', 'weak', 'hard'].indexOf(b.strength));
    const lifeC = C.filter((c) => c.rule === 'born' || c.rule === 'died');
    const life = new Set(lifeC);
    const lifeLo = Math.max(...lifeC.map((c) => c.from ?? -Infinity)), lifeHi = Math.min(...lifeC.map((c) => c.to ?? Infinity));
    const e = r.estimate;
    const ys = C.flatMap((c) => [c.from, c.to]).concat(e ? [e.from, e.to] : [], r.hard ? [r.hard.from, r.hard.to] : []).filter((y) => y != null && y > 1700);
    if (!C.length || !ys.length) { $('.ap-evidence').innerHTML = String(html`<h2>${t('Evidence')}</h2><p class="muted">${t('Nothing to go on yet.')}</p>`); return; }
    const lo = Math.min(...ys) - 3, hi = Math.max(...ys) + 3;
    const sx = (y) => ((Math.min(hi, Math.max(lo, y)) - lo) / (hi - lo + 1)) * 100;
    const bar = (c) => {
      const a = c.from ?? lo, b = (c.to ?? hi) + 1;
      return html`<span class="ev-bar ${c.from == null ? 'open-l' : ''} ${c.to == null ? 'open-r' : ''}" style="left:${sx(a)}%;width:${Math.max(0.8, sx(b) - sx(a))}%"></span>`;
    };
    const decades = [];
    const step = [5, 10, 20, 25, 50].find((st) => (hi - lo) / st <= 8) || 50;
    for (let y = Math.ceil(lo / step) * step; y <= hi; y += step) decades.push(y);
    $('.ap-evidence').innerHTML = String(html`<h2>${t('How the date was worked out')}</h2>
      <p class="muted small">${t('Each line is one piece of evidence and the years it allows. Facts must hold; the rest are weighed (decisive 8, strong 5, medium 3, weak 1) and the years with the most weight win.')}</p>
      <div class="ev-scale"><span class="ev-label"></span><span class="ev-track">${decades.map((y) => html`<span class="ev-tick" style="left:${sx(y)}%">${y}</span>`)}
        ${e ? html`<span class="ev-final" style="left:${sx(e.from)}%;width:${Math.max(0.8, sx(e.to + 1) - sx(e.from))}%"></span>` : ''}</span></div>
      <ul class="ev-list">${C.filter((c) => !life.has(c)).map((c) => html`<li class="ev s-${c.strength} ${c.satisfied ? 'ok' : 'no'}">
        <span class="ev-label"><span class="ev-mark" aria-label="${c.satisfied ? t('used') : t('disagrees')}">${c.satisfied ? '✓' : '✗'}</span>
          <span><strong>${c.label}</strong> <span class="muted small">${yrs(c.from, c.to)} · ${strength(c.strength)}</span>
          ${c.detail ? html`<span class="ev-detail">${c.detail}</span>` : ''}</span></span>
        <span class="ev-track">${e ? html`<span class="ev-final ghost" style="left:${sx(e.from)}%;width:${Math.max(0.8, sx(e.to + 1) - sx(e.from))}%"></span>` : ''}${bar(c)}</span>
      </li>`)}</ul>
      ${lifeC.length ? html`<details class="ev-life"><summary>${t('Life dates of the people tagged ({n} limits, together {years})', { n: lifeC.length, years: yrs(lifeLo, lifeHi) })}</summary>
        <ul class="ev-list">${lifeC.map((c) => html`<li class="ev s-${c.strength} ${c.satisfied ? 'ok' : 'no'}">
          <span class="ev-label"><span class="ev-mark">${c.satisfied ? '✓' : '✗'}</span><span>${c.label} <span class="muted small">${strength(c.strength)}</span></span></span>
          <span class="ev-track">${bar(c)}</span></li>`)}</ul></details>` : ''}`);
  }

  // ---------- what the AI saw ----------
  function renderAi() {
    const run = detail.run, o = run?.observations;
    if (!o) {
      $('.ap-ai').innerHTML = String(html`<h2>${t('What the AI saw')}</h2><p class="muted">${t('Not analysed yet.')}${detail.photo.legacyEstimate ? ` ${t('The estimate above uses the earlier analysis by Claude Code agents.')}` : ''}</p>`);
      return;
    }
    const refName = (ref) => (ref && o.refs?.[ref] ? nameOf(o.refs[ref]) : null);
    $('.ap-ai').innerHTML = String(html`<h2>${t('What the AI saw')}</h2>
      <p class="muted small">${run.model} · ${new Date(run.at).toLocaleString(dateLocale())}${detail.runs.length > 1 ? ` · ${t('{n} runs', { n: detail.runs.length })}` : ''}</p>
      <dl class="ap-dl">
        <dt>${t('Subject')}</dt><dd>${o.subject.replace(/_/g, ' ')}${o.isCopyOfOlderPhoto ? ` · ${t('a copy of an older photo')}` : ''}${o.copyEvidence ? html` <span class="muted">(${o.copyEvidence})</span>` : ''}</dd>
        <dt>${t('Kind')}</dt><dd>${o.groupKind.replace(/_/g, ' ')}${o.occasion !== 'none' ? ` · ${o.occasion}` : ''}</dd>
        ${o.writtenDates.length ? html`<dt>${t('Written')}</dt><dd>${o.writtenDates.map((w) => html`"${w.text}" ${w.year ? `(${w.year})` : ''} <span class="muted">${w.where}</span><br>`)}</dd>` : ''}
        ${o.otherText?.length ? html`<dt>${t('Text')}</dt><dd>${o.otherText.join(' · ')}</dd>` : ''}
        <dt>${t('Process')}</dt><dd>${o.process.description} <span class="muted">${yrs(o.process.from, o.process.to)}</span></dd>
        <dt>${t('Scene')}</dt><dd>${o.setting.description} <span class="muted">${yrs(o.setting.from, o.setting.to)}</span></dd>
        <dt>${t('Overall')}</dt><dd>${o.overall.year ? `${t('c. {year} ({years}).', { year: o.overall.year, years: yrs(o.overall.from, o.overall.to) })} ` : ''}${o.overall.reasoning}</dd>
        ${o.notes ? html`<dt>${t('Notes')}</dt><dd>${o.notes}</dd>` : ''}
      </dl>
      ${o.people.length ? html`<table class="ap-table"><thead><tr><th>${t('Person')}</th><th>${t('Looks')}</th><th>${t('Identified')}</th></tr></thead><tbody>
        ${o.people.map((p) => html`<tr><td>${refName(p.ref) || html`<span class="muted">${p.description}</span>`}</td>
          <td>${p.ageMin != null ? (p.ageMin === p.ageMax ? p.ageMin : `${p.ageMin}–${p.ageMax}`) : '?'}</td>
          <td>${p.identification}<span class="muted small"> ${p.how}</span></td></tr>`)}</tbody></table>` : ''}`);
  }

  function renderAll() { renderBoxes(); renderEditor(); renderPeople(); if (admin) { renderDate(); renderEvidence(); renderAi(); } }
  renderAll();
  app.querySelector('.ap-back')?.addEventListener('click', () => history.back());
}
