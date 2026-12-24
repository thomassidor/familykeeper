// A person's family by blood, for reviewing the research of one side of the family (server/review.mjs).
//
//   familyLine(tree, id)   a Set of person ids: them, their ancestors, everyone who descends from any of
//                          those, and the partners of all of these (but not the partners' own families).
//                          Empty when the person is not in the tree.

export function familyLine({ people = {}, families = {} } = {}, id) {
  const out = new Set();
  if (!id || !people[id]) return out;
  const parentsOf = (x) => (people[x]?.childOf || []).flatMap((f) => [families[f]?.husband, families[f]?.wife]).filter((y) => people[y]);
  const own = (x) => (people[x]?.spouseIn || []).map((f) => families[f]).filter(Boolean);
  const walk = (start, next) => {
    const seen = new Set(), todo = [...start];
    while (todo.length) { const x = todo.pop(); if (!seen.has(x)) { seen.add(x); todo.push(...next(x)); } }
    return seen;
  };
  const ancestors = walk([id], parentsOf);
  const blood = walk(ancestors, (x) => own(x).flatMap((f) => f.children || []).filter((y) => people[y]));
  for (const x of blood) { out.add(x); for (const f of own(x)) for (const y of [f.husband, f.wife]) if (people[y]) out.add(y); }
  return out;
}
