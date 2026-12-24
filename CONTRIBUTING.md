# Contributing

Thanks for helping. A few things keep familykeeper easy to work on:

- **No build step and few dependencies.** The site is plain JavaScript modules and CSS; the server and
  CLI are Node with `node:sqlite`. Please do not add a framework or bundler.
- **Tests:** `npm test` (node:test). New importers, formats and rules come with a test, on made-up data.
  The demo family (`demo/`, written by `demo/make-demo.mjs`) is there for that.
  A pull request runs them on Linux and Windows; macOS and the oldest Node on Windows only get the
  Nightly workflow, which can also be started by hand on a branch.
- **Never commit real family data.** Use the demo family or invent people. No real names, places,
  photos or captures of other people's sites in issues, tests or examples. `familykeeper leak-check` looks for your own
  family's names before each commit and push: [how to turn it on](docs/own-setup.md#nothing-of-your-family-in-public).
- **Text on the site is translated.** Write it in English through `t('…')` (or `th()` with markup,
  `tn()` / `plural()` for counts, `N_()` in a table of labels), with `{placeholders}` rather than
  pieces glued together, and add the Danish to `site/js/i18n/da-*.js`. `test/i18n.test.mjs` fails on a
  text without its Danish (`I18N_ONLY=views/x.js` checks one file).
- **Formats:** if you change a data format, update `docs/formats.md` and keep old files readable.
- **Documentation:** a new command goes in the list at the top of `bin/familykeeper.mjs`, and what a user notices goes in
  `CHANGELOG.md` and the page of `docs/` it belongs to. `test/docs.test.mjs` checks the links and that every command the documentation
  names is in that list. What the people who use the site notice also gets a short line in plain words in `site/js/site-news.js`
  (the page *Changes to the site*); `test/site-news.test.mjs` fails on a new minor version without one. When the app looks different, `node scripts/screenshots.mjs` makes the pictures again.
- **Schema changes** go in a new migration in `core/db.mjs`; never edit an existing one.
- **Your own sources** (a parser for one website, say) belong in an adapter in [your own copy](docs/own-setup.md), not in
  familykeeper itself, unless they are general enough for others.
