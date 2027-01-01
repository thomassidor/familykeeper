// Tree with suggestions (#/suggested-tree): the families where something waits for a yes or no, drawn as a tree, with
// the people the research found as dashed cards where they would come. Pressing one opens it as on To review, with the
// evidence and the same answers. One family at a time (?who=<person>, ?item=<proposal>), of everyone or of one family
// line (?line=<person>). For those who may review (server/review.mjs); who is drawn where: ../suggested-tree.js.
import { html, raw, t } from '../util.js';
import { N_, tn, language } from '../i18n.js';
import { api, isAdmin, may, whoAmI } from '../api.js';
import * as D from '../data.js';
import { suggestedTree } from '../suggested-tree.js';
import { layoutOf, W, H } from './fulltree.js';
import { setupPanZoom, divorceMarks, divorceKey } from './tree.js';
import { queueParts, bindQueue, answering } from './admin-research-queue.js';
import { lineFilter, bindLineFilter } from '../line-filter.js';
import { modal } from './person-edit.js';
import { refreshInbox } from '../header.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const LEVEL = { sure: N_('Sure match'), strong: N_('Strong match'), unsure: N_('Unsure'), doubt: N_('In doubt'), none: N_('Not rated') };
/** The person whose family this reader is kept to, or null. */
const keptTo = () => (isAdmin() || may('research') ? null : whoAmI()?.reviewLine || null);

/** The tree of one chart, asked as data.js is (layoutOf). */
const asTree = ({ root, people, families }) => {
  const person = (id) => people[id] || null, of = (ids) => arr(ids).map((id) => families[id]).filter(Boolean);
  return { root, person, allPeople: () => Object.values(people), allFamilies: () => Object.values(families), parentFamilies: (p) => of(p?.childOf), spouseFamilies: (p) => of(p?.spouseIn),
    spouseIn: (f, p) => person(f.husband === p.id ? f.wife : f.husband) };
};

/** The lines: whole ones for what the tree has, dashed ones for what a yes would add. */
export function linesOf({ people, families }, paths) {
  let solid = '', dashed = '';
  for (const { id, couple, to } of paths) {
    const f = families[id], parents = [f.husband, f.wife].filter(Boolean), fresh = (x) => f.fresh || f.news.includes(x) || Boolean(people[x]?.fresh);
    if (parents.some(fresh)) dashed += couple; else solid += couple;
    for (const [child, d] of to) { const own = d.slice(couple.length); if (fresh(child) || parents.every(fresh)) dashed += own; else solid += own; }
  }
  return { solid, dashed };
}

const waiting = (n) => tn(n, 'One thing waits for an answer', '{n} things wait for an answer');

function card(n, ox, oy) {
  const p = n.p, ph = p.fresh || D.isPrivate(p) ? null : D.primaryPhoto(p), sex = p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u', name = D.displayName(p), years = D.lifeYears(p);
  const style = `left:${Math.round(n.x + ox - W / 2)}px;top:${Math.round(n.y + oy - H / 2)}px`, who = `${name}${years && years !== t('Deceased') ? `, ${years}` : ''}`;
  const inside = html`<img src="${ph ? D.portraitUrl(p, ph, 'sm') : D.silhouette(p)}" alt="" decoding="async" width="44" height="44">
    <span class="tcard-text"><span class="tcard-name">${name}</span><span class="tcard-years">${p.fresh && years === t('Deceased') ? '' : years}</span></span>`;
  if (p.fresh) return html`<button type="button" class="ftcard sex-${sex} no-photo st-new st-${p.level}" data-id="${p.id}" style="${style}" aria-label="${who}. ${t('Not in the tree yet')}. ${t(LEVEL[p.level])}">${inside}
    <span class="st-tag">${p.choose ? t('More answers') : t(LEVEL[p.level])}</span></button>`;
  if (p.items.length) return html`<button type="button" class="ftcard sex-${sex}${ph ? '' : ' no-photo'} st-mark" data-id="${p.id}" style="${style}" aria-label="${who}. ${waiting(p.items.length)}">${inside}<span class="st-n" aria-hidden="true">${p.items.length}</span></button>`;
  return html`<a class="ftcard sex-${sex}${ph ? '' : ' no-photo'}" href="#/person/${encodeURIComponent(p.id)}" data-id="${p.id}" style="${style}" aria-label="${who}">${inside}</a>`;
}

const countText = (c) => [c.fresh ? tn(c.fresh, 'one new', '{n} new') : '', c.marks ? tn(c.marks, 'one to correct', '{n} to correct') : ''].filter(Boolean).join(', ');

export async function renderSuggestedTree(app, params) {
  const line = params.get('line') || '', kept = keptTo(), here = location.hash;
  const load = () => api(`/api/review?lang=${language()}${line ? `&line=${encodeURIComponent(line)}` : ''}`);
  let data = await load();
  if (location.hash !== here) return;   // another page was opened meanwhile
  let model, parts, now = 0, zoom = null, pz = null;
  const work = () => {
    model = suggestedTree(D.treeDoc(), { proposals: data.proposals, views: data.queue.views });
    parts = queueParts({ plan: { areas: [{ id: '', title: '', leads: data.leads }] }, groups: [], orchestrator: { proposals: data.proposals }, queue: data.queue, help: data.help }, { review: true, onTree: true });
  };
  work();

  app.innerHTML = String(html`<section class="tree-page st" aria-labelledby="st-title">
    <div class="tree-toolbar">
      <div class="tree-title"><h1 id="st-title" tabindex="-1">${t('Tree with suggestions')}</h1>${kept ? '' : lineFilter({ chosen: line })}</div>
      <div class="tree-controls st-controls"></div>
    </div>
    <div class="st-chart"></div>
    <div class="q-said" role="status" hidden></div>
  </section>`);
  const page = app.querySelector('.st'), chart = page.querySelector('.st-chart'), controls = page.querySelector('.st-controls');
  bindLineFilter(page, (id) => `#/suggested-tree${id ? `?line=${encodeURIComponent(id)}` : ''}`);

  /** The address of the family on the screen, so that Back and a reload come to it again. */
  const remember = (id) => { const q = new URLSearchParams(); if (line) q.set('line', line); if (id) q.set('who', id); history.replaceState(history.state, '', `#/suggested-tree${q.size ? `?${q}` : ''}`); };

  /** One family; focus: the person to put in the middle, k: the zoom to keep. */
  const draw = ({ focus = null, k = null, flash = false } = {}) => {
    const { charts, left } = model;
    now = Math.max(0, Math.min(now, charts.length - 1));
    const c = charts[now];
    if (!c) {
      controls.innerHTML = '';
      chart.innerHTML = String(html`<div class="panel"><p>${t('Nobody waits to be added, and nothing in the tree waits for a correction.')}</p><p><a class="btn" href="#/review">${t('To review')}</a></p></div>`);
      return;
    }
    const { nodes, paths, marks } = layoutOf(asTree(c)), { solid, dashed } = linesOf(c, paths);
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y), PAD = 40;
    const ox = PAD + W / 2 - Math.min(...xs), oy = PAD + H / 2 - Math.min(...ys), cw = Math.max(...xs) + ox + W / 2 + PAD, ch = Math.max(...ys) + oy + H / 2 + PAD;
    controls.innerHTML = String(html`
      <span class="st-pick">${charts.length > 1 ? html`<button type="button" class="btn btn-icon" data-step="-1" aria-label="${t('Previous family')}">‹</button>` : ''}
        <label><span class="sr-only">${t('Family to look at')}</span><select id="st-s">${charts.map((x, i) => html`<option value="${i}" ${i === now ? raw('selected') : ''}>${D.displayName(x.people[x.root])}: ${countText(x)}</option>`)}</select></label>
        ${charts.length > 1 ? html`<button type="button" class="btn btn-icon" data-step="1" aria-label="${t('Next family')}">›</button>` : ''}</span>
      <span class="zoom-btns" role="group" aria-label="${t('Zoom')}">
        <button type="button" class="btn btn-icon" data-zoom="out" aria-label="${t('Zoom out')}">−</button>
        <button type="button" class="btn btn-icon" data-zoom="fit" aria-label="${t('Fit to screen')}">⤢</button>
        <button type="button" class="btn btn-icon" data-zoom="in" aria-label="${t('Zoom in')}">+</button></span>`);
    chart.innerHTML = String(html`<div class="tree-viewport" tabindex="0" aria-label="${t('Family tree chart. Drag or use arrow keys to pan, plus and minus to zoom.')}">
        <div class="tree-canvas" style="width:${cw}px;height:${ch}px">
          <svg class="tree-lines" width="${cw}" height="${ch}" aria-hidden="true"><g transform="translate(${ox} ${oy})"><path class="st-dashed" d="${dashed}"/><path d="${solid}"/></g></svg>
          <div class="tree-cards">${nodes.map((n) => card(n, ox, oy))}</div>
          ${divorceMarks(marks, { w: cw, h: ch, ox, oy })}
        </div>
        ${divorceKey(marks)}
      </div>
      <p class="tree-hint muted">${t('Dashed: found by the research, not in the tree yet. Press one to see the record and answer.')}${left ? ` ${tn(left, 'One more is only on To review.', '{n} more are only on To review.')}` : ''}</p>`);
    const vp = chart.querySelector('.tree-viewport'), node = nodes.find((n) => n.p.id === focus) || nodes.find((n) => n.p.id === c.root), middle = { x: node.x + ox, y: node.y + oy };
    pz = setupPanZoom(vp, chart.querySelector('.tree-canvas'), middle, { w: cw, h: ch }, { start: k ? { ...middle, k } : 'readable', minK: 0.1, onZoom: (z) => { zoom = z; } });
    if (flash) chart.querySelector(`[data-id="${CSS.escape(node.p.id)}"]`)?.classList.add('flash');
  };

  const show = (i) => { now = (i + model.charts.length) % model.charts.length; draw(); remember(model.charts[now]?.root); };
  controls.addEventListener('change', (e) => { if (e.target.id === 'st-s') { show(Number(e.target.value)); controls.querySelector('#st-s').focus(); } });
  controls.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]')?.dataset.step, to = e.target.closest('[data-zoom]')?.dataset.zoom;
    if (step) { show(now + Number(step)); controls.querySelector(`[data-step="${step}"]`).focus(); }
    if (to === 'fit') pz.fit(); else if (to) pz.zoom(to === 'in' ? 1.25 : 0.8);
  });

  /** What waits about one person, with its answers. */
  const open = (id, opener) => {
    const p = model.charts[now].people[id], items = p.items;
    modal(D.displayName(p), html`<div class="st-body">${p.fresh ? html`<p class="muted">${t('Not in the tree yet')}</p>` : html`<p><a href="#/person/${encodeURIComponent(id)}">${t('Open profile')}</a></p>`}<ul class="q-list">${items.map(parts.item)}</ul></div>`, opener, (dlg) => {
      dlg.classList.add('st-dialog');
      const body = dlg.querySelector('.st-body');
      if (items.length === 1) body.querySelector('.q-card').open = true;
      bindQueue(body, answering(document.body, async () => {
        dlg.close();
        data = await load();
        const root = model.charts[now].root, was = zoom;
        work();
        // the same family, as far as it is still there; else the next one
        const { charts } = model, again = [(c) => c.root === root, (c) => c.people[id], (c) => c.people[root]].map((is) => charts.findIndex(is)).find((i) => i >= 0);
        if (again !== undefined) now = again;
        draw(again === undefined ? {} : { focus: charts[now].people[id] ? id : root, k: was });
        remember(model.charts[now]?.root);
        refreshInbox(true);
      }), { base: '/api/review' });
      const away = () => dlg.close();
      addEventListener('hashchange', away, { once: true });   // Back, or a link to somebody
      dlg.addEventListener('close', () => removeEventListener('hashchange', away));
    });
  };
  chart.addEventListener('click', (e) => {
    const el = e.target.closest('.ftcard');
    if (!el) return;
    if (chart.querySelector('.tree-viewport').dataset.dragged === '1') { e.preventDefault(); return; }
    if (el.matches('button')) open(el.dataset.id, el);
  });

  // straight to one person, or to what one item is about
  const item = Number(params.get('item')) || null, of = item && (data.queue.views[item]?.repeatOf || item), who = params.get('who');
  const holds = (p) => (of ? p.items.includes(of) : p.id === who);
  const i = of || who ? model.charts.findIndex((c) => Object.values(c.people).some(holds)) : -1;
  if (i >= 0) now = i;
  const focus = i >= 0 ? Object.values(model.charts[i].people).filter(holds).sort((a, b) => Boolean(b.fresh) - Boolean(a.fresh))[0].id : null;
  draw({ focus, flash: Boolean(of) && i >= 0 });
}
