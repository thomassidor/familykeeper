// The weekly e-mail digest: birthdays and anniversaries in the coming week and what the family added
// on the site in the last one, to everyone who asked for it on Your account (users.digest, users.email),
// sent with core/smtp.mjs. The server sends it when it is due; `familykeeper digest` shows or sends it.
//
// Settings: mail.host / mail.port / mail.secure / mail.user / mail.pass / mail.from (the account it is
// sent from), digest.day (0 = Sunday … 6, default 0) and digest.hour (0–23, default 8, server time),
// site.url (for the links). Each round is a digest.sent row in the audit log.

import { comingUp } from '../site/js/days.js';
import { whatsNew } from './whats-new.mjs';
import { languageCode } from './languages.mjs';
import { treeJson } from './materialize.mjs';
import { nameOf } from './tree-edit.mjs';
import { sendMail, mailSettings } from './smtp.mjs';
import { mailWords } from './mail-words.mjs';

const dayWord = (on, locale) => new Date(`${on}T12:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });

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
  const W = mailWords(user.language || db.setting('site.locale'));
  const title = db.setting('site.title') || W.familyTree;
  const url = (db.setting('site.url') || '').replace(/\/$/, '');
  const name = (id) => nameOf(tree.people?.[tree.merged?.[id] || id]) || null;
  const soon = comingUp(tree, { from: now, days });
  const news = whatsNew(db, { since: new Date(now - days * 864e5).toISOString(), until: now.toISOString(), tree, language: languageCode(user.language || db.setting('site.locale')) || 'en', actorName, personName: name, limit: 40 });
  const lines = [W.hello(user.name), '', W.thisWeek(title)];
  if (soon.length) {
    lines.push('', W.comingUp, '');
    for (const x of soon) {
      lines.push(`  ${dayWord(x.on, W.locale)}: ${x.kind === 'birthday' ? W.turns(name(x.people[0]), x.years) : W.anniversary(x.people.map(name), x.years)}`);
    }
  }
  if (news.length) {
    lines.push('', W.newOnSite, '');
    for (const x of news.slice(0, 25)) {
      const t = x.kind === 'added' ? (x.auto ? W.addedToTree(x.name) : W.added(x.by, x.name))
        : x.kind === 'found' ? W.found(x.name, x.count, x.titles[0])
        : x.kind === 'changed' ? W.changed(x.by, x.name)
        : x.kind === 'file' ? W.file(x.by, x.fileKind === 'photo', x.title, (x.people || []).slice(0, 8).map(name).filter(Boolean), x.count)
        : x.kind === 'album' ? W.album(x.by, x.title)
        : x.kind === 'story' ? W.story(x.name)
        : x.kind === 'memory' ? W.memory(x.by, x.about === 'person' ? x.name : null, x.text)
        : x.kind === 'named' ? W.named(x.by, x.name) : null;
      if (t) lines.push(`  ${t}`);
    }
    if (news.length > 25) lines.push(`  ${W.more(news.length - 25)}`);
    if (url) lines.push('', W.all(url));
  }
  lines.push('', '--', W.why(url));
  return { subject: W.subject(title), text: lines.join('\n'), empty: !soon.length && !news.length };
}

/** Send the digest to everyone who asked for it. Returns { sent, skipped, failed: [{ user, error }] }. */
export async function sendDigests(db, { now = new Date(), actorName = (a) => a, actor = 'server', send = sendMail, only = null } = {}) {
  const mail = mailSettings(db);
  if (!mail) throw new Error('Mail is not set up: set mail.host, mail.from (and mail.user / mail.pass) first.');
  const tree = JSON.parse(treeJson(db).json);
  const users = db.raw.prepare('SELECT id, name, email, language FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL ORDER BY id').all()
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
