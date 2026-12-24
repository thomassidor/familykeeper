// Checks on the tree for the to-do page: dates that cannot be right, a child born after a parent died,
// parents very young or very old, lifespans over 110, people with no dates, people linked to no one.
// Each is a hint, not an error: one that is right as it is can be marked so (`checksOk` in tree_meta)
// and is not shown again.
//
//   treeChecks(tree, { now, ok })   [{ key, kind, person, family?, text, say, vars }]; say and vars: the text with its
//                                   parts, which the page says in the reader's language (site/js/views/tree-checks.js)
//   checksOk(db) / markCheckOk(db, key, actor)

export const CHECK_KINDS = {
  dates: 'Dates that cannot be right',
  'after-death': 'Born after a parent died',
  'parent-age': 'Parents very young or very old',
  old: 'Older than 110',
  'no-dates': 'No dates at all',
  alone: 'Not linked to anyone',
};

const yearOf = (e) => e?.date?.year ?? null;
const birthOf = (p) => p?.birth || (p?.events || []).find((e) => e?.type === 'birth') || null;
const deathOf = (p) => p?.death || (p?.events || []).find((e) => e?.type === 'death') || null;
const nameOf = (p) => p?.name?.full || [p?.name?.given, p?.name?.surname].filter(Boolean).join(' ') || p?.id;
// events that can come after a death (a burial, a will proved) or that are about a span of time
const AFTER_DEATH_OK = new Set(['burial', 'cremation', 'probate', 'will', 'death', 'obituary', 'memorial']);
const WORD = { baptism: 'baptised', christening: 'christened', marriage: 'married', burial: 'buried', residence: 'lived somewhere', occupation: 'worked', emigration: 'emigrated', immigration: 'immigrated', census: 'in a census', confirmation: 'confirmed in church' };

export function treeChecks(tree, { now = new Date(), ok = new Set() } = {}) {
  const people = tree.people || {}, families = tree.families || {};
  const year = now.getFullYear(), out = [];
  const add = (kind, p, say, vars = {}, extra = {}) => {
    const key = `${kind}:${extra.family || p.id}${extra.sub ? `:${extra.sub}` : ''}`;
    if (!ok.has(key)) out.push({ key, kind, person: p.id, name: nameOf(p), text: say.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m), say, vars, ...(extra.family ? { family: extra.family } : {}) });
  };
  for (const p of Object.values(people)) {
    if (p.redacted) continue;
    const b = yearOf(birthOf(p)), d = yearOf(deathOf(p));
    if (b != null && d != null && d < b) add('dates', p, 'died in {died}, before being born in {born}', { died: d, born: b });
    if (b != null && b > year) add('dates', p, 'born in {born}, which has not come yet', { born: b });
    for (const e of p.events || []) {
      const y = yearOf(e);
      if (y == null || e.type === 'birth' || e.type === 'death') continue;
      if (b != null && y < b) add('dates', p, '{what} in {year}, before being born in {born}', { what: WORD[e.type] || e.type, year: y, born: b }, { sub: `${e.type}-${y}` });
      else if (d != null && y > d + 1 && !AFTER_DEATH_OK.has(e.type)) add('dates', p, '{what} in {year}, after dying in {died}', { what: WORD[e.type] || e.type, year: y, died: d }, { sub: `${e.type}-${y}` });
    }
    if (b != null) {
      const age = (d ?? year) - b;
      if (age > 110 && (d != null || !p.isDeceased)) add('old', p, ...(d != null ? ['lived to {age} ({born}–{died})', { age, born: b, died: d }] : ['born in {born} and not known to have died: {age} now', { born: b, age }]));
    }
    if (b == null && d == null && !(p.events || []).some((e) => yearOf(e) != null)) add('no-dates', p, 'no birth, death or other dated event');
    const linked = (p.childOf || []).length || (p.spouseIn || []).some((fid) => {
      const f = families[fid];
      return f && ([f.husband, f.wife].some((x) => x && x !== p.id) || (f.children || []).length);
    });
    if (!linked) add('alone', p, 'no parents, partner or children in the tree');
  }
  for (const f of Object.values(families)) {
    const mother = people[f.wife], father = people[f.husband];
    const m = (f.events || []).find((e) => e?.type === 'marriage');
    const my = yearOf(m);
    for (const sp of [father, mother]) {
      const sb = yearOf(birthOf(sp)), sd = yearOf(deathOf(sp));
      if (!sp || my == null) continue;
      if (sb != null && my - sb < 12) add('dates', sp, 'married in {year}, aged {age}', { year: my, age: my - sb }, { family: f.id, sub: sp.id });
      if (sd != null && my > sd) add('dates', sp, '{what} in {year}, after dying in {died}', { what: 'married', year: my, died: sd }, { family: f.id, sub: sp.id });
    }
    for (const cid of f.children || []) {
      const c = people[cid];
      const cb = yearOf(birthOf(c));
      if (!c || cb == null) continue;
      const kind = c.parentKinds?.[f.id];
      if (kind && kind !== 'birth') continue;   // an adopted, step or foster child can come later
      for (const [par, word, maxAfter, lo, hi] of [[mother, 'mother', 0, 12, 55], [father, 'father', 1, 13, 80]]) {
        if (!par) continue;
        const pb = yearOf(birthOf(par)), pd = yearOf(deathOf(par));
        if (pd != null && cb > pd + maxAfter) add('after-death', c, word === 'mother' ? 'born in {born}, after their mother {name} died in {died}' : 'born in {born}, after their father {name} died in {died}', { born: cb, name: nameOf(par), died: pd }, { sub: par.id });
        if (pb != null && (cb - pb < lo || cb - pb > hi)) add('parent-age', c, word === 'mother' ? 'born in {born}, when their mother {name} was {age}' : 'born in {born}, when their father {name} was {age}', { born: cb, name: nameOf(par), age: cb - pb }, { sub: par.id });
      }
    }
  }
  return out;
}

export function checksOk(db) {
  const row = db.raw.prepare("SELECT value FROM tree_meta WHERE key = 'checksOk'").get();
  return new Set(row ? JSON.parse(row.value) : []);
}
/** Mark one check as right as it is; it is not shown again. */
export function markCheckOk(db, key, actor, detail = {}) {
  const list = checksOk(db);
  if (list.has(key)) return false;
  list.add(String(key).slice(0, 200));
  db.raw.prepare("INSERT INTO tree_meta (key, value) VALUES ('checksOk', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([...list]));
  db.audit(actor, 'checks.ok', 'check', key, detail);
  return true;
}
