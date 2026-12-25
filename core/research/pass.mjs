// A pass: the leave to open one page in the research browser, signed when browser_visit has claimed the page under the
// archive's limits. The browser is buildbox's (https://github.com/thomassidor/buildbox/tree/main/browser, whose README has the
// format): it opens nothing without a pass and knows only the public key, so what drives it can open no page that is not counted.

import crypto from 'node:crypto';

const PASS_MS = 180_000;   // an agent opens the page right after it has claimed it; the browser takes at most ten minutes
const b64 = (b) => Buffer.from(b).toString('base64url');

/** A new private key (PEM). */
export const newKey = () => crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });

/** The public half of a private key, as the browser takes it (43 characters). */
export const publicOf = (key) => crypto.createPublicKey(key).export({ format: 'jwk' }).x;

/** A pass for one address; domains: where a redirect may lead. */
export function signPass(key, { url, domains = [] }) {
  const body = b64(JSON.stringify({ u: url, d: domains, e: Date.now() + PASS_MS, n: crypto.randomUUID() }));
  return `${body}.${b64(crypto.sign(null, Buffer.from(body), key))}`;
}
