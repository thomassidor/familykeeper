// A family book to print or save as PDF (#/book/<id>?of=ancestors|descendants&gens=N): a cover, who is in it, and
// then a page for each person: their dates and places, photo, life events, family and story.
// Ancestors are numbered the usual way (you 1, your father 2, mother 3, his father 4 …); descendants
// in the order of the generations. Every name in the book that has its own page shows its number.
import { html, tidy, placeName, formatDate, humanize, t, tn, plural } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { storyPlain } from '../story.js';
import { EVENT_LABEL } from './person.js';
import { personPick, bindPersonPick } from '../person-pick.js';

const MAX = 400;

export function ancestorsOf(root, gens) {
  // one generation at a time: somebody reached by two lines gets the nearest place, and their parents are followed from there
  const out = new Map([[root.id, 1]]);
  let now = [[root, 1]];
  for (let g = 1; g < gens && now.length; g++) {
    const next = [];
    for (const [p, n] of now) {
      const { father, mother } = D.parents(p);
      for (const [x, k] of [[father, n * 2], [mother, n * 2 + 1]]) if (x && !out.has(x.id)) { out.set(x.id, k); next.push([x, k]); }
    }
    now = next;
  }
  return [...out].sort((a, b) => a[1] - b[1]).slice(0, MAX).map(([id, n]) => ({ p: D.person(id), n, gen: Math.floor(Math.log2(n)) + 1 }));
}
function descendantsOf(root, gens) {
  const out = [{ p: root, gen: 1 }], seen = new Set([root.id]);
  for (let i = 0; i < out.length && out.length < MAX; i++) {
    if (out[i].gen >= gens) continue;
    for (const f of D.spouseFamilies(out[i].p)) for (const c of D.childrenOf(f)) if (!seen.has(c.id)) { seen.add(c.id); out.push({ p: c, gen: out[i].gen + 1 }); }
  }
  return out.slice(0, MAX).map((x, i) => ({ ...x, n: i + 1 }));
}

// the heading of each generation (2 to 12; Danish counts them differently, so each has its own text)
const GENS = {
  ancestors: ['', '', N_('Parents'), N_('Grandparents'), N_('Great-grandparents'), N_('2× great-grandparents'), N_('3× great-grandparents'), N_('4× great-grandparents'),
    N_('5× great-grandparents'), N_('6× great-grandparents'), N_('7× great-grandparents'), N_('8× great-grandparents'), N_('9× great-grandparents')],
  descendants: ['', '', N_('Children'), N_('Grandchildren'), N_('Great-grandchildren'), N_('2× great-grandchildren'), N_('3× great-grandchildren'), N_('4× great-grandchildren'),
    N_('5× great-grandchildren'), N_('6× great-grandchildren'), N_('7× great-grandchildren'), N_('8× great-grandchildren'), N_('9× great-grandchildren')],
};
const GEN_WORD = (gen, of) => (gen === 1 ? '' : GENS[of][gen] ? t(GENS[of][gen]) : t('Generation {n}', { n: gen }));

export function renderBook(app, id, params) {
  const root = D.person(id) || D.person(D.startId());
  const of = params.get('of') === 'descendants' ? 'descendants' : 'ancestors';
  const gens = Math.min(12, Math.max(1, Number(params.get('gens')) || 4));
  const list = of === 'ancestors' ? ancestorsOf(root, gens) : descendantsOf(root, gens);
  const num = new Map(list.map((x) => [x.p.id, x.n]));
  const ref = (p) => (p ? html`${D.displayName(p)}${num.has(p.id) ? html` <span class="bk-ref">(${num.get(p.id)})</span>` : ''}${D.lifeYears(p) ? html` <span class="muted">${D.lifeYears(p)}</span>` : ''}` : '');
  const title = of === 'ancestors' ? t('The ancestors of {name}', { name: D.displayName(root) }) : t('The descendants of {name}', { name: D.displayName(root) });

  const page = ({ p, n, gen }, i) => {
    const ph = D.isPrivate(p) ? null : D.primaryPhoto(p);
    const { father, mother } = D.parents(p);
    const fams = D.spouseFamilies(p);
    const events = (p.events || []).filter((e) => e && (e.date || e.place || e.value));
    const about = typeof p.about === 'string' ? p.about : Array.isArray(p.about) ? p.about.join('\n\n') : '';
    const text = [D.isPrivate(p) ? '' : storyPlain(p.story).trim(), about.trim()].filter(Boolean).join('\n\n');
    return html`<article class="bk-page bk-paper" id="bk-${n}">
      <p class="bk-gen"><span>${GEN_WORD(gen, of) || t('The start of the book')}</span><span class="bk-num">${n}</span></p>
      ${ph ? html`<img class="bk-photo" src="${D.portraitUrl(p, ph)}" alt="">` : ''}
      <h2>${D.displayName(p)}</h2><p class="bk-life">${D.lifeYears(p)}</p>
      <dl class="bk-facts">
        ${father || mother ? html`<dt>${t('Parents')}</dt><dd>${father ? ref(father) : ''}${father && mother ? html`<br>` : ''}${mother ? ref(mother) : ''}</dd>` : ''}
        ${fams.map((f) => {
          const sp = D.spouseIn(f, p);
          const m = (f.events || []).find((e) => e?.type === 'marriage');
          const kids = D.childrenOf(f);
          const where = m?.placeLabel || m?.place ? placeName(m.placeLabel || m.place) : '';
          const married = !m?.date ? t('married in {place}', { place: where }) : where ? t('married {date} in {place}', { date: formatDate(m.date), place: where }) : t('married {date}', { date: formatDate(m.date) });
          return html`<dt>${sp ? (sp.sex === 'F' ? t('Wife') : sp.sex === 'M' ? t('Husband') : t('Partner')) : t('Children')}</dt><dd>${sp ? ref(sp) : ''}${m?.date || m?.place ? html`<br><span class="muted">${married}</span>` : ''}
            ${kids.length ? html`<ol class="bk-kids">${kids.map((c) => html`<li>${ref(c)}</li>`)}</ol>` : ''}</dd>`;
        })}
      </dl>
      ${events.length ? html`<table class="bk-events"><tbody>${events.map((e) => html`<tr><th>${EVENT_LABEL[e.type] ? t(EVENT_LABEL[e.type]) : e.type ? humanize(e.type) : t('Event')}</th>
        <td>${e.date ? formatDate(e.date) : ''}</td><td>${[e.value && !['birth', 'death'].includes(e.type) ? tidy(String(e.value)) : '', placeName(e.placeLabel || e.place || '')].filter(Boolean).join(' · ')}</td></tr>`)}</tbody></table>` : ''}
      ${text ? html`<div class="bk-about">${text.split(/\n{2,}/).map((para) => html`<p>${para}</p>`)}</div>` : ''}
    </article>`;
  };

  const photo = D.isPrivate(root) ? null : D.primaryPhoto(root);
  const gensIn = [...new Set(list.map((x) => x.gen))];
  app.innerHTML = String(html`<div class="book">
    <header class="bk-top no-print">
      <div class="rv-top"><h1 tabindex="-1">${t('Family book')}</h1>${personPick(D.displayName(root))}</div>
      <form class="bk-controls">
        <label>${t('Book of')} <select name="of"><option value="ancestors" ${of === 'ancestors' ? 'selected' : ''}>${t('ancestors')}</option><option value="descendants" ${of === 'descendants' ? 'selected' : ''}>${t('descendants')}</option></select></label>
        <label>${t('Generations')} <select name="gens">${[2, 3, 4, 5, 6, 7, 8, 10, 12].map((g) => html`<option ${g === gens ? 'selected' : ''}>${g}</option>`)}</select></label>
        <button type="button" class="btn btn-primary" data-print>${t('Print or save as PDF')}</button>
      </form>
      <p class="muted small">${list.length >= MAX ? t('The first {max} people.', { max: MAX }) : ''} ${t('This is how it looks on paper. In the print dialog, choose “Save as PDF” to keep it as a file.')}</p>
    </header>
    <section class="bk-cover bk-paper"><div>
      <p class="bk-site">${D.site().title || ''}</p>
      ${photo ? html`<img src="${D.portraitUrl(root, photo)}" alt="">` : ''}
      <h2>${title}</h2>
      <p class="bk-life">${tn(gensIn.length, '{n} generation', '{n} generations')} · ${plural(list.length, 'person', 'people')}</p>
      <p class="bk-made">${new Date().toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' })}</p></div></section>
    <nav class="bk-paper bk-page bk-contents" aria-label="${t('Who is in the book')}"><h2>${t('Who is in the book')}</h2>
      ${gensIn.map((g) => html`<h3>${GEN_WORD(g, of) || t('The start of the book')}</h3>
        <ul>${list.filter((x) => x.gen === g).map((x) => html`<li><button type="button" data-to="bk-${x.n}"><span class="bk-ref">${x.n}</span> <span>${D.displayName(x.p)}</span> <span class="muted">${D.lifeYears(x.p)}</span></button></li>`)}</ul>`)}</nav>
    ${list.map(page)}
  </div>`);
  bindPersonPick(app, { chosen: root.id, choose: (to) => { location.hash = `#/book/${encodeURIComponent(to)}?of=${of}&gens=${gens}`; } });
  app.querySelector('.bk-contents').addEventListener('click', (e) => { const b = e.target.closest('[data-to]'); if (b) document.getElementById(b.dataset.to).scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  const form = app.querySelector('.bk-controls');
  form.addEventListener('change', () => { location.hash = `#/book/${encodeURIComponent(root.id)}?of=${form.of.value}&gens=${form.gens.value}`; });
  form.querySelector('[data-print]').addEventListener('click', () => print());
  document.title = `${title} · ${document.body.dataset.siteTitle}`;
}
