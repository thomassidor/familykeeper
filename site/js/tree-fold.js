// Which part of a whole family tree is open (views/fulltree.js). A tree of some hundred people is far wider than it is high, so
// it starts with the root's own line: ancestors, brothers and sisters, descendants. Everybody else is folded behind
// the person they are nearest to, and is opened from there, one step at a time.
// No browser and no texts in here, so it is tested alone.

const arr = (x) => (Array.isArray(x) ? x : []);

/** The closest family of somebody: parents, brothers and sisters, husbands and wives, children. Ids, each once. */
function closest(G, id) {
  const p = G.person(id), out = new Set();
  for (const f of [...G.parentFamilies(p), ...G.spouseFamilies(p)]) for (const x of [f.husband, f.wife, ...arr(f.children)]) if (x && x !== id && G.person(x)) out.add(x);
  return out;
}
const spouses = (G, id) => { const p = G.person(id); return G.spouseFamilies(p).map((f) => G.spouseIn(f, p)?.id).filter(Boolean); };

/** Who is there with nothing opened, the root first and then by how near they are to the root. */
function ownLine(G) {
  const show = new Set([G.root]), root = G.person(G.root);
  for (const id of show) for (const f of G.parentFamilies(G.person(id))) for (const x of [f.husband, f.wife]) if (x && G.person(x)) show.add(x);
  for (const f of G.parentFamilies(root)) for (const c of arr(f.children)) if (G.person(c)) show.add(c);
  const under = new Set([G.root]);
  for (const id of under) {
    for (const s of spouses(G, id)) show.add(s);
    for (const f of G.spouseFamilies(G.person(id))) for (const c of arr(f.children)) if (G.person(c)) { under.add(c); show.add(c); }
  }
  return show;
}

/**
 * The tree with only the open part in it, asked like the whole one (tree-layout.js layoutOf): { tree, shown, more, opened }.
 * open: ids of the people whose closest family is open. Somebody not related to the root who is in it brings
 * themselves along. shown: the ids of those who are there. more: id -> how many are folded behind this person
 * (everybody folded is behind one person only). opened: the people who have somebody there because they are open.
 */
export function foldedTree(G, open) {
  const shown = ownLine(G), opened = new Set(), todo = new Set(open);
  const step = (id) => {
    todo.delete(id);
    for (const x of closest(G, id)) if (!shown.has(x)) { opened.add(id); shown.add(x); for (const s of spouses(G, x)) shown.add(s); }
  };
  const openAll = () => { for (let n = -1; n !== todo.size;) { n = todo.size; for (const id of [...todo]) if (shown.has(id)) step(id); } };
  openAll();
  if (todo.size) {
    const related = new Set([G.root]);
    for (const id of related) for (const x of closest(G, id)) related.add(x);
    for (const id of [...todo]) if (G.person(id) && !related.has(id) && !shown.has(id)) { shown.add(id); openAll(); }
  }

  const more = new Map(), behind = new Map();   // folded -> who they are behind: the nearest who is there
  const queue = [...shown];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i], who = behind.get(id) ?? id;
    for (const x of closest(G, id)) if (!shown.has(x) && !behind.has(x)) { behind.set(x, who); more.set(who, (more.get(who) || 0) + 1); queue.push(x); }
  }

  const here = (id) => (shown.has(id) ? id : null);
  const fams = new Map();
  for (const f of G.allFamilies()) {
    const part = { ...f, husband: here(f.husband), wife: here(f.wife), children: arr(f.children).filter(here) };
    if (part.husband || part.wife || part.children.length) fams.set(f.id, part);
  }
  const part = (fs) => fs.map((f) => fams.get(f.id)).filter(Boolean);
  const tree = {
    root: G.root,
    person: (id) => (here(id) ? G.person(id) : null),
    allPeople: () => [...shown].map((id) => G.person(id)),
    allFamilies: () => [...fams.values()],
    parentFamilies: (p) => part(G.parentFamilies(p)),
    spouseFamilies: (p) => part(G.spouseFamilies(p)),
    spouseIn: (f, p) => { const s = f.husband === p?.id ? f.wife : f.husband; return here(s) ? G.person(s) : null; },
  };
  return { tree, shown, more, opened };
}

/** Whom to open, besides those who are, so that somebody folded is there: the shortest way from the people who are. */
export function wayTo(G, shown, id) {
  if (shown.has(id)) return [];
  const from = new Map([[id, null]]);
  for (const x of from.keys()) {
    if (shown.has(x)) { const way = []; for (let y = x; y !== id; y = from.get(y)) way.push(y); return way; }
    for (const y of closest(G, x)) if (!from.has(y)) from.set(y, x);
  }
  return [id];   // not related to anybody there
}
