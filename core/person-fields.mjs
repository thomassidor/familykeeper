// The fields a person's edit form shows, and how a change to them is made to the person
// (server/people.mjs). Dates are written as they are typed (parseDate).

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_NAMES = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  // Danish, Polish and German spellings that differ
  januar: 1, februar: 2, marts: 3, maj: 5, juni: 6, juli: 7, okt: 10, oktober: 10, dezember: 12, mai: 5, märz: 3,
};
const QUALIFIERS = [
  [/^(abt\.?|about|ca\.?|c\.|circa|omkring|ok\.|~)\s*/i, 'about', 'ABT'],
  [/^(bef\.?|before|før|przed)\s+/i, 'before', 'BEF'],
  [/^(aft\.?|after|efter|po)\s+/i, 'after', 'AFT'],
  [/^(est\.?|estimated)\s+/i, 'estimated', 'EST'],
];
const QUALIFIER_WORD = { about: 'about', before: 'before', after: 'after', estimated: 'estimated', calculated: 'about' };

/**
 * A date as typed: "1901-03-02", "1901-03", "1901", "2.3.1901", "2/3/1901", "2 March 1901", "March 1901",
 * "2 MAR 1901", each optionally after "about", "before", "after" or "estimated".
 * Returns the tree's date object ({ raw, year, month?, day?, iso, qualifier? }) or null for an empty
 * string. Throws with a readable message when it cannot be read.
 */
export function parseDate(input, { now = new Date() } = {}) {
  let s = String(input ?? '').trim();
  if (!s) return null;
  let qualifier = null, prefix = '';
  for (const [re, q, g] of QUALIFIERS) if (re.test(s)) { qualifier = q; prefix = `${g} `; s = s.replace(re, '').trim(); break; }
  let y, mo = null, d = null, m;
  if ((m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(s))) [y, mo, d] = [+m[1], m[2] ? +m[2] : null, m[3] ? +m[3] : null];
  else if ((m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(?:(\d{1,2})\.?\s+)?([\p{L}]+)\.?,?\s+(\d{4})$/u.exec(s))) {
    mo = MONTH_NAMES[m[2].toLowerCase()];
    if (!mo) throw new Error(`"${input}": "${m[2]}" is not a month`);
    [d, y] = [m[1] ? +m[1] : null, +m[3]];
  } else throw new Error(`"${input}" is not a date this form can read: write 1901-03-02, 2 March 1901, 1901, about 1900 or before 1900`);
  if (y < 1000 || y > now.getFullYear() + 1) throw new Error(`"${input}": the year ${y} is out of range`);
  if (mo != null && (mo < 1 || mo > 12)) throw new Error(`"${input}": there is no month ${mo}`);
  if (d != null) {
    if (mo == null) throw new Error(`"${input}": a day needs a month`);
    const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    if (d < 1 || d > days) throw new Error(`"${input}": that month has no day ${d}`);
  }
  const pad = (n) => String(n).padStart(2, '0');
  const date = {
    raw: prefix + [d, mo ? MON[mo - 1] : null, y].filter((x) => x != null).join(' '),
    year: y,
    iso: [String(y), mo ? pad(mo) : null, d ? pad(d) : null].filter(Boolean).join('-'),
  };
  if (mo) date.month = mo;
  if (d) date.day = d;
  if (qualifier) date.qualifier = qualifier;
  return date;
}

/** A tree date as the form shows it (parseDate reads it back). Dates it cannot write keep their raw text. */
export function dateInput(d) {
  if (!d) return '';
  if (!d.year) return d.raw || '';
  // ranges and other forms the form cannot write: keep what the source said
  if (/\b(BET|FROM|TO|AND|INT)\b/i.test(d.raw || '')) return d.raw;
  const pad = (n) => String(n).padStart(2, '0');
  const base = d.month ? `${d.year}-${pad(d.month)}${d.day ? `-${pad(d.day)}` : ''}` : String(d.year);
  const q = d.qualifier && QUALIFIER_WORD[d.qualifier];
  return q ? `${q} ${base}` : base;
}


// ---------- changing a person ----------

/** A date as typed ("1914-07-26", "about 1867") as the tree's date object; one it cannot read keeps its text. */
export const safeDate = (s) => { try { return parseDate(s); } catch { return { raw: String(s) }; } };

/**
 * Set the date and/or place of the first event of `type` on a person or family (in place): the
 * event is changed, added (a birth first, anything else last) or removed when nothing is left.
 * e: { date?: string as typed, place?: string }.
 */
export function setEvent(owner, type, e) {
  owner.events ||= [];
  const i = owner.events.findIndex((x) => x?.type === type);
  const next = { ...(i >= 0 ? owner.events[i] : {}), type };
  if ('date' in e) { const d = safeDate(e.date); if (d && String(e.date).trim()) next.date = d; else delete next.date; }
  if ('place' in e) {
    // a place typed in replaces the place and any address the import had
    const plc = String(e.place || '').trim();
    delete next.place; delete next.placeLabel; delete next.address;
    if (plc) { next.place = plc; next.placeLabel = plc; }
  }
  const empty = !next.date && !next.place && !next.address;
  if (i >= 0) { if (empty) owner.events.splice(i, 1); else owner.events[i] = next; }
  else if (!empty) { if (type === 'birth') owner.events.unshift(next); else owner.events.push(next); }
}

const fullName = (n) => [n.prefix, n.given, n.surname, n.suffix].filter(Boolean).join(' ');
const firstOf = (p, type) => (p.events || []).find((x) => x?.type === type) || null;

/**
 * Make the changes ({ field: { from, to } }, from diffFields) to the person `p` (in place), with
 * its events. p.birth / p.death follow the events when the tree is put together.
 */
export function applyFields(p, changes, { livingCutoff = 1926 } = {}) {
  const to = (k) => changes[k].to;
  const has = (...ks) => ks.some((k) => k in changes);
  p.name ||= {};
  for (const k of ['given', 'surname', 'marriedSurname', 'nickname']) {
    if (!(k in changes)) continue;
    if (to(k)) p.name[k] = to(k); else delete p.name[k];
  }
  if (has('given', 'surname')) p.name.full = fullName(p.name);
  if (has('sex')) p.sex = to('sex');
  if (has('birthDate', 'birthPlace')) setEvent(p, 'birth', { ...(has('birthDate') ? { date: to('birthDate') } : {}), ...(has('birthPlace') ? { place: to('birthPlace') } : {}) });
  if (has('deathDate', 'deathPlace')) setEvent(p, 'death', { ...(has('deathDate') ? { date: to('deathDate') } : {}), ...(has('deathPlace') ? { place: to('deathPlace') } : {}) });
  if (has('birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'deceased')) {
    const born = firstOf(p, 'birth')?.date?.year;
    p.isDeceased = Boolean(firstOf(p, 'death')) || (has('deceased') ? to('deceased') : Boolean(p.isDeceased));
    p.probablyLiving = !p.isDeceased && !(born != null && born < livingCutoff);
  }
  if (has('occupation')) {
    // the occupation the form shows is the last one recorded: change it, or add one
    const evs = (p.events ||= []);
    let i = -1;
    for (let j = evs.length - 1; j >= 0; j--) if (evs[j]?.type === 'occupation' && evs[j].value) { i = j; break; }
    if (i >= 0) { if (to('occupation')) evs[i] = { ...evs[i], value: to('occupation') }; else evs.splice(i, 1); }
    else if (to('occupation')) evs.push({ type: 'occupation', value: to('occupation') });
  }
  if (has('about')) p.about = to('about') || null;
  if (has('story')) { if (to('story')) p.story = to('story'); else delete p.story; }
  return p;
}

const NAMES = ['given', 'surname', 'marriedSurname', 'nickname'], PLACE = ['place', 'placeLabel', 'address'];
const copyKeys = (to, from, keys) => { for (const k of keys) if (from?.[k] != null) to[k] = structuredClone(from[k]); else delete to[k]; };
const lastJob = (p) => (p.events || []).findLastIndex((x) => x?.type === 'occupation' && x.value);

/** What the parts of a person that `changes` touches hold now, whole: for the log, so an undo puts back exactly that (putBack). */
export function partsOf(p, changes) {
  const has = (...ks) => ks.some((k) => k in changes), out = {};
  if (has(...NAMES)) out.name = p.name || {};
  if (has('sex')) out.sex = p.sex;
  for (const t of ['birth', 'death']) if (has(`${t}Date`, `${t}Place`)) Object.assign(out, { [t]: firstOf(p, t), [`${t}At`]: (p.events || []).findIndex((x) => x?.type === t) });
  if (has('birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'deceased')) Object.assign(out, { isDeceased: Boolean(p.isDeceased), probablyLiving: Boolean(p.probablyLiving) });
  if (has('occupation')) { const i = lastJob(p); out.occupation = i >= 0 ? { i, event: p.events[i] } : null; }
  for (const k of ['about', 'story']) if (has(k)) out[k] = p[k] ?? null;
  return structuredClone(out);
}

/** Undo `changes` on a person (in place) with what partsOf kept before them. Only what they touched goes back. */
export function putBack(p, changes, was) {
  const has = (...ks) => ks.some((k) => k in changes);
  if (has(...NAMES)) {
    p.name ||= {};
    copyKeys(p.name, was.name, NAMES.filter((k) => k in changes));
    const same = ['given', 'surname'].every((k) => (p.name[k] || '') === (was.name?.[k] || ''));
    if (has('given', 'surname')) p.name.full = same && was.name?.full ? was.name.full : fullName(p.name);
  }
  if (has('sex')) p.sex = was.sex;
  for (const t of ['birth', 'death']) {
    const keys = [...(has(`${t}Date`) ? ['date'] : []), ...(has(`${t}Place`) ? PLACE : [])];
    if (!keys.length) continue;
    p.events ||= [];
    const i = p.events.findIndex((x) => x?.type === t), e = i >= 0 ? p.events[i] : null;
    if (e) { copyKeys(e, was[t], keys); if (!was[t] && !e.date && !e.place && !e.address) p.events.splice(i, 1); }
    else if (was[t]) p.events.splice(Math.min(was[`${t}At`], p.events.length), 0, structuredClone(was[t]));
  }
  if ('isDeceased' in was) {
    p.isDeceased = was.isDeceased || Boolean(firstOf(p, 'death'));
    p.probablyLiving = was.probablyLiving && !p.isDeceased;
  }
  if (has('occupation')) {
    const evs = (p.events ||= []), i = lastJob(p), c = changes.occupation, back = was.occupation && structuredClone(was.occupation.event);
    if (!back) { if (i >= 0) evs.splice(i, 1); }
    else if (c.to && i >= 0) evs[i] = back;
    else evs.splice(Math.min(was.occupation.i, evs.length), 0, back);
  }
  if (has('about')) p.about = was.about;
  if (has('story')) { if (was.story) p.story = was.story; else delete p.story; }
  return p;
}

/** The editable fields of a person, as the edit form shows them. */
export function fieldsOf(p) {
  const about = typeof p.about === 'string' ? p.about : Array.isArray(p.about) ? p.about.join('\n\n') : '';
  const birth = firstOf(p, 'birth') || p.birth, death = firstOf(p, 'death') || p.death;
  const lastOcc = [...(p.events || [])].reverse().find((x) => x?.type === 'occupation' && x.value);
  return {
    given: p.name?.given || '',
    surname: p.name?.surname || '',
    marriedSurname: p.name?.marriedSurname || '',
    nickname: p.name?.nickname || '',
    sex: ['M', 'F'].includes(p.sex) ? p.sex : 'U',
    birthDate: dateInput(birth?.date), birthPlace: birth?.placeLabel || birth?.place || '',
    deathDate: dateInput(death?.date), deathPlace: death?.placeLabel || death?.place || '',
    deceased: Boolean(p.isDeceased || death),
    occupation: lastOcc?.value || '',
    about: about.trim(),
    story: String(p.story || '').trim(),
  };
}

export const FIELD_LABEL = {
  given: 'given names', surname: 'surname', marriedSurname: 'married surname', nickname: 'nickname', sex: 'sex',
  birthDate: 'birth date', birthPlace: 'birth place', deathDate: 'death date', deathPlace: 'death place',
  deceased: 'has died', occupation: 'occupation', about: 'about', story: 'life story',
};
const LIMIT = { given: 200, surname: 200, marriedSurname: 200, nickname: 200, birthPlace: 300, deathPlace: 300, occupation: 200, about: 20000, story: 20000 };

// text as the form stores it: one line with single spaces, or (about and story) trimmed
const tidy = (k, v) => { v = String(v ?? '').replace(/\r\n/g, '\n'); return k === 'about' || k === 'story' ? v.trim() : v.replace(/\s+/g, ' ').trim(); };
/** Whether two values of a field read the same in the form. */
export const sameField = (k, a, b) => (typeof a === 'boolean' || typeof b === 'boolean' ? Boolean(a) === Boolean(b) : tidy(k, a) === tidy(k, b));

/**
 * Compare what the form sent with the person as they are now.
 * Returns { changes: { field: { from, to } } }. Throws (status 400) when a field is not valid.
 */
export function diffFields(current, sent) {
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const changes = {};
  for (const k of Object.keys(FIELD_LABEL)) {
    if (!(k in sent)) continue;
    let v = sent[k];
    if (k === 'deceased') v = Boolean(v);
    else if (k === 'sex') { v = String(v || 'U'); if (!['M', 'F', 'U'].includes(v)) throw bad('Sex must be M, F or U.'); }
    else v = tidy(k, v);
    // what the person has now, tidied the same way: stray spaces in imported text are no change
    const now = typeof current[k] === 'string' ? tidy(k, current[k]) : current[k];
    if (v === now) continue;
    if (LIMIT[k] && v.length > LIMIT[k]) throw bad(`The ${FIELD_LABEL[k]} can be at most ${LIMIT[k]} characters.`);
    // only a changed date is read: one the form cannot write (a range) stays as it was. It is compared and logged as the
    // tree keeps it, so "23 February 1842" is the 1842-02-23 the tree has, and the change can be undone (revert.mjs)
    if (k.endsWith('Date') && v) {
      try { v = dateInput(parseDate(v)); } catch (e) { throw bad(`The ${FIELD_LABEL[k]}: ${e.message}`); }
      if (v === now) continue;
    }
    changes[k] = { from: current[k], to: v };
  }
  return { changes };
}
