// Undo: put back what one logged change did, as a new change. The audit log keeps the values before
// every change (core/tree-edit.mjs, server/service.mjs, core/places.mjs), so a change to a person, a
// family link, a marriage, a photo tag, a photo date or a place on the map can be reverted. The revert
// is made with the same functions as any edit, so it is checked and logged the same way, and its audit
// row says which change it undoes ({ reverts: <log id> }); it can itself be undone (a redo).
//
// A revert is refused, with the reason, when the thing was changed again since (undo the later change
// first), when it is gone, or when the change was undone already. Contributors undo their own changes;
// admins any.
//
//   revertable(db, row, who)            { ok, reason? }: whether the Undo button is offered
//   undoneBy(db, ids)                   Map(log id -> the id of the change that undid it)
//   revert(db, id, { actor, role, dryRun })   { id, lines[], kind }

import { changeTree, isStored } from './tree-store.mjs';
import { fieldsOf, diffFields, parseDate, FIELD_LABEL } from './person-fields.mjs';
import { bad, nameOf, linksOf, updatePerson, deletePerson, unlinkPerson, setFamilyEvent, setParentKinds } from './tree-edit.mjs';
import { setPlace, resetPlace, placeRow } from './places.mjs';
import { livingCutoff } from './research/policy.mjs';
import { currentEvents, restoreEvents } from './person-events.mjs';
import { undoMerge } from './merge-people.mjs';
import { undoMedia } from './media-edit.mjs';
import { undoAlbum } from './albums.mjs';
import { dbVfs } from './vfs.mjs';
import { undoMemory, memoryRow } from './memories.mjs';
import { undoRole } from './roles.mjs';
import { forgetNo } from './face-answers.mjs';

const TREE = new Set(['album.add', 'album.update', 'album.delete', 'person.update', 'person.events', 'person.sources', 'person.add', 'person.link', 'person.unlink', 'person.delete', 'person.merge', 'person.parents', 'family.update', 'media.add', 'media.update', 'media.delete']);
const PHOTO = new Set(['photo.tag.add', 'photo.tag.update', 'photo.tag.delete', 'photo.date.set', 'photo.date.reject', 'photo.date.clear']);
const PLACE = new Set(['place.set', 'place.reset']);
const MEMORY = new Set(['memory.add', 'memory.edit', 'memory.delete', 'memory.restore']);
const ROLE = new Set(['role.add', 'role.update', 'role.remove', 'role.dismiss']);
const REVERTABLE = new Set([...ROLE, ...TREE, ...PHOTO, ...PLACE, ...MEMORY]);

const parse = (r) => (r ? { ...r, detail: typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail } : null);
const atLeast = (role, min) => ['viewer', 'contributor', 'admin'].indexOf(role) >= ['viewer', 'contributor', 'admin'].indexOf(min);

/** Map(log id -> id of the change that undid it), for the given ids. */
export function undoneBy(db, ids) {
  const out = new Map();
  const list = [...new Set(ids.map(Number).filter(Boolean))];
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    const rows = db.raw.prepare(`SELECT id, json_extract(detail, '$.reverts') r FROM audit_log WHERE json_extract(detail, '$.reverts') IN (${part.map(() => '?').join(',')})`).all(...part);
    for (const r of rows) if (!out.has(r.r)) out.set(r.r, r.id);
  }
  return out;
}

/** Whether `who` ({ actor, role }) may undo the logged change `row`, without trying it. */
export function revertable(db, row, who, undone = null) {
  if (!row || !REVERTABLE.has(row.action)) return { ok: false, reason: 'This kind of change cannot be undone here.' };
  if (MEMORY.has(row.action)) {
    // a memory's author undoes their own (a personal sign-in); admins any
    if (!who || (who.role !== 'admin' && (row.actor !== who.actor || !String(who.actor).startsWith('user:')))) return { ok: false, reason: 'You can undo your own memories; an admin can undo any.' };
    if (!memoryRow(db, row.entity_id)) return { ok: false, reason: 'That memory is gone.' };
    const by = (undone || undoneBy(db, [row.id])).get(row.id);
    return by ? { ok: false, reason: `This change was undone already (change #${by}).`, undoneBy: by } : { ok: true };
  }
  if (ROLE.has(row.action)) {
    const d = row.detail || {};
    if (!('before' in d)) return { ok: false, reason: 'This kind of change cannot be undone here.' };   // logged before roles kept what they were
    if (who?.role !== 'admin' && (d.before?.hidden || d.after?.hidden)) return { ok: false, reason: 'Only an admin can undo this change.' };
  }
  if (!who || !atLeast(who.role, 'contributor')) return { ok: false, reason: 'Only contributors and admins can undo changes.' };
  const looksAfter = who.rights?.includes('tree') || who.rights?.includes('review');   // photo dates and places too (server/auth.mjs RIGHTS)
  if (who.role !== 'admin' && (row.actor !== who.actor || !(TREE.has(row.action) || ROLE.has(row.action) || row.action.startsWith('photo.tag.') || (looksAfter && REVERTABLE.has(row.action))))) return { ok: false, reason: 'You can undo your own changes to the tree and the people you marked in photos; an admin can undo any change.' };
  if (TREE.has(row.action) && !isStored(db)) return { ok: false, reason: 'The tree is not kept in the database.' };
  const by = (undone || undoneBy(db, [row.id])).get(row.id);
  if (by) return { ok: false, reason: `This change was undone already (change #${by}).`, undoneBy: by };
  return { ok: true };
}

class DryRun extends Error {}

/**
 * Undo the logged change `id`. who: { actor, role }. dryRun: check and say what it would do, change
 * nothing. Returns { id, kind, lines[] }. Throws (status 400/404/409) with a readable reason.
 */
export function revert(db, id, { actor = 'cli', role = 'admin', rights = [], dryRun = false } = {}) {
  const row = parse(db.raw.prepare('SELECT * FROM audit_log WHERE id = ?').get(Number(id)));
  if (!row) throw bad(`There is no change #${id} in the log.`, 404);
  const ok = revertable(db, row, { actor, role, rights });
  if (!ok.ok) throw bad(ok.reason, ok.undoneBy ? 409 : 403);
  const opts = { reverts: row.id };
  const d = row.detail || {};
  const lines = [];

  if (TREE.has(row.action)) {
    try {
      changeTree(db, actor, (ed) => {
        treeRevert(db, ed, row, d, opts, lines);
        if (dryRun) throw new DryRun();
      });
    } catch (e) { if (!(e instanceof DryRun)) throw e; }
    return { id: row.id, kind: 'tree', lines, dryRun };
  }
  db.raw.exec('BEGIN');
  try {
    if (PHOTO.has(row.action)) photoRevert(db, row, d, actor, opts, lines);
    else if (MEMORY.has(row.action)) undoMemory(db, row, actor, opts, lines);
    else if (ROLE.has(row.action)) undoRole(db, row, actor, opts, lines);
    else placeRevert(db, row, d, actor, opts, lines);
    db.raw.exec(dryRun ? 'ROLLBACK' : 'COMMIT');
  } catch (e) { db.raw.exec('ROLLBACK'); throw e; }
  return { id: row.id, kind: PHOTO.has(row.action) ? 'photo' : MEMORY.has(row.action) ? 'memory' : ROLE.has(row.action) ? 'role' : 'place', lines, dryRun };
}

/** What was changed again, field by field: whole words, which the site has in Danish too (da-errors.js). */
const FIELD_OF = {
  given: 'The given names of ', surname: 'The surname of ', marriedSurname: 'The married surname of ', nickname: 'The nickname of ', sex: 'The sex of ',
  birthDate: 'The birth date of ', birthPlace: 'The birth place of ', deathDate: 'The death date of ', deathPlace: 'The death place of ',
  deceased: 'The death of ', occupation: 'The occupation of ', about: 'The text about ', story: 'The life story of ',
};
const FAMILY = { marriage: 'The marriage', engagement: 'The engagement', divorce: 'The divorce' };
const changedSince = (what) => bad(`${what} was changed again after this change. Undo the later change first.`, 409);

// ---------- the tree ----------

function treeRevert(db, ed, row, d, opts, lines) {
  const pid = row.entity_id;
  switch (row.action) {
    case 'person.update': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      const cur = fieldsOf(p);
      const back = {};
      for (const [k, c] of Object.entries(d.changes || {})) {
        if (!(k in FIELD_LABEL)) continue;
        if (Object.keys(diffFields(cur, { [k]: c.to }).changes).length) throw changedSince(`${FIELD_OF[k]}${nameOf(p)}`);
        back[k] = c.from ?? '';
      }
      const r = updatePerson(ed, pid, back, { livingCutoff: livingCutoff(db), ...(d.was ? { undo: { changes: d.changes, was: d.was } } : {}), ...opts });
      lines.push(r.unchanged ? `${nameOf(p)}: nothing to put back` : `${nameOf(p)}: ${Object.entries(r.changes).map(([k, c]) => `${FIELD_LABEL[k]} back to ${c.to === '' ? '(none)' : c.to}`).join(', ')}`);
      return;
    }
    case 'media.add': case 'media.update': case 'media.delete': {
      undoMedia(ed, dbVfs(db), row, opts);
      lines.push(`"${d.title || row.entity_id}": ${row.action === 'media.add' ? 'taken off the tree again' : row.action === 'media.update' ? 'back as it was' : 'back on the tree'}`);
      return;
    }
    case 'album.add': case 'album.update': case 'album.delete': {
      undoAlbum(ed, row, opts);
      lines.push(`The album "${d.title || row.entity_id}": ${row.action === 'album.add' ? 'removed again' : row.action === 'album.update' ? 'back as it was' : 'back'}`);
      return;
    }
    case 'person.parents': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      const now = Object.entries(p.parentKinds || {}).sort(), was = Object.entries(d.after || {}).sort();
      if (JSON.stringify(now) !== JSON.stringify(was)) throw changedSince(`The kinds of parents of ${nameOf(p)}`);
      const back = Object.fromEntries(Object.entries(d.before || {}).filter(([fid]) => p.childOf.includes(fid)));
      setParentKinds(ed, pid, back, { exact: true, ...opts });
      lines.push(`${nameOf(p)}: the kinds of parents are back as they were`);
      return;
    }
    case 'person.merge': {
      undoMerge(ed, d, opts);
      lines.push(`${d.merged?.name || d.merged?.id} (${d.merged?.id}) is separate from ${d.name} again`);
      return;
    }
    case 'person.events': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      if (JSON.stringify(currentEvents(p)) !== JSON.stringify(d.after || [])) throw changedSince(`The life events of ${nameOf(p)}`);
      restoreEvents(ed, pid, d.before || [], opts);
      lines.push(`${nameOf(p)}: the life events are back as they were`);
      return;
    }
    case 'person.sources': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      if (JSON.stringify(p.sources || []) !== JSON.stringify(d.after || [])) throw changedSince(`The sources of ${nameOf(p)}`);
      p.sources = d.before || [];
      ed.putPerson(p);
      ed.audit('person.sources', 'person', pid, { name: nameOf(p), changes: (d.changes || []).map((c) => ({ from: c.to, to: c.from })), before: d.after, after: p.sources, ...opts });
      lines.push(`${nameOf(p)}: the sources are back as they were`);
      return;
    }
    case 'person.add': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      const later = db.auditAboutPerson(pid, { limit: 1000 }).filter((r) => r.id > row.id && !(r.detail && r.detail.reverts));
      if (later.length) throw bad(`${nameOf(p)} was changed or linked again after being added (change #${later.at(-1).id}). Undo those changes first, or remove the person.`, 409);
      const r = deletePerson(ed, pid, opts);
      lines.push(`removed ${nameOf(p)}${r.removedFamilies.length ? `, and ${r.removedFamilies.length} family left with one person` : ''}`);
      return;
    }
    case 'person.link': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      const fam = d.relation?.family;
      const link = linksOf(ed, p).find((l) => l.family === fam && (!d.role || l.role === d.role));
      if (!link) throw changedSince(`The link of ${nameOf(p)}`);
      unlinkPerson(ed, pid, fam, link.role, opts);
      lines.push(`${nameOf(p)}: took out the link (${link.label})`);
      return;
    }
    case 'person.unlink': {
      const p = ed.person(pid);
      if (!p) throw bad(`${d.name || pid} is no longer in the tree.`, 404);
      if (linksOf(ed, p).some((l) => l.family === d.family && l.role === d.role)) throw bad('That link is in the tree again already.', 409);
      if (!ed.family(d.family)) {
        // the family went with the link (it was left with one person): make it again, with whoever is left
        ed.putFamily({ id: d.family, events: [] }, { created: true });
        const m = d.members || {};
        for (const [r, x] of [['husband', m.husband], ['wife', m.wife], ...(m.children || []).map((c) => ['child', c])]) {
          if (x && x !== pid && ed.person(x)) ed.link(d.family, x, r);
        }
      }
      ed.link(d.family, pid, d.role);
      ed.audit('person.link', 'person', pid, { name: nameOf(p), linked: d.unlinked ? d.unlinked.replace(/^(child|partner) of /, '').replace(/^/, `${d.role === 'child' ? 'child' : 'partner'} of `) : d.role, relation: { family: d.family }, role: d.role, ...opts });
      lines.push(`${nameOf(p)}: the link is back (${d.unlinked || d.role})`);
      return;
    }
    case 'person.delete': {
      if (ed.person(pid)) throw bad(`${d.name || pid} is in the tree again already.`, 409);
      const snap = d.person;
      if (!snap) throw bad('This removal was logged without the person, so it cannot be undone.', 400);
      const p = { ...snap };
      for (const k of ['links', 'families', 'addedBy', 'edited']) delete p[k];
      ed.putPerson(p, { created: true });
      ed.putMedia('person', pid, snap.media || []);
      for (const l of snap.links || []) {
        if (!ed.family(l.family)) {
          ed.putFamily({ id: l.family, events: [] }, { created: true });
          const m = snap.families?.[l.family];
          if (m) {
            for (const [r, x] of [['husband', m.husband], ['wife', m.wife], ...(m.children || []).map((c) => ['child', c])]) if (x && x !== pid && ed.person(x)) ed.link(l.family, x, r);
          } else {
            // logged before the families were kept: the people the link names
            for (const o of l.people || []) {
              const q = ed.person(o.id);
              if (!q) continue;
              const role = l.role === 'child' ? (q.sex === 'F' ? 'wife' : 'husband') : l.role === 'husband' ? 'wife' : 'husband';
              try { ed.link(l.family, o.id, role); } catch { /* the place is taken */ }
            }
          }
        }
        try { ed.link(l.family, pid, l.role); } catch (e) { throw bad(`${nameOf(p)} cannot go back into family ${l.family}: ${e.message}`, 409); }
      }
      ed.audit('person.add', 'person', pid, { name: nameOf(p), fields: {}, restored: true, ...opts });
      lines.push(`${nameOf(p)} is back in the tree, with ${(snap.links || []).length} family link(s)`);
      return;
    }
    case 'family.update': {
      const f = ed.family(row.entity_id);
      if (!f) throw bad('That family is no longer in the tree.', 404);
      const type = d.events?.type || Object.keys(d.changes || {})[0];
      const now = (f.events || []).find((x) => x?.type === type) || null;
      const shown = (e) => (e ? [e.date?.raw, e.placeLabel || e.place].filter(Boolean).join(', ') : '');
      if (d.events) {
        if (JSON.stringify(now) !== JSON.stringify(d.events.after)) throw changedSince(FAMILY[type] || `The ${type}`);
        setFamilyEvent(ed, f.id, type, {}, { ...opts, event: d.events.before });
      } else {
        const c = d.changes?.[type] || {};
        if (shown(now) !== (c.to || '')) throw changedSince(FAMILY[type] || `The ${type}`);
        setFamilyEvent(ed, f.id, type, splitEvent(c.from || ''), opts);
      }
      lines.push(`the ${type} of ${(d.names || []).join(' and ') || f.id} is back as it was`);
      return;
    }
    default: throw bad('This kind of change cannot be undone here.');
  }
}

/** "12 MAR 1890, Bath" as the log wrote it before events were kept whole: { date, place }. */
function splitEvent(s) {
  if (!s) return { date: '', place: '' };
  const i = s.indexOf(', ');
  const head = i >= 0 ? s.slice(0, i) : s;
  try { if (parseDate(head)) return { date: head, place: i >= 0 ? s.slice(i + 2) : '' }; } catch { /* not a date */ }
  return { date: '', place: s };
}

// ---------- photos ----------

/** A photo tag as the log keeps it. */
export const tagView = (t) => t && { media: t.media_key, person: t.person_id, label: t.label, status: t.status, box: t.x == null ? null : [t.x, t.y, t.w, t.h].map((v) => Math.round(v * 1000) / 1000), note: t.note ?? null, source: t.source || 'manual' };
const sameTag = (a, b) => a && b && a.person === b.person && (a.label || null) === (b.label || null) && a.status === b.status && JSON.stringify(a.box) === JSON.stringify(b.box);
const fromView = (v) => ({ person_id: v.person ?? null, label: v.label ?? null, status: v.status, ...(v.box ? { x: v.box[0], y: v.box[1], w: v.box[2], h: v.box[3] } : { x: null, y: null, w: null, h: null }), ...('note' in v ? { note: v.note } : {}) });

function photoRevert(db, row, d, actor, opts, lines) {
  if (row.action.startsWith('photo.tag.')) {
    const tid = Number(row.entity_id);
    const cur = db.tag(tid);
    if (row.action === 'photo.tag.add') {
      if (!cur) throw bad('That tag was removed already.', 409);
      if (!sameTag(tagView(cur), d.after)) throw changedSince('That tag');
      db.deleteTag(tid);
      db.audit(actor, 'photo.tag.delete', 'photo_tag', tid, { before: tagView(cur), ...opts });
      lines.push('took the tag out of the photo');
    } else if (row.action === 'photo.tag.update') {
      if (!cur) throw bad('That tag was removed since.', 409);
      if (!sameTag(tagView(cur), d.after)) throw changedSince('That tag');
      db.updateTag(tid, fromView(d.before));
      if (d.before.person && cur.x != null) forgetNo(db, cur.media_key, cur, d.before.person);   // "it is not them" is undone too
      db.audit(actor, 'photo.tag.update', 'photo_tag', tid, { before: tagView(cur), after: tagView(db.tag(tid)), ...opts });
      lines.push('the tag is back as it was');
    } else {
      if (cur) throw bad('That tag is in the photo again already.', 409);
      const v = d.before;
      const nid = db.addTag(v.media, { ...fromView(v), source: v.source || 'manual' });
      db.audit(actor, 'photo.tag.add', 'photo_tag', nid, { after: tagView(db.tag(nid)), ...opts });
      lines.push('the tag is back in the photo');
    }
    return;
  }
  // photo dates: what it was before is the latest earlier date change of the same photo
  const key = row.entity_id;
  const prev = parse(db.raw.prepare("SELECT * FROM audit_log WHERE entity = 'photo' AND entity_id = ? AND action IN ('photo.date.set', 'photo.date.reject', 'photo.date.clear') AND id < ? ORDER BY id DESC LIMIT 1").get(key, row.id));
  const before = prev && prev.action !== 'photo.date.clear' ? prev.detail : null;
  const cur = db.dateFor(key);
  const same = (a, b) => (!a && !b) || (a && b && a.year === b.year && (a.from_year ?? a.from) === (b.from_year ?? b.from) && (a.to_year ?? a.to) === (b.to_year ?? b.to));
  if (!same(cur, row.action === 'photo.date.clear' ? null : d)) throw changedSince("The photo's date");
  if (before) {
    db.setDate(key, before);
    db.audit(actor, before.source === 'rejected' ? 'photo.date.reject' : 'photo.date.set', 'photo', key, { ...before, ...opts });
    lines.push(before.source === 'rejected' ? "the photo's estimated date is rejected again" : `the photo's date is back to ${before.year}${before.from !== before.to ? ` (${before.from}–${before.to})` : ''}`);
  } else {
    db.clearDate(key);
    db.audit(actor, 'photo.date.clear', 'photo', key, opts);
    lines.push(row.action === 'photo.date.reject' ? "the photo's estimated date is no longer rejected" : "the photo's date set by hand is taken away again");
  }
}

// ---------- places on the map ----------

function placeRevert(db, row, d, actor, opts, lines) {
  const cur = placeRow(db, d.name);
  const brief = (r) => r && [r.status, r.lat, r.lon].join('|');
  if (row.action === 'place.set') {
    if (brief(cur) !== brief(d.after)) throw changedSince(`Where ${d.name} is`);
    if (d.before) setPlace(db, d.name, { ...d.before, source: d.before.source || 'manual' }, actor, opts);
    else resetPlace(db, d.name, actor, opts);
  } else {
    if (cur) throw changedSince(`Where ${d.name} is`);
    setPlace(db, d.name, { ...d.before, source: d.before?.source || 'manual' }, actor, opts);
  }
  lines.push(`${d.name} is back where it was on the map`);
}
