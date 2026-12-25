// How much a yes to a correction changes in the tree, from what the tree has now (changeOf in queue.mjs):
//
//   sizeOf(change)  -> { level, parts: [{ part, level, why }] }
//
//   0 nothing            the tree says it already, or there is no ready correction
//   1 only adds          nothing that is in the tree is replaced
//   2 a small change     a date gets more exact, a name longer, or a detail such as a place or a job is replaced
//   3 a big change       another date, name or sex, something taken away, or two people of the tree made family
//   4 changes the family somebody is no longer a parent
//
// It says nothing about how sure the correction is: that is certaintyOf's. Codes only, no sentences: the page has
// them in its language (site/js/views/admin-research-queue.js).
import { fold } from '../text.mjs';

const empty = (v) => v == null || v === '' || v === 'U';
const words = (s) => fold(String(s || '')).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether name b is name a with more in it, or only spelt with other accents, capitals or signs. */
const fuller = (a, b) => { const x = words(a), y = new Set(words(b)); return x.length > 0 && x.every((w) => y.has(w)); };

/** Whether date b is date a told more exactly: a year that gets its day, or "about 1900" that becomes 1901. */
export function moreExact(a, b) {
  if (!a?.year || !b?.year || /\b(BET|FROM|TO|AND|INT)\b/i.test(a.raw || '')) return false;
  if (a.month && a.month !== b.month && !a.qualifier) return false;
  if (a.day && a.day !== b.day && !a.qualifier) return false;
  if (!a.qualifier) return a.year === b.year;
  if (a.qualifier === 'before') return b.year <= a.year && b.year >= a.year - 5;
  if (a.qualifier === 'after') return b.year >= a.year && b.year <= a.year + 5;
  return Math.abs(a.year - b.year) <= 2;
}
const dateSize = (from, to) => (!from ? [1, 'new'] : !to ? [3, 'gone'] : moreExact(from, to) ? [2, 'exact'] : [3, 'date']);

function fieldSize({ field, date, from, to }) {
  if (date) return dateSize(from, to);
  if (field === 'deceased') return to ? [2, 'detail'] : [3, 'living'];
  if (empty(from)) return [1, 'new'];
  if (empty(to)) return [3, 'gone'];
  if (field === 'sex') return [3, 'sex'];
  if (field === 'given' || field === 'surname') return fuller(from, to) ? [2, 'fuller'] : [3, 'name'];
  return field === 'about' || field === 'story' ? [2, 'text'] : [2, 'detail'];
}

export function sizeOf(c) {
  if (!c || c.same) return { level: 0, parts: [] };
  const parts = [];
  const add = (part, [level, why]) => parts.push({ part, level, why });
  for (const f of c.fields || []) if (!f.same) add(f.field, fieldSize(f));
  if (c.spouse && !c.spouse.same) add('spouse', c.spouse.id ? [3, 'link'] : [1, 'person']);
  if (c.marriage && !c.marriage.same) {
    const { from, to } = c.marriage;
    const sizes = [to.date ? dateSize(from?.date, to.date) : null, to.place ? (from?.place ? (from.place === to.place ? null : [2, 'detail']) : [1, 'new']) : null].filter(Boolean);
    add('marriage', sizes.sort((a, b) => b[0] - a[0])[0] || [1, 'new']);
  }
  if (c.relative && !c.relative.same) add('relative', c.relative.id ? [3, 'link'] : [1, 'person']);
  if (c.notParents && !c.notParents.same) add('notParents', [4, 'parents']);
  return { level: Math.max(0, ...parts.map((x) => x.level)), parts };
}
