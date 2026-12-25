// Two records of the same person: finding them, comparing them, merging them, and undoing a merge.
//
//   findDuplicates(tree, { dismissed })   likely pairs: [{ a, b, score, reasons[] }] (most likely first)
//   comparePeople(ed, keepId, otherId)    what a merge would do: the details that differ, the families
//   mergePeople(ed, keepId, otherId, { take })   merge `other` into `keep` (in the editor's transaction)
//   undoMerge(ed, detail, opts)           put both back as they were (core/revert.mjs)
//
// A merge keeps one person (its id, and its details unless `take` says to use the other's) and moves
// the other's life events, sources, other names, photos, family links and photo tags to it. Families
// that become the same (the same two partners; the same parents of the kept person) are merged too.
// The id that went is kept as an alias in the tree document (tree.merged), so old links and the
// research files still find the person. The rows as they were are kept in the log, so an undo puts
// back exactly what was there, as long as nothing touched by the merge was changed since.

import crypto from 'node:crypto';
import { fold } from './text.mjs';
import { bad, nameOf } from './tree-edit.mjs';
import { mediaId } from './tree-shape.mjs';

/** The details a merge can take from either person, and how the comparison names them. */
const MERGE_PARTS = {
  name: 'Name', sex: 'Sex', birth: 'Birth', death: 'Death', about: 'About',
};

// ---------- finding likely duplicates ----------

const nameKey = (s) => fold(s).replace(/aa/g, 'a').replace(/\s+/g, ' ');
const firstGiven = (p) => nameKey(p.name?.given || '').split(' ')[0] || '';
const surnames = (p) => [p.name?.surname, p.name?.marriedSurname, ...(p.otherNames || []).map((n) => n.surname)].map(nameKey).filter(Boolean);
const yearOf = (e) => (Number.isInteger(e?.date?.year) ? e.date.year : null);
const placeKey = (e) => nameKey(e?.placeLabel || e?.place || '').split(' ')[0] || '';

export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Likely duplicates in a tree (tree.people, tree.families): the same first given name and surname,
 * and birth and death years that fit (within 2 years) — or, without years to compare, the same
 * parents or a partner of the same name. Not two people who are each other's parent, child or
 * partner. dismissed: pair keys ("a|b") someone said are not the same person.
 */
export function findDuplicates(tree, { dismissed = [] } = {}) {
  const skip = new Set(dismissed);
  const people = Object.values(tree.people || {});
  const fam = (id) => tree.families?.[id];
  const parentsOf = (p) => new Set((p.childOf || []).flatMap((fid) => [fam(fid)?.husband, fam(fid)?.wife]).filter(Boolean));
  const partnersOf = (p) => new Set((p.spouseIn || []).flatMap((fid) => [fam(fid)?.husband, fam(fid)?.wife]).filter((x) => x && x !== p.id));
  const childrenOf = (p) => new Set((p.spouseIn || []).flatMap((fid) => fam(fid)?.children || []));
  const partnerNames = (p) => new Set([...partnersOf(p)].map((id) => tree.people[id]).filter(Boolean).map((q) => `${firstGiven(q)} ${nameKey(q.name?.surname || '')}`));

  const groups = new Map();
  for (const p of people) {
    const g = firstGiven(p);
    if (!g) continue;
    for (const s of new Set(surnames(p))) {
      const k = `${g}|${s}`;
      (groups.get(k) || groups.set(k, []).get(k)).push(p);
    }
  }
  const out = new Map();
  for (const list of groups.values()) {
    if (list.length < 2 || list.length > 60) continue;   // a very common name: too many to compare usefully
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const key = pairKey(a.id, b.id);
      if (out.has(key) || skip.has(key)) continue;
      if (parentsOf(a).has(b.id) || parentsOf(b).has(a.id) || partnersOf(a).has(b.id)) continue;
      if (a.sex && b.sex && a.sex !== 'U' && b.sex !== 'U' && a.sex !== b.sex) continue;
      const reasons = ['the same name'];
      let score = 1;
      const by = [yearOf(a.birth), yearOf(b.birth)], dy = [yearOf(a.death), yearOf(b.death)];
      if (by[0] != null && by[1] != null) {
        if (Math.abs(by[0] - by[1]) > 2) continue;
        score += by[0] === by[1] ? 3 : 1;
        reasons.push(by[0] === by[1] ? `both born ${by[0]}` : `born ${by[0]} and ${by[1]}`);
        if (a.birth?.date?.iso && a.birth.date.iso === b.birth?.date?.iso && a.birth.date.iso.length === 10) { score += 2; reasons[reasons.length - 1] = `both born ${a.birth.date.iso}`; }
      }
      if (dy[0] != null && dy[1] != null) {
        if (Math.abs(dy[0] - dy[1]) > 2) continue;
        score += dy[0] === dy[1] ? 2 : 1;
        reasons.push(dy[0] === dy[1] ? `both died ${dy[0]}` : `died ${dy[0]} and ${dy[1]}`);
      }
      const pa = parentsOf(a), pb = parentsOf(b);
      const sameParents = [...pa].some((x) => pb.has(x));
      if (sameParents) { score += 2; reasons.push('the same parents'); }
      const na = partnerNames(a), nb = partnerNames(b);
      const samePartner = [...na].some((x) => nb.has(x)) || [...partnersOf(a)].some((x) => partnersOf(b).has(x));
      if (samePartner) { score += 2; reasons.push('a partner of the same name'); }
      if (placeKey(a.birth) && placeKey(a.birth) === placeKey(b.birth)) { score += 1; reasons.push('born in the same place'); }
      const years = (by[0] != null && by[1] != null) || (dy[0] != null && dy[1] != null);
      if (!years && !sameParents && !samePartner) continue;
      // two children of the same parents, both with years: a child named after one who died young
      if (sameParents && by[0] != null && by[1] != null && by[0] !== by[1]) continue;
      const shared = [...childrenOf(a)].some((x) => childrenOf(b).has(x));
      if (shared) { score += 2; reasons.push('the same children'); }
      out.set(key, { a: a.id, b: b.id, score, reasons });
    }
  }
  return [...out.values()].sort((x, y) => y.score - x.score || x.a.localeCompare(y.a));
}

/** Short facts about a person, for lists and the comparison: { id, name, years, born, died, parents, partners }. */
export function personFacts(tree, id) {
  const p = tree.people?.[id];
  if (!p) return null;
  const fam = (fid) => tree.families?.[fid];
  const names = (ids) => ids.filter(Boolean).map((x) => nameOf(tree.people[x])).filter(Boolean);
  const ev = (e) => [e?.date?.raw, e?.placeLabel || e?.place].filter(Boolean).join(', ');
  return {
    id, name: nameOf(p), sex: p.sex || 'U',
    years: [yearOf(p.birth), yearOf(p.death)].some((x) => x != null) ? `${yearOf(p.birth) ?? '?'}–${yearOf(p.death) ?? (p.isDeceased ? '?' : '')}` : '',
    born: ev(p.birth), died: ev(p.death),
    parents: names((p.childOf || []).flatMap((fid) => [fam(fid)?.husband, fam(fid)?.wife])),
    partners: names((p.spouseIn || []).flatMap((fid) => [fam(fid)?.husband, fam(fid)?.wife]).filter((x) => x !== id)),
    children: (p.spouseIn || []).reduce((n, fid) => n + (fam(fid)?.children?.length || 0), 0),
    photos: (p.media || []).length,
    events: (p.events || []).length,
    source: p.source || null,
  };
}

// ---------- comparing and merging ----------

const evOf = (p, type) => (p.events || []).find((e) => e?.type === type) || null;
const evText = (e) => (e ? [e.date?.raw, e.placeLabel || e.place].filter(Boolean).join(', ') : '');
const aboutText = (p) => (typeof p.about === 'string' ? p.about : Array.isArray(p.about) ? p.about.join('\n\n') : '').trim();
const partText = {
  name: (p) => nameOf(p) || '',
  sex: (p) => ({ M: 'male', F: 'female' }[p.sex] || ''),
  birth: (p) => evText(evOf(p, 'birth')),
  death: (p) => evText(evOf(p, 'death')),
  about: (p) => aboutText(p),
};

/** The ids of everybody a person descends from. */
function ancestors(ed, p) {
  const seen = new Set(), left = [p];
  while (left.length) for (const fid of left.pop()?.childOf || []) {
    const f = ed.family(fid);
    for (const id of [f?.husband, f?.wife]) if (id && !seen.has(id)) { seen.add(id); left.push(ed.person(id)); }
  }
  return seen;
}

/** How two people relate in the tree, when they do: a merge of them is refused. */
function closeRelation(ed, a, b) {
  for (const fid of a.childOf) { const f = ed.family(fid); if (f && (f.husband === b.id || f.wife === b.id)) return `${nameOf(b)} is a parent of ${nameOf(a)}`; }
  for (const fid of b.childOf) { const f = ed.family(fid); if (f && (f.husband === a.id || f.wife === a.id)) return `${nameOf(a)} is a parent of ${nameOf(b)}`; }
  for (const fid of a.spouseIn) { const f = ed.family(fid); if (f && (f.husband === b.id || f.wife === b.id)) return `${nameOf(a)} and ${nameOf(b)} are partners`; }
  // a grandparent and a grandchild often share a name: merged, somebody would be their own ancestor
  if (ancestors(ed, a).has(b.id)) return `${nameOf(b)} is an ancestor of ${nameOf(a)}`;
  if (ancestors(ed, b).has(a.id)) return `${nameOf(a)} is an ancestor of ${nameOf(b)}`;
  return null;
}

/**
 * What a merge of `otherId` into `keepId` would do: { keep, other, differ: [{ part, label, keep, other }],
 * adds: [lines], refused? }. differ: the details both have, with different values (the merge keeps the
 * kept person's, unless take[part] = 'other'); adds: what comes over from the other person.
 */
export function comparePeople(ed, keepId, otherId) {
  if (keepId === otherId) throw bad('That is the same person.');
  const keep = ed.person(keepId), other = ed.person(otherId);
  if (!keep || !other) throw bad(`There is no person ${keep ? otherId : keepId} in the tree.`, 404);
  const differ = [];
  for (const [part, label] of Object.entries(MERGE_PARTS)) {
    const k = partText[part](keep), o = partText[part](other);
    if (k && o && k !== o) differ.push({ part, label, keep: k, other: o });
  }
  const adds = [];
  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  const extra = (other.events || []).filter((e) => !['birth', 'death'].includes(e?.type) && !(keep.events || []).some((x) => sameEvent(x, e)));
  if (extra.length) adds.push(n(extra.length, 'life event', 'life events'));
  for (const part of Object.keys(MERGE_PARTS)) if (!partText[part](keep) && partText[part](other)) adds.push(`the ${MERGE_PARTS[part].toLowerCase()}: ${partText[part](other).slice(0, 80)}`);
  const media = (other.media || []).filter((m) => !(keep.media || []).some((x) => mediaId(x) === mediaId(m)));
  if (media.length) adds.push(n(media.length, 'photo or file', 'photos and files'));
  if ((other.sources || []).length) adds.push(n(other.sources.length, 'source', 'sources'));
  const links = [...other.childOf.map(() => 'child'), ...other.spouseIn.map(() => 'partner')];
  if (links.length) adds.push(`the family links (${n(other.childOf.length, 'family as a child', 'families as a child')}, ${n(other.spouseIn.length, 'as a partner', 'as a partner')})`);
  const refused = closeRelation(ed, keep, other);
  return { keep: keepId, other: otherId, keepName: nameOf(keep), otherName: nameOf(other), differ, adds, ...(refused ? { refused } : {}) };
}

const sameEvent = (a, b) => a?.type === b?.type && (a?.date?.raw || '') === (b?.date?.raw || '') && fold(a?.placeLabel || a?.place || '') === fold(b?.placeLabel || b?.place || '') && (a?.value || '') === (b?.value || '');
const unionBy = (a, b, key) => {
  const have = new Set((a || []).map(key));
  return [...(a || []), ...(b || []).filter((x) => !have.has(key(x)))];
};
const json = (x) => JSON.stringify(x);
const hash = (x) => crypto.createHash('sha256').update(json(x)).digest('hex');

/** The kept person's data with the other's merged in (both as ed.person gives them). */
function mergedPerson(keep, other, take) {
  const p = structuredClone(keep);
  const from = (part) => (take[part] === 'other' ? other : keep);
  // name: the other's full name stays as another name
  const nameSrc = from('name'), nameOther = nameSrc === keep ? other : keep;
  p.name = structuredClone(nameSrc.name || {});
  if (!p.name.full && !p.name.given && !p.name.surname) p.name = structuredClone(nameOther.name || {});
  p.otherNames = unionBy(keep.otherNames, other.otherNames, (n) => fold(n?.full || ''));
  if (nameOf(nameOther) && fold(nameOf(nameOther)) !== fold(nameOf(p)) && !p.otherNames.some((n) => fold(n.full) === fold(nameOf(nameOther)))) {
    p.otherNames.push({ full: nameOf(nameOther), given: nameOther.name?.given, surname: nameOther.name?.surname, note: 'from a merged duplicate' });
  }
  if (!p.otherNames.length) delete p.otherNames;
  for (const k of ['marriedSurname', 'nickname']) if (!p.name[k] && nameOther.name?.[k]) p.name[k] = nameOther.name[k];
  // sex: one that is known
  const sexes = [from('sex').sex, keep.sex, other.sex].filter((s) => s === 'M' || s === 'F');
  p.sex = sexes[0] || keep.sex || 'U';
  // birth and death: the chosen one's (or whichever has one); every other event of both, once
  const pick = (type) => {
    const a = evOf(from(type), type), b = evOf(from(type) === keep ? other : keep, type);
    return a || b;
  };
  const birth = pick('birth'), death = pick('death');
  const rest = unionBy((keep.events || []).filter((e) => !['birth', 'death'].includes(e?.type)), (other.events || []).filter((e) => !['birth', 'death'].includes(e?.type)), (e) => json([e.type, e.date?.raw || '', fold(e.placeLabel || e.place || ''), e.value || '']));
  p.events = [...(birth ? [birth] : []), ...rest, ...(death ? [death] : [])];
  p.isDeceased = Boolean(keep.isDeceased || other.isDeceased || death);
  if (p.isDeceased) p.probablyLiving = false;
  // about: the chosen text, or both when only one was chosen by default and they differ
  const ak = aboutText(keep), ao = aboutText(other);
  p.about = take.about === 'other' ? ao || ak : ak && ao && ak !== ao && take.about !== 'keep' ? `${ak}\n\n${ao}` : ak || ao || null;
  if (!keep.story && other.story) p.story = other.story;
  // lists: once each
  for (const k of ['sources', 'attributes', 'notes', 'links', 'occupations']) {
    if (!Array.isArray(keep[k]) && !Array.isArray(other[k])) continue;
    p[k] = unionBy(Array.isArray(keep[k]) ? keep[k] : [], Array.isArray(other[k]) ? other[k] : [], json);
  }
  // how the person is a child of each family: the kept person's, then the other's for the families that come over
  const kinds = { ...(other.parentKinds || {}), ...(keep.parentKinds || {}) };
  if (Object.keys(kinds).length) p.parentKinds = kinds;
  for (const k of ['contact', 'extIds']) {
    if (other[k] && typeof other[k] === 'object' && !Array.isArray(other[k])) p[k] = { ...other[k], ...(keep[k] || {}) };
  }
  // photos: once each; a photo that names the other person names the kept one
  p.media = unionBy(keep.media, other.media, (m) => mediaId(m) || json(m))
    .map((m) => (m.tagged ? { ...m, tagged: [...new Set(m.tagged.map((t) => (t === other.id ? keep.id : t)))] } : m));
  return p;
}

/** Merge family `dupId` into `intoId` (the same partners): children, events and photos move over. */
function mergeFamilies(ed, intoId, dupId) {
  const into = ed.family(intoId), dup = ed.family(dupId);
  if (!into || !dup) return;
  for (const c of dup.children) {
    // an adopted child stays adopted: the kind is kept by family
    const p = ed.person(c), kind = p?.parentKinds?.[dupId];
    ed.unlink(dupId, c, 'child');
    if (!into.children.includes(c)) ed.link(intoId, c, 'child');
    if (!kind) continue;
    const q = ed.person(c), { [dupId]: _gone, ...kinds } = { ...p.parentKinds, ...(q.parentKinds || {}) };
    q.parentKinds = { [intoId]: kind, ...kinds };
    ed.putPerson(q);
  }
  const events = [...(into.events || [])];
  for (const e of dup.events || []) if (!events.some((x) => x.type === e.type)) events.push(e);
  into.events = events;
  ed.putFamily(into);
  ed.putMedia('family', intoId, unionBy(into.media, dup.media, (m) => mediaId(m) || json(m)));
  for (const r of ['husband', 'wife']) if (dup[r]) ed.unlink(dupId, dup[r], r);
  ed.deleteFamily(dupId);
}

/**
 * Merge person `otherId` into `keepId`. take: { name|sex|birth|death|about: 'keep' | 'other' } for
 * the details both have. Returns { keep, merged: otherId, families: [ids of families merged away] }.
 */
export function mergePeople(ed, keepId, otherId, { take = {}, why = null } = {}) {
  const cmp = comparePeople(ed, keepId, otherId);
  if (cmp.refused) throw bad(`These two cannot be one person: ${cmp.refused}.`);
  for (const [k, v] of Object.entries(take || {})) {
    if (!(k in MERGE_PARTS) || !['keep', 'other'].includes(v)) throw bad(`take: give ${Object.keys(MERGE_PARTS).join(', ')} as keep or other.`);
  }
  const keep = ed.person(keepId), other = ed.person(otherId);
  // everything the merge may touch, as it is now, for an undo
  const families = [...new Set([...keep.childOf, ...keep.spouseIn, ...other.childOf, ...other.spouseIn])];
  const owners = ed.taggedIn(otherId);
  const touched = {
    people: [keepId, otherId, ...owners.filter((o) => o.kind === 'person').map((o) => o.id)],
    families: [...new Set([...families, ...owners.filter((o) => o.kind === 'family').map((o) => o.id)])],
  };
  const before = ed.snapshot(touched);
  const mergedBefore = ed.doc('merged');

  // the person
  const p = mergedPerson(keep, other, take);
  ed.putPerson(p);
  ed.putMedia('person', keepId, p.media);
  // the family links: the other's memberships become the kept person's
  for (const fid of other.childOf) {
    if (keep.childOf.includes(fid)) ed.unlink(fid, otherId, 'child'); else ed.moveMember(fid, 'child', otherId, keepId);
  }
  for (const fid of other.spouseIn) {
    const f = ed.family(fid);
    const role = f.husband === otherId ? 'husband' : 'wife';
    if (keep.spouseIn.includes(fid)) ed.unlink(fid, otherId, role); else ed.moveMember(fid, role, otherId, keepId);
  }
  // photos of others that name the other person
  for (const o of owners) {
    if (o.kind === 'person' && (o.id === keepId || o.id === otherId)) continue;   // the merged person's own photos are done
    const x = o.kind === 'person' ? (o.id === keepId ? ed.person(keepId) : ed.person(o.id)) : ed.family(o.id);
    if (!x) continue;
    ed.putMedia(o.kind, o.id, x.media.map((m) => (m.tagged ? { ...m, tagged: [...new Set(m.tagged.map((t) => (t === otherId ? keepId : t)))] } : m)));
  }
  const tags = ed.moveTags(otherId, keepId);
  ed.deletePerson(otherId);

  // families that are now the same: the same two partners, or the kept person a child of the same parents twice
  const mergedFamilies = [];
  const now = () => ed.person(keepId);
  const pairs = (ids, key) => {
    const seen = new Map();
    for (const fid of ids) {
      const f = ed.family(fid);
      if (!f) continue;
      const k = key(f);
      if (!k) continue;
      if (seen.has(k)) { mergeFamilies(ed, seen.get(k), fid); mergedFamilies.push(fid); } else seen.set(k, fid);
    }
  };
  pairs(now().spouseIn, (f) => { const partner = f.husband === keepId ? f.wife : f.husband; return partner ? `${partner}` : null; });
  pairs(now().childOf, (f) => (f.husband || f.wife ? `${f.husband}|${f.wife}` : null));
  for (const fid of families) if (!mergedFamilies.includes(fid)) ed.dropIfEmpty(fid);

  // the id that went points to the one kept (and so do ids merged into it before)
  const merged = { ...(mergedBefore || {}) };
  for (const [k, v] of Object.entries(merged)) if (v === otherId) merged[k] = keepId;
  merged[otherId] = keepId;
  ed.setDoc('merged', merged);

  const after = hash(ed.snapshot(touched));
  ed.audit('person.merge', 'person', keepId, {
    name: nameOf(p), merged: { id: otherId, name: nameOf(other) }, take, differ: cmp.differ, families: mergedFamilies,
    before, after, touched, tags, mergedBefore: mergedBefore ?? null, ...(why ? { why } : {}),
  });
  return { keep: keepId, merged: otherId, families: mergedFamilies };
}

/** Undo a merge from its log entry: refused when something it touched was changed since. */
export function undoMerge(ed, d, { reverts = null } = {}) {
  if (hash(ed.snapshot(d.touched)) !== d.after) {
    throw bad(`${d.name} or a family of theirs was changed after the merge, so it cannot be undone here.`, 409);
  }
  ed.restore(d.before);
  ed.moveTags(d.touched.people[0], d.merged.id, d.tags || []);
  ed.setDoc('merged', d.mergedBefore || undefined);
  ed.audit('person.unmerge', 'person', d.touched.people[0], { name: d.name, merged: d.merged, ...(reverts ? { reverts } : {}) });
}

/** A log entry's detail as the site gets it: without what a merge, a changed person or a role keeps only for an undo. */
export const shownDetail = (row) => (row?.action === 'person.update' && row.detail?.was ? { ...row, detail: { ...row.detail, was: undefined } }
  : (row?.action === 'person.merge' || row?.action?.startsWith('role.')) && row.detail ? { ...row, detail: { ...row.detail, before: undefined, after: undefined, touched: undefined } } : row);

/** Pairs someone said are not the same person (tree_meta). */
export const dismissedPairs = (db) => {
  const r = db.raw.prepare("SELECT value FROM tree_meta WHERE key = 'notDuplicates'").get();
  return r ? JSON.parse(r.value) : [];
};
export function dismissPair(db, a, b, actor) {
  const list = new Set(dismissedPairs(db));
  const key = pairKey(a, b);
  if (list.has(key)) return false;
  list.add(key);
  db.raw.prepare("INSERT INTO tree_meta (key, value) VALUES ('notDuplicates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([...list]));
  db.audit(actor, 'duplicates.dismiss', 'person', a, { pair: [a, b] });
  return true;
}
