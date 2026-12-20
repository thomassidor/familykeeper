// Accessible photo lightbox using <dialog>.
import { html, t } from './util.js';

let dlg, items = [], index = 0, opener = null, openerFor = null;

function ensure() {
  if (dlg) return;
  dlg = document.createElement('dialog');
  dlg.className = 'lightbox';
  dlg.setAttribute('aria-label', t('Photo viewer'));
  dlg.innerHTML = String(html`
    <figure><div class="lb-stage"><img alt=""><div class="lb-boxes"></div></div><figcaption></figcaption></figure>
    <button type="button" class="lb-btn lb-close" aria-label="${t('Close')}">×</button>
    <button type="button" class="lb-btn lb-names" aria-pressed="false" title="${t('Show who is who')}" hidden>${t('Names')}</button>
    <button type="button" class="lb-btn lb-prev" aria-label="${t('Previous photo')}">‹</button>
    <button type="button" class="lb-btn lb-next" aria-label="${t('Next photo')}">›</button>`);
  document.body.append(dlg);
  dlg.querySelector('.lb-close').addEventListener('click', () => dlg.close());
  const namesBtn = dlg.querySelector('.lb-names');
  const setNames = (on) => {
    namesBtn.setAttribute('aria-pressed', String(on));
    dlg.querySelector('.lb-stage').classList.toggle('show-names', on);
    try { localStorage.setItem('lb.names', on ? '1' : ''); } catch { /* private mode */ }
  };
  namesBtn.addEventListener('click', () => setNames(namesBtn.getAttribute('aria-pressed') !== 'true'));
  setNames(localStorage.getItem('lb.names') === '1');
  // hovering a name in the caption highlights that person in the photo
  const hl = (e, on) => {
    const a = e.target.closest?.('figcaption a[data-person]');
    if (!a) return;
    dlg.querySelectorAll(`.lb-box[data-person="${CSS.escape(a.dataset.person)}"]`).forEach((b) => b.classList.toggle('hl', on));
  };
  dlg.addEventListener('mouseover', (e) => hl(e, true));
  dlg.addEventListener('mouseout', (e) => hl(e, false));
  dlg.addEventListener('focusin', (e) => hl(e, true));
  dlg.addEventListener('focusout', (e) => hl(e, false));
  dlg.querySelector('.lb-prev').addEventListener('click', () => show(index - 1));
  dlg.querySelector('.lb-next').addEventListener('click', () => show(index + 1));
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.tagName === 'FIGURE') dlg.close();
    if (e.target.closest('figcaption a[href^="#/"], .lb-box[href^="#/"]')) { opener = null; dlg.close(); } // follow link to a person
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  });
  dlg.addEventListener('close', () => { const el = opener && openerFor?.(index); (el?.offsetParent ? el : opener)?.focus?.(); });
  window.addEventListener('hashchange', () => { if (dlg.open) { opener = null; dlg.close(); } });
  // swipe on touch screens
  let sx = null;
  dlg.addEventListener('pointerdown', (e) => { sx = e.target.closest?.('.lb-talk') ? null : e.clientX; });
  dlg.addEventListener('pointerup', (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) > 50) show(index + (dx < 0 ? 1 : -1));
  });
}

function show(i) {
  if (!items.length) return;
  index = (i + items.length) % items.length;
  const it = items[index];
  const img = dlg.querySelector('img');
  img.src = it.src;
  img.alt = it.title || '';
  const boxes = it.boxes || [];
  const pct = (v) => `${(v * 100).toFixed(2)}%`;
  dlg.querySelector('.lb-boxes').innerHTML = String(html`${boxes.map((b) => html`<a class="lb-box" ${b.href ? html`href="${b.href}"` : ''} data-person="${b.person || ''}"
    style="left:${pct(b.x)};top:${pct(b.y)};width:${pct(b.w)};height:${pct(b.h)}"><span class="lb-box-name">${b.name}</span></a>`)}`);
  dlg.querySelector('.lb-names').hidden = !boxes.length;
  // it.caption is pre-escaped HTML built with util.html; fall back to plain title text
  const cap = dlg.querySelector('figcaption');
  const counter = items.length > 1 ? `<span class="lb-count">${index + 1} / ${items.length}</span>` : '';
  if (it.caption) cap.innerHTML = `${it.caption}${counter}`;
  else { cap.textContent = it.title || ''; if (counter) cap.insertAdjacentHTML('beforeend', counter); }
  // comments on the photo (the live site): photoCaption leaves a place for them
  const talk = cap.querySelector('.lb-talk[data-photo]');
  if (talk) import('./memories.js').then((mm) => mm.mountMemories(talk, { photo: talk.dataset.photo }, { compact: true }));
  dlg.querySelector('.lb-prev').hidden = dlg.querySelector('.lb-next').hidden = items.length < 2;
}

/** `from` gets the focus back on close; `opts.openerFor(i)`, when given, the element for the photo shown last. */
export function openLightbox(list, start = 0, from = null, opts = {}) {
  ensure();
  items = list; opener = from; openerFor = opts.openerFor || null;
  show(start);
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('.lb-close').focus();
}
