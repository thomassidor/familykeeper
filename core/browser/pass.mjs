// A pass: the leave to open one page in the research browser (core/browser/service.mjs). The site signs it when
// browser_visit has claimed the page under the archive's limits; the browser opens nothing without one. The browser
// knows only the public key, so what drives it can open no page the site has not counted.
//
// A pass is <base64url JSON>.<base64url Ed25519 signature>. The JSON: t the task, u the address, d the domains of its
// source (where a redirect may lead), e when it ends (ms), n a number used once.

import crypto from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64url');
export const PASS_MS = 180_000;   // an agent opens the page right after it has claimed it

/** A new key pair: { key (private, PEM), publicKey (43 characters) }. */
export function newKey() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  return { key, publicKey: publicOf(key) };
}

/** The public half of a private key, as the browser takes it. */
export const publicOf = (key) => crypto.createPublicKey(key).export({ format: 'jwk' }).x;

export function signPass(key, { task, url, domains = [] }, { ms = PASS_MS } = {}) {
  const body = b64(JSON.stringify({ t: task, u: url, d: domains, e: Date.now() + ms, n: crypto.randomBytes(9).toString('base64url') }));
  return `${body}.${b64(crypto.sign(null, Buffer.from(body), key))}`;
}

/** Checks passes for one public key; each is good once. check(pass) returns what it says, or throws with the reason. */
export function passChecker(publicKey) {
  const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: String(publicKey).trim() }, format: 'jwk' });
  const used = new Map();
  return (pass) => {
    const [body, sig, more] = String(pass || '').trim().split('.');
    let p = null;
    if (body && sig && more === undefined && crypto.verify(null, Buffer.from(body), key, Buffer.from(sig, 'base64url'))) {
      try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { /* not ours */ }
    }
    if (!p) throw new Error('That is not a pass from the family\'s site. Call browser_visit for the page, and give the pass it returns, unchanged.');
    for (const [n, e] of used) if (e < Date.now()) used.delete(n);
    if (p.e < Date.now()) throw new Error('This pass has run out. Call browser_visit for the page again, and open it right away.');
    if (used.has(p.n)) throw new Error('This pass was used already: each opens one page, once. Call browser_visit for the next page.');
    used.set(p.n, p.e);
    return { task: p.t, url: p.u, domains: p.d || [] };
  };
}
