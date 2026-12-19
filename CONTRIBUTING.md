# Contributing

Thanks for helping. A few things keep familykeeper easy to work on:

- **No build step and few dependencies.** The site is plain JavaScript modules and CSS; the server and
  CLI are Node with `node:sqlite`. Please do not add a framework or bundler.
- **Tests:** `npm test` (node:test). New importers, formats and rules come with a test, on made-up data.
  The demo family (`demo/`, written by `demo/make-demo.mjs`) is there for that.
- **Never commit real family data.** Use the demo family or invent people. No real names, places,
  photos or captures of other people's sites in issues, tests or examples.
- **Formats:** if you change a data format, update `docs/formats.md` and keep old files readable.
- **Schema changes** go in a new migration in `core/db.mjs`; never edit an existing one.
- **Your own sources** (a parser for one website, say) belong in an adapter in your own copy, not in
  familykeeper itself, unless they are general enough for others.
