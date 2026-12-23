# familykeeper's website

The page at [familykeeper.thomassidor.com](https://familykeeper.thomassidor.com/): one static page in
familykeeper's own "Archive" look (the colours and fonts of `site/`), light or dark as the visitor's system
is. Plain HTML and CSS, nothing inline and no build step, so it can be served with a strict
Content-Security-Policy (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self';
font-src 'self'; connect-src 'self'`). Put the folder on any static host as it is.

Its one script is a visit counter, `/_tk/script.js`: tallykeeper, served from the site's own address by
the host (no cookies, nothing stored in the browser, no consent banner).
A host without it answers 404 and the page works the same.

*Try the demo family* opens `demo/`, the public demo (`familykeeper demo --base /demo`), which the host serves
under the same address ([docs/deploying.md](../docs/deploying.md#a-public-demo)). It is not in this folder.

- `index.html`, `style.css`: the page.
- `mark.svg`, `mark-on-dark.svg`, `favicon.svg`: familykeeper's mark, copied from `site/img/`.
- `fonts/`: Cormorant Garamond and Hanken Grotesk (latin), copied from `site/fonts/` (SIL Open Font License).
- `img/`: screenshots of the made-up demo family, light and dark, on a computer and a phone, and `share.jpg`, which a
  shared link shows. `node scripts/screenshots.mjs` makes them again, together with `docs/screenshots/`, from a new demo database (it needs `playwright-core` and Chrome
  or Edge).

`test/website.test.mjs` checks that the page has no inline script or style and no script but the counter,
that every file it names is here, and that every picture has an alt text and a size.
