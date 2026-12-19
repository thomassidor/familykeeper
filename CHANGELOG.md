# Changelog

## Unreleased

- **A new look, "Archive".** Ivory, ink navy and gold leaf (gold on night navy in the dark theme);
  names, headings and dates in Cormorant Garamond, the interface in Hanken Grotesk, both served by the
  site itself from `site/fonts/` (SIL Open Font License), so it still makes no requests elsewhere. A new
  fan-chart mark and favicon; square-shouldered corners; flat panels with a gold rule under each heading;
  the sex of a person shown as a thin ring round their portrait instead of a coloured card edge. The
  sign-in page follows the same look, and its font files are the only files served before sign-in
  besides the page itself.
- The life events on a person's page were laid out in one column, because the photo-dating evidence
  list reused their `.ev` class; its rules now apply inside `.ev-list` only.
- **`"dist"` in `familykeeper.json`**: where `familykeeper build` writes the site and where `serve`
  serves it from (relative to the file). Without it, `dist/` inside the familykeeper folder as before.
- **The tree can be kept in the database.** `familykeeper tree store` moves it in once, checked
  against the tree built from the files, as people, families, family members, events and photo links.
  From then on it is changed on the site and no longer built from the imported files, which stay as the
  record of where it came from (new imports of those kinds are refused). Research is still attached
  from the research files.
- **People can be added and changed on the site** (contributors and admins, once the tree is kept in
  the database): *Edit details* and *Add relative* on every person's page; names, sex, birth and death
  (date and place), occupation, about; a father, mother, partner, child or sibling, someone new or
  someone already in the tree; wrong family links taken out. Each change is in the change log with the
  values before and after, and in the person's *History*. Removing a person is for admins and for
  whoever added them.
- **`familykeeper export gedcom`** and *Admin → Data → Download the tree as GEDCOM*: the tree as
  GEDCOM 5.5.1, for other genealogy programs.
- Schema version 6 (the `tree_*` tables, empty until the tree is stored).
- **Personal accounts with roles**: viewer, contributor, admin. Admin → Users adds people, makes and
  resets their codes (shown once), changes roles and turns accounts off; `familykeeper user …` does the
  same on the command line. The shared viewer and admin codes keep working until they are turned off.
- **A change log that names who did what**: Admin → Change log (filter by who and by kind of change).
  Photo, settings, data and research changes now name the person who made them, instead of "admin".
- Schema version 5 (a `users` table); older databases are upgraded when they are opened.

## 0.1.0 (2026-12-19)

First public version.

- One SQLite file holds everything: the GEDCOM and other inputs, photos and films, tags, dates,
  research, settings, sign-in. Photos and films can also live in a sidecar file or a folder.
- GEDCOM import from any program (charsets, dialects, date ranges, shared records, links), plus
  enrichment files and external trees (`docs/formats.md`), and adapters for your own sources.
- A private site with sign-in: tree, person pages, albums, timeline with history packs, search,
  surname index, films that stream and seek.
- Admin pages: data and settings, photo dating (AI observations + rules), face tagging, research.
- A research orchestrator: agents work through familykeeper's tools only, which keep each archive's
  rules; results are checked and proposals wait for you. Runs from Claude Code (MCP) or the Claude API.
- `familykeeper init --demo` with a made-up family.
