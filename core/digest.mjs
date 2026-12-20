// The weekly e-mail digest: birthdays and anniversaries in the coming week and what the family added
// on the site in the last one, to everyone who asked for it on Your account (users.digest, users.email),
// sent with core/smtp.mjs. The server sends it when it is due; `familykeeper digest` shows or sends it.
//
// Settings: mail.host / mail.port / mail.secure / mail.user / mail.pass / mail.from (the account it is
// sent from), digest.day (0 = Sunday … 6, default 0) and digest.hour (0–23, default 8, server time),
// site.url (for the links). Each round is a digest.sent row in the audit log.

import { comingUp } from '../site/js/days.js';
import { whatsNew } from './whats-new.mjs';
import { treeJson } from './materialize.mjs';
import { nameOf } from './tree-edit.mjs';
import { sendMail, mailSettings } from './smtp.mjs';

const ord = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const dayWord = (on) => new Date(`${on}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/** The newest time the digest was due (digest.day at digest.hour), at or before `now`. */
export function lastSlot(db, now = new Date()) {
  const day = Math.min(6, Math.max(0, Math.round(Number(db.setting('digest.day') ?? 0)) || 0));
  const hour = Math.min(23, Math.max(0, Math.round(Number(db.setting('digest.hour') ?? 8)) || 0));
  const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour);
  slot.setDate(slot.getDate() - ((slot.getDay() - day + 7) % 7));
  if (slot > now) slot.setDate(slot.getDate() - 7);
  return slot;
}
export const lastSent = (db) => db.raw.prepare("SELECT MAX(at) at FROM audit_log WHERE action = 'digest.sent'").get().at || null;
/** Whether a round is due: mail is set up, someone asked for it, and none was sent since the last slot. */
export function digestDue(db, now = new Date()) {
  if (!mailSettings(db)) return false;
  if (!db.raw.prepare('SELECT 1 FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL LIMIT 1').get()) return false;
  // after a round where nothing could be sent, wait six hours before trying again
  const failed = db.raw.prepare("SELECT MAX(at) at FROM audit_log WHERE action = 'digest.failed'").get().at;
  if (failed && now - new Date(failed) < 6 * 3600e3) return false;
  const last = lastSent(db);
  return !last || new Date(last) < lastSlot(db, now);
}

/** The e-mail for one user: { subject, text, empty }. */
export function digestFor(db, { tree, user, now = new Date(), actorName = (a) => a, days = 7 }) {
  const title = db.setting('site.title') || 'The family tree';
  const url = (db.setting('site.url') || '').replace(/\/$/, '');
  const name = (id) => nameOf(tree.people?.[tree.merged?.[id] || id]) || null;
  const soon = comingUp(tree, { from: now, days });
  const news = whatsNew(db, { since: new Date(now - days * 864e5).toISOString(), until: now.toISOString(), actorName, personName: name, limit: 40 });
  const lines = [`Hello ${user.name},`, '', `This week on ${title}.`];
  if (soon.length) {
    lines.push('', 'COMING UP', '');
    for (const x of soon) {
      lines.push(`  ${dayWord(x.on)}: ${x.kind === 'birthday' ? `${name(x.people[0])} turns ${x.years}` : `${x.people.map(name).join(' and ')}, ${ord(x.years)} wedding anniversary`}`);
    }
  }
  if (news.length) {
    lines.push('', 'NEW ON THE SITE', '');
    for (const x of news.slice(0, 25)) {
      const t = x.kind === 'added' ? `${x.by} added ${x.name}`
        : x.kind === 'changed' ? `${x.by} changed details of ${x.name}`
        : x.kind === 'merged' ? `${x.by} joined two records of ${x.name}`
        : x.kind === 'file' ? `${x.by} added ${x.fileKind === 'photo' ? 'a photo' : 'a file'}${x.title ? ` "${x.title}"` : ''}${x.people?.length ? ` of ${x.people.map(name).filter(Boolean).join(', ')}` : ''}`
        : x.kind === 'memory' ? `${x.by} wrote ${x.about === 'person' ? `a memory of ${x.name}` : 'a comment on a photo'}: "${x.text.length > 160 ? `${x.text.slice(0, 160)}…` : x.text}"`
        : x.kind === 'named' ? `${x.by} found ${x.name} in a photo` : null;
      if (t) lines.push(`  ${t}`);
    }
    if (news.length > 25) lines.push(`  … and ${news.length - 25} more.`);
    if (url) lines.push('', `All of it: ${url}/#/whats-new`);
  }
  lines.push('', '--', `You get this e-mail because you asked for it.${url ? ` Turn it off on ${url}/#/account` : ' Turn it off under Your account on the site.'}`);
  return { subject: `${title}: this week`, text: lines.join('\n'), empty: !soon.length && !news.length };
}

/** Send the digest to everyone who asked for it. Returns { sent, skipped, failed: [{ user, error }] }. */
export async function sendDigests(db, { now = new Date(), actorName = (a) => a, actor = 'server', send = sendMail, only = null } = {}) {
  const mail = mailSettings(db);
  if (!mail) throw new Error('Mail is not set up: set mail.host, mail.from (and mail.user / mail.pass) first.');
  const tree = JSON.parse(treeJson(db).json);
  const users = db.raw.prepare('SELECT id, name, email FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL ORDER BY id').all()
    .filter((u) => !only || only.includes(u.id));
  const out = { sent: 0, skipped: 0, failed: [] };
  for (const u of users) {
    const m = digestFor(db, { tree, user: u, now, actorName });
    if (m.empty) { out.skipped++; continue; }
    try {
      await send({ ...mail, to: u.email, subject: m.subject, text: m.text, fromName: db.setting('site.title') || null });
      out.sent++;
    } catch (e) { out.failed.push({ user: u.id, error: String(e.message || e).slice(0, 300) }); }
  }
  // a round where every message failed is not counted as sent: it is tried again later
  db.audit(actor, out.failed.length && !out.sent ? 'digest.failed' : 'digest.sent', 'digest', null, out);
  return out;
}
