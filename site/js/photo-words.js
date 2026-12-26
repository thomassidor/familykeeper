// The words the dating and the AI put on a photo (server/dating/rules.mjs, core/photo-notes.mjs), in the reader's language.
// They are kept in English with the photo; what is not known here is shown as it was written.
import { t } from './util.js';
import { N_ } from './i18n.js';

const SURE = { certain: N_('quite certain'), likely: N_('probably'), guess: N_('a guess'), unknown: N_('nobody in the tree fits') };
/** Why the AI thinks a face is somebody: said, from readNote with its reason translated; else the note as it is. */
export function noteWords(x) {
  if (!x?.said) return x?.note || '';
  const { sure, how, age } = x.said, s = t(SURE[sure]);
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${how ? `: ${how}` : ''}${age ? ` · ${t('looks about {age}', { age })}` : ''}`;
}

const WHO = { 'man/boy': N_('Man or boy'), 'woman/girl': N_('Woman or girl'), person: N_('Person') };
/** Who a marked face may be when nobody is named: "Woman/girl about 30". */
export function labelWords(label) {
  const m = /^(man\/boy|woman\/girl|person)(?: about ([\d–]+))?$/i.exec(label || '');
  if (!m) return label || '';
  const who = t(WHO[m[1].toLowerCase()]);
  return m[2] ? t('{who}, about {age}', { who, age: m[2] }) : who;
}

// what an estimate rests on: [the words of a rule, how to say it, what its parts are called]
const BASIS = [
  [/^print and photo type$/i, N_('print and photo type')],
  [/^clothes, hair and setting$/i, N_('clothes, hair and setting')],
  [/^AI overall impression$/i, N_("the AI's overall impression")],
  [/^the apparent ages of (\d+) people$/i, N_('how old {n} people look'), 'n'],
  [/^uploaded to (.+) in (\d{4})$/i, N_('uploaded to {source} in {year}'), 'source', 'year'],
  [/^the image file existed in (\d{4})$/i, N_('the image file existed in {year}'), 'year'],
  [/^camera date (.+)$/i, N_('the date of the camera, {date}'), 'date'],
  [/^written on the photo: (".*") \(may not be the date taken\)$/i, N_('written on the photo: {text} (perhaps not when it was taken)'), 'text'],
  [/^written on the photo: (".*")$/i, N_('written on the photo: {text}'), 'text'],
  [/^(".*") is a birth date(?: \((.+)\))?$/i, N_('{text} is a birth date'), 'text'],
  [/^(".*") is the date of an event(?: \((.+)\))?$/i, N_('{text} is the date of an event'), 'text'],
  [/^wedding photo; the couple married in (\d{4})$/i, N_('a wedding photo; the couple married in {year}'), 'year'],
  [/^confirmation photo of (.+)$/i, N_('confirmation photo of {name}'), 'name'],
  [/^(.+) \(born (\d{4})\) is not in this photo$/i, N_('{name} (born {year}) is not in this photo'), 'name', 'year'],
  [/^(.+) was born in (\d{4})$/i, N_('{name} was born in {year}'), 'name', 'year'],
  [/^(.+) died in (\d{4})$/i, N_('{name} died in {year}'), 'name', 'year'],
  [/^(.+) looks ([\d–]+)$/i, N_('{name} looks {age}'), 'name', 'age'],
  [/^(?:.+)'s? date (.+) as the date taken$/i, N_('the date it had when it was imported, {date}'), 'date'],
];
const SET = [[/^estimate accepted by an admin(?:: (.+))?$/i, N_('an estimate somebody accepted')], [/^date set by an admin(?:: (.+))?$/i, N_('a date somebody set')], [/^earlier analysis: (.+)$/i, N_('an earlier look at it')]];

function one(s) {
  for (const [re, words] of SET) { const m = re.exec(s); if (m) return m[1] ? `${t(words)}: ${one(m[1])}` : t(words); }
  for (const [re, words, ...parts] of BASIS) { const m = re.exec(s); if (m) return t(words, Object.fromEntries(parts.map((p, i) => [p, m[i + 1]]))); }
  return s;
}
/** What an estimate rests on, as it goes on in a sentence: "print and photo type; Anna Hart was born in 1901". */
export const basisWords = (basis) => (String(basis || '').match(/(?:"[^"]*"|[^;"]|"|;(?! )|; (?=the couple married in))+/g) || []).map((s) => one(s.trim().replace(/\.$/, ''))).filter(Boolean).join('; ');
