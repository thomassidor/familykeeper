// What each item of the needs-you queue is about, for Admin → Research runs: the people in it, the finding
// it rests on, and the tree's value next to the record's. Worked out when the page asks, from the
// proposal's data and the tree as it is now, so an item reads the same however its text was written,
// and an old one as well as a new one. Values only, no sentences: the page says them in its language
// (site/js/views/admin-research-queue.js).
//
//   queueViews(db, { vfs, people, families, merged, proposals })
//   fixRows(db, id)          what an approved tree fix wrote in the change log
//     -> { views: { <proposal id>: { person, finding?, change?, changed?, certainty?, size? } }, cards: { <person id>: {…} } }
//   certaintyOf(finding, payload, reading)   how sure an item is, and what that rests on
//   stampOf(change)          what the page showed of a tree fix, as a short code: the same while the tree says the same

import { createHash } from 'node:crypto';
import { fieldsOf, parseDate, safeDate, dateInput, FIELD_LABEL } from '../person-fields.mjs';
import { undoneBy } from '../revert.mjs';
import { keptFor } from '../change-stamp.mjs';
import { FAMILY_PARTS, relativeLike, sameName } from '../tree-edit.mjs';
import { personFacts, comparePeople } from '../merge-people.mjs';
import { isStored, readTree } from '../tree-store.mjs';
import { getLead, restsOnCopy, isConclusion } from './store.mjs';
import { shownIn, groupOf } from './questions.mjs';
import { sizeOf } from './change-size.mjs';
import { hintsOf } from './whose-child.mjs';
import { subjectOfFix, linesOf } from './lines.mjs';
import { versionsOf, withinOf } from './versions.mjs';

const DATES = new Set(['birthDate', 'deathDate']);
const arr = (x) => (Array.isArray(x) ? x : []);
const nameOf = (p, id = null) => p?.name?.full?.replace(/\//g, '').replace(/\s+/g, ' ').trim() || [p?.name?.given, p?.name?.surname].filter(Boolean).join(' ') || id;
const given = (p, id) => p?.name?.given || nameOf(p, id);
const typed = (s) => { try { return dateInput(parseDate(s)); } catch { return String(s ?? '').trim(); } };
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const marriageOf = (f) => arr(f?.events).find((e) => e?.type === 'marriage') || null;

// what approved tree fixes did, by fix; the change log is read once for all of them, as it is long
const loggedFor = keptFor((db) => {
  const out = new Map();
  for (const r of db.prepare("SELECT id, action, detail, json_extract(detail, '$.why') why FROM audit_log WHERE (action LIKE 'person.%' OR action = 'family.update') AND json_extract(detail, '$.why') LIKE 'research queue #%' ORDER BY id").all()) {
    const fix = r.why.match(/^research queue #(\d+)(?: |$)/)?.[1];
    if (fix) (out.get(fix) || out.set(fix, []).get(fix)).push({ id: r.id, action: r.action, detail: r.detail });
  }
  return out;
});
/** The change-log rows of what approving tree fix `id` did, and whether all of it was undone since. */
export function fixRows(db, id) {
  const rows = (loggedFor(db).get(String(id)) || []).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
  const undone = undoneBy(db, rows.map((r) => r.id));
  return { rows, undone: rows.length > 0 && rows.every((r) => undone.has(r.id)) };
}

const LEVEL = { confirmed: 'sure', probable: 'strong', possible: 'unsure' };
/**
 * How sure an item is, in one word, and what speaks for and against it: the researcher's own rating, unless a check
 * found something that does not fit (then "doubt"). reading: the latest second reading's comparison (compareReading).
 * { level: sure | strong | unsure | doubt, claimed: the researcher's rating as a level, checks: [{ code, sign: + | - | !, … }] },
 * the worst first; null when no finding and no rating say anything. -: neither for nor against.
 */
export function certaintyOf(f, x = {}, reading = null) {
  // a typed copy can be misread: until somebody has seen the original it is never sure
  const copy = Boolean(f?.copyOnly) && !reading?.agree, says0 = LEVEL[x.confidence || f?.confidence] || null;
  const claimed = copy && says0 === 'sure' ? 'strong' : says0;
  if (!f && !claimed) return null;
  const checks = [];
  const add = (sign, code, more = {}) => checks.push({ code, sign, ...more });
  const agrees = Boolean(reading?.agree);
  const fields = arr(x.opinion?.parts).filter((o) => !FAMILY_PARTS.includes(o.part));
  const says = (r) => fields.some((o) => arr(o.reasons).includes(r));
  // a reading can agree with the finding and still say otherwise about the value for the tree, or not give it
  const partly = agrees && (says('reading-differs') ? 'reading-differs' : says('reading-silent') ? 'reading-partly' : null);
  if (reading && !agrees && !reading.picture) add('!', reading.unreadable ? 'reading-missing' : 'reading-differs');
  if (partly === 'reading-differs') add('!', partly);
  if (arr(x.missing).length && !agrees) add('!', 'page-lacks', { what: arr(x.missing) });
  if (says('conflict') || arr(x.basis).length) add('!', 'conflict');
  const doubt = checks.length > 0;
  if (f?.secondaryOnly) add('!', 'trees-only');
  if (f?.notOpened) add('!', 'not-opened');
  if (copy) add('!', 'copy-only', { planned: Boolean(f.originalPlanned) });
  // it follows from other findings: they have the records, so nothing here is missing
  const follows = isConclusion(f);
  if (follows) add('+', 'follows', { n: new Set(f.sources.map((s) => s.finding)).size });
  else if (partly) { if (partly === 'reading-partly') add('-', partly); } else if (agrees) add(arr(reading.compared).length ? '+' : '-', arr(reading.compared).length ? 'reading-agrees' : 'reading-silent', { what: arr(reading.compared) });
  else if (f && !reading && !copy) add('-', arr(f.images).length ? 'no-reading' : 'no-image');
  if (follows) { /* its findings are counted above */ } else if (fields.length) { const n = Math.min(...fields.map((o) => o.records || 0)); add(n > 1 ? '+' : n ? '-' : '!', 'records', { n }); }
  else if (arr(f?.sources).length) add('-', 'sources', { n: new Set(f.sources.map((s) => s.record || s.url || s.title)).size });
  const order = '!+-';
  return { level: doubt ? 'doubt' : claimed || 'unsure', claimed, checks: checks.sort((a, b) => order.indexOf(a.sign) - order.indexOf(b.sign)) };
}

/** Can a tree fix be approved from the list, with others? Not when it is in doubt, is a text to read first, or adds a second father or mother. */
const plainYes = (c, certainty) => Boolean(c) && !c.same && ['sure', 'strong', 'unsure'].includes(certainty?.level)
  && !c.relative?.second && !c.fields.some((x) => ['story', 'about'].includes(x.field)) && Boolean(c.fields.length || c.spouse || c.marriage || c.relative);

/**
 * What the owner has to say with a yes: 'family' (whose child, whose parent) and 'alike' (that it is not the person like
 * them the tree has already).
 */
export const asksOf = (c) => [...(c?.families?.length ? ['family'] : []), ...(c?.relative?.alike?.length ? ['alike'] : [])];

/**
 * The change as the page showed it, without who else is a parent or child: that differs once the mother is added after
 * the father. Nor the families to choose from: the answer names one, and it is looked up again (decideTogether).
 */
export function stampOf(c) {
  const { relative, families, ...rest } = c || {};
  return createHash('sha256').update(JSON.stringify([rest, relative ? { ...relative, now: undefined } : null])).digest('hex').slice(0, 16);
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
      confidence: f.confidence || null, secondaryOnly: Boolean(f.secondaryOnly), copyOnly: restsOnCopy(db, f), originalPlanned: ['ready', 'waiting', 'needs-human'].includes(x.original?.lead && getLead(db, x.original.lead)?.state), notOpened: arr(f.unverifiedSources).length > 0, conflictsWith: f.conflictsWith || null,
      sources: arr(f.sources).map(({ title, url, citation, repository, finding, quote, credit, creditUrl, terms }) => ({ title, url, citation, repository, ...(credit || terms ? { credit, creditUrl, terms } : {}), ...(finding ? { finding, quote } : {}) })),
      images: images.map(({ local, page, caption, kind, sourceUrl, rights }) => ({ local, ...(page && vfs.exists(`research/${page}`) ? { pageLocal: `research/${page}` } : {}), caption, kind, sourceUrl, rights })) };
  };

  /** What a question asks them to look at. */
  const shownWith = (x) => {
    return arr(shownIn(x, groupDoc)).map((finding) => findingOf({ group: x.group || groupOf(finding), finding })).filter((f) => f?.images.length).map(({ id, title, images, sources }) => ({ id, title, images, sources }));
  };

  /** What a proposed change would do: each value in the tree next to the record's. */
  const changeOf = (personId, change, notYet = null) => {
    const id = alias(personId), p = notYet || people[id];
    if (!p || !change) return null;
    const now = fieldsOf(p);
    const out = { fields: [], spouse: null, marriage: null, relative: null, notParents: null, families: [] };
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
      out.spouse = { id: sid, name: nameOf(people[sid], sid), sex: people[sid]?.sex || 'U', born: people[sid]?.birth?.date || null, died: people[sid]?.death?.date || null, same: Boolean(couple) };
    } else if (change.spouse) {
      const s = change.spouse;
      out.spouse = { id: null, name: [s.given, s.surname].filter(Boolean).join(' '), sex: s.sex || 'U', born: s.birthDate ? safeDate(s.birthDate) : null, died: s.deathDate ? safeDate(s.deathDate) : null, same: false };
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
        second: as === 'parent' && !there ? nameOf([...new Set(arr(p.childOf).map((x) => families[x]).filter(Boolean).flatMap((f) => [f.husband, f.wife]))].map((x) => people[x]).find((q) => ['M', 'F'].includes(q?.sex) && q.sex === (known ? k?.sex : who.sex))) : null,
        now: [...new Set((as === 'parent' ? arr(p.childOf) : arr(p.spouseIn)).map((x) => families[x]).filter(Boolean).flatMap((f) => (as === 'parent' ? [f.husband, f.wife] : arr(f.children))))].filter((x) => people[x]).map((x) => nameOf(people[x], x)),
        alike: known || there ? [] : Object.entries(people).filter(([x, q]) => x !== id && sameName(fieldsOf(q), who)).slice(0, 3).map(([x, q]) => ({ id: x, name: nameOf(q, x), born: q.birth?.date?.year || null, died: q.death?.date?.year || null })) };
      // whose child, when the person has families: with which partner, or somebody who is not in the tree
      // (a proposed "new" is asked too: a brother or sister approved just before may be in that family by now)
      if (as === 'child' && !there && (!change.family || change.family === 'new')) out.families = own.map((f) => ({ id: f.id, partner: people[partnerIn(f, id)] ? nameOf(people[partnerIn(f, id)]) : null, children: arr(f.children).filter((c) => people[c]).map((c) => given(people[c], c)) }));
      out.newFamily = change.family === 'new';
    }
    if (change.notParents) {
      const wrong = change.notParents.map(alias), now = [...new Set(arr(p.childOf).map((x) => families[x]).filter(Boolean).flatMap((f) => [f.husband, f.wife]))].filter((x) => people[x]);
      const who = (ids) => ids.map((x) => ({ id: x, name: nameOf(people[x], x), sex: people[x]?.sex || 'U' }));
      change.notParents.forEach(card);
      out.notParents = { wrong: who(wrong.filter((x) => now.includes(x))), now: who(now).map((x) => x.name), left: who(now.filter((x) => !wrong.includes(x))).map((x) => x.name), same: !wrong.some((x) => now.includes(x)) };
    }
    out.same = [...out.fields, out.spouse, out.marriage, out.relative, out.notParents].filter(Boolean).every((x) => x.same);
    return out;
  };

  const called = (x) => (x ? (typeof x === 'string' ? nameOf(people[alias(x)], x) : [x.given, x.surname].filter(Boolean).join(' ')) : null);
  /** What an approved tree fix changed, with the values from before (from the change log). */
  const changedBy = (p) => {
    const { rows, undone } = fixRows(db, p.id);
    const fields = rows.filter((r) => r.action === 'person.update').flatMap((r) => Object.entries(r.detail.changes || {}))
      .map(([field, c]) => (DATES.has(field) ? { field, date: true, from: c.from ? safeDate(c.from) : null, to: c.to ? safeDate(c.to) : null } : { field, date: false, from: c.from, to: c.to }));
    const spouse = p.payload?.change?.spouse, relative = p.payload?.change?.relative?.person;
    return { undone, fields, spouse: called(spouse), relative: called(relative), notParents: arr(p.payload?.change?.notParents).map(called), marriage: rows.some((r) => r.action === 'family.update') || Boolean(p.payload?.change?.marriage) };
  };

  /** The comparison of a finding's latest second reading, if it has one. */
  const reads = db.raw.prepare("SELECT result FROM research_readings WHERE finding = ? AND group_id = ? AND status = 'done' ORDER BY id DESC LIMIT 1");
  const readingOf = (x) => { try { return JSON.parse(reads.get(x.finding, x.group)?.result || 'null'); } catch { return null; } };

  /** Two people who may be one, side by side: the one with more in it is kept, unless the answer says otherwise. */
  const pairOf = (x) => {
    const ids = arr(x.people).map(alias);
    if (ids.length !== 2 || ids[0] === ids[1] || !people[ids[0]] || !people[ids[1]] || !isStored(db)) return null;
    const facts = ids.map((id) => personFacts({ people, families }, id));
    const weight = (f) => f.events + f.photos * 2 + f.children * 2 + f.parents.length + f.partners.length;
    const [keep, other] = weight(facts[1]) > weight(facts[0]) ? [facts[1], facts[0]] : facts;
    const { differ, refused = null } = readTree(db, (ed) => comparePeople(ed, keep.id, other.id));
    return { keep, other, differ, refused };
  };

  const views = {};
  for (const p of proposals) {
    const x = p.payload || {};
    const applied = arr(x.applied?.lines).length > 0;
    // in a line past the tree it is about somebody another item adds, who may be in the tree by now
    const at = x.on && !applied ? subjectOfFix(db, x, { tree: { people, families, merged } }) : null;
    const on = at && (at.waits ? { waits: at.waits.id, name: called(at.waits.payload.change.relative.person) } : at.person ? { person: at.person, name: nameOf(people[at.person], at.person) } : { gone: true });
    const ids = on?.person ? [on.person] : [...new Set([x.person, ...arr(x.people)].filter((id) => typeof id === 'string'))];
    ids.forEach(card);
    const finding = findingOf(x);
    const certainty = ['tree-fix', 'check-finding'].includes(p.kind) ? certaintyOf(finding, x, finding && readingOf(x)) : null;
    const change = !x.change || applied || on?.gone ? null : on?.waits ? changeOf(null, x.change, { childOf: [], spouseIn: [] }) : changeOf(on?.person || x.person, x.change);
    // stamp: it can be approved with others, and what the page showed then (decideTogether in orchestrator.mjs)
    const ready = p.kind === 'tree-fix' && plainYes(change, certainty);
    // what speaks for each answer to what it asks
    const hints = p.kind === 'tree-fix' && change && !change.same && asksOf(change).length ? hintsOf({ change: x.change, view: change, person: on?.person || alias(x.person), finding, people, families }) : null;
    views[p.id] = { people: ids, finding, ...(hints ? { hints } : {}), ...(x.aside ? { back: x.aside.at } : {}), ...(on ? { on } : {}), ...(certainty ? { certainty } : {}), ...(p.kind === 'question' && shownWith(x).length ? { shows: shownWith(x) } : {}), change, ...(p.kind === 'tree-fix' && !applied ? { size: sizeOf(change) } : {}), ...(ready ? { stamp: stampOf(change), ...(asksOf(change).length ? { asks: asksOf(change) } : {}) } : {}), ...(p.kind === 'same-person' && !applied ? { pair: pairOf(x) } : {}), ...(applied ? { changed: changedBy(p) } : {}) };
  }
  // tree fixes that answer the same question are one item on the page: the one that says the most, with the others in it
  const fixes = proposals.filter((p) => p.kind === 'tree-fix' && p.state === 'open' && !views[p.id].on?.gone);
  const versions = versionsOf(fixes, {
    subject: (p) => { const on = views[p.id].on; return on ? on.person || `#${on.waits}` : p.payload.person ? alias(p.payload.person) : null; },
    sexOf: (p) => views[p.id].change?.relative?.sex,
  });
  for (const { ids: [first, ...rest], others, elsewhere } of versions) {
    if (rest.length) views[first].repeats = rest;
    // only one of them can be right, so it is for the reader to choose, not to tick with others
    if (others.length) views[first].others = others;
    if (elsewhere.length) views[first].elsewhere = elsewhere.map((id) => ({ id, name: views[id].change?.relative?.name || null }));
    for (const id of rest) views[id].repeatOf = first;
  }
  // a line past the tree is one item too: the step nearest to the tree, with the others in it
  const hidden = new Set(versions.flatMap((v) => v.others));
  for (const { root, steps } of linesOf(proposals, withinOf(versions), { hidden, waits: (p) => Boolean(views[p.id]?.on?.waits) })) {
    views[root].line = steps;
    for (const { id } of steps.slice(1)) views[id].lineOf = root;
  }
  return { views, cards, card };
}
