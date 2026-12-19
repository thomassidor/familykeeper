# Changelog

## Unreleased

- **Personal accounts with roles**: viewer, contributor (for editing people on the site, which comes
  next), admin. Admin → Users adds people, makes and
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
