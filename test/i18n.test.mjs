// Every text the site shows through t(), tn() or plural(), and every data-i18n text in the HTML
// pages, has its Danish in site/js/i18n/da.js, with the same {placeholders}; and da.js has nothing
// the code no longer uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'i18n' ? [] : files(path.join(dir, e.name))) : [path.join(dir, e.name)]));

/** A JS string literal at the start of `s`: [value, length] or null (a template with ${} is null). */
function literal(s) {
  const q = s[0];
  if (!`'"\``.includes(q)) return null;
  let out = '';
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { const n = s[++i]; out += n === 'n' ? '\n' : n; continue; }
    if (q === '`' && c === '$' && s[i + 1] === '{') return null;
    if (c === q) return [out, i + 1];
    out += c;
  }
  return null;
}

export function usedTexts() {
  const used = new Map(), bad = [], places = new Map();   // places: text -> every file it is used in
  const add = (text, where) => { if (!used.has(text)) used.set(text, where); (places.get(text) || places.set(text, new Set()).get(text)).add(where.split(':')[0].replace(/\\/g, '/')); };
  for (const f of files(SITE)) {
    const src = fs.readFileSync(f, 'utf8');
    const rel = path.relative(SITE, f);
    if (f.endsWith('.html')) {
      for (const m of src.matchAll(/data-i18n(?:="")?[^>]*>([^<]+)</g)) add(m[1].trim(), rel);
      for (const m of src.matchAll(/<[^>]*data-i18n-attr="([^"]+)"[^>]*>/g)) for (const a of m[1].split(',')) { const v = new RegExp(`\\s${a}="([^"]*)"`).exec(m[0]); if (v) add(v[1], rel); }
      continue;
    }
    if (!f.endsWith('.js')) continue;
    for (const m of src.matchAll(/(?<![\w.$])N_\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*\)/g)) add(m[2].replace(/\\(.)/g, '$1'), rel);
    for (const m of src.matchAll(/(?<![\w.$])(t|th|tn|plural)\(/g)) {
      let i = m.index + m[0].length;
      const line = src.slice(0, m.index).split('\n').length;
      const args = [];
      // read the literal arguments: t(text …), tn(n, one, many …), plural(n, one[, many])
      if (!['t', 'th'].includes(m[1])) { const comma = src.indexOf(',', i); if (comma < 0) continue; i = comma + 1; }
      for (let k = 0; k < (['t', 'th'].includes(m[1]) ? 1 : 2); k++) {
        while (/\s/.test(src[i])) i++;
        const lit = literal(src.slice(i));
        // t(label) with a variable is fine (the label comes from N_()); a template with ${} is not
        if (!lit) { if (src[i] === '`') bad.push(`${rel}:${line} ${m[1]}() with \${} in its text`); break; }
        args.push(lit[0]); i += lit[1];
        while (/\s/.test(src[i])) i++;
        if (src[i] !== ',') break;
        i++;
      }
      if (m[1] === 'plural' && args.length === 1) args.push(`${args[0]}s`);
      for (const a of args) add(a, `${rel}:${line}`);
    }
  }
  return { used, bad, places };
}

// I18N_ONLY=views/person.js,header.js checks only those files (and not for unused texts)
const ONLY = process.env.I18N_ONLY?.split(',').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean);
const mine = (where) => !ONLY || ONLY.some((f) => where.replace(/\\/g, '/').startsWith(`${f}:`) || where.replace(/\\/g, '/') === f);

test('every text has its Danish, with the same placeholders', async () => {
  const da = (await import('../site/js/i18n/da.js')).default;
  const { used, bad } = usedTexts();
  assert.deepEqual(bad.filter(mine), [], 't() needs a plain text, not a template with ${}: put the values in {placeholders}');
  const missing = [...used].filter(([k, w]) => !(k in da) && mine(w)).map(([k, w]) => `${w}  ${JSON.stringify(k)}`);
  assert.deepEqual(missing, [], `${missing.length} text(s) without Danish`);
  const ph = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const wrong = Object.entries(da).filter(([k, v]) => ph(k) !== ph(v)).map(([k]) => k);
  assert.deepEqual(wrong, [], 'the placeholders differ');
  if (ONLY) return;
  const unused = Object.keys(da).filter((k) => !used.has(k));
  assert.deepEqual(unused, [], 'da.js has texts the code does not use');
});

// The admin texts (da-admin.js) are loaded only when an admin page or the photo page opens, so a text
// any other page shows must be in one of the other parts, or it would show in English there.
const ADMIN_FILES = /^js\/views\/admin-|^js\/admin-/;
test('texts shown outside the admin pages are not only in the admin part', async () => {
  const admin = (await import('../site/js/i18n/da-admin.js')).default;
  const rest = { ...(await import('../site/js/i18n/da-site.js')).default, ...(await import('../site/js/i18n/da-pages.js')).default, ...(await import('../site/js/i18n/da-more.js')).default };
  const all = (await import('../site/js/i18n/da.js')).default;
  assert.deepEqual(Object.keys(all).filter((k) => !(k in admin) && !(k in rest)), [], 'da.js only puts the parts together: the site does not load it');
  const { places } = usedTexts();
  const wrong = Object.keys(admin).filter((k) => !(k in rest) && [...(places.get(k) || [])].some((f) => !ADMIN_FILES.test(f)))
    .map((k) => `${[...places.get(k)].filter((f) => !ADMIN_FILES.test(f)).join(', ')}  ${JSON.stringify(k)}`);
  assert.deepEqual(wrong, [], 'move these to da-more.js (or another part loaded on every page)');
});
