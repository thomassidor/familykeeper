// Tabs on a page (Research, Admin → Research runs): a bar of tabs and their panels, switched in place. The
// address keeps the tab (#/<base>/<tab>, the first tab without), so a reload or a link opens it again.
import { html } from './util.js';

/** The bar. tabs: [[id, label (already translated), count?]]. */
export const tabBar = (tabs, current, label) => html`<div class="page-tabs" role="tablist" aria-label="${label}">
  ${tabs.map(([id, text, n]) => html`<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${String(id === current)}" tabindex="${id === current ? '0' : '-1'}" data-show="${id}">${text}${n ? html` <span class="tab-n">${n}</span>` : ''}</button>`)}
</div>`;

/** One panel; only the current one is shown. */
export const tabPanel = (id, current, content) => html`<div class="tab-panel" role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}" ${id === current ? '' : 'hidden'}>${content}</div>`;

/**
 * Make the bar in root work: clicks, arrow keys, and links with data-tab="<id>" (optionally
 * data-to="<element id>" to show that element). Returns { show(id), reveal(element), toTop() }.
 * opts: { ids (in order), base ('#/research'), query ('?…', kept behind the tab), onShow(id) }.
 */
export function bindTabs(root, { ids, base, query = '', onShow = () => {} }) {
  const bar = root.querySelector('.page-tabs');
  const current = () => bar.querySelector('[aria-selected="true"]')?.dataset.show || ids[0];
  const show = (id, focus = false) => {
    if (!ids.includes(id)) return;
    bar.querySelectorAll('[role="tab"]').forEach((b) => { const on = b.dataset.show === id; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    root.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = p.id !== `panel-${id}`; });
    history.replaceState(null, '', `${base}${id === ids[0] ? '' : `/${id}`}${query}`);
    onShow(id);
  };
  /** Scrolled past the bar: go back to the top of the panel, just under the bar. */
  const toTop = () => {
    const panel = root.querySelector('.tab-panel:not([hidden])');
    if (!panel) return;
    const y = panel.getBoundingClientRect().top + window.scrollY - bar.offsetHeight - (parseFloat(getComputedStyle(bar).top) || 0);
    if (window.scrollY > y) window.scrollTo(0, y);
  };
  /** Show an element wherever it is: its tab, the details and filtered-out boxes around it, then scroll to it. */
  const reveal = (el) => {
    if (!el) return;
    const panel = el.closest('.tab-panel');
    const moved = panel && panel.hidden;   // another tab: the page changes height, so jump rather than glide
    if (panel) show(panel.id.replace(/^panel-/, ''));
    for (let d = el; d && d !== root; d = d.parentElement) { if (d.tagName === 'DETAILS') d.open = true; if (d.hidden && !d.classList.contains('tab-panel')) d.hidden = false; }
    el.scrollIntoView({ behavior: moved ? 'auto' : 'smooth', block: 'start' });
    (el.querySelector(':scope > summary') || el).focus?.({ preventScroll: true });
  };
  bar.addEventListener('click', (e) => { const b = e.target.closest('[data-show]'); if (b) { show(b.dataset.show); toTop(); } });
  bar.addEventListener('keydown', (e) => {
    const i = ids.indexOf(current());
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ids.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    show(ids[(to + ids.length) % ids.length], true);
    toTop();
  });
  root.querySelectorAll('[data-tab]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    show(a.dataset.tab);
    if (a.dataset.to) reveal(document.getElementById(a.dataset.to)); else toTop();
  }));
  return { show, reveal, toTop };
}
