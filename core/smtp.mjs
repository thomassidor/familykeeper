// A small SMTP client (RFC 5321) for the weekly e-mail digest: plain text in UTF-8, one recipient per
// message, STARTTLS or TLS, AUTH PLAIN or LOGIN. No dependency; enough for an ordinary mail account or
// a relay (the settings mail.*).
//
//   sendMail({ host, port, secure: 'starttls' | 'tls' | 'none', user, pass, from, to, subject, text, heloName, timeoutMs })

import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import os from 'node:os';

/** Settings → options: mail.host, mail.port, mail.secure, mail.user, mail.pass, mail.from. null without a host. */
export function mailSettings(db) {
  const host = (db.setting('mail.host') || '').trim();
  if (!host) return null;
  const secure = ['tls', 'starttls', 'none'].includes(db.setting('mail.secure')) ? db.setting('mail.secure') : 'starttls';
  return {
    host, secure,
    port: Number(db.setting('mail.port')) || (secure === 'tls' ? 465 : 587),
    user: db.setting('mail.user') || null,
    pass: db.setting('mail.pass') || null,
    from: db.setting('mail.from') || db.setting('mail.user') || null,
  };
}

/** A header value with non-ASCII text as an RFC 2047 encoded word. */
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const addr = (s) => String(s).replace(/[\r\n<>]/g, '').trim();

/** The message: headers and a base64 body, lines of 76. */
export function buildMessage({ from, to, subject, text, fromName = null, date = new Date(), id = null }) {
  const domain = addr(from).split('@')[1] || 'localhost';
  const body = Buffer.from(String(text).replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `From: ${fromName ? `${word(fromName)} ` : ''}<${addr(from)}>`,
    `To: <${addr(to)}>`,
    `Subject: ${word(String(subject).replace(/[\r\n]/g, ' '))}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id || crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
    '',
    body,
  ].join('\r\n');
}

/** Reads SMTP replies (a code and one or more lines) from a socket. */
function replies(socket) {
  let buf = '', waiting = null, failed = null;
  const ready = [];
  const take = () => {
    for (;;) {
      const lines = buf.split('\r\n');
      let end = -1;
      for (let i = 0; i < lines.length - 1; i++) if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) { end = i; break; }
      if (end < 0) return;
      const reply = lines.slice(0, end + 1);
      buf = lines.slice(end + 1).join('\r\n');
      ready.push({ code: Number(reply[end].slice(0, 3)), text: reply.map((l) => l.slice(4)).join('\n') });
    }
  };
  const flush = () => { if (waiting && (ready.length || failed)) { const w = waiting; waiting = null; failed ? w.reject(failed) : w.resolve(ready.shift()); } };
  const onData = (d) => { buf += d.toString('utf8'); take(); flush(); };
  const onErr = (e) => { failed = e; flush(); };
  const onEnd = () => onErr(new Error('The mail server closed the connection.'));
  socket.on('data', onData); socket.on('error', onErr); socket.on('end', onEnd);
  return {
    next: () => new Promise((resolve, reject) => { waiting = { resolve, reject }; flush(); }),
    detach: () => { socket.off('data', onData); socket.off('error', onErr); socket.off('end', onEnd); },
  };
}

export async function sendMail({ host, port = 587, secure = 'starttls', user = null, pass = null, from, to, subject, text, fromName = null, heloName = os.hostname() || 'localhost', timeoutMs = 30_000, tlsOptions = {} }) {
  if (!from || !to) throw new Error('A message needs a sender (mail.from) and a recipient.');
  const connect = () => new Promise((resolve, reject) => {
    const s = secure === 'tls' ? tls.connect({ host, port, servername: host, ...tlsOptions }) : net.connect({ host, port });
    s.once(secure === 'tls' ? 'secureConnect' : 'connect', () => resolve(s));
    s.once('error', reject);
  });
  let socket = await connect();
  socket.setTimeout(timeoutMs, () => socket.destroy(new Error('The mail server did not answer in time.')));
  let r = replies(socket);
  const cmd = async (line, ok) => {
    if (line != null) socket.write(`${line}\r\n`);
    const rep = await r.next();
    if (!ok.includes(rep.code)) throw Object.assign(new Error(`The mail server said ${rep.code} ${rep.text.split('\n').at(-1)}${line && !/^AUTH|^[A-Za-z0-9+/=]+$/.test(line) ? ` (to ${line.split(' ')[0]})` : ''}`), { smtpCode: rep.code });
    return rep;
  };
  try {
    await cmd(null, [220]);
    let ehlo = await cmd(`EHLO ${heloName}`, [250]);
    if (secure === 'starttls') {
      if (!/\bSTARTTLS\b/i.test(ehlo.text)) throw new Error('The mail server does not offer STARTTLS. Set mail.secure to tls (port 465), or none for a local relay.');
      await cmd('STARTTLS', [220]);
      r.detach();
      socket = await new Promise((resolve, reject) => { const t = tls.connect({ socket, servername: host, ...tlsOptions }, () => resolve(t)); t.once('error', reject); });
      socket.setTimeout(timeoutMs, () => socket.destroy(new Error('The mail server did not answer in time.')));
      r = replies(socket);
      ehlo = await cmd(`EHLO ${heloName}`, [250]);
    }
    if (user) {
      if (/AUTH[ =][^\n]*\bPLAIN\b/i.test(ehlo.text)) await cmd(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass || ''}`).toString('base64')}`, [235]);
      else {
        await cmd('AUTH LOGIN', [334]);
        await cmd(Buffer.from(user).toString('base64'), [334]);
        await cmd(Buffer.from(pass || '').toString('base64'), [235]);
      }
    }
    await cmd(`MAIL FROM:<${addr(from)}>`, [250]);
    await cmd(`RCPT TO:<${addr(to)}>`, [250, 251]);
    await cmd('DATA', [354]);
    const msg = buildMessage({ from, to, subject, text, fromName }).replace(/\r\n\./g, '\r\n..');
    const done = await cmd(`${msg}\r\n.`, [250]);
    socket.write('QUIT\r\n');
    return { accepted: to, reply: done.text };
  } finally {
    r.detach();
    socket.end();
  }
}
