// What each item of the needs-you queue is about, for Admin → Research: the people in it, the finding
// it rests on, and the tree's value next to the record's. Worked out when the page asks, from the
// proposal's data and the tree as it is now, so an item reads the same however its text was written,
// and an old one as well as a new one. Values only, no sentences: the page says them in its language
// (site/js/views/admin-research-queue.js).
//
//   queueViews(db, { vfs, people, families, merged, proposals })
//   fixRows(db, id)          what an approved tree fix wrote in the change log
//     -> { views: { <proposal id>: { person, finding?, change?, changed? } }, cards: { <person id>: {…} } }

import { fieldsOf, parseDate, dateInput, FIELD_LABEL } from '../person-fields.mjs';
import { undoneBy } from '../revert.mjs';

const DATES = new Set(['birthDate', 'deathDate']);
const arr = (x) => (Array.isArray(x) ? x : []);
const nameOf = (p, id = null) => p?.name?.full?.replace(/\//g, '').replace(/\s+/g, ' ').trim() || [p?.name?.given, p?.name?.surname].filter(Boolean).join(' ') || id;
const given = (p, id) => p?.name?.given || nameOf(p, id);
/** A date as typed ("1914-07-26", "about 1867") as the tree's date object; one it cannot read keeps its text. */
const dateOf = (s) => { try { return parseDate(s); } catch { return { raw: String(s) }; } };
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
      images: images.map(({ local, caption, kind, sourceUrl, rights }) => ({ local, caption, kind, sourceUrl, rights })) };
  };

  /** What a proposed change would do: each value in the tree next to the record's. */
  const changeOf = (personId, change) => {
    const id = alias(personId), p = people[id];
    if (!p || !change) return null;
    const now = fieldsOf(p);
    const out = { fields: [], spouse: null, marriage: null, families: [] };
    for (const [field, to] of Object.entries(change.fields || {})) {
      if (!(field in FIELD_LABEL)) continue;
      const isDate = DATES.has(field);
      out.fields.push({ field, date: isDate, from: isDate ? (now[field] ? dateOf(now[field]) : null) : now[field], to: isDate ? (to ? dateOf(to) : null) : to, same: same(now[field], isDate ? typed(to) : to) });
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
      out.spouse = { id: null, name: [s.given, s.surname].filter(Boolean).join(' '), sex: s.sex || 'U', born: s.birthDate ? dateOf(s.birthDate) : null, same: false };
    } else if (own.length === 1) couple = own[0];
    if (change.marriage) {
      const e = marriageOf(couple), m = change.marriage, place = e?.placeLabel || e?.place || '';
      out.marriage = { from: e ? { date: e.date || null, place: place || null } : null, to: { date: m.date ? dateOf(m.date) : null, place: m.place || null },
        same: Boolean(e) && (!m.date || same(dateInput(e.date), typed(m.date))) && (!m.place || same(place, m.place)) };
    }
    // a new partner for someone who is the only parent of children in the tree: theirs, or a later partner?
    if (out.spouse && !out.spouse.same && !change.family) {
      out.families = own.filter((f) => !(f.husband && f.wife) && arr(f.children).length).map((f) => ({ id: f.id, children: f.children.map((c) => given(people[c], c)) }));
    }
    out.same = [...out.fields, out.spouse, out.marriage].filter(Boolean).every((x) => x.same);
    return out;
  };

  /** What an approved tree fix changed, with the values from before (from the change log). */
  const changedBy = (p) => {
    const { rows, undone } = fixRows(db, p.id);
    const fields = rows.filter((r) => r.action === 'person.update').flatMap((r) => Object.entries(r.detail.changes || {}))
      .map(([field, c]) => (DATES.has(field) ? { field, date: true, from: c.from ? dateOf(c.from) : null, to: c.to ? dateOf(c.to) : null } : { field, date: false, from: c.from, to: c.to }));
    const spouse = p.payload?.change?.spouse;
    return { undone, fields, spouse: spouse ? (typeof spouse === 'string' ? nameOf(people[alias(spouse)], spouse) : [spouse.given, spouse.surname].filter(Boolean).join(' ')) : null, marriage: rows.some((r) => r.action === 'family.update') || Boolean(p.payload?.change?.marriage) };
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
