// What each item of the needs-you queue is about, for Admin → Research: the people in it, the finding
// it rests on, and the tree's value next to the record's. Worked out when the page asks, from the
// proposal's data and the tree as it is now, so an item reads the same however its text was written,
// and an old one as well as a new one. Values only, no sentences: the page says them in its language
// (site/js/views/admin-research-queue.js).
//
//   queueViews(db, { vfs, people, families, merged, proposals })
//   fixRows(db, id)          what an approved tree fix wrote in the change log
//     -> { views: { <proposal id>: { person, finding?, change?, changed? } }, cards: { <person id>: {…} } }

import { fieldsOf, parseDate, safeDate, dateInput, FIELD_LABEL } from '../person-fields.mjs';
import { undoneBy } from '../revert.mjs';
import { relativeLike, sameName } from '../tree-edit.mjs';

const DATES = new Set(['birthDate', 'deathDate']);
const arr = (x) => (Array.isArray(x) ? x : []);
const nameOf = (p, id = null) => p?.name?.full?.replace(/\//g, '').replace(/\s+/g, ' ').trim() || [p?.name?.given, p?.name?.surname].filter(Boolean).join(' ') || id;
const given = (p, id) => p?.name?.given || nameOf(p, id);
const typed = (s) => { try { return dateInput(parseDate(s)); } catch { return String(s ?? '').trim(); } };
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const marriageOf = (f) => arr(f?.events).find((e) => e?.type === 'marriage') || null;

/** The change-log rows of what approving tree fix `id` did, and whether all of it was undone since. */
export function fixRows(db, id) {
  const why = `research queue #${id}`;
  const rows = db.raw.prepare("SELECT id, action, detail FROM audit_log WHERE (action LIKE 'person.%' OR action = 'family.update') AND json_extract(detail, '$.why') LIKE ? ORDER BY id").all(`${why}%`)
    .map((r) => ({ ...r, detail: JSON.parse(r.detail) })).filter((r) => r.detail.why === why || r.detail.why.startsWith(`${why} `));
  const undone = undoneBy(db, rows.map((r) => r.id));
  return { rows, undone: rows.length > 0 && rows.every((r) => undone.has(r.id)) };
}

export function queueViews(db, { vfs, people = {}, families = {}, merged = {}, proposals = [] }) {
  const alias = (id) => (people[id] ? id : merged[id] || id);
  const familiesOf = (p) => arr(p?.spouseIn).map((id) => families[id]).filter(Boolean);
  const partnerIn = (f, id) => [f.husband, f.wife].find((x) => x && x !== id) || null;

  const cards = {};
  /** Who someone is, in a line: years, partners, parents, children. */
  const card = (raw) => {
    const id = alias(raw);
    const p = people[id];
    if (!p || cards[raw]) return;
    const own = familiesOf(p);
    cards[raw] = {
      id, name: nameOf(p, id), sex: p.sex || 'U', deceased: Boolean(p.isDeceased || p.death),
      born: p.birth?.date?.year || null, died: p.death?.date?.year || null,
      partners: own.map((f) => [f, partnerIn(f, id)]).filter(([, x]) => people[x]).map(([f, x]) => ({ name: nameOf(people[x], x), married: Boolean(marriageOf(f)) })),
      children: [...new Set(own.flatMap((f) => arr(f.children)))].filter((x) => people[x]).map((x) => given(people[x], x)),
      parents: arr(p.childOf).slice(0, 1).flatMap((fid) => [families[fid]?.husband, families[fid]?.wife]).filter((x) => people[x]).map((x) => nameOf(people[x], x)),
    };
  };

  const docs = new Map();
  const groupDoc = (g) => {
    if (!docs.has(g)) { let j = null; try { j = /^[a-z0-9-]+$/i.test(g || '') ? vfs.json(`research/${g}.json`) : null; } catch { /* shown as gone */ } docs.set(g, j); }
    return docs.get(g);
  };
  const findingOf = (x) => {
    const f = x.finding && Object.values(groupDoc(x.group)?.people || {}).flatMap((p) => arr(p.findings)).find((y) => y.id === x.finding);
    if (!f) return null;
    const images = arr(f.images).map((im) => ({ ...im, local: `research/${String(im?.file || '').replace(/^\.?\/?(data\/)?(research\/)?/, '')}` })).filter((im) => im.file && vfs.exists(im.local));
    return { id: f.id, title: f.title, kind: f.kind || null, eventType: f.eventType || null, date: f.date || null, place: f.place || null, description: f.description || null, quote: f.quote || null,
      confidence: f.confidence || null, secondaryOnly: Boolean(f.secondaryOnly), notOpened: arr(f.unverifiedSources).length > 0, conflictsWith: f.conflictsWith || null,
      sources: arr(f.sources).map(({ title, url, citation, repository }) => ({ title, url, citation, repository })),
      images: images.map(({ local, page, caption, kind, sourceUrl, rights }) => ({ local, ...(page && vfs.exists(`research/${page}`) ? { pageLocal: `research/${page}` } : {}), caption, kind, sourceUrl, rights })) };
  };

  /** What a proposed change would do: each value in the tree next to the record's. */
  const changeOf = (personId, change) => {
    const id = alias(personId), p = people[id];
    if (!p || !change) return null;
    const now = fieldsOf(p);
    const out = { fields: [], spouse: null, marriage: null, relative: null, families: [] };
    for (const [field, to] of Object.entries(change.fields || {})) {
      if (!(field in FIELD_LABEL)) continue;
      const isDate = DATES.has(field);
      out.fields.push({ field, date: isDate, from: isDate ? (now[field] ? safeDate(now[field]) : null) : now[field], to: isDate ? (to ? safeDate(to) : null) : to, same: same(now[field], isDate ? typed(to) : to) });
    }
    const own = familiesOf(p);
    let couple = null;
    if (typeof change.spouse === 'string') {
      const sid = alias(change.spouse);
      couple = own.find((f) => partnerIn(f, id) === sid) || null;
      card(change.spouse);
      out.spouse = { id: sid, name: nameOf(people[sid], sid), sex: people[sid]?.sex || 'U', born: people[sid]?.birth?.date || null, same: Boolean(couple) };
    } else if (change.spouse) {
      const s = change.spouse;
      out.spouse = { id: null, name: [s.given, s.surname].filter(Boolean).join(' '), sex: s.sex || 'U', born: s.birthDate ? safeDate(s.birthDate) : null, same: false };
    } else if (own.length === 1) couple = own[0];
    if (change.marriage) {
      const e = marriageOf(couple), m = change.marriage, place = e?.placeLabel || e?.place || '';
      out.marriage = { from: e ? { date: e.date || null, place: place || null } : null, to: { date: m.date ? safeDate(m.date) : null, place: m.place || null },
        same: Boolean(e) && (!m.date || same(dateInput(e.date), typed(m.date))) && (!m.place || same(place, m.place)) };
    }
    // a new partner for someone who is the only parent of children in the tree: theirs, or a later partner?
    if (out.spouse && !out.spouse.same && !change.family) {
      out.families = own.filter((f) => !(f.husband && f.wife) && arr(f.children).length).map((f) => ({ id: f.id, children: f.children.map((c) => given(people[c], c)) }));
    }
    if (change.relative) {
      // a parent or child: who they are, whether the tree has them there, and who else in it they could be
      const { as, person: who } = change.relative, known = typeof who === 'string' ? alias(who) : null, k = people[known];
      if (known) card(who);
      const get = { person: (x) => people[x] || null, family: (x) => families[x] || null };
      const there = relativeLike(get, p, as, known || who);
      out.relative = { as, id: known, name: known ? nameOf(k, known) : [who.given, who.surname].filter(Boolean).join(' '), sex: (known ? k?.sex : who.sex) || 'U',
        born: known ? k?.birth?.date || null : who.birthDate ? safeDate(who.birthDate) : null, died: known ? k?.death?.date || null : who.deathDate ? safeDate(who.deathDate) : null, same: Boolean(there),
        now: [...new Set((as === 'parent' ? arr(p.childOf) : arr(p.spouseIn)).map((x) => families[x]).filter(Boolean).flatMap((f) => (as === 'parent' ? [f.husband, f.wife] : arr(f.children))))].filter((x) => people[x]).map((x) => nameOf(people[x], x)),
        alike: known || there ? [] : Object.entries(people).filter(([x, q]) => x !== id && sameName(fieldsOf(q), who)).slice(0, 3).map(([x, q]) => ({ id: x, name: nameOf(q, x), born: q.birth?.date?.year || null, died: q.death?.date?.year || null })) };
      // whose child, when the person has families: with which partner, or somebody who is not in the tree
      if (as === 'child' && !there && !change.family) out.families = own.map((f) => ({ id: f.id, partner: people[partnerIn(f, id)] ? nameOf(people[partnerIn(f, id)]) : null, children: arr(f.children).filter((c) => people[c]).map((c) => given(people[c], c)) }));
    }
    out.same = [...out.fields, out.spouse, out.marriage, out.relative].filter(Boolean).every((x) => x.same);
    return out;
  };

  /** What an approved tree fix changed, with the values from before (from the change log). */
  const changedBy = (p) => {
    const { rows, undone } = fixRows(db, p.id);
    const fields = rows.filter((r) => r.action === 'person.update').flatMap((r) => Object.entries(r.detail.changes || {}))
      .map(([field, c]) => (DATES.has(field) ? { field, date: true, from: c.from ? safeDate(c.from) : null, to: c.to ? safeDate(c.to) : null } : { field, date: false, from: c.from, to: c.to }));
    const spouse = p.payload?.change?.spouse, relative = p.payload?.change?.relative?.person;
    const called = (x) => (x ? (typeof x === 'string' ? nameOf(people[alias(x)], x) : [x.given, x.surname].filter(Boolean).join(' ')) : null);
    return { undone, fields, spouse: called(spouse), relative: called(relative), marriage: rows.some((r) => r.action === 'family.update') || Boolean(p.payload?.change?.marriage) };
  };

  const views = {};
  for (const p of proposals) {
    const x = p.payload || {};
    const ids = [...new Set([x.person, ...arr(x.people)].filter((id) => typeof id === 'string'))];
    ids.forEach(card);
    const applied = arr(x.applied?.lines).length > 0;
    views[p.id] = { people: ids, finding: findingOf(x), change: x.change && !applied ? changeOf(x.person, x.change) : null, ...(applied ? { changed: changedBy(p) } : {}) };
  }
  return { views, cards, card };
}
