// A calendar (iCalendar, RFC 5545) of the family's birthdays and wedding anniversaries: living people
// and couples, each a yearly all-day event (site/js/days.js decides who). Served at a user's private
// link, /calendar/<id>-<key>.ics, for a calendar app to subscribe to.

import { yearly } from '../site/js/days.js';
import { mailWords } from './mail-words.mjs';

const pad = (n) => String(n).padStart(2, '0');
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Lines longer than 75 bytes are folded (a CRLF and a space), never inside a character. */
function fold(line) {
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** The calendar text. name(id): a person's name; title: the calendar's name; url: the site, for links. */
export function familyCalendar(tree, { name = (id) => id, title = null, url = null, now = new Date(), locale = 'en' } = {}) {
  const W = mailWords(locale);
  title ||= W.birthdays;
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//familykeeper//family calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(title)}`, 'X-PUBLISHED-TTL:PT12H', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H'];
  for (const y of yearly(tree, now)) {
    const who = y.people.map(name);
    const summary = y.kind === 'birthday' ? W.birthday(who[0]) : W.wedding(who);
    const start = `${y.year}${pad(y.month)}${pad(y.day)}`;
    // a birthday on 29 February comes on the 28th in other years: the last day of February (BYMONTHDAY=-1)
    const rule = y.month === 2 && y.day === 29 ? 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1' : 'RRULE:FREQ=YEARLY';
    const d = new Date(y.year, y.month - 1, y.day + 1);
    lines.push('BEGIN:VEVENT', `UID:${y.kind}-${y.family || y.people[0]}@familykeeper`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`, rule,
      `SUMMARY:${esc(summary)}`, `DESCRIPTION:${esc(y.kind === 'birthday' ? W.born(y.year) : W.married(y.year))}`,
      ...(url ? [`URL:${esc(`${url.replace(/\/$/, '')}/#/person/${encodeURIComponent(y.people[0])}`)}`] : []),
      'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
