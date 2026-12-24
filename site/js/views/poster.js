// A pedigree poster (#/poster/<id>?gens=N): a person and their ancestors, generation by generation to
// the right, drawn as SVG to download and print large. Unknown ancestors leave their space empty, so
// every generation lines up. Each grandparent's line has a colour of its own; a long name takes two lines.
import { html, t } from '../util.js';
import { dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { personPick, bindPersonPick } from '../person-pick.js';

const W = 224, H = 58, GAP_X = 42, GAP_Y = 12, PAD = 56, TOP = 150;
const INNER = W - 26;   // the room for text in a box
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// how wide a text is, in the poster's font: measured where there is a page, else about right (a letter is about 0.56 of its size)
let ruler;
const wide = (s, px) => {
  if (ruler === undefined) ruler = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ruler) return s.length * px * 0.56;
  ruler.font = `bold ${px}px Georgia, 'Times New Roman', serif`;
  return ruler.measureText(s).width * 1.03;   // a print shop's font may be a little wider
};
/** A name in one line, or two when it is long, cut only when two are not enough: the lines, each fits in `room`. */
export function nameLines(name, px, room = INNER) {
  const fit = (s) => { if (wide(s, px) <= room) return s; let x = s; while (x.length > 1 && wide(`${x}…`, px) > room) x = x.slice(0, -1); return `${x.trimEnd()}…`; };
  if (wide(name, px) <= room) return [name];
  const words = name.split(' '); let one = words.shift();
  while (words.length && wide(`${one} ${words[0]}`, px) <= room) one += ` ${words.shift()}`;
  return words.length ? [fit(one), fit(words.join(' '))] : [fit(one)];
}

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
    // the root and the parents in gold; from the grandparents on, the colour of the grandparent's line
    const line = g < 2 ? 'r' : `l${Math.floor(i / 2 ** (g - 2))}`;
    const px = g >= 6 ? 13 : 15, names = nameLines(D.displayName(p), px), years = D.lifeYears(p) || '';
    const rows = names.length + (years ? 1 : 0), first = y + H / 2 - (rows - 1) * 8.5 + 5;
    boxes.push(`<g class="b ${line}"><rect x="${x(g)}" y="${y}" width="${W}" height="${H}" rx="4"/><rect class="c" x="${x(g)}" y="${y}" width="5" height="${H}"/>`
      + `<text x="${x(g) + 16}" class="n${g >= 6 ? ' s' : ''}">${names.map((n, k) => `<tspan x="${x(g) + 16}" y="${first + k * 17}">${esc(n)}</tspan>`).join('')}</text>`
      + (years ? `<text x="${x(g) + 16}" y="${first + names.length * 17}" class="y">${esc(years)}</text>` : '') + '</g>');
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
  .bg{fill:#fbf8f1} .fr{fill:none;stroke:#c9a24b;stroke-width:1.2} .t{font-size:38px;fill:#1d2430} .st{font-size:16px;fill:#6b6355}
  .l path{fill:none;stroke:#a89b83;stroke-width:1.3}
  .b rect{fill:#fff;stroke:#d9cfba;stroke-width:1} .b .c{stroke:none}
  .r .c{fill:#c9a24b} .l0 .c{fill:#4a6fa5} .l1 .c{fill:#4f8a68} .l2 .c{fill:#b0713a} .l3 .c{fill:#94506e}
  .n{font-size:15px;fill:#1d2430;font-weight:bold} .n.s{font-size:13px} .y{font-size:13px;fill:#6b6355}
</style>
<rect class="bg" width="100%" height="100%"/><rect class="fr" x="18" y="18" width="${width - 36}" height="${height - 36}"/>
<text x="${width / 2}" y="80" text-anchor="middle" class="t">${esc(title || t('The ancestors of {name}', { name: D.displayName(root) }))}</text>
<text x="${width / 2}" y="110" text-anchor="middle" class="st">${esc(t('{n} generations · made {date}', { n: gens, date: new Date().toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) }))}</text>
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
  app.innerHTML = String(html`<section class="poster-page">
    <header class="bk-top no-print">
      <div class="rv-top"><h1 tabindex="-1">${t('Pedigree poster')}</h1>${personPick(D.displayName(root))}</div>
      <form class="bk-controls">
        <label>${t('Generations')} <select name="gens">${[3, 4, 5, 6, 7, 8, 9].map((g) => html`<option ${g === gens ? 'selected' : ''}>${g}</option>`)}</select></label>
        <a class="btn btn-primary" href="${url}" download="${file}">${t('Download the poster')}</a>
        <button type="button" class="btn" data-print>${t('Print')}</button>
      </form>
      <p class="muted small">${t('The file (SVG) is sharp at any size, so a print shop can print it as large as you like.')}</p>
    </header>
    <div class="poster-view"><img src="${url}" alt="${t('The ancestors of {name}, {n} generations', { name: D.displayName(root), n: gens })}"></div>
  </section>`);
  bindPersonPick(app, { chosen: root.id, choose: (to) => { location.hash = `#/poster/${encodeURIComponent(to)}?gens=${gens}`; } });
  app.querySelector('select').addEventListener('change', (e) => { location.hash = `#/poster/${encodeURIComponent(root.id)}?gens=${e.target.value}`; });
  app.querySelector('[data-print]').addEventListener('click', () => print());
  document.title = `${t('Pedigree poster')} · ${document.body.dataset.siteTitle}`;
}
