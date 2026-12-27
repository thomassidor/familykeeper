// The tree with the people the research has found and nobody has said yes to yet (#/suggested-tree): the families that
// have something waiting on To review, each with who would be added, in their places. Drawn by views/suggested-tree.js.
//
//   suggestedTree({ people, families, merged }, { proposals, views })   from the tree and /api/review
//     -> { charts: [{ root, people: { id: person }, families: { id: family }, fresh, marks }], left }
//          root       the person in the tree with the most waiting; the largest chart comes first
//          person     as in the tree, with only the families of this chart; and
//                       items: [proposal id]   what waits for an answer about them, or adds them
//                       fresh: true            not in the tree yet; `level`: how certain it is; `choose`: there is another answer
//          family     as in the tree, with who would join it; news: [person id] whose link to it is new
//          fresh, marks   how many would be added, and how many in the tree have a correction waiting
//        left         how many tree fixes have no place in a chart (who they hang on is not on the reader's list)
//
// Nothing here decides anything: where it is not known who the other parent is, somebody is drawn with the one parent.
// Works on copies, and changes nothing in the tree. No browser and no texts in here, so it is tested alone.

const arr = (x) => (Array.isArray(x) ? x : []);
const uniq = (xs) => [...new Set(xs)];
const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function suggestedTree({ people = {}, families = {}, merged = {} }, { proposals = [], views = {} }) {
  // ---------- the tree with changes on top ----------
  const P = new Map(), F = new Map();   // only what differs from the tree
  const alias = (id) => { for (let i = 0; i < 50 && !people[id] && merged[id]; i++) id = merged[id]; return people[id] ? id : null; };
  const person = (id) => P.get(id) || people[id] || null, family = (id) => F.get(id) || families[id] || null;
  const ownPerson = (id) => { if (!P.has(id)) P.set(id, { ...people[id], childOf: [...arr(people[id].childOf)], spouseIn: [...arr(people[id].spouseIn)] }); return P.get(id); };
  const ownFamily = (id) => { if (!F.has(id)) F.set(id, { ...families[id], children: [...arr(families[id].children)], news: [] }); return F.get(id); };
  let made = 0;
  const newFamily = () => { const f = { id: `new-family:${++made}`, husband: null, wife: null, children: [], events: [], news: [], fresh: true }; F.set(f.id, f); return f; };
  const join = (fid, pid, role) => {
    const f = ownFamily(fid), p = ownPerson(pid);
    if (role === 'child') f.children.push(pid); else f[role] = pid;
    f.news.push(pid);
    const list = role === 'child' ? p.childOf : p.spouseIn;
    if (!list.includes(fid)) list.push(fid);
  };

  // ---------- which items there are ----------
  const open = proposals.filter((p) => ['tree-fix', 'same-person'].includes(p.kind) && views[p.id] && !views[p.id].on?.gone);
  const byId = new Map(open.map((p) => [p.id, p]));
  const hung = new Set(open.map((p) => views[p.id].on?.waits).filter(Boolean));
  /** The item a proposal stands in on the list: its own, or the one that says the most. */
  const inside = (id) => (byId.has(views[id]?.repeatOf) ? views[id].repeatOf : id);
  const rival = (id) => inside(id) !== id && arr(views[inside(id)].others).includes(id);
  // another answer inside an item has a place of its own only when somebody hangs on it
  const shown = open.filter((p) => inside(p.id) === p.id || (rival(p.id) && hung.has(p.id)));
  const own = new Set(shown.map((p) => p.id));
  const placeOf = (id) => (own.has(id) ? id : inside(id));

  const at = new Map();        // proposal -> the person it adds
  const mark = new Map();      // person -> the items about them
  const ties = [];             // [person, person] who a proposal puts beside one another
  const note = (id, item) => { if (!mark.has(id)) mark.set(id, []); if (!mark.get(id).includes(item)) mark.get(id).push(item); };

  /** The new person of an item, before they have a place. */
  const born = (p, who) => {
    const v = views[p.id], id = `new:${p.id}`, date = (d) => (d ? { date: d } : null);
    P.set(id, { id, name: { full: who.name }, sex: who.sex || 'U', birth: date(who.born), death: date(who.died), isDeceased: true, childOf: [], spouseIn: [], fresh: true,
      level: v.certainty?.level || 'none', choose: Boolean(arr(v.others).length || arr(v.elsewhere).length) });
    return id;
  };
  const slots = (sex) => (sex === 'M' ? ['husband'] : sex === 'F' ? ['wife'] : ['husband', 'wife']);
  const roleOf = (id) => (person(id).sex === 'F' ? 'wife' : 'husband'), other = (role) => (role === 'wife' ? 'husband' : 'wife');

  const place = {
    /** A parent: in the family the person is a child of, or in a new one when that place is taken. */
    parent(sub, who, get) {
      for (const fid of person(sub).childOf || []) {
        const f = family(fid);
        if (!f) continue;
        // a brother or sister has the same one waiting: one person, with both items
        const there = slots(who.sex).map((r) => person(f[r])).find((x) => x?.fresh && plain(x.name.full) === plain(who.name));
        if (there) return there.id;
        const free = slots(who.sex).find((r) => !f[r]);
        if (free) { const id = get(); join(fid, id, free); return id; }
      }
      const f = newFamily(), id = get();
      join(f.id, id, slots(who.sex)[0]);
      join(f.id, sub, 'child');
      return id;
    },
    /** A child: in the family the finding speaks of; else with this parent alone, beside the others like that. */
    child(sub, who, get, p) {
      const v = views[p.id], said = [v.hints?.pick, p.payload?.change?.family].find((x) => x && arr(person(sub).spouseIn).includes(x));
      const alone = () => arr(person(sub).spouseIn).map(family).find((f) => f?.fresh && !(f.husband && f.wife));
      const only = !person(sub).fresh && arr(v.change.families).length === 0 && !v.change.newFamily && arr(person(sub).spouseIn).length === 1 ? person(sub).spouseIn[0] : null;
      let fid = said || only || alone()?.id;
      if (!fid) { const f = newFamily(); join(f.id, sub, roleOf(sub)); fid = f.id; }
      const id = get();
      join(fid, id, 'child');
      return id;
    },
    /** A partner: the other parent of the children who lack one, when the records say so; else a couple of their own. */
    spouse(sub, who, get, p) {
      const v = views[p.id], said = v.hints?.pick && arr(person(sub).spouseIn).includes(v.hints.pick) ? family(v.hints.pick) : null, id = get();
      const free = said && ['husband', 'wife'].find((r) => !said[r]);
      if (free) { join(said.id, id, free); return id; }
      const f = newFamily(), role = person(sub).sex === 'U' || !person(sub).sex ? other(roleOf(id)) : roleOf(sub);
      join(f.id, sub, role); join(f.id, id, other(role));
      return id;
    },
  };

  // ---------- a place for each, those that hang on somebody after that somebody ----------
  let todo = [...shown].sort((a, b) => a.id - b.id), left = 0;
  while (todo.length) {
    const later = [];
    for (const p of todo) {
      const v = views[p.id], item = inside(p.id);
      if (p.kind === 'same-person') { for (const id of uniq(arr(p.payload?.people).map(alias)).filter(Boolean)) note(id, item); continue; }
      const waits = v.on?.waits ? placeOf(v.on.waits) : null;
      if (waits && !at.has(waits)) { later.push(p); continue; }
      const sub = waits ? at.get(waits) : alias(v.on?.person || p.payload?.person);
      if (!sub) { left++; continue; }
      const c = v.change, rel = c?.relative && !c.relative.same ? c.relative : null, spouse = c?.spouse && !c.spouse.same ? c.spouse : null, who = rel || spouse;
      if (!who) { note(sub, item); at.set(p.id, sub); continue; }
      // somebody who is in the tree already gets a new link; anybody else a card of their own
      const known = who.id ? alias(who.id) : null;
      if (who.id && !known) { left++; continue; }
      const id = place[rel ? rel.as : 'spouse'](sub, who, () => known || born(p, who), p);
      if (known) { note(sub, item); note(known, item); } else note(id, item);
      ties.push([sub, id]);
      at.set(p.id, id);
    }
    if (later.length === todo.length) { left += later.length; break; }
    todo = later;
  }

  // ---------- which belong in one chart ----------
  /** Parents, partners, children, brothers and sisters. */
  const near = (id) => {
    const p = person(id), out = [];
    for (const fid of arr(p.childOf)) { const f = family(fid); if (f) out.push(f.husband, f.wife, ...arr(f.children)); }
    for (const fid of arr(p.spouseIn)) { const f = family(fid); if (f) out.push(f.husband, f.wife, ...arr(f.children)); }
    return uniq(out).filter((x) => x && x !== id && person(x));
  };
  const heads = uniq([...mark.keys(), ...ties.flat()]), up = new Map(heads.map((id) => [id, id]));
  const find = (id) => { while (up.get(id) !== id) id = up.get(id); return id; };
  const tie = (a, b) => { const x = find(a), y = find(b); if (x !== y) up.set(y, x); };
  ties.forEach(([a, b]) => tie(a, b));
  const around = new Map(heads.map((id) => [id, near(id)]));
  for (const [id, list] of around) for (const x of list) if (up.has(x)) tie(id, x);

  const groups = new Map();
  for (const id of heads) { const k = find(id); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(id); }
  const charts = [...groups.values()].map((ids) => {
    const inIt = new Set(ids.flatMap((id) => [id, ...around.get(id)])), out = { people: {}, families: {} };
    for (const fid of uniq([...inIt].flatMap((id) => [...arr(person(id).childOf), ...arr(person(id).spouseIn)]))) {
      const f = family(fid), has = (id) => (inIt.has(id) ? id : null);
      if (!f) continue;
      const g = { ...f, husband: has(f.husband), wife: has(f.wife), children: arr(f.children).filter(has), news: arr(f.news) };
      if ([g.husband, g.wife, ...g.children].filter(Boolean).length > 1) out.families[fid] = g;
    }
    for (const id of inIt) { const p = person(id), here = (x) => arr(x).filter((fid) => out.families[fid]); out.people[id] = { ...p, childOf: here(p.childOf), spouseIn: here(p.spouseIn), items: mark.get(id) || [] }; }
    const all = Object.values(out.people), weight = (id) => (mark.get(id) || []).length + 2 * ties.filter(([a]) => a === id).length;   // who would get family before who has a detail to correct
    const root = ids.filter((id) => !person(id).fresh).sort((a, b) => weight(b) - weight(a))[0];
    return { root, ...out, fresh: all.filter((p) => p.fresh).length, marks: all.filter((p) => !p.fresh && p.items.length).length };
  });
  charts.sort((a, b) => b.fresh - a.fresh || b.marks - a.marks);
  return { charts, left };
}
