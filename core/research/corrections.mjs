// Corrections to the imported data (corrections.json), applied to the tree by core/research/merge.mjs.
// Safe to re-run: every operation checks whether it is already done, and what the tree said before
// the first run is kept (tree.corrections) so the site can show "was … now …".
//
// Operations:
//   { op: 'date', person, event: 'birth'|'death', date: {raw, year, month?, day?, iso} }
//   { op: 'removeChild', family, person }     a wrong parent family; an empty one-parent family is deleted
//   { op: 'merge', keep, remove }             a duplicate person; references move to `keep`
//   { op: 'name', person, replace: [from, to] }   fix a spelling in the name, old name kept as another name
//   { op: 'otherName', person, full, given?, surname?, note? }
//   { op: 'place', person | family, event, place }   the place of a person's or a family's event (e.g. marriage)
/** The corrections list from the parsed corrections.json (or null when there is none). */
export function loadCorrections(json) {
  return json?.corrections || [];
}

import { mediaId, primarySystemOf } from '../tree-shape.mjs';

/**
 * What the research needs from the corrections without applying them: ids merged away (aliases),
 * findings a correction resolves, and the data-note rules. The same values applyCorrections returns,
 * for a tree whose corrections are already in it (a tree kept in the database).
 */
export function correctionRules(list) {
  const aliases = {}, resolved = new Map(), noteRules = [];
  for (const c of list || []) {
    for (const op of c.ops || []) {
      if (op.op === 'removeChild') noteRules.push({ person: op.person, test: /parent|famil|child (of|in)/i, title: c.title });
      else if (op.op === 'merge') {
        aliases[op.remove] = op.keep;
        noteRules.push({ person: op.keep, test: new RegExp(`${op.remove}|duplicate|two .{0,40}records`, 'i'), title: c.title });
      }
    }
    for (const fid of c.resolves || []) resolved.set(fid, c.title);
  }
  return { aliases, resolved, noteRules };
}

const nameOf = (tree, id) => tree.people[id]?.name?.full || id;
const sameDate = (a, b) => (a?.iso || a?.raw || null) === (b?.iso || b?.raw || null);

export function applyCorrections(tree, list) {
  const aliases = {}, warnings = [], resolved = new Map(), noteRules = [];
  const before = new Map((tree.corrections || []).map((c) => [c.id, c]));
  for (const p of Object.values(tree.people)) delete p.corrections;
  tree.corrections = [];

  for (const c of list) {
    const old = before.get(c.id);
    const changes = [];
    const note = (person, what, was, now) => {
      const prev = old?.changes?.find((x) => x.person === person && x.what === what);
      changes.push({ person, what, was: prev ? prev.was : was, now });
    };
    for (const op of c.ops || []) {
      const p = tree.people[op.person || op.keep];
      if (op.op === 'date') {
        if (!p) { warnings.push(`${c.id}: unknown person ${op.person}`); continue; }
        const ev = p[op.event] || { type: op.event };
        note(op.person, op.event, ev.date?.raw || null, op.date.raw);
        if (!sameDate(ev.date, op.date)) ev.date = { ...op.date };
        p[op.event] = ev;
        p.events ||= [];
        const e2 = p.events.find((e) => e.type === op.event);
        if (e2) { if (!sameDate(e2.date, op.date)) e2.date = { ...op.date }; } else p.events.unshift({ ...ev });
        if (op.event === 'death') p.isDeceased = true;
      } else if (op.op === 'removeChild') {
        const f = tree.families[op.family];
        if (!p) { warnings.push(`${c.id}: unknown person ${op.person}`); continue; }
        const parents = f ? [f.husband, f.wife].filter(Boolean).map((id) => nameOf(tree, id)).join(' and ') : null;
        note(op.person, 'parents', parents ? `also listed as a child of ${parents}` : null, 'removed');
        noteRules.push({ person: op.person, test: /parent|famil|child (of|in)/i, title: c.title });
        p.childOf = (p.childOf || []).filter((id) => id !== op.family);
        if (!f) continue;
        f.children = (f.children || []).filter((id) => id !== op.person);
        if (!f.children.length && !(f.husband && f.wife) && !(f.events || []).length) {
          for (const pid of [f.husband, f.wife].filter(Boolean)) if (tree.people[pid]) tree.people[pid].spouseIn = (tree.people[pid].spouseIn || []).filter((id) => id !== op.family);
          delete tree.families[op.family];
        }
      } else if (op.op === 'merge') {
        aliases[op.remove] = op.keep;
        noteRules.push({ person: op.keep, test: new RegExp(`${op.remove}|duplicate|two .{0,40}records`, 'i'), title: c.title });
        note(op.keep, 'duplicate', `a second record (${op.remove})`, 'merged into this one');
        const r = tree.people[op.remove];
        if (!p) { warnings.push(`${c.id}: unknown person ${op.keep}`); continue; }
        if (!r) continue;   // already merged
        const swap = (ids) => [...new Set((ids || []).map((id) => (id === op.remove ? op.keep : id)))];
        for (const f of Object.values(tree.families)) {
          f.children = swap(f.children);
          if (f.husband === op.remove) f.husband = op.keep;
          if (f.wife === op.remove) f.wife = op.keep;
          for (const m of f.media || []) if (m.tagged) m.tagged = swap(m.tagged);
        }
        for (const q of Object.values(tree.people)) for (const m of q.media || []) if (m.tagged) m.tagged = swap(m.tagged);
        p.childOf = [...new Set([...(p.childOf || []), ...(r.childOf || [])])];
        p.spouseIn = [...new Set([...(p.spouseIn || []), ...(r.spouseIn || [])])];
        const key = (m) => mediaId(m);
        const have = new Set((p.media || []).map(key));
        for (const m of r.media || []) if (!have.has(key(m))) (p.media ||= []).push(m);
        if (p.sex === 'U' && r.sex && r.sex !== 'U') p.sex = r.sex;
        delete tree.people[op.remove];
      } else if (op.op === 'name') {
        if (!p) { warnings.push(`${c.id}: unknown person ${op.person}`); continue; }
        const [from, to] = op.replace;
        const was = p.name.full;
        note(op.person, 'name', was, was.replace(from, to));
        if (was.includes(from)) {
          (p.otherNames ||= []);
          if (!p.otherNames.some((n) => n.full === was)) p.otherNames.push({ full: was, note: `as in the ${primarySystemOf(tree) === 'geni' ? 'Geni' : tree.meta?.sourceName || tree.meta?.sourceSystem || 'imported'} data` });
          for (const k of ['full', 'given']) if (p.name[k]) p.name[k] = p.name[k].replace(from, to);
        }
      } else if (op.op === 'otherName') {
        if (!p) { warnings.push(`${c.id}: unknown person ${op.person}`); continue; }
        note(op.person, 'other name', null, op.full);
        p.otherNames ||= [];
        if (!p.otherNames.some((n) => n.full === op.full)) p.otherNames.push({ full: op.full, given: op.given, surname: op.surname, note: op.note });
      } else if (op.op === 'place') {
        const fam = op.family ? tree.families[op.family] : null;
        const owner = op.family ? fam : p;
        if (!owner) { warnings.push(`${c.id}: unknown ${op.family ? 'family ' + op.family : 'person ' + op.person}`); continue; }
        const evs = (owner.events ||= []);
        let ev = evs.find((e) => e.type === op.event);
        if (!ev) { ev = { type: op.event }; evs.push(ev); }
        const people = op.family ? [fam.husband, fam.wife].filter(Boolean) : [op.person];
        for (const id of people) note(id, `${op.event} place`, ev.place || null, op.place);
        const set = (e) => { if (e) { e.place = op.place; e.placeLabel = op.place; } };
        set(ev);
        if (!op.family && p[op.event]) set(p[op.event]);
        else if (!op.family) p[op.event] = { ...ev };
      } else warnings.push(`${c.id}: unknown operation ${op.op}`);
    }
    const entry = { id: c.id, title: c.title, source: c.source, confidence: c.confidence, why: c.why, changes };
    tree.corrections.push(entry);
    for (const id of new Set(changes.map((x) => x.person))) if (tree.people[id]) (tree.people[id].corrections ||= []).push({ ...entry, changes: changes.filter((x) => x.person === id) });
    for (const fid of c.resolves || []) resolved.set(fid, c.title);
  }
  return { aliases, warnings, resolved, noteRules };
}
