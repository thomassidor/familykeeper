# Data formats

Everything familykeeper knows lives in one SQLite file: the database. Inside it, a *data folder*
holds files under paths like `sources/family.ged` or `media/photos/…`. The tree itself is in tables, and is changed on the
site.

**On a new site only some of these formats are used:** GEDCOM (once, to start with), research groups, and packs. Enrichment files, external
trees, additions, corrections and adapters are for [a tree still built from files](data.md#a-tree-still-built-from-files): a database
from before version 0.2.0, or one with adapters. The demo family is made from them too.

Such a tree is built from its files every time one of them changes, in this order:

1. **GEDCOM** (`sources/*.ged`, or the file named by the setting `pipeline.gedcom`).
2. **Media files**: each `OBJE`/`FILE` in the GEDCOM is linked to a file in the data folder
   (`media/<FILE>`, then `<FILE>`).
3. **Adapters**: your own code for sources familykeeper does not know (see below).
4. **Enrichment files** (`enrichment/*.json`): more about people and photos already in the tree.
5. **External trees** (`external/*.json`): another family tree joined to this one.
6. **Research**: `additions.json`, `corrections.json` and research groups (`research/*.json`).

Every file is checked before it is stored: a file that does not match its format is refused, with
the reasons, and nothing changes. `familykeeper import … --dry-run` shows what a file would change.

Once the tree is kept in the database, as on every new site, steps 1 to 5 and
the additions and corrections of step 6 no longer run: their result is stored as rows and changed on
the site. Only the research groups and photo-dating results are still attached from the files, on
every build. Files of the other kinds are then refused.

### The stored tree (`core/tree-store.mjs`)

| table | holds |
|---|---|
| `tree_people` | one row per person; `data` is everything without a table of its own (names, notes, links, …), with copies of the name, sex and "has died" for queries |
| `tree_families` | one row per family; `data` likewise |
| `tree_members` | who is husband, wife or child in which family, in the family's order and the person's own order |
| `tree_events` | each person's and family's events in order (birth and death are events; `person.birth` is the first birth event), with copies of type, date, year and place for queries |
| `tree_media` | each person's and family's photo links in order |
| `tree_people.data.parentKinds` | `{ family id: adopted \| step \| foster }`: how the person is a child of that family, when not by birth |
| `tree_meta` | the rest of the tree document (`doc.meta`, `doc.albums`, `doc.corrections`, `doc.loosePhotos` for photos nobody is named in, `doc.siteAlbums` for albums made on the site, `doc.merged`: `{ merged id: kept id }` for people merged on the site), when it was stored, a revision every change raises, `notDuplicates` (pairs marked as not the same person) and `checksOk` (to-do checks marked as right: `<kind>:<person or family id>[:<detail>]`) |

A row changed on the site records when and by whom (`updated_at`, `updated_by`; `created_*` for a new
one), and the tree shows it as `person.edited` / `person.addedBy` (`{ at, by }`, the name). A public
build leaves those out. People and families added on the site get ids starting with `P-` and `PF-`.

The site, the command line (`familykeeper person …`) and an approved tree fix all change these rows
through `core/tree-edit.mjs`, so every change has the same checks and the same audit rows
(`person.update`, `person.add`, `person.link`, `family.update`).

### Memories and comments (`core/memories.mjs`)

The table `memories` holds what the family writes on the site: a memory about a person
(`subject_kind` `person`, `subject` the person id) or a comment on a photo (`photo`, the photo's media
key). `author_actor` is the user (`user:<id>`); `author_name` the user's name when it was written
(on older rows written with a shared code, `author_actor` is the role and `author_name` the name the
writer gave). A removed one keeps its row with `deleted_at`, so the removal can be undone. Memories of
a person merged into another (`doc.merged`) show on the person kept. Audit rows: `memory.add`,
`memory.edit`, `memory.delete`, `memory.restore`.

### Users in the tree

`users.person_id` is a user's own person in the tree, set by an admin (Admin → Users) or by an
admin for themselves ("This is me"). `users.person_claim` is the person another user said is them,
waiting for an admin to confirm it. Audit rows: `user.person`, `user.claim`, `user.claim.reject`.

`users.email` and `users.digest` (1: they asked for the weekly e-mail) are set by the user on Your
account (`user.mail`). `users.calendar_key` is the secret in their private calendar link,
`/calendar/<user id>-<key>.ics` (an iCalendar file of living people's birthdays and living couples'
wedding anniversaries); a new one is made on request (`user.calendar.renew`), and `backup
--no-secrets` leaves it out. Each round of the weekly e-mail is a `digest.sent` row (or
`digest.failed`, when nothing could be sent) with how many were sent.

**`face_answers`**: what somebody said about a face: `answer` yes, no or unknown, `person_id`, who and when. It is kept by its place in the photo
(`media_key`, `x`, `y`, `w`, `h`), so it still counts when the AI has made new boxes.

**`offers`**: photos viewers sent (`path` under `media/waiting/`, `caption`, `date`, `people` as a JSON list of ids, who and when, `status` open, added or
declined). Accepted, the file becomes an ordinary upload; declined, it moves to `media/removed/waiting/`. Audit rows: `offer.add`, `offer.decline`,
and `media.add` for one that was accepted.

## GEDCOM

GEDCOM 5.5 and 5.5.1, in UTF-8, UTF-16, ANSEL, CP437 or Windows-1252 (read from the `CHAR` line).
Supported beyond the basics:

- dates with ranges and qualifiers: `ABT`, `BEF`, `AFT`, `EST`, `CAL`, `BET … AND …`,
  `FROM … TO …`, `INT … (…)`, dual years (`1731/32`), and dates outside the standard such as `1900-05-03`, `3.5.1900` and `1850-1860`;
- ids from `_UID`, `REFN`, `RFN` and `_FSFTID`; web links from `WWW`, `_URL` and `_LINK`;
- notes, sources and causes on events (`NOTE`, `SOUR`, `CAUS`), and `FACT`; a family's own notes and sources go with its marriage;
- links between people and families that stand on one side only, twice, or point to nobody: they are put in order, and the import says so;
- shared `OBJE`, `NOTE` and `SOUR` records; photos, documents, films and sound recordings;
- *dialects* for exports from particular sites, picked from the header. Set `pipeline.gedcomDialect`
  to force one.

People with no death date who were born less than `privacy.assumeDeceasedAfterYears` years ago
(default 100) count as possibly living. The site is private, so this only affects wording and what
research may ask about.

## Enrichment (`enrichment/<name>.json`)

Details a GEDCOM export leaves out: photo dates, captions, who is in a photo, albums, longer life
stories, links. Each photo is matched by its id, its file name or URL in the GEDCOM, or its path in
the data folder.

```json
{
  "format": "familykeeper-enrichment",
  "version": 1,
  "system": "family-album",
  "label": "the family album",
  "people": {
    "I1": {
      "about": "Thomas was a carpenter who built most of the houses on his street.",
      "links": [{ "url": "https://example.org/thomas", "label": "Thomas on example.org" }],
      "notes": ["…"]
    }
  },
  "media": [
    {
      "match": "photos/hartwell-family-1880.jpg",
      "caption": "The Hartwells outside the house",
      "date": "ca. 1880",
      "dateKind": "taken",
      "album": "Old prints",
      "tagged": ["I1", "I2", "I7"],
      "uploadedBy": "Ruth"
    }
  ]
}
```

| field | meaning |
|---|---|
| `system` | a short id for where the details come from: lower-case letters, digits and dashes |
| `label` | how the site names it ("Shared on *the family album*") |
| `media[].match` | the photo: media id, the GEDCOM's file name or URL, or a data-folder path |
| `media[].owner`, `media[].file` | when nothing matches: add the photo (`file`) to this person |
| `media[].date` | `1931-05-02`, `1931`, `ca. 1930` or any text with a year |
| `media[].dateKind` | `taken` (default), `scan` or `upload`: what the date says |
| `media[].tagged` | people in the photo, by tree id; the photo appears on each one's page |
| `media[].album` | puts the photo in that album (albums are grouped under `label`) |
| also | `title`, `location`, `event`, `attribution`, `uploaded` |

Applying the same file again changes nothing.

## External tree (`external/<name>.json`)

Another family tree, such as a relative's website, joined to this one. You say which people are the
same (`sameAs`); everyone else is added with the id `<system>:<id>`.

```json
{
  "format": "familykeeper-external-tree",
  "version": 1,
  "system": "cousins-site",
  "label": "the cousins' site",
  "url": "https://example.org/cousins/",
  "attribution": "The cousins",
  "people": [
    { "id": "C1", "sameAs": "I5", "url": "https://example.org/cousins/lars" },
    { "id": "C3", "name": "Ebba Holm", "sex": "F",
      "birth": { "date": "1874", "place": "Gävle, Sweden" },
      "death": { "date": "1950" },
      "events": [{ "type": "occupation", "value": "shopkeeper", "date": "1900" }],
      "notes": ["…"], "url": "https://example.org/cousins/ebba" }
  ],
  "families": [
    { "id": "F1", "husband": "C1", "wife": "C3", "children": ["C4", "I9"],
      "marriage": { "date": "1898", "place": "Gävle, Sweden" } }
  ],
  "albums": [{ "id": "shop", "title": "The shop" }],
  "media": [
    { "id": "M1", "file": "media/external/cousins/shop-1910.jpg", "caption": "The shop",
      "date": "ca. 1910", "album": "shop", "tagged": ["C1", "C3"] }
  ]
}
```

- `sameAs` adds a link to that page on the person already in the tree, nothing else.
- Families may mix ids from this file and tree ids.
- Photos must be in the data folder (`familykeeper import folder <dir> media/external/<name>`).
- Applying the file again first takes out what the last run added.

## Research

Research results go in the database. These files are how they are written and read:

- **`research/<group>.json`**: a research group. Findings per person, each with sources, a
  confidence (`confirmed`, `probable`, `possible`) and optional facts (occupations, homes). The
  research orchestrator writes these. `familykeeper research import` stores one from a file.
  Every field, with an example, is in [`core/research/brief.md`](../core/research/brief.md): the instructions
  `familykeeper research brief` gives an agent, with the site's own rules and archives filled in. For
  instructions of your own, store a file as `research/BRIEF.md` (`familykeeper files put <file> research/BRIEF.md`).
  `pagesRead` lists the book pages that were read, whoever they were read for: `source`, `book`, `pages`, `years`,
  `url`, `complete` (every entry on them was read), `names` seen (`name`, `what`, `page`) and a `note`.
  `entry` says whose entry the first image shows when it is not the person's own (a child whose
  baptism names a grandfather, an ancestor who is not in the tree yet); a second reading looks for that entry, and
  the check of the page for that name.
  An image that is a part of a page has the whole page in `page` (a copy of at most 3000 px). A source has `shown`, a
  date, when the page's text had the finding's quote, name and year as it was read (set by the program, not by the
  researcher), and `text`, the entry's words, when the page has only text and was read in a browser.
  `excerpt` on a source is a copy of the lines the page showed around the match, for a page without a scan: `lines` (a table's cells with
  ` | ` between them), `hit` (which of them match) and `kept`, a date. `noPicture` on a finding says that its picture was looked for and not
  got: `tries`, `at`, `why`, and `final` when it is not looked for again. The program sets both. They are left out of the tree's JSON.
  `tell` is the finding in one plain sentence for *Did you know?* on the start page, written by the planner.
  A finding that differs from the tree says how in `conflictsWith`, and may carry the correction the
  record supports in `change`; it becomes a tree fix in the research queue, and approving it makes
  the change in the tree kept in the database:

  ```json
  "change": {
    "fields": { "birthDate": "1871-03-02", "deathDate": "1938-10-14" },
    "spouse": { "given": "Anna", "surname": "Berg", "sex": "F", "birthDate": "about 1870" },
    "marriage": { "date": "1895-05-20", "place": "Bath" }
  }
  ```

  `fields` are the edit form's fields (`given`, `surname`, `marriedSurname`, `nickname`, `sex`,
  `birthDate`, `birthPlace`, `deathDate`, `deathPlace`, `deceased`, `occupation`, `about`), dates
  written as the form reads them (`1871-03-02`, `1871`, `about 1870`, `before 1871`, `after 1869`, `2 March 1871`).
  `spouse` is the id of someone in the tree, or the fields of a new person, who is then added as a
  partner. `marriage` goes on the couple's family. `family` says where the spouse goes: `"new"`, a
  family of their own, or the id of a family of the person's, as the other parent of its children.
  `relative` adds a parent or child the tree does not have, or links one it has: `as` is what they are to the
  person (`"parent"` or `"child"`), `person` an id or the fields of someone new. It is a change of its own, without a
  spouse or marriage, and needs no `conflictsWith`. For the child of someone with families, `family` says who the
  other parent is: the id of a family, or `"new"` when they are not in the tree. Without it the owner is asked.

  ```json
  "change": { "relative": { "as": "parent", "person": { "given": "Oswin", "surname": "Quarrel", "sex": "M", "birthDate": "1801" } } }
  ```

  Once they are in the tree, the finding's `relative.inTreeId` is their id.
  When the person is the only parent of children in the tree and `family` is not given, the change is
  refused rather than guessing; approve it with `--family new|<id>` (or on Admin → Research runs,
  **Yes, but not the parent of these children**). Every part is optional.
  `rejected` (`{ at, by, note }`) marks a finding the owner called wrong: it stays on the person's page,
  shown as wrong, and later rounds are told. The tree is not changed by it.
- **`additions.json`**: people the research found that no imported tree has (ids start with `R-`),
  and families linking them. A family whose id is already in the tree can only gain children found
  by the research.
- **`corrections.json`**: fixes to imported data, each kept with what the data said before:
  `date`, `name`, `otherName`, `place`, `removeChild`, `merge`. See
  `core/research/corrections.mjs` for every field.

## Packs (`packs/`)

- `packs/history/<name>.json`: historical events for the timeline. Pick packs with the setting
  `site.historyPacks` (a JSON list, default `["world"]`). Add your own events in `site.historyExtra`.
  An event with an `id` (`"ww2"`) is one people can have a role in, on the page World events; the same `id` in several packs is one event.
- `packs/sources/<name>.json`: archives and websites research may use, with each one's rules
  (how fast to go, daily limits, sites that are off limits). Turn on a pack with
  `familykeeper research pack <name>`. Optional per source: `howto` (notes on using the site, a
  string or a list of lines, shown in every brief that uses it) and `images` (rules
  `{"match": regex, "url": "…$1…"}` that turn a viewer address into the address of its image, for
  `fetch_image`), `scanPages` (rules `{"match": regex, "link": regex}` for a viewer whose page links to its image: the address in the
  page that fits `link` is the scan), `secondary` (other people's trees) and `transcription` (typed copies and indexes of
  records): `true` for the whole site, or a list of patterns for the addresses that are. All are read from the pack each time, so a newer pack takes effect without
  turning it on again.
- `packs/records/<name>.json`: how files of transcribed records are read by [`familykeeper records import`](research.md#records-kept-on-the-site).
  `layouts` is a list of `{ "name", "header": [columns that such a file always has], "columns": { field: column } }`; the first whose `header` fits is used. A
  column can be a list (the first that has something), `"a + b"` (both), or `"=1880"` (the same in every row). With `"households": "runs"`, a new household starts
  where the number in `household` changes, for files that write it only on the first line. The fields: `name` (or `given` and `surname`), `alt` (other forms of the name, only
  searched), `id`, `source` (put before an id that is only unique within it), `household`, `year`, `event`, `sex`, `age`, `birth`, `born`, `marital`, `position`,
  `occupation`, `birthplace`, `address`, `parish`, `district`, `county`, `page`, `link` and `note`. The pack also has `title`, `repository`, `credit`, `terms`, `address`, `link` (the page of
  a record, with `{source}` and `{id}`), `insteadOf` (what a researcher then need not ask), `sourceByYear`, and `yearFromFileName` for rows that do not say the year.
  `in` has the title and terms in other languages (`{ "da": { "title", "terms" } }`). With `fetch` the site can get the files itself: `url` (one zip file with all of them), `mb`
  (how long the download is) and `sets`, each `{ "set", "year", "file", "with", "mb" }`: the name of the set, the file's name in the zip, a second file about the same records, and how
  big the set is.
  Instead of layouts, a pack can have `names`: lists of first names that stand for each other in old records. With `"only": "books"` they count only in the
  [books read whole](research.md#books-read-whole), not in sets of typed records.

## Adapters

An adapter is code for one family's own sources, in `adapters/<name>/index.mjs` next to your
`familykeeper.json` (or in a folder named by `FAMILYKEEPER_ADAPTERS`). Adapters stay in your
private copy ([a place for it](own-setup.md)); the public repository has none. `core/adapters.mjs` documents the interface. An
adapter can:

- change the tree at its place in the order above (`run`),
- declare its own file kinds with checks (`files`) and settings (`settings`),
- add a `familykeeper import <name>` command (`importCommand`).

If you can write your source as an enrichment file or an external tree instead, do that: you need
no code, and the file is checked when you store it.

## Media storage

Photos and films are stored in the database by default. For big collections, move them out with
`familykeeper storage move sidecar` (a second SQLite file next to the database) or
`familykeeper storage move folder` (one file per photo, named by its hash). Every copy is checked
against its hash before the switch. `familykeeper backup --with-media` copies the media too.
