// A person's life in a few short sentences, from the facts in the tree: "Born 3 May 1870 in Bristol, son of
// … . Married … . Worked as … . Died … ." Shown on the person page when nobody has written about them.
// Every sentence is a whole text with {placeholders}, so it reads right in each language.

import { formatDate, tidy, placeName, ageBetween, t, tn } from './util.js';
import { dateLocale } from './i18n.js';
import * as D from './data.js';
import { isRelativesEvent } from './life.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const and = (xs) => { try { return new Intl.ListFormat(dateLocale()).format(xs); } catch { return xs.join(', '); } };
/** The first two parts of a place: "Clifton, Bristol, England" reads as "Clifton, Bristol". */
export const shortPlace = (e) => placeName(e?.placeLabel || e?.place || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 2).join(', ');
const lower = (s) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLocaleLowerCase() + s.slice(1) : s);

/** "Born 3 May 1870 in Bristol", with whichever of the date and the place is known. */
function dated(texts, e) {
  const date = e?.date?.year ? formatDate(e.date) : '', place = shortPlace(e);
  return date && place ? t(texts[0], { date, place }) : date ? t(texts[1], { date }) : place ? t(texts[2], { place }) : '';
}

/** What the records show of an event the tree does not have: only findings that are certain, and the person's own. */
function fromRecords(p, types) {
  const f = arr(p.research?.findings).find((x) => x?.kind === 'event' && types.includes(x.eventType) && x.confidence === 'confirmed' && !x.rejected && x.date?.iso && !isRelativesEvent(p, x));
  const m = String(f?.date.iso || '').match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  return m ? { type: f.eventType, date: { year: +m[1], month: m[2] ? +m[2] : undefined, day: m[3] ? +m[3] : undefined }, place: f.place || null } : null;
}

const BORN = ['Born {date} in {place}', 'Born {date}', 'Born in {place}'];
const BAPTISED = ['Baptised {date} in {place}', 'Baptised {date}', 'Baptised in {place}'];
const DIED = ['Died {date} in {place}', 'Died {date}', 'Died in {place}'];
/** The texts above, where test/i18n.test.mjs finds them. */
export const TEXTS = () => [t('Born {date} in {place}'), t('Born {date}'), t('Born in {place}'), t('Baptised {date} in {place}'), t('Baptised {date}'),
  t('Baptised in {place}'), t('Died {date} in {place}'), t('Died {date}'), t('Died in {place}')];

/** The sentences about `p`, or [] when little is known (fewer than two). */
export function lifeBrief(p) {
  if (!p || D.isPrivate(p)) return [];
  const out = [];
  const say = (s) => { if (s) out.push(`${s}.`); };
  const known = (e) => (e && (e.date?.year || shortPlace(e)) ? e : null);

  // where they come from
  const birth = known(D.birthEvent(p)) || fromRecords(p, ['birth']);
  const baptism = birth ? null : known(arr(p.events).find((e) => ['baptism', 'christening'].includes(e?.type))) || fromRecords(p, ['baptism', 'christening']);
  const start = birth ? dated(BORN, birth) : baptism ? dated(BAPTISED, baptism) : '';
  const { father, mother, family } = D.parents(p);
  const names = family && D.parentKind(p, family.id) === 'birth' ? [father, mother].filter((x) => x && !D.isPrivate(x)).map(D.displayName) : [];
  const v = { start, parents: and(names) };
  if (start && names.length) say(p.sex === 'M' ? t('{start}, son of {parents}', v) : p.sex === 'F' ? t('{start}, daughter of {parents}', v) : t('{start}, child of {parents}', v));
  else if (start) say(start);
  else if (names.length) say(p.sex === 'M' ? t('Son of {parents}', v) : p.sex === 'F' ? t('Daughter of {parents}', v) : t('Child of {parents}', v));

  // each marriage or partner, with the children
  for (const f of D.spouseFamilies(p)) {
    const sp = D.spouseIn(f, p);
    const name = sp && !D.isPrivate(sp) ? D.displayName(sp) : '';
    const n = arr(f.children).length;
    const m = arr(f.events).find((e) => e?.type === 'marriage');
    const kids = n ? tn(n, '{n} child', '{n} children') : '';
    if (name && m) {
      const date = m.date?.year ? formatDate(m.date) : '';
      const w = { name, date, kids };
      say(date ? (n ? t('Married {name} {date}; they had {kids}', w) : t('Married {name} {date}', w)) : (n ? t('Married {name}; they had {kids}', w) : t('Married {name}', w)));
    } else if (n) say(name ? t('Had {kids} with {name}', { name, kids }) : t('Had {kids}', { kids }));
  }

  const jobs = [...new Set((arr(p.occupations).length ? arr(p.occupations).map((x) => x?.title) : arr(p.events).filter((e) => e?.type === 'occupation').map((e) => e.value))
    .map((x) => lower(tidy(x || ''))).filter(Boolean))].slice(0, 3);
  if (jobs.length) say(t('Worked as {jobs}', { jobs: and(jobs) }));

  const death = known(D.deathEvent(p)) || fromRecords(p, ['death']);
  if (death) {
    const end = dated(DIED, death);
    const age = birth?.date && death.date ? ageBetween(birth.date, death.date) : null;
    say(age != null ? t('{end}, aged {age}', { end, age }) : end);
  }
  return out.length >= 2 ? out : [];
}

/** How a written story begins: its first whole sentences, up to `max` characters. */
export function opening(text, max = 260) {
  const first = String(text || '').trim().split(/\n{2,}/)[0].replace(/\s+/g, ' ');
  let out = '';
  // a sentence ends after a word of some length or a year, so "St. Mary's" and "b. 1842" do not end one
  for (const s of first.split(/(?<=(?:[\p{L}\p{N}]{4}|[)”"»])[.!?])\s+(?=\p{Lu})/u)) {
    if (out && out.length + s.length >= max) break;
    out = out ? `${out} ${s}` : s;
  }
  return out.length <= max * 1.5 ? out : `${out.slice(0, max).replace(/\s+\S*$/, '')} …`;
}
