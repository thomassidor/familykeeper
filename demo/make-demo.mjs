#!/usr/bin/env node
// Writes the demo family into demo/: a made-up family of about sixty people over five generations,
// with photos, a short film, an enrichment file, an external tree, a correction, an addition and a
// research group. Everyone and everything in it is invented; the photos are drawn here.
//
//   node demo/make-demo.mjs            (needs sharp; ffmpeg only to remake the film)
//
// The output is committed, so tests and `familykeeper init --demo` never run this.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = (rel, data) => { const f = path.join(HERE, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };

// ---------- a seeded random generator, so every run writes the same family ----------
let seed = 20261219;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const LINES = {
  hartwell: { surname: 'Hartwell', place: ['Bristol, Gloucestershire, England', 'Bath, Somerset, England', 'Clifton, Bristol, England'],
    M: ['Thomas', 'William', 'George', 'Arthur', 'Henry', 'Edward', 'Albert', 'Frederick'], F: ['Mary', 'Elizabeth', 'Alice', 'Florence', 'Edith', 'Ada', 'Harriet', 'Emily'],
    jobs: ['carpenter', 'railway porter', 'schoolteacher', 'clerk', 'dressmaker', 'brewer'] },
  varga: { surname: 'Varga', place: ['Szeged, Csongrád, Hungary', 'Kecskemét, Hungary', 'Makó, Hungary'],
    M: ['Ferenc', 'János', 'István', 'László', 'Gábor', 'Imre'], F: ['Erzsébet', 'Mária', 'Katalin', 'Ilona', 'Zsófia', 'Ágnes'],
    jobs: ['farmer', 'miller', 'blacksmith', 'seamstress', 'innkeeper'] },
  lindqvist: { surname: 'Lindqvist', place: ['Uppsala, Sweden', 'Gävle, Sweden', 'Sigtuna, Sweden'],
    M: ['Lars', 'Nils', 'Erik', 'Gustav', 'Olof', 'Karl'], F: ['Karin', 'Ingrid', 'Astrid', 'Sigrid', 'Elsa', 'Greta'],
    jobs: ['fisherman', 'sawmill worker', 'shopkeeper', 'nurse', 'printer'] },
  america: { surname: null, place: ['Cleveland, Ohio, USA', 'Akron, Ohio, USA', 'Toledo, Ohio, USA', 'Columbus, Ohio, USA'],
    M: ['James', 'Robert', 'Michael', 'David', 'Daniel', 'Peter', 'Paul', 'Mark'], F: ['Linda', 'Susan', 'Carol', 'Nancy', 'Ruth', 'Helen', 'Joan', 'Sarah'],
    jobs: ['engineer', 'machinist', 'nurse', 'accountant', 'teacher', 'electrician', 'librarian'] },
};
const OUTSIDE_SURNAMES = ['Price', 'Kovács', 'Berg', 'Miller', 'Brooks', 'Novak', 'Reyes', 'Fischer', 'Okafor', 'Duval', 'Moreau', 'Bianchi'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const people = [], families = [];
let nI = 0, nF = 0;
function person({ sex, given, surname, born, place, line }) {
  const p = { id: `I${++nI}`, sex, given, surname, born, place, line, fams: [], famc: null, events: [] };
  p.birth = { date: `${between(1, 28)} ${pick(MONTHS)} ${born}`, place };
  const lifespan = between(58, 92);
  if (born + lifespan < 2024 && born < 1950) p.death = { date: rnd() < 0.2 ? `ABT ${born + lifespan}` : `${between(1, 28)} ${pick(MONTHS)} ${born + lifespan}`, place };
  if (born + 18 < 2026) p.job = pick(LINES[line].jobs);
  people.push(p);
  return p;
}
function family(h, w, year) {
  const f = { id: `F${++nF}`, husb: h, wife: w, children: [], marr: year ? { date: `${between(1, 28)} ${pick(MONTHS)} ${year}`, place: h.place } : null };
  h.fams.push(f); w.fams.push(f); families.push(f);
  return f;
}
function child(f, { line, year, place }) {
  const sex = rnd() < 0.5 ? 'M' : 'F';
  const L = LINES[line];
  // no two siblings share a first name
  const taken = new Set(f.children.map((x) => x.given));
  let given = pick(L[sex]);
  for (let i = 0; i < 10 && taken.has(given); i++) given = pick(L[sex]);
  const c = person({ sex, given, surname: f.husb.surname, born: year, place, line });
  c.famc = f; f.children.push(c);
  return c;
}
function spouseFor(p, line, year) {
  const sex = p.sex === 'M' ? 'F' : 'M';
  return person({ sex, given: pick(LINES[line][sex]), surname: pick(OUTSIDE_SURNAMES), born: year, place: pick(LINES[line].place), line });
}

// generation 1: three couples, 1840s
const g1 = [
  family(person({ sex: 'M', given: 'Thomas', surname: 'Hartwell', born: 1842, place: LINES.hartwell.place[0], line: 'hartwell' }),
    person({ sex: 'F', given: 'Mary Ellen', surname: 'Price', born: 1845, place: LINES.hartwell.place[1], line: 'hartwell' }), 1866),
  family(person({ sex: 'M', given: 'Ferenc', surname: 'Varga', born: 1848, place: LINES.varga.place[0], line: 'varga' }),
    person({ sex: 'F', given: 'Erzsébet', surname: 'Kovács', born: 1851, place: LINES.varga.place[1], line: 'varga' }), 1872),
  family(person({ sex: 'M', given: 'Lars', surname: 'Lindqvist', born: 1846, place: LINES.lindqvist.place[0], line: 'lindqvist' }),
    person({ sex: 'F', given: 'Karin', surname: 'Berg', born: 1849, place: LINES.lindqvist.place[2], line: 'lindqvist' }), 1870),
];
// generation 2: their children, 1867–1890
const g2 = { hartwell: [], varga: [], lindqvist: [] };
for (const [i, line] of ['hartwell', 'varga', 'lindqvist'].entries()) {
  const f = g1[i];
  const start = Number(f.marr.date.slice(-4)) + 1;
  for (let k = 0; k < 4; k++) g2[line].push(child(f, { line, year: start + k * between(2, 4), place: pick(LINES[line].place) }));
}
// the emigrants: a Hartwell son and a Varga daughter meet in Ohio and marry in 1898
const william = g2.hartwell.find((p) => p.sex === 'M') || g2.hartwell[0];
let anna = g2.varga.find((p) => p.sex === 'F');
if (!anna) { anna = g2.varga[1]; anna.sex = 'F'; anna.given = 'Anna'; }
if (william.sex !== 'M') { william.sex = 'M'; william.given = 'William'; }
william.given = 'William'; anna.given = 'Anna';
for (const p of [william, anna]) p.events.push({ tag: 'EMIG', date: `${between(1893, 1896)}`, place: p.place }, { tag: 'IMMI', date: `${between(1893, 1896)}`, place: 'New York, USA' });
const ohio = family(william, anna, 1898);
ohio.marr.place = LINES.america.place[0];
// other generation-2 marriages, with spouses from outside
const g3 = [];
for (const line of ['hartwell', 'lindqvist']) {
  for (const p of g2[line].filter((x) => x !== william && x.sex === 'M').slice(0, 1)) {
    const s = spouseFor(p, line, p.born + between(-3, 2));
    const f = family(p, s, p.born + between(22, 28));
    for (let k = 0; k < 2; k++) g3.push(child(f, { line, year: Number(f.marr.date.slice(-4)) + 1 + k * 3, place: p.place }));
  }
}
// generation 3: the Ohio children, 1899–1912
const ohioKids = [];
for (let k = 0; k < 4; k++) ohioKids.push(child(ohio, { line: 'america', year: 1899 + k * between(2, 4), place: pick(LINES.america.place) }));
setPerson(ohioKids[0], 'M', 'George');
// a Lindqvist granddaughter emigrates too and marries the eldest Ohio son
const sigrid = g3.find((p) => p.line === 'lindqvist') || g3[g3.length - 1];
setPerson(sigrid, 'F', 'Sigrid');
sigrid.events.push({ tag: 'EMIG', date: '1921', place: sigrid.place }, { tag: 'IMMI', date: '1921', place: 'New York, USA' });
const g3fam = family(ohioKids[0], sigrid, 1925);
g3fam.marr.place = LINES.america.place[1];
// generations 4 and 5
const g4 = [];
for (let k = 0; k < 3; k++) g4.push(child(g3fam, { line: 'america', year: 1926 + k * 4, place: pick(LINES.america.place) }));
for (const p of ohioKids.slice(1, 3)) {
  const s = spouseFor(p, 'america', p.born + between(-2, 3));
  const f = p.sex === 'M' ? family(p, s, p.born + 25) : family(s, p, p.born + 24);
  for (let k = 0; k < 2; k++) g4.push(child(f, { line: 'america', year: Number(f.marr.date.slice(-4)) + 1 + k * 3, place: pick(LINES.america.place) }));
}
// make p a man or a woman called `given`, or another name of that sex no sibling has
function setPerson(p, sex, given) {
  const taken = new Set((p.famc?.children || []).filter((x) => x !== p).map((x) => x.given));
  p.sex = sex;
  p.given = !taken.has(given) ? given : LINES[p.line][sex].find((n) => !taken.has(n)) || given;
}
setPerson(g4[0], 'M', 'Robert');      // the line the site starts from keeps the Hartwell name
const g5 = [];
for (const p of g4.slice(0, 4)) {
  const s = spouseFor(p, 'america', p.born + between(-2, 3));
  const f = p.sex === 'M' ? family(p, s, p.born + between(23, 30)) : family(s, p, p.born + between(22, 28));
  for (let k = 0; k < 2; k++) g5.push(child(f, { line: 'america', year: Number(f.marr.date.slice(-4)) + 1 + k * between(2, 5), place: pick(LINES.america.place) }));
}
// the youngest generation: the person the site starts from
setPerson(g5[0], 'M', 'Daniel');
const g6 = [];
for (const p of g5.slice(0, 2)) {
  const s = spouseFor(p, 'america', p.born + between(-2, 3));
  const f = p.sex === 'M' ? family(p, s, p.born + 27) : family(s, p, p.born + 26);
  for (let k = 0; k < 2; k++) g6.push(child(f, { line: 'america', year: Math.min(2003, Number(f.marr.date.slice(-4)) + 1 + k * 3), place: pick(LINES.america.place) }));
}
const root = g6.find((p) => p.surname === 'Hartwell') || g6[0];
setPerson(root, 'F', 'Maya');

// ---------- extra details the importer should read ----------
const thomas = g1[0].husb;
thomas.job = 'carpenter';
thomas.note = 'Thomas kept a diary of the family\'s moves; it is said to be in a cousin\'s attic.';
thomas.source = { title: 'Census of England and Wales, 1881', page: 'Bristol, piece 2461, folio 12' };
thomas.www = 'https://example.org/hartwell/thomas';
william.uid = 'B6F1C2D4E5A64F3E9A1B2C3D4E5F6A7B';
ferencNote: { const f = g1[1].husb; f.birth.date = 'BET 1847 AND 1849'; }
anna.events.push({ tag: 'NATU', date: '1904', place: 'Cleveland, Ohio, USA' });
ohioKids[1].events.push({ tag: 'MILI', date: 'FROM 1942 TO 1945', place: 'Europe', value: 'US Army' });

// ---------- media ----------
const photos = [
  { file: 'photos/hartwell-family-1880.jpg', on: [thomas], tagged: [thomas, g1[0].wife, ...g2.hartwell.slice(0, 3)], caption: 'The Hartwells outside the house in Clifton', date: 'ca. 1880', album: 'Old prints' },
  { file: 'photos/varga-wedding-1872.jpg', on: [g1[1].husb], tagged: [g1[1].husb, g1[1].wife], caption: 'Ferenc and Erzsébet on their wedding day', date: '1872', album: 'Old prints' },
  { file: 'photos/william-and-anna-1898.jpg', on: [william, anna], tagged: [william, anna], caption: 'William and Anna, Cleveland', date: '1898', album: 'Ohio' },
  { file: 'photos/ohio-children-1912.jpg', on: [ohioKids[0]], tagged: ohioKids, caption: 'The four Hartwell children', date: '1912', album: 'Ohio' },
  { file: 'photos/sigrid-1921.jpg', on: [sigrid], tagged: [sigrid], caption: 'Sigrid before she sailed', date: 'May 1921', album: 'Ohio' },
  { file: 'photos/picnic-1962.jpg', on: [g4[0]], tagged: [g4[0], g4[1], g4[2]], caption: 'Lake Erie picnic', date: '1962', album: 'Summers' },
  // a deceased grandfather with grandchildren who are alive: a public build must leave it out everywhere
  { file: 'photos/george-and-grandchildren-1966.jpg', on: [ohioKids[0]], tagged: [ohioKids[0], g5[0], g5[1]], caption: 'George with two of his grandchildren', date: '1966', album: 'Summers' },
];
const film = { file: 'video/lake-erie-1962.mp4', on: [g4[0]], title: 'Home movie: Lake Erie, summer 1962' };
for (const ph of photos) for (const p of ph.on) (p.media ||= []).push({ file: ph.file, form: 'jpg', title: ph.caption });
for (const p of film.on) (p.media ||= []).push({ file: film.file, form: 'mp4', title: film.title });

// ---------- GEDCOM ----------
const L = ['0 HEAD', '1 SOUR GRAMPS', '2 VERS 5.2.3', '2 NAME Gramps', '1 DATE 19 DEC 2026', '1 SUBM @SUBM@', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8',
  '0 @SUBM@ SUBM', '1 NAME Demo Data'];
const ev = (tag, e, lvl = 1) => { if (!e) return; L.push(`${lvl} ${tag}${e.value ? ` ${e.value}` : ''}`); if (e.date) L.push(`${lvl + 1} DATE ${e.date}`); if (e.place) L.push(`${lvl + 1} PLAC ${e.place}`); };
for (const p of people) {
  L.push(`0 @${p.id}@ INDI`, `1 NAME ${p.given} /${p.surname}/`, `2 GIVN ${p.given}`, `2 SURN ${p.surname}`, `1 SEX ${p.sex}`);
  ev('BIRT', p.birth);
  if (p.job) ev('OCCU', { value: p.job, date: String(p.born + 25) });
  for (const e of p.events) ev(e.tag, e);
  ev('DEAT', p.death);
  if (p.death && rnd() < 0.5) ev('BURI', { place: p.death.place });
  if (p.note) L.push(`1 NOTE ${p.note}`);
  if (p.source) L.push(`1 SOUR ${p.source.title}`, `2 PAGE ${p.source.page}`);
  if (p.www) L.push(`1 WWW ${p.www}`);
  if (p.uid) L.push(`1 _UID ${p.uid}`);
  for (const m of p.media || []) L.push('1 OBJE', `2 FILE ${m.file}`, `3 FORM ${m.form}`, `2 TITL ${m.title}`);
  if (p.famc) L.push(`1 FAMC @${p.famc.id}@`);
  for (const f of p.fams) L.push(`1 FAMS @${f.id}@`);
}
for (const f of families) {
  L.push(`0 @${f.id}@ FAM`, `1 HUSB @${f.husb.id}@`, `1 WIFE @${f.wife.id}@`);
  ev('MARR', f.marr);
  for (const c of f.children) L.push(`1 CHIL @${c.id}@`);
}
L.push('0 TRLR', '');
out('family.ged', L.join('\n'));

// ---------- photo files: drawn, sepia for the old ones ----------
async function drawPhoto(ph) {
  const n = ph.tagged.length;
  const year = Number((ph.date.match(/\d{4}/) || ['1950'])[0]);
  const old = year < 1940;
  const bg = old ? '#c9b18a' : '#8fb3c9';
  const figures = ph.tagged.map((p, i) => {
    const x = 60 + (i + 0.5) * (520 / n);
    const h = p.born > year - 14 ? 120 : 190;
    return `<g fill="${old ? '#5a4630' : '#2f4858'}"><circle cx="${x}" cy="${380 - h}" r="${h / 7}"/><rect x="${x - h / 7}" y="${380 - h + h / 7}" width="${(2 * h) / 7}" height="${h - h / 7}" rx="12"/></g>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${bg}"/>
    <rect x="16" y="16" width="608" height="448" fill="none" stroke="#fff8" stroke-width="6"/>${figures}
    <text x="320" y="440" font-family="Georgia, serif" font-size="20" text-anchor="middle" fill="#fff">${ph.caption.replace(/&/g, '&amp;')}, ${ph.date}</text></svg>`;
  out(path.join('media', ph.file), await sharp(Buffer.from(svg)).jpeg({ quality: 70 }).toBuffer());
}
for (const ph of photos) await drawPhoto(ph);

// ---------- the film (needs ffmpeg; kept as is when it is missing) ----------
const filmFile = path.join(HERE, 'media', film.file);
try {
  fs.mkdirSync(path.dirname(filmFile), { recursive: true });
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=12', '-t', '6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '32', '-movflags', '+faststart', filmFile]);
} catch (e) { if (!fs.existsSync(filmFile)) console.warn(`no ffmpeg: the film was not made (${e.message})`); }

// ---------- enrichment: dates, captions, albums and tags for the GEDCOM's photos ----------
out('enrichment/photo-details.json', JSON.stringify({
  format: 'familykeeper-enrichment', version: 1, system: 'family-album', label: 'the family album',
  people: { [thomas.id]: { about: 'Thomas Hartwell was a carpenter who built most of the houses on his street.' } },
  media: photos.map((ph) => ({ match: ph.file, caption: ph.caption, date: ph.date, album: ph.album, tagged: ph.tagged.map((p) => p.id), uploadedBy: 'Ruth (demo)' })),
}, null, 2) + '\n');

// ---------- an external tree: cousins' site, two matches, three new people, one album ----------
const cousin = g2.lindqvist.find((p) => p !== sigrid) || g2.lindqvist[0];
out('external/cousins-site.json', JSON.stringify({
  format: 'familykeeper-external-tree', version: 1, system: 'cousins-site', label: 'the Lindqvist cousins\' site',
  url: 'https://example.org/lindqvist-cousins/', attribution: 'The Lindqvist cousins (demo)',
  people: [
    { id: 'C1', sameAs: g1[2].husb.id, url: 'https://example.org/lindqvist-cousins/lars' },
    { id: 'C2', sameAs: cousin.id, url: 'https://example.org/lindqvist-cousins/p2' },
    { id: 'C3', name: 'Ebba Holm', sex: 'F', birth: { date: '1874', place: 'Gävle, Sweden' }, death: { date: '1950', place: 'Gävle, Sweden' } },
    { id: 'C4', name: 'Nils Lindqvist', sex: 'M', birth: { date: '1899', place: 'Gävle, Sweden' }, death: { date: '1971' }, notes: ['Ran the family shop.'] },
    { id: 'C5', name: 'Greta Lindqvist', sex: 'F', birth: { date: '1902', place: 'Gävle, Sweden' }, death: { date: '1988' } },
  ],
  families: [{ id: 'CF1', husband: 'C2', wife: 'C3', children: ['C4', 'C5'], marriage: { date: '1898', place: 'Gävle, Sweden' } }],
  albums: [{ id: 'shop', title: 'The shop in Gävle' }],
  media: [
    { id: 'CM1', file: 'media/external/cousins/shop-1910.jpg', caption: 'The shop, about 1910', date: 'ca. 1910', album: 'shop', tagged: ['C2', 'C3', 'C4'] },
  ],
}, null, 2) + '\n');
await drawPhoto({ file: 'external/cousins/shop-1910.jpg', tagged: [cousin, { born: 1874 }, { born: 1899 }], caption: 'The shop', date: 'ca. 1910' });

// ---------- a correction, an addition, a research group ----------
const wrong = ohioKids[2];
out('corrections.json', JSON.stringify({ corrections: [{
  id: 'demo-birth-year', title: `${wrong.given}'s birth year`, ops: [{ op: 'date', person: wrong.id, event: 'birth', date: { raw: String(wrong.born + 1), year: wrong.born + 1, iso: String(wrong.born + 1) } }],
  note: 'The baptism record gives the following year (demo).',
}] }, null, 2) + '\n');
out('additions.json', JSON.stringify({ people: [{
  id: 'R-demo-1', name: { given: 'Rose', surname: 'Hartwell' }, sex: 'F', birth: { date: '1870', place: LINES.hartwell.place[0] },
  death: { date: '1871', place: LINES.hartwell.place[0] }, note: 'A daughter who died as a baby; only in the parish records (demo).',
  findings: ['demo-hartwell-2'],
}], families: [{ id: g1[0].id, children: ['R-demo-1'] }] }, null, 2) + '\n');
out('research/demo-hartwell.json', JSON.stringify({
  group: 'demo-hartwell', researchedAt: '2026-12-19', summary: 'Records about the first Hartwells (all invented for the demo).',
  people: { [thomas.id]: { narrative: 'Thomas appears in every census from 1851 to 1901, always as a carpenter.', findings: [
    { id: 'demo-hartwell-1', title: 'Census 1881: carpenter in Bristol', kind: 'fact', confidence: 'confirmed', date: { raw: '1881', iso: '1881' },
      sources: [{ title: 'Census of England and Wales, 1881 (demo)', url: 'https://example.org/census/1881/bristol/2461/12' }],
      facts: [{ type: 'occupation', person: thomas.id, name: 'Thomas Hartwell', title: 'carpenter', place: 'Bristol', date: '1881' }] },
    { id: 'demo-hartwell-2', title: 'Baptism of Rose Hartwell, 1870', kind: 'event', confidence: 'probable', date: { raw: '1870', iso: '1870' },
      sources: [{ title: 'Parish register (demo)', citation: 'Baptisms 1870, no. 112' }] },
  ] } },
}, null, 2) + '\n');
out('research/demo-hartwell.md', '# demo-hartwell\n\nRecords about the first Hartwells, invented for the demo.\n');

out('demo.json', JSON.stringify({ root: root.id, title: 'The Hartwell family (demo)', people: people.length, families: families.length }, null, 2) + '\n');
console.log(`demo family: ${people.length} people, ${families.length} families; root ${root.id} (${root.given} ${root.surname})`);
