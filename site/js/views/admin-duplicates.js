// Admin → Duplicates: people who may be in the tree twice (core/merge-people.mjs). Each likely pair is
// shown side by side with why it looks like one person; "Compare and merge" shows what a merge would
// do and lets you choose which details to keep; "Not the same person" hides the pair for good. A
// merge can be undone from the person's History or the change log. Data: /api/admin/duplicates/…
import { html } from '../util.js';
import { api } from '../api.js';
import { adminNav } from './admin-nav.js';
import { reloadTree } from '../app.js';

const facts = (f) => html`<div class="dup-person">
  <a href="#/person/${encodeURIComponent(f.id)}"><strong>${f.name}</strong></a> <span class="muted small">${f.id}</span>
  <div>${f.years || html`<span class="muted">no years</span>`}</div>
  ${f.born ? html`<div class="small">Born ${f.born}</div>` : ''}${f.died ? html`<div class="small">Died ${f.died}</div>` : ''}
  ${f.parents.length ? html`<div class="small">Child of ${f.parents.join(' and ')}</div>` : ''}
  ${f.partners.length ? html`<div class="small">Partner of ${f.partners.join(', ')}</div>` : ''}
  <div class="muted small">${[f.children ? `${f.children} child${f.children === 1 ? '' : 'ren'}` : null, f.events ? `${f.events} event${f.events === 1 ? '' : 's'}` : null, f.photos ? `${f.photos} photo${f.photos === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}</div>
</div>`;

// keep the one with more in it, by default
const weight = (f) => f.events + f.photos * 2 + f.children * 2 + f.parents.length + f.partners.length;

export async function renderAdminDuplicates(app, params = new URLSearchParams()) {
  app.innerHTML = String(html`<section class="adm adm-data adm-dups" aria-labelledby="dp-h">
    <header class="adm-head">${adminNav('duplicates')}<h1 id="dp-h" tabindex="-1">Duplicates</h1>
      <p class="muted">People who may be in the tree twice: the same name, and years, parents or a partner that fit. Merging keeps one of
        them and moves the other's life events, photos, family links and sources to it; families that become the same are merged too.
        Old links to the other still work. A merge can be undone from the person's History or the change log.</p></header>
    <div class="dp-out" aria-live="polite"></div>
    <section class="panel" aria-labelledby="dp-l"><h2 id="dp-l">Likely pairs</h2><div class="dp-list"><p class="muted">Looking…</p></div></section>
  </section>`);
  const $ = (s) => app.querySelector(s);
  // after a merge the page is drawn again (the tree reloads): say what was done
  const into = params.get('into') && params.get('merged');
  if (into) {
    const kept = params.get('into');
    $('.dp-out').innerHTML = String(html`<p class="dt-ok" role="status">Merged ${params.get('merged')} into <a href="#/person/${encodeURIComponent(kept)}">${params.get('name') || kept}</a>${Number(params.get('families')) ? `, with ${params.get('families')} famil${params.get('families') === '1' ? 'y that became the same' : 'ies that became the same'}` : ''}. Undo it from their History if it was a mistake.</p>`);
  }

  async function load() {
    const r = await api('/api/admin/duplicates');
    $('.dp-list').innerHTML = String(r.pairs.length ? html`<p class="muted">${r.total} likely pair${r.total === 1 ? '' : 's'}${r.total > r.pairs.length ? `, the first ${r.pairs.length} shown` : ''}, most likely first.</p>
      <ol class="dup-list">${r.pairs.map((x) => html`<li class="dup-pair" data-a="${x.a.id}" data-b="${x.b.id}">
        <div class="dup-two">${facts(x.a)}<span class="dup-eq" aria-hidden="true">=</span>${facts(x.b)}</div>
        <p class="small">Why: ${x.reasons.join(', ')}</p>
        <p class="dup-actions"><button type="button" class="btn btn-small btn-primary dp-compare" data-keep="${weight(x.b) > weight(x.a) ? x.b.id : x.a.id}" data-other="${weight(x.b) > weight(x.a) ? x.a.id : x.b.id}">Compare and merge</button>
          <button type="button" class="btn btn-small btn-quiet dp-dismiss">Not the same person</button></p>
        <div class="dp-compare-out"></div></li>`)}</ol>` : html`<p>No likely duplicates. 🎉</p>`);
  }

  async function compare(li, keep, other) {
    const out = li.querySelector('.dp-compare-out');
    out.innerHTML = String(html`<p class="muted">Comparing…</p>`);
    const c = await api(`/api/admin/duplicates/compare?keep=${encodeURIComponent(keep)}&other=${encodeURIComponent(other)}`);
    if (c.refused) { out.innerHTML = String(html`<p class="dt-bad">These two cannot be merged: ${c.refused}.</p>`); return; }
    out.innerHTML = String(html`<form class="dup-form pe-form">
      <p>Keep <strong>${c.keepName}</strong> (${keep}) and merge <strong>${c.otherName}</strong> (${other}) into it.
        <button type="button" class="btn btn-small btn-quiet dp-swap">Keep the other one instead</button></p>
      ${c.differ.length ? html`<fieldset class="pe-block"><legend>Where they differ, keep</legend>
        ${c.differ.map((d) => html`<fieldset class="pe-mode dup-choice"><legend>${d.label}</legend>
          <label class="pe-check"><input type="radio" name="${d.part}" value="keep" checked> ${d.keep}</label>
          <label class="pe-check"><input type="radio" name="${d.part}" value="other"> ${d.other}</label></fieldset>`)}
        <p class="muted small">A name not kept stays as another name. The other's life events are all kept.</p></fieldset>` : ''}
      ${c.adds.length ? html`<p>From ${other} comes: ${c.adds.join('; ')}.</p>` : ''}
      <p><button class="btn btn-primary">Merge</button> <button type="button" class="btn dp-cancel">Cancel</button></p>
      <p class="dp-form-out" aria-live="polite"></p></form>`);
    const form = out.querySelector('form');
    form.querySelector('.dp-swap').addEventListener('click', () => compare(li, other, keep));
    form.querySelector('.dp-cancel').addEventListener('click', () => { out.innerHTML = ''; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const take = Object.fromEntries(c.differ.map((d) => [d.part, form.elements[d.part].value]));
      form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        const r = await api('/api/admin/duplicates/merge', { method: 'POST', body: { keep, other, take } });
        await reloadTree(`#/admin/duplicates?${new URLSearchParams({ merged: other, into: keep, name: c.keepName, families: String(r.families.length) })}`);
      } catch (err) {
        form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        form.querySelector('.dp-form-out').innerHTML = String(html`<span class="dt-bad">${err.message}</span>`);
      }
    });
    form.querySelector('input, button').focus();
  }

  $('.dp-list').addEventListener('click', async (e) => {
    const li = e.target.closest('.dup-pair');
    if (!li) return;
    if (e.target.closest('.dp-compare')) { const b = e.target.closest('.dp-compare'); await compare(li, b.dataset.keep, b.dataset.other); }
    if (e.target.closest('.dp-dismiss')) {
      await api('/api/admin/duplicates/dismiss', { method: 'POST', body: { a: li.dataset.a, b: li.dataset.b } });
      li.remove();
    }
  });
  await load();
}
