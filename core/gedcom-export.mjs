// The tree as GEDCOM 5.5.1 (UTF-8), to take it to another program: people with their names, sex,
// events (dates as GEDCOM writes them, places, addresses), notes and photos (as file references),
// and families with their parents, children and events. Research findings are not exported; they
// are the site's own and stay in the database.
//
// treeToGedcom(tree, { title, now }) -> string

const TAG = {
  birth: 'BIRT', death: 'DEAT', burial: 'BURI', cremation: 'CREM', baptism: 'BAPM', christening: 'CHR',
  confirmation: 'CONF', occupation: 'OCCU', residence: 'RESI', education: 'EDUC', naturalization: 'NATU',
  emigration: 'EMIG', immigration: 'IMMI', census: 'CENS', graduation: 'GRAD', retirement: 'RETI', will: 'WILL',
  probate: 'PROB', religion: 'RELI', title: 'TITL', marriage: 'MARR', divorce: 'DIV', engagement: 'ENGA',
};
// attributes that carry their value on the tag line (1 OCCU Farmer)
const VALUE_TAGS = new Set(['OCCU', 'EDUC', 'RELI', 'TITL', 'RESI']);
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const QUAL = { about: 'ABT', before: 'BEF', after: 'AFT', estimated: 'EST', calculated: 'CAL' };

const clean = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/@/g, '@@').trim();

/** A tree date as GEDCOM writes it: the raw text when it is already GEDCOM, else built from its parts. */
function gedcomDate(d) {
  if (!d) return null;
  const raw = String(d.raw || '').trim();
  if (raw && /^((ABT|BEF|AFT|EST|CAL|BET|FROM|TO|INT)\b.*|(\d{1,2} )?([A-Z]{3} )?\d{3,4})$/.test(raw)) return raw;
  if (!Number.isInteger(d.year)) return raw || null;
  if (d.qualifier === 'between' && d.to) return `BET ${d.year} AND ${d.to}`;
  const base = [d.day, d.month ? MON[d.month - 1] : null, d.year].filter((x) => x != null).join(' ');
  return d.qualifier && QUAL[d.qualifier] ? `${QUAL[d.qualifier]} ${base}` : base;
}

/** Text as one tag line plus CONT (new line) and CONC (continued) lines, under 255 characters each. */
function textLines(level, tag, text) {
  const out = [];
  clean(text).split('\n').forEach((line, i) => {
    const parts = line.match(/.{1,200}/gsu) || [''];
    parts.forEach((part, j) => out.push(i === 0 && j === 0 ? `${level} ${tag}${part ? ` ${part}` : ''}` : `${level + 1} ${j === 0 ? 'CONT' : 'CONC'}${part ? ` ${part}` : ''}`));
  });
  return out;
}

export function treeToGedcom(tree, { title = null, now = new Date() } = {}) {
  const xref = new Map();
  const used = new Set();
  const ref = (id, prefix) => {
    if (xref.has(id)) return xref.get(id);
    let base = String(id).replace(/[^A-Za-z0-9_]/g, '_') || prefix;
    if (!/^[A-Za-z]/.test(base)) base = `${prefix}${base}`;
    let x = base, n = 1;
    while (used.has(x)) x = `${base}_${++n}`;
    used.add(x);
    const r = `@${x}@`;
    xref.set(id, r);
    return r;
  };
  for (const id of Object.keys(tree.people)) ref(id, 'I');
  for (const id of Object.keys(tree.families)) ref(id, 'F');

  const L = [];
  const date = `${now.getUTCDate()} ${MON[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
  L.push('0 HEAD', '1 SOUR FAMILYKEEPER', '2 NAME familykeeper', '1 DEST ANY', `1 DATE ${date}`, '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8');
  if (title) L.push(...textLines(1, 'NOTE', `Exported from familykeeper: ${title}`));

  const event = (e) => {
    const tag = TAG[e.type] || 'EVEN';
    const value = VALUE_TAGS.has(tag) && e.value ? ` ${clean(e.value).replace(/\n/g, ' ')}` : '';
    const sub = [];
    if (tag === 'EVEN') sub.push(`2 TYPE ${clean(e.type)}`);
    const d = gedcomDate(e.date);
    if (d) sub.push(`2 DATE ${clean(d)}`);
    const place = e.placeLabel || e.place;
    if (place) sub.push(`2 PLAC ${clean(place).replace(/\n/g, ', ')}`);
    if (e.address) sub.push(...textLines(2, 'ADDR', e.address));
    if (!VALUE_TAGS.has(tag) && e.value) sub.push(...textLines(2, 'NOTE', e.value));
    if (e.note) sub.push(...textLines(2, 'NOTE', e.note));
    for (const s of e.sources || []) sub.push(...source(2, s));
    for (const u of e.sourceUrls || []) sub.push(`2 SOUR`, ...textLines(3, 'PAGE', u));
    // an event with nothing to say still says that it happened
    return [`1 ${tag}${value || (!sub.length || (tag === 'EVEN' && sub.length === 1) ? ' Y' : '')}`, ...sub];
  };
  // a source written into the record (GEDCOM's "SOUR <text>" form): its title, page and address
  const source = (lvl, s) => {
    const t = s?.title || s?.url || 'Source';
    const out = [...textLines(lvl, 'SOUR', String(t).replace(/\n/g, ' '))];
    if (s?.page) out.push(...textLines(lvl + 1, 'PAGE', s.page));
    if (s?.url && s.url !== t) out.push(...textLines(lvl + 1, 'NOTE', s.url));
    const text = Array.isArray(s?.text) ? s.text : [];
    if (text.length) out.push(`${lvl + 1} DATA`, ...text.flatMap((x) => textLines(lvl + 2, 'TEXT', x)));
    return out;
  };
  const media = (m) => {
    const file = m.url || m.local;
    if (!file) return [];
    const form = (String(file).match(/\.([a-z0-9]{2,5})(?:\?|$)/i)?.[1] || m.format || 'jpg').toLowerCase();
    const out = ['1 OBJE', `2 FILE ${clean(file)}`, `3 FORM ${form}`];
    const t = m.caption || m.title;
    if (t) out.push(...textLines(3, 'TITL', String(t).replace(/\n/g, ' ')));
    return out;
  };

  for (const p of Object.values(tree.people)) {
    L.push(`0 ${ref(p.id, 'I')} INDI`);
    const n = p.name || {};
    const given = n.given || (!n.surname ? n.full : '') || '';
    // a slash marks the surname in GEDCOM: inside a name it becomes a space (GIVN and SURN keep it)
    const part = (s) => clean(s).replace(/\//g, ' ').replace(/ +/g, ' ').trim();
    L.push(`1 NAME ${part(given)}${n.surname ? ` /${part(n.surname)}/` : given ? '' : ' //'}`.replace(/ +$/, ''));
    if (n.given) L.push(`2 GIVN ${clean(n.given)}`);
    if (n.surname) L.push(`2 SURN ${clean(n.surname)}`);
    if (n.nickname) L.push(`2 NICK ${clean(n.nickname)}`);
    if (n.marriedSurname) L.push(`2 _MARNM ${clean(n.marriedSurname)}`);
    for (const o of p.otherNames || []) {
      if (!o?.full && !o?.given && !o?.surname) continue;
      L.push(`1 NAME ${part(o.given || (!o.surname ? o.full : '') || '')}${o.surname ? ` /${part(o.surname)}/` : ''}`.replace(/ +$/, ''), '2 TYPE aka');
      if (o.note) L.push(...textLines(2, 'NOTE', o.note));
    }
    L.push(`1 SEX ${['M', 'F'].includes(p.sex) ? p.sex : 'U'}`);
    const events = p.events || [];
    for (const e of events) if (e?.type) L.push(...event(e));
    if (p.isDeceased && !events.some((e) => e?.type === 'death')) L.push('1 DEAT Y');
    const about = Array.isArray(p.about) ? p.about.join('\n\n') : p.about;
    if (about) L.push(...textLines(1, 'NOTE', about));
    if (p.story) L.push(...textLines(1, 'NOTE', p.story.replace(/\s*\[(?=[a-z0-9-]*[a-z])[a-z0-9][a-z0-9-]*-f?\d+\]/gi, '')));   // without the finding ids, which mean nothing elsewhere
    for (const note of p.notes || []) { const t = typeof note === 'string' ? note : note?.text; if (t) L.push(...textLines(1, 'NOTE', t)); }
    for (const s of p.sources || []) L.push(...source(1, s));
    for (const m of p.media || []) L.push(...media(m));
    // how the person is a child of each family: PEDI for adopted and foster (GEDCOM 5.5.1 has no step;
    // that is written on the family's CHIL as _FREL/_MREL, as several programs do), birth when there are several
    for (const fid of p.childOf || []) {
      if (!tree.families[fid]) continue;
      L.push(`1 FAMC ${ref(fid, 'F')}`);
      const kind = p.parentKinds?.[fid] || 'birth';
      if (kind === 'adopted' || kind === 'foster' || (kind === 'birth' && p.childOf.length > 1)) L.push(`2 PEDI ${kind}`);
    }
    for (const fid of p.spouseIn || []) if (tree.families[fid]) L.push(`1 FAMS ${ref(fid, 'F')}`);
  }

  for (const f of Object.values(tree.families)) {
    L.push(`0 ${ref(f.id, 'F')} FAM`);
    if (f.husband && tree.people[f.husband]) L.push(`1 HUSB ${ref(f.husband, 'I')}`);
    if (f.wife && tree.people[f.wife]) L.push(`1 WIFE ${ref(f.wife, 'I')}`);
    for (const c of f.children || []) {
      if (!tree.people[c]) continue;
      L.push(`1 CHIL ${ref(c, 'I')}`);
      const kind = tree.people[c].parentKinds?.[f.id];
      if (kind && kind !== 'birth') { const w = { adopted: 'Adopted', step: 'Step', foster: 'Foster' }[kind]; L.push(`2 _FREL ${w}`, `2 _MREL ${w}`); }
    }
    for (const e of f.events || []) if (e?.type) L.push(...event(e));
    for (const m of f.media || []) L.push(...media(m));
  }
  L.push('0 TRLR');
  return `${L.join('\n')}\n`;
}
