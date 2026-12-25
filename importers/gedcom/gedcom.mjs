// Convert a GEDCOM file (5.5, 5.5.1 or 7.0) into the tree document the site reads.
//
// gedcomToTree(textOrBytes, { source, now }) -> { meta, people, families }
//
// Bytes are decoded by the CHAR header (UTF-8, UNICODE/UTF-16, ANSEL, ANSI/Windows-1252, IBM PC);
// a string is taken as already decoded. Ids are the GEDCOM xrefs ("I1", "F1"), unless a dialect
// knows better.
//
// Dialects: exports from one site have their own habits. A dialect is picked from HEAD.SOUR and
// may fix the text, choose ids, add links to the site's own pages, and read the site's own tags.
// The one built in for a site that needs more than the generic rules is Geni's (ids are Geni profile
// ids, photo ids from the file URLs, {geni:...} notes). Others (MyHeritage, Ancestry, Gramps,
// FamilySearch) work through the generic rules: _UID / REFN / RFN / _FSFTID become extIds,
// WWW / _URL / _LINK become links.

// ---------- character sets ----------
const ANSEL_SPECIAL = {
  0xA1: 'Ł', 0xA2: 'Ø', 0xA3: 'Đ', 0xA4: 'Þ', 0xA5: 'Æ', 0xA6: 'Œ', 0xA7: 'ʹ', 0xA8: '·', 0xA9: '♭', 0xAA: '®',
  0xAB: '±', 0xAC: 'Ơ', 0xAD: 'Ư', 0xAE: 'ʼ', 0xB0: 'ʻ', 0xB1: 'ł', 0xB2: 'ø', 0xB3: 'đ', 0xB4: 'þ', 0xB5: 'æ',
  0xB6: 'œ', 0xB7: 'ʺ', 0xB8: 'ı', 0xB9: '£', 0xBA: 'ð', 0xBC: 'ơ', 0xBD: 'ư', 0xC0: '°', 0xC1: 'ℓ', 0xC2: '℗',
  0xC3: '©', 0xC4: '♯', 0xC5: '¿', 0xC6: '¡', 0xC7: 'ß', 0xC8: '€', 0xCF: 'ß',
};
// ANSEL combining marks come before the letter they sit on
const ANSEL_COMBINING = {
  0xE0: '̉', 0xE1: '̀', 0xE2: '́', 0xE3: '̂', 0xE4: '̃', 0xE5: '̄', 0xE6: '̆',
  0xE7: '̇', 0xE8: '̈', 0xE9: '̌', 0xEA: '̊', 0xEB: '︠', 0xEC: '︡', 0xED: '̕',
  0xEE: '̋', 0xEF: '̐', 0xF0: '̧', 0xF1: '̨', 0xF2: '̣', 0xF3: '̤', 0xF4: '̥',
  0xF5: '̳', 0xF6: '̲', 0xF7: '̦', 0xF8: '̜', 0xF9: '̮', 0xFA: '︢', 0xFB: '︣',
  0xFE: '̓',
};
function decodeAnsel(buf) {
  let out = '', marks = '';
  for (const b of buf) {
    if (b < 0x80) { out += String.fromCharCode(b) + marks; marks = ''; }
    else if (ANSEL_COMBINING[b]) marks += ANSEL_COMBINING[b];
    else { out += (ANSEL_SPECIAL[b] || '�') + marks; marks = ''; }
  }
  return (out + marks).normalize('NFC');
}
// IBM PC (code page 437), the "IBMPC" character set of old DOS programs
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
const decodeCp437 = (buf) => Array.from(buf, (b) => (b < 0x80 ? String.fromCharCode(b) : CP437[b - 0x80])).join('');

/** The character set named in the header ("UTF-8", "ANSEL", …), read without decoding the file. */
function charsetOf(buf) {
  const head = Buffer.from(buf.subarray(0, 4096)).toString('latin1');
  return (head.match(/\n\s*1\s+CHAR\s+([^\r\n]+)/) || [])[1]?.trim().toUpperCase() || null;
}

/** GEDCOM bytes to text, by byte-order mark first, then the CHAR header (default UTF-8). */
export function decodeGedcom(input) {
  if (typeof input === 'string') return input.replace(/^﻿/, '');
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.subarray(3).toString('utf8');
  if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xFE && buf[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  if (buf[0] === 0x30 && buf[1] === 0x00) return new TextDecoder('utf-16le').decode(buf);  // "0" in UTF-16LE, no BOM
  if (buf[0] === 0x00 && buf[1] === 0x30) return new TextDecoder('utf-16be').decode(buf);
  const cs = charsetOf(buf) || 'UTF-8';
  if (cs === 'ANSEL') return decodeAnsel(buf);
  if (/^(IBMPC|IBM ?PC|IBM DOS|MSDOS|CP437|IBM-?437)$/.test(cs)) return decodeCp437(buf);
  if (/^(ANSI|WINDOWS-1252|CP1252|ISO-8859-1|LATIN1|IBM WINDOWS)$/.test(cs)) return new TextDecoder('windows-1252').decode(buf);
  return buf.toString('utf8');   // UTF-8, ASCII and anything unknown
}

// ---------- generic GEDCOM line parser -> tree of nodes ----------
function parseGedcom(text) {
  text = text.replace(/^﻿/, '');
  const roots = [];
  const stack = [];
  for (const raw of text.split(/\r?\n|\r/)) {
    if (!raw.trim()) continue;
    const m = raw.match(/^\s*(\d+)\s+(@[^@]+@\s+)?(\S+)(?:\s(.*))?$/);
    if (!m) continue;
    const level = Number(m[1]);
    const node = { tag: m[3], xref: m[2] ? m[2].trim().slice(1, -1) : null, value: m[4] ?? '', children: [] };
    // CONT / CONC fold into the parent's value
    if ((node.tag === 'CONT' || node.tag === 'CONC') && stack[level - 1]) {
      const parent = stack[level - 1];
      parent.value += (node.tag === 'CONT' ? '\n' : '') + node.value;
      continue;
    }
    stack.length = level;
    if (level === 0) roots.push(node);
    else if (stack[level - 1]) stack[level - 1].children.push(node);
    stack[level] = node;
  }
  return roots;
}

const kids = (n, tag) => (n ? n.children.filter((c) => c.tag === tag) : []);
const kid = (n, tag) => n?.children.find((c) => c.tag === tag);

/** A GEDCOM pedigree word (PEDI, _FREL, _MREL) as a kind of parents: birth, adopted, step, foster; null when unknown. */
export function parentKindOf(v) {
  const w = String(v || '').trim().toLowerCase();
  if (!w) return null;
  if (/^(birth|natural|biological|bio)$/.test(w)) return 'birth';
  if (/^adopt/.test(w)) return 'adopted';
  if (/^step/.test(w)) return 'step';
  if (/^foster|^guardian/.test(w)) return 'foster';
  return null;
}
/** { parentKinds } for a person's FAMC links ([family id, PEDI value]), with only the ones not by birth; {} when none. */
function pediKinds(list) {
  const out = {};
  for (const [fid, pedi] of list) { const k = parentKindOf(pedi); if (k && k !== 'birth') out[fid] = k; }
  return Object.keys(out).length ? { parentKinds: out } : {};
}
const val = (n, tag) => { const c = n && kid(n, tag); const v = c?.value?.trim(); return v || null; };
const clean = (s) => (s == null ? null : String(s).replace(/\s+/g, ' ').trim() || null);
const ptr = (v) => (/^@[^@]+@$/.test(String(v || '').trim()) ? String(v).trim().slice(1, -1) : null);

// ---------- dates ----------
const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const QUALIFIERS = { ABT: 'about', ABOUT: 'about', BEF: 'before', AFT: 'after', EST: 'estimated', CAL: 'calculated' };
function simpleDate(s) {
  // "1850", "MAR 1850", "3 MAR 1850", "ABT 1850", "1700/01" (dual year: the later one)
  const m = s.toUpperCase().match(/^(ABT|ABOUT|BEF|AFT|EST|CAL)?\.?\s*(?:(\d{1,2})\s+)?(?:([A-Z]{3})\s+)?(\d{3,4})(?:\/(\d{1,2}))?$/);
  if (!m) return null;
  const [, qual, d, mon, y, dual] = m;
  const out = { year: Number(y) };
  if (dual) out.year = Number(String(y).slice(0, String(y).length - dual.length) + dual);
  if (mon && MONTHS[mon]) out.month = MONTHS[mon];
  // a day the month does not have (31 February) is a slip: the month stands
  if (d && !(out.month && Number(d) > new Date(Date.UTC(2000, out.month, 0)).getUTCDate())) out.day = Number(d);
  if (qual) out.qualifier = QUALIFIERS[qual];
  return out;
}
/** Dates as some programs write them outside the standard: 1900-05-03, 3.5.1900, 25/3/1900, "ca. 1850". */
function looseDate(s) {
  const about = /^(?:ca?|circa)\.?\s+(\d{3,4})$/i.exec(s);
  if (about) return { year: Number(about[1]), qualifier: 'about' };
  let y, mo, d, m;
  if ((m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s))) [y, mo, d] = [m[1], m[2], m[3]].map((x) => Number(x || 0));
  else if ((m = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(s))) {
    [d, mo, y] = [m[1], m[3], m[4]].map(Number);
    if (m[2] === '/') {
      if (mo > 12 && d <= 12) [d, mo] = [mo, d];
      else if (d <= 12 && d !== mo) return { year: y };   // 5/3/1900: which is the month is not said
    }
  } else return null;
  if (mo < 1 || mo > 12 || d > new Date(Date.UTC(2000, mo, 0)).getUTCDate()) return null;
  return { year: y, month: mo, ...(d ? { day: d } : {}) };
}
const isoOf = (d) => [String(d.year).padStart(4, '0'), d.month && String(d.month).padStart(2, '0'), d.day && String(d.day).padStart(2, '0')].filter(Boolean).join('-');
export function parseDate(s) {
  if (!s) return null;
  const raw = s.trim(), said = raw.replace(/^@#D(?:JULIAN|GREGORIAN)@\s*/i, '');
  const one = simpleDate(said) || looseDate(said);
  if (one) return { raw, ...one, iso: isoOf(one) };
  // ranges: BET x AND y, FROM x TO y, FROM x, TO y; INT x (text)
  const years = /^(\d{4})\s*[-–]\s*(\d{4})$/.exec(said);
  if (years && +years[2] > +years[1]) return { raw, year: +years[1], iso: years[1], qualifier: 'between', to: +years[2] };
  const r = said.toUpperCase().match(/^(?:BET\s+(.+?)\s+AND\s+(.+)|FROM\s+(.+?)(?:\s+TO\s+(.+))?|TO\s+(.+)|INT\s+(.+?)(?:\s*\(.*\))?)$/);
  if (r) {
    const [, b1, b2, f1, f2, t1, i1] = r;
    const a = simpleDate(b1 || f1 || t1 || i1 || '');
    const z = simpleDate(b2 || f2 || '');
    if (a) {
      const out = { raw, ...a, iso: isoOf(a) };
      if (t1) out.qualifier = 'before';
      else if (b1 || f2) { out.qualifier = 'between'; if (z) out.to = z.year; }
      else if (f1) out.qualifier = 'after';
      return out;
    }
  }
  return { raw };
}

// ---------- places / addresses ----------
function parseAddress(n) {
  const a = n && kid(n, 'ADDR');
  if (!a) return null;
  const out = {
    line: clean(a.value) || null,
    street: clean(val(a, 'ADR1')),
    city: clean(val(a, 'CITY')),
    region: clean(val(a, 'STAE')),
    postcode: clean(val(a, 'POST')),
    country: clean(val(a, 'CTRY')),
  };
  return Object.values(out).some(Boolean) ? Object.fromEntries(Object.entries(out).filter(([, v]) => v)) : null;
}

function placeLabel(place, addr) {
  const parts = [place, addr?.city, addr?.region, addr?.country].filter(Boolean);
  // drop duplicates (case-insensitive), keep order
  const seen = new Set();
  return parts.filter((p) => { const k = p.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).join(', ') || null;
}

// ---------- events ----------
const EVENT_TAGS = {
  BIRT: 'birth', DEAT: 'death', BURI: 'burial', CREM: 'cremation', BAPM: 'baptism', CHR: 'christening',
  CONF: 'confirmation', GRAD: 'education', OCCU: 'occupation', RESI: 'residence', EDUC: 'education',
  EMIG: 'emigration', IMMI: 'immigration', NATU: 'naturalization', RELI: 'religion', MILI: 'military',
  MARR: 'marriage', DIV: 'divorce', ENGA: 'engagement', EVEN: 'event',
  // more GEDCOM events and attributes, kept under readable names
  ADOP: 'adoption', BARM: 'bar mitzvah', BASM: 'bat mitzvah', BLES: 'blessing', CENS: 'census', FCOM: 'first communion',
  ORDN: 'ordination', PROB: 'probate', WILL: 'will', RETI: 'retirement', TITL: 'title', NATI: 'nationality',
  FACT: 'event', CAST: 'caste', DSCR: 'description', PROP: 'property', MARB: 'marriage banns', MARC: 'marriage contract',
  MARL: 'marriage licence', MARS: 'marriage settlement', ANUL: 'annulment', DIVF: 'divorce filed',
};
const FAMILY_EVENTS = ['MARR', 'DIV', 'ENGA', 'MARB', 'MARC', 'MARL', 'MARS', 'ANUL', 'DIVF'];
/** ctx: { notesById, source(node) }, for its notes and sources. */
function parseEvent(n, ctx) {
  const date = parseDate(val(n, 'DATE'));
  const place = clean(val(n, 'PLAC'));
  const address = parseAddress(n);
  const ev = { type: EVENT_TAGS[n.tag] || n.tag.toLowerCase() };
  const v = clean(n.value);
  if (v && v !== 'Y') ev.value = v;
  if (date) ev.date = date;
  if (place) ev.place = place;
  if (address) ev.address = address;
  const label = placeLabel(place, address);
  if (label) ev.placeLabel = label;
  const t = clean(val(n, 'TYPE')); if (t) ev.subtype = t;
  if (n.value === 'Y' && !date && !place) ev.happened = true;
  const note = [val(n, 'CAUS'), ...[...kids(n, 'NOTE'), ...kids(n, 'SNOTE')].map((x) => noteText(x, ctx.notesById))].map((x) => String(x || '').trim()).filter(Boolean).join('\n\n');
  if (note) ev.note = note;
  const sources = kids(n, 'SOUR').map(ctx.source).filter(Boolean);
  if (sources.length) ev.sources = sources;
  return ev;
}

// ---------- media ----------
const IMAGE = /^(jpe?g|png|gif|webp|bmp|tiff?|heic|image\/.*)$/i;
const VIDEO = /^(mp4|m4v|mov|webm|ogv|avi|mkv|video\/.*)$/i;
const AUDIO = /^(mp3|m4a|wav|ogg|audio\/.*)$/i;
const extOf = (file) => (String(file || '').split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1] || null;
function mediaKind(format, file) {
  const f = format || extOf(file) || '';
  return IMAGE.test(f) ? 'photo' : VIDEO.test(f) ? 'video' : AUDIO.test(f) ? 'audio' : 'file';
}
function parseMedia(n, objects, dialect) {
  return kids(n, 'OBJE').map((ref) => {
    const o = objects[ptr(ref.value)] || ref;            // "1 OBJE @O1@" points to a top-level record
    const file = kid(o, 'FILE');
    const url = clean(file?.value) || null;
    const format = val(o, 'FORM') || val(file, 'FORM') || null;
    const m = { url, format, title: clean(val(o, 'TITL') || val(file, 'TITL')) };
    if (val(o, '_PRIM') === 'Y' || val(ref, '_PRIM') === 'Y') m.primary = true;
    m.kind = mediaKind(format, url);
    dialect.media?.(m, o);
    return Object.fromEntries(Object.entries(m).filter(([, v]) => v != null));
  });
}

// ---------- notes ----------
function noteText(nn, notes) {
  const p = ptr(nn.value);
  return (p ? notes[p]?.value : nn.value) || '';
}
function parseNotes(n, notesById, dialect) {
  const about = [];
  const attributes = {};
  const notes = [];
  for (const nn of [...kids(n, 'NOTE'), ...kids(n, 'SNOTE')]) {
    const text = noteText(nn, notesById);
    if (dialect.note?.(text, { about, attributes })) continue;
    if (text.trim()) notes.push(text.trim());
  }
  dialect.finishNotes?.(attributes);
  return { about: about.join('\n\n') || null, attributes, notes };
}

// ---------- dialects ----------
/** Links and outside ids the generic rules read from any export. */
function genericIds(r) {
  const extIds = {};
  const links = [];
  const uid = val(r, '_UID') || val(r, 'UID'); if (uid) extIds.uid = uid;
  const refn = val(r, 'REFN'); if (refn) extIds.refn = refn;
  const rfn = val(r, 'RFN'); if (rfn) extIds.rfn = rfn;
  const fs = val(r, '_FSFTID') || (val(r, 'EXID') && /familysearch/i.test(val(kid(r, 'EXID'), 'TYPE') || '') ? val(r, 'EXID') : null);
  if (fs) { extIds.familysearch = fs; links.push({ system: 'familysearch', label: 'FamilySearch', url: `https://www.familysearch.org/tree/person/details/${fs}` }); }
  for (const tag of ['WWW', '_URL', '_LINK', 'URL']) {
    for (const w of kids(r, tag)) {
      const url = clean(w.value);
      if (url && /^https?:\/\//i.test(url) && !links.some((l) => l.url === url)) links.push({ system: 'web', label: hostLabel(url), url });
    }
  }
  return { extIds, links };
}
const hostLabel = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'link'; } };

const DIALECTS = [
  {
    name: 'geni',
    label: 'Geni',
    match: (sour) => /^geni(\.com)?$/i.test(sour || ''),
    // Geni's export has "¥" wherever an old record had "Ø" (in Nordic names and places), an encoding
    // slip in the Geni data. "¥" never occurs in a real name or place, so restore "Ø".
    fixText: (t) => t.replace(/¥/g, 'Ø'),
    personId: (r) => { const rfn = val(r, 'RFN'); return rfn?.startsWith('geni:') ? rfn.slice(5) : r.xref.replace(/^I/, ''); },
    person: (p, r, id) => {
      const url = `https://www.geni.com/people/x/${id}`;
      return { id, geniUrl: url, ...p, links: [{ system: 'geni', label: 'Geni', url }] };
    },
    media(m) {
      // Geni uses a placeholder icon for documents/links without a downloadable file
      m.kind = /\/images\/documents\/doc\.png/.test(m.url || '') ? 'document-ref' : (/^(jpe?g|png|gif|webp|bmp|tiff?)$/i.test(m.format || '') ? 'photo' : 'file');
      if (m.kind === 'photo' && m.url) {
        try { m.geniMediaId = (new URL(m.url).pathname.match(/\/([0-9a-f]{16})\//) || [])[1] || null; } catch { m.geniMediaId = null; }
      }
    },
    note(text, { about, attributes }) {
      const m = text.match(/^\{geni:([a-z0-9_]+)\}\s*([\s\S]*)$/i);
      if (!m) return false;
      if (m[1] === 'about_me') about.push(m[2].trim());
      else attributes[m[1]] = m[2].trim();
      return true;
    },
    finishNotes(attributes) {
      if (attributes.height_1 || attributes.height_2) {
        attributes.height = [attributes.height_1, attributes.height_2].filter(Boolean).join(' ');
        delete attributes.height_1; delete attributes.height_2;
      }
    },
    // the submitter is the person who exported, and has the same id as their profile
    root: (head) => { const s = val(head, 'SUBM'); return s ? s.replace(/@/g, '').replace(/^S/, '') : null; },
    genericIds: false,
    // some old Geni records were typed through a Nordic DOS code page: the site repairs "¢" too (site/js/util.js)
    textFixes: ['dos-nordic'],
  },
];
const GENERIC = { name: 'generic', label: null, personId: (r) => r.xref, genericIds: true };

/** The dialect of an export, from HEAD.SOUR (or one named in options). */
function dialectOf(head, name) {
  if (name) return DIALECTS.find((d) => d.name === name) || GENERIC;
  const sour = val(head, 'SOUR');
  return DIALECTS.find((d) => d.match(sour)) || GENERIC;
}

// ---------- main ----------
// what is read from a record, and from an event in it; anything else is counted, so an import can say what it left out
const words = (s) => new Set(s.split(' '));
const READ = {
  INDI: words('NAME SEX NOTE SNOTE SOUR OBJE FAMC FAMS CHAN CREA _CREA RIN RFN REFN _UID UID _FSFTID EXID WWW _URL _LINK URL EMAIL PHON ADDR RESN'),
  FAM: words('HUSB WIFE CHIL NOTE SNOTE SOUR OBJE CHAN CREA _CREA RIN RFN REFN _UID UID RESN'),
  event: words('DATE PLAC ADDR TYPE NOTE SNOTE SOUR CAUS EMAIL PHON WWW RESN _UID UID CHAN'),
};

/** Counts of what goes wrong or is left out, told once each with a few examples. */
function notices() {
  const all = new Map();
  return {
    add(kind, who) { const x = all.get(kind) || all.set(kind, { n: 0, who: new Set() }).get(kind); x.n++; if (who && x.who.size < 5) x.who.add(who); },
    list: () => [...all].map(([kind, x]) => `${kind.replace('{n}', x.n)}${x.who.size ? `: ${[...x.who].join(', ')}${x.n > x.who.size ? ' …' : ''}` : ''}`),
  };
}

/**
 * Put the links between people and families in order (in place): each written on both sides, once, and none to somebody
 * who is not in the file. Programs differ in how careful they are with that, and the database keeps only whole links.
 */
function mendLinks(people, families, partners, told) {
  const called = (id) => people[id]?.name?.full || id;
  for (const p of Object.values(people)) for (const k of ['childOf', 'spouseIn']) {
    const list = [...new Set(p[k])];
    if (list.length < p[k].length) told.add('{n} people name the same family twice; once is kept', called(p.id));
    p[k] = list.filter((fid) => families[fid] || told.add('{n} links to a family that is not in the file are left out', called(p.id)));
  }
  for (const f of Object.values(families)) {
    // two husbands or two wives: the second takes the other place when it is free
    const [first, second, ...more] = [...new Set([f.husband, f.wife, ...partners[f.id]].filter((id) => id && people[id]))];
    if (!f.husband || !f.wife || f.husband === f.wife || more.length) {
      if (f.husband === f.wife) f.wife = null;
      for (const id of [first, second]) if (id && f.husband !== id && f.wife !== id) { if (!f.husband) f.husband = id; else if (!f.wife) f.wife = id; }
      for (const id of more) told.add('{n} families have more than two partners; two are kept', called(id));
    }
    const kids = [...new Set(f.children)];
    if (kids.length < f.children.length) told.add('{n} families name a child twice; once is kept', called(f.husband || f.wife));
    f.children = kids.filter((id) => id !== f.husband && id !== f.wife);
  }
  const half = '{n} links between a person and a family stood on one side only; they are kept on both';
  for (const f of Object.values(families)) {
    for (const [ids, k] of [[[f.husband, f.wife], 'spouseIn'], [f.children, 'childOf']]) {
      for (const id of ids) if (id && !people[id][k].includes(f.id)) { people[id][k].push(f.id); told.add(half, called(id)); }
    }
  }
  for (const p of Object.values(people)) {
    p.childOf = p.childOf.filter((fid) => {
      const f = families[fid];
      if (f.children.includes(p.id)) return true;
      if (f.husband === p.id || f.wife === p.id) { told.add('{n} people are both a partner and a child in one family; the partner is kept', called(p.id)); return false; }
      f.children.push(p.id); told.add(half, called(p.id));
      return true;
    });
    p.spouseIn = p.spouseIn.filter((fid) => {
      const f = families[fid];
      if (f.husband === p.id || f.wife === p.id) return true;
      const place = [p.sex === 'F' ? 'wife' : 'husband', p.sex === 'F' ? 'husband' : 'wife'].find((r) => !f[r]);
      if (!place || f.children.includes(p.id)) { told.add('{n} people call themselves a partner in a family that has two others; the link is left out', called(p.id)); return false; }
      f[place] = p.id; told.add(half, called(p.id));
      return true;
    });
    if (p.parentKinds) {
      for (const fid of Object.keys(p.parentKinds)) if (!p.childOf.includes(fid)) delete p.parentKinds[fid];
      if (!Object.keys(p.parentKinds).length) delete p.parentKinds;
    }
  }
}

/** warn: called with each thing the file had wrong, and was put right, or that was left out, as a sentence. */
export function gedcomToTree(input, { source = 'export.ged', now = new Date(), dialect: dialectName, livingYears = 105, warn = () => {} } = {}) {
  let text = decodeGedcom(input);
  const firstHead = parseGedcom(text.slice(0, 8192)).find((r) => r.tag === 'HEAD');
  const dialect = dialectOf(firstHead, dialectName);
  if (dialect.fixText) text = dialect.fixText(text);
  const roots = parseGedcom(text);
  const people = {};
  const families = {};
  const partners = {};     // family id -> people on more HUSB and WIFE lines than the first
  const member = (r, c) => { const id = c && indiXrefToId[c.value.trim().replace(/@/g, '')]; if (c?.value.trim() && !id) told.add('{n} links to a person who is not in the file are left out'); return id || null; };
  const childKinds = {};   // person id -> { family id: adopted|step|foster } from _FREL/_MREL
  const famXrefToId = (x) => x;               // "F1" kept as-is
  const indiXrefToId = {};

  const head = roots.find((r) => r.tag === 'HEAD');
  const objects = Object.fromEntries(roots.filter((r) => r.tag === 'OBJE' && r.xref).map((r) => [r.xref, r]));
  const notesById = Object.fromEntries(roots.filter((r) => (r.tag === 'NOTE' || r.tag === 'SNOTE') && r.xref).map((r) => [r.xref, r]));
  const sourcesById = Object.fromEntries(roots.filter((r) => r.tag === 'SOUR' && r.xref).map((r) => [r.xref, r]));

  const told = notices();
  /** What a SOUR line says: the title, the page, its text. "2 SOUR @S1@" points to a source record. */
  const citation = (s) => {
    const rec = sourcesById[ptr(s.value)];
    const url = [val(s, 'WWW'), val(s, '_LINK'), ...kids(s, 'NOTE').map((x) => noteText(x, notesById))].map((x) => String(x || '').trim()).find((x) => /^https?:\/\/\S+$/i.test(x));
    return {
      title: clean(rec ? val(rec, 'TITL') || rec.value : ptr(s.value) ? null : s.value) || null,
      date: parseDate(val(kid(s, 'DATA'), 'DATE')),
      text: kid(s, 'DATA') ? kids(kid(s, 'DATA'), 'TEXT').map((t) => t.value.trim()).filter(Boolean) : [],
      page: clean(val(s, 'PAGE')),
      ...(url ? { url } : {}),
    };
  };
  // an event's sources hold only what there is
  const sourceOf = (s) => { const o = Object.fromEntries(Object.entries(citation(s)).filter(([, v]) => v && v.length !== 0)); return o.title || o.page || o.url || o.text ? o : null; };
  const event = (n) => {
    const ev = parseEvent(n, { notesById, source: sourceOf });
    if (ev.date && !ev.date.year) told.add('{n} dates could not be read, and stand as they were written', `"${ev.date.raw}"`);
    return ev;
  };
  // what the site has no place for, by its tag
  const left = new Map();
  const count = (nodes, read, events) => { for (const c of nodes) if (!read.has(c.tag) && !(events && EVENT_TAGS[c.tag])) left.set(c.tag, (left.get(c.tag) || 0) + 1); };
  for (const r of roots) if (READ[r.tag] && r.tag !== 'event') {
    count(r.children, READ[r.tag], true);
    for (const c of r.children) if (EVENT_TAGS[c.tag]) count(c.children, READ.event, false);
  }

  // first pass: ids
  for (const r of roots.filter((r) => r.tag === 'INDI')) indiXrefToId[r.xref] = dialect.personId(r);

  for (const r of roots) {
    if (r.tag === 'INDI') {
      const id = indiXrefToId[r.xref];
      const names = kids(r, 'NAME').map((nm) => {
        const surname = clean(val(nm, 'SURN')) || clean((nm.value.match(/\/([^/]*)\//) || [])[1]);
        const given = clean(val(nm, 'GIVN')) || clean(nm.value.replace(/\/[^/]*\//, ''));
        const o = { full: clean(nm.value.replace(/\//g, '')), given, surname };
        const mar = clean(val(nm, '_MARNM')); if (mar) o.marriedSurname = mar;
        const pre = clean(val(nm, 'NPFX')); if (pre) o.prefix = pre;
        const suf = clean(val(nm, 'NSFX')); if (suf) o.suffix = suf;
        const nick = clean(val(nm, 'NICK')); if (nick) o.nickname = nick;
        return Object.fromEntries(Object.entries(o).filter(([, v]) => v));
      });
      const events = r.children.filter((c) => EVENT_TAGS[c.tag] && !FAMILY_EVENTS.includes(c.tag)).map(event);
      const { about, attributes, notes } = parseNotes(r, notesById, dialect);
      const contact = {
        emails: [...new Set(r.children.flatMap((c) => [c.tag === 'EMAIL' ? c.value : null, ...kids(c, 'EMAIL').map((e) => e.value)]).filter(Boolean).map((s) => s.trim()))],
        phones: [...new Set(r.children.flatMap((c) => [c.tag === 'PHON' ? c.value : null, ...kids(c, 'PHON').map((e) => e.value)]).filter(Boolean).map((s) => s.trim()))],
        addresses: r.children.filter((c) => c.tag === 'ADDR' && !kid(c, 'EMAIL') && !kid(c, 'PHON')).map((c) => parseAddress({ children: [c] })).filter(Boolean),
      };
      const sources = kids(r, 'SOUR').map(citation).filter((s) => s.title || s.text.length || s.page);

      const birth = events.find((e) => e.type === 'birth');
      const death = events.find((e) => e.type === 'death');
      const burial = events.find((e) => e.type === 'burial');
      let p = {
        id,
        name: names[0] || { full: '(unknown)' },
        otherNames: names.slice(1),
        sex: val(r, 'SEX') || 'U',
        birth: birth || null,
        death: death || null,
        isDeceased: Boolean(death || burial || kids(r, 'DEAT').length),
        events,
        about,
        attributes,
        notes,
        contact,
        media: parseMedia(r, objects, dialect),
        sources,
        childOf: kids(r, 'FAMC').map((f) => famXrefToId(f.value.replace(/@/g, ''))),
        // how the person is a child of each family, when not by birth (GEDCOM's PEDI)
        ...pediKinds(kids(r, 'FAMC').map((f) => [famXrefToId(f.value.replace(/@/g, '')), val(f, 'PEDI')])),
        spouseIn: kids(r, 'FAMS').map((f) => famXrefToId(f.value.replace(/@/g, ''))),
        changed: parseDate(val(kid(r, 'CHAN'), 'DATE'))?.iso || null,
      };
      if (dialect.genericIds) {
        const { extIds, links } = genericIds(r);
        if (Object.keys(extIds).length) p.extIds = extIds;
        if (links.length) p.links = links;
      }
      if (dialect.person) p = dialect.person(p, r, id);
      people[id] = p;
    } else if (r.tag === 'FAM') {
      const id = famXrefToId(r.xref);
      families[id] = {
        id,
        husband: member(r, kid(r, 'HUSB')),
        wife: member(r, kid(r, 'WIFE')),
        children: kids(r, 'CHIL').map((c) => member(r, c)).filter(Boolean),
        events: r.children.filter((c) => EVENT_TAGS[c.tag]).map(event),
        media: parseMedia(r, objects, dialect),
      };
      partners[id] = [...kids(r, 'HUSB').slice(1), ...kids(r, 'WIFE').slice(1)].map((c) => member(r, c)).filter(Boolean);
      // notes and sources of the family itself go with the marriage, or stand as an event of their own
      const note = [...kids(r, 'NOTE'), ...kids(r, 'SNOTE')].map((x) => noteText(x, notesById).trim()).filter(Boolean).join('\n\n');
      const cited = kids(r, 'SOUR').map(sourceOf).filter(Boolean);
      if (note || cited.length) {
        let ev = families[id].events.find((e) => e.type === 'marriage');
        if (!ev) families[id].events.push(ev = { type: 'event' });
        if (note) ev.note = [ev.note, note].filter(Boolean).join('\n\n');
        if (cited.length) ev.sources = [...(ev.sources || []), ...cited];
      }
      // the relation to the father and mother some programs write on CHIL (_FREL, _MREL): Adopted, Step, Foster
      for (const c of kids(r, 'CHIL')) {
        const rel = [val(c, '_FREL'), val(c, '_MREL')].map(parentKindOf).find((k) => k && k !== 'birth');
        const pid = indiXrefToId[c.value.replace(/@/g, '')];
        if (rel && pid) (childKinds[pid] ||= {})[id] = rel;
      }
    }
  }

  for (const [pid, kinds] of Object.entries(childKinds)) {
    const p = people[pid];
    if (p) p.parentKinds = { ...kinds, ...(p.parentKinds || {}) };
  }

  mendLinks(people, families, partners, told);
  told.list().forEach(warn);
  if (left.size) warn(`Left out, as the site has no place for it (the file itself is kept): ${[...left].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, n]) => `${n} × ${t}`).join(', ')}${left.size > 12 ? ' …' : ''}`);

  // derived: living flag heuristic (no death info and born less than livingYears ago)
  const thisYear = now.getFullYear();
  for (const p of Object.values(people)) {
    const by = p.birth?.date?.year;
    p.probablyLiving = !p.isDeceased && (by ? thisYear - by < livingYears : false);
  }

  // sanity checks
  const problems = [];
  for (const f of Object.values(families)) {
    for (const pid of [f.husband, f.wife, ...f.children].filter(Boolean)) if (!people[pid]) problems.push(`family ${f.id} references missing person ${pid}`);
  }
  for (const p of Object.values(people)) {
    for (const fid of [...p.childOf, ...p.spouseIn]) if (!families[fid]) problems.push(`person ${p.id} references missing family ${fid}`);
  }

  const rootId = dialect.root?.(head) ?? null;
  const allMedia = [...Object.values(people), ...Object.values(families)].flatMap((x) => x.media);
  const tree = {
    meta: {
      source,
      sourceSystem: val(head, 'SOUR'),
      ...(dialect.name !== 'geni' && val(kid(head, 'SOUR'), 'NAME') ? { sourceName: val(kid(head, 'SOUR'), 'NAME') } : {}),
      ...(dialect.name !== 'geni' ? { dialect: dialect.name, charset: typeof input === 'string' ? null : charsetOf(Buffer.from(input)) } : {}),
      ...(dialect.textFixes ? { textFixes: dialect.textFixes } : {}),
      exportedAt: parseDate(val(head, 'DATE'))?.iso || null,
      root: people[rootId] ? rootId : Object.keys(people)[0],
      counts: {
        people: Object.keys(people).length,
        families: Object.keys(families).length,
        photos: allMedia.filter((m) => m.kind === 'photo').length,
        documentRefs: allMedia.filter((m) => m.kind === 'document-ref').length,
        withAbout: Object.values(people).filter((p) => p.about).length,
        deceased: Object.values(people).filter((p) => p.isDeceased).length,
        probablyLiving: Object.values(people).filter((p) => p.probablyLiving).length,
      },
      problems,
    },
    people,
    families,
  };

  return tree;
}
