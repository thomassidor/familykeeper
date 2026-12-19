# Changelog

## 0.1.0 (unreleased)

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
