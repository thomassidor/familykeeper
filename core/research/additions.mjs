// People and families the research found that no imported tree has (data/additions.json),
// added to the tree by core/research/merge.mjs before the corrections and the research are applied.
// Re-run safe: everything added on an earlier run (source "research") is taken out first.
//
// data/additions.json:
//   { "people": [ { id, name: {given, surname}, sex, birth?, death?, events?: [...], note?, findings?: [ids] } ],
//     "families": [ { id, husband?, wife?, children: [ids], events?: [...], findings?: [ids] } ] }
// Events: { type, date: "1873-06-01" | "1873" | "ABT 1831", place? }. Ids start with "R-".
// Families may name people already in the tree (e.g. an imported person as a child). A family whose
// id is already in the tree gets the listed children added to it (a child the import does not have).

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function toDate(s) {
  if (!s) return null;
  const about = /^(ABT|ABOUT|C\.?)\s+/i.test(s);
  const t = String(s).replace(/^(ABT|ABOUT|C\.?)\s+/i, '').trim();
  const m = t.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if (!m) return { raw: s };
  const [, y, mo, d] = m;
  const raw = [d ? +d : null, mo ? MON[+mo - 1] : null, y].filter(Boolean).join(' ');
  const date = { raw: (about ? 'ABT ' : '') + raw, year: +y, iso: [y, mo, d].filter(Boolean).join('-') };
  if (mo) date.month = +mo;
  if (d) date.day = +d;
  if (about) date.qualifier = 'about';
  return date;
}
const toEvent = (e) => ({ type: e.type, ...(e.date ? { date: toDate(e.date) } : {}), ...(e.place ? { place: e.place, placeLabel: e.place } : {}) });

/** From the parsed additions.json (or null when there is none). */
export function loadAdditions(j) {
  if (!j) return { people: [], families: [] };
  return { people: j.people || [], families: j.families || [] };
}

export function applyAdditions(tree, add, { livingCutoff = 1926 } = {}) {
  const warnings = [];
  // take out what an earlier run added
  const oldP = new Set(Object.values(tree.people).filter((p) => p.source === 'research').map((p) => p.id));
  const oldF = new Set(Object.values(tree.families).filter((f) => f.source === 'research').map((f) => f.id));
  for (const id of oldP) delete tree.people[id];
  for (const id of oldF) delete tree.families[id];
  for (const f of Object.values(tree.families)) if (f.children?.some((c) => oldP.has(c))) f.children = f.children.filter((c) => !oldP.has(c));
  for (const p of Object.values(tree.people)) {
    p.childOf = (p.childOf || []).filter((f) => !oldF.has(f));
    p.spouseIn = (p.spouseIn || []).filter((f) => !oldF.has(f));
  }

  for (const a of add.people) {
    if (tree.people[a.id]) { warnings.push(`additions: ${a.id} is already in the tree`); continue; }
    const events = [];
    if (a.birth) events.push(toEvent({ type: 'birth', ...a.birth }));
    for (const e of a.events || []) events.push(toEvent(e));
    if (a.death) events.push(toEvent({ type: 'death', ...a.death }));
    const birth = events.find((e) => e.type === 'birth') || null;
    const death = events.find((e) => e.type === 'death') || null;
    const deceased = !!death || (birth?.date?.year != null && birth.date.year < livingCutoff);
    tree.people[a.id] = {
      id: a.id, source: 'research',
      addedFrom: { findings: a.findings || [], note: a.note || null },
      name: { full: [a.name.given, a.name.surname].filter(Boolean).join(' '), given: a.name.given, surname: a.name.surname },
      otherNames: (a.otherNames || []).map((n) => ({ full: n, note: 'in the records' })),
      sex: a.sex || 'U', birth, death, isDeceased: deceased, probablyLiving: !deceased,
      events, about: null, attributes: {}, notes: a.note ? [a.note] : [], contact: {}, media: [], sources: [],
      childOf: [], spouseIn: [],
    };
  }
  for (const f of add.families) {
    if (tree.families[f.id]) {
      const fam = tree.families[f.id];
      const kids = (f.children || []).filter((id) => tree.people[id]?.source === 'research');
      if (!kids.length || f.husband || f.wife) { warnings.push(`additions: family ${f.id} is already in the tree (only children found by the research can be added to it)`); continue; }
      for (const id of kids) { if (!fam.children.includes(id)) fam.children.push(id); if (!tree.people[id].childOf.includes(f.id)) tree.people[id].childOf.push(f.id); }
      continue;
    }
    const members = [f.husband, f.wife, ...(f.children || [])].filter(Boolean);
    const missing = members.filter((id) => !tree.people[id]);
    if (missing.length) { warnings.push(`additions: family ${f.id} names unknown people ${missing.join(', ')}`); continue; }
    tree.families[f.id] = {
      id: f.id, husband: f.husband || null, wife: f.wife || null, children: f.children || [],
      events: (f.events || []).map(toEvent), media: [], source: 'research', addedFrom: { findings: f.findings || [] },
    };
    for (const id of [f.husband, f.wife].filter(Boolean)) tree.people[id].spouseIn.push(f.id);
    for (const id of f.children || []) if (!tree.people[id].childOf.includes(f.id)) tree.people[id].childOf.push(f.id);
  }
  return { people: add.people.length, families: add.families.length, warnings };
}
