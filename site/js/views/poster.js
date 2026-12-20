// A pedigree poster (#/poster/<id>?gens=N): a person and their ancestors, generation by generation to
// the right, drawn as SVG to download and print large. Unknown ancestors leave their space empty, so
// every generation lines up.
import { html, t } from '../util.js';
import * as D from '../data.js';

const W = 210, H = 50, GAP_X = 46, GAP_Y = 10, PAD = 40, TOP = 90;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The SVG text: `gens` generations of `root`'s ancestors. */
export function pedigreeSvg(root, gens, title = '') {
  const leaves = 2 ** (gens - 1);
  const height = TOP + leaves * (H + GAP_Y) + PAD;
  const width = PAD * 2 + gens * W + (gens - 1) * GAP_X;
  const boxes = [], lines = [];
  // slot i of generation g (0 = the root): its centre line
  const cy = (g, i) => TOP + ((i + 0.5) * leaves / 2 ** g) * (H + GAP_Y);
  const x = (g) => PAD + g * (W + GAP_X);
  const place = (p, g, i) => {
    if (!p) return;
    const y = cy(g, i) - H / 2;
    const sex = p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u';
    const small = g >= 6;
    boxes.push(`<g class="b ${sex}"><rect x="${x(g)}" y="${y}" width="${W}" height="${H}" rx="6"/>`
      + `<text x="${x(g) + 10}" y="${y + (small ? 21 : 22)}" class="n${small ? ' s' : ''}">${esc(cut(D.displayName(p), small ? 34 : 28))}</text>`
      + `<text x="${x(g) + 10}" y="${y + 39}" class="y">${esc(cut(D.lifeYears(p) || '', 40))}</text></g>`);
    if (g + 1 >= gens) return;
    const { father, mother } = D.parents(p);
    for (const [par, j] of [[father, i * 2], [mother, i * 2 + 1]]) {
      if (!par) continue;
      const x1 = x(g) + W, x2 = x(g + 1), mid = (x1 + x2) / 2;
      lines.push(`<path d="M${x1} ${cy(g, i)}H${mid}V${cy(g + 1, j)}H${x2}"/>`);
      place(par, g + 1, j);
    }
  };
  place(root, 0, 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Georgia, 'Times New Roman', serif">
<style>
  .bg{fill:#fbf8f1} .t{font-size:30px;fill:#1d2430} .st{font-size:15px;fill:#6b6355}
  .l path{fill:none;stroke:#9b8f7a;stroke-width:1.4}
  .b rect{fill:#fff;stroke:#b9ad96;stroke-width:1.2} .b.m rect{fill:#f1f5fb} .b.f rect{fill:#fbf1f3}
  .n{font-size:15px;fill:#1d2430;font-weight:bold} .n.s{font-size:12.5px} .y{font-size:12.5px;fill:#5c5547}
</style>
<rect class="bg" width="100%" height="100%"/>
<text x="${PAD}" y="48" class="t">${esc(title || t('The ancestors of {name}', { name: D.displayName(root) }))}</text>
<text x="${PAD}" y="72" class="st">${esc(t('{n} generations · made {date}', { n: gens, date: new Date().toISOString().slice(0, 10) }))}</text>
<g class="l">${lines.join('')}</g>
${boxes.join('\n')}
</svg>`;
}

export function renderPoster(app, id, params) {
  const root = D.person(id) || D.person(D.startId());
  const gens = Math.min(9, Math.max(2, Number(params.get('gens')) || 5));
  const svg = pedigreeSvg(root, gens);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const file = `pedigree-${D.displayName(root).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}-${gens}.svg`;
  app.innerHTML = String(html`<section class="panel poster-page">
    <p class="no-print"><a href="#/person/${encodeURIComponent(root.id)}">← ${D.displayName(root)}</a></p>
    <h1 tabindex="-1">${t('Pedigree poster')}</h1>
    <form class="bk-controls no-print">
      <label>${t('Generations')} <select name="gens">${[3, 4, 5, 6, 7, 8, 9].map((g) => html`<option ${g === gens ? 'selected' : ''}>${g}</option>`)}</select></label>
      <a class="btn btn-primary" href="${url}" download="${file}">${t('Download the poster (SVG)')}</a>
      <button type="button" class="btn" data-print>${t('Print')}</button>
      <span class="muted small">${t('An SVG keeps every line sharp at any size: a print shop can print it as a poster.')}</span>
    </form>
    <div class="poster-view"><img src="${url}" alt="${t('The ancestors of {name}, {n} generations', { name: D.displayName(root), n: gens })}"></div>
  </section>`);
  app.querySelector('select').addEventListener('change', (e) => { location.hash = `#/poster/${encodeURIComponent(root.id)}?gens=${e.target.value}`; });
  app.querySelector('[data-print]').addEventListener('click', () => print());
  document.title = `${t('Pedigree poster')} · ${document.body.dataset.siteTitle}`;
}
