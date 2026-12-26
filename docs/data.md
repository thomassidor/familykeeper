# The data: one file, and how to change it

Everything familykeeper knows is in one SQLite file, the database: the tree, photos and films, users, research, settings and
the change log. This page is about that file, and about the command line.

- [Where the database is](#where-the-database-is), and [what is in it](#what-is-in-it)
- [Bringing a tree](#bringing-a-tree), and [taking it with you](#taking-it-with-you)
- [Photos and films](#photos-and-films)
- [Changing people from the command line](#changing-people-from-the-command-line)
- [Places on the map](#places-on-the-map)
- [Settings](#settings)
- [Backups](#backups)
- [A static or public copy of the site](#a-static-or-public-copy-of-the-site)
- [A tree still built from files](#a-tree-still-built-from-files)

`familykeeper …` stands for `npx familykeeper …` in familykeeper's folder, or with Docker for
`docker compose exec familykeeper familykeeper …`. `familykeeper` alone lists every command. Much of this is also on
**Admin → Data**.

## Where the database is

The first of these that is there:

1. `--db <file>` on the command;
2. the environment variable `FAMILYKEEPER_DB` (the container has `/data/family.fkdb`);
3. `"db"` in `familykeeper.json`, looked for in the current folder and then in familykeeper's own;
4. `family.fkdb` in the current folder.

`familykeeper.json` can also say (paths are relative to the file):

| key | what it does |
|---|---|
| `db` | the database |
| `cacheDir` | thumbnails and scratch files, which are made again when missing (default: `.familykeeper-cache` next to the database) |
| `dist` | where `familykeeper build` writes (default: `dist/` in familykeeper's folder) |
| `liveSite` | this database is a copy, and the real one is at this address: [research](research.md#from-claudeai-the-claude-apps-or-another-computer) then refuses to run on the copy |

`familykeeper status` shows which database is used, and what is in it.

## What is in it

- **The tree**, in tables: people, families, events and photo links.
- **A data folder**, with paths like `sources/family.ged` and `media/photos/…`: the files you imported, the photos, and the research
  groups. `familykeeper files ls` lists it; `files get`, `files put` and `files rm` read and change it.
- **The rest**, in tables: who is where in which photo, photo dates, the research plan, places, settings, users and the change log.

[formats.md](formats.md) describes every format.

Every import is checked before it is stored, and says what it does to the tree. Add `--dry-run` to see that and store nothing.
`familykeeper log` is the change log, `familykeeper history` the imports.

## Bringing a tree

```sh
familykeeper import gedcom my-family.ged --dry-run   # what it would add
familykeeper import gedcom my-family.ged
```

**A GEDCOM is imported once, before anyone is added.** From then on the tree lives in the database, and the family changes it on the
site. A second GEDCOM import is refused, as it could overwrite what they did. The file you imported stays in the data folder, as the record of where the
tree came from.

Nothing worth keeping yet, and you want to start again with another file? Stop the site, make a backup, and start with a new database.

## Taking it with you

```sh
familykeeper export gedcom family.ged     # the tree as GEDCOM 5.5.1, for any genealogy program (also on Admin → Data, and for contributors on Your account)
familykeeper export-files everything/     # all files in the data folder, photos included, and the tree as tree.json
```

## Photos and films

```sh
familykeeper import photos photos/                    # pictures
familykeeper import folder photos/ media/photos       # everything in the folder: films, recordings and documents too
```

Files find their people by the path or name the GEDCOM gives them, whether they come before or after it. What is there already is
skipped.

**A big collection** can live next to the database instead of in it:

```sh
familykeeper storage                 # where media lives now, and how much
familykeeper storage move sidecar    # a second SQLite file next to the database (family.media.fkdb)
familykeeper storage move folder     # one file per photo, named by its hash (family.media/)
familykeeper check --media           # read every stored file back and check it
```

Every copy is checked before the switch, and a move that was interrupted picks up where it stopped. `familykeeper storage gc`
removes the old copies afterwards; make a backup first. `storage move inline` puts everything back in the database.

## Changing people from the command line

With the same checks and the same change log as on the site:

```sh
familykeeper person I12                                  # details and family links, with the ids
familykeeper person set I12 birthDate=1871-03-02 deathDate=1938-10-14 --dry-run
familykeeper person set I12 spouseGiven=Anna spouseSurname=Berg spouseSex=F marriageDate=1895-05-20
familykeeper person set I12 spouse=I40 marriagePlace=Bath     # someone already in the tree
familykeeper person set I12 notParents=I41,I42                 # not their parents after all: only the link goes
familykeeper person set I12 spouseGiven=Hugo spouseSurname=Stone family=new   # a later spouse, not the children's parent
familykeeper person add given=Karl surname=Berg --as child --of I12
familykeeper person event I12 add type=baptism date="2 March 1871" place=Bath source="Parish register|p. 12"
familykeeper person event I12 rm 3                       # the number that familykeeper person I12 lists
familykeeper duplicates                                  # people who may be in the tree twice
familykeeper merge I12 P-4b2c… --take birth              # one person: I12, with the other's birth
familykeeper log                                         # the changes, with their ids
familykeeper revert 418                                  # undo one
```

`--by <name>` names who made the change, in place of *Command line*.

## Places on the map

**Admin → Places on the map**, or `familykeeper places geocode`, finds the places that are not on the map yet. Claude reads the names, with
how each is used and the other places of the same people, so that *ST LUKES HOSP.* becomes the hospital's town and two villages of one name are told
apart. OpenStreetMap then looks each one up, one a second. When its answer is far from where Claude expected the place, Claude's
estimate is used and marked as such. This needs [Claude on the server](photo-dating.md#connecting-claude).

Put any place right on **Admin → Places on the map** by clicking the map. A place set by hand is never changed by a later search.

```sh
familykeeper places                        # every place name and where it is (--missing: only the rest)
familykeeper places geocode                # find the new ones (--scope missing|all, --limit N)
familykeeper places set "Millbrook" 51.45 -2.59 --kind town
```

**What the maps load from elsewhere.** The family's map is [OpenFreeMap](https://openfreemap.org/)'s, made of OpenStreetMap's data:
each visitor's browser fetches it from `tiles.openfreemap.org`, which sees their address and the area they look at. The map on
Admin → Places on the map comes from `tile.openstreetmap.org`, which is also told the site's address, as it asks. They are loaded only on those
pages.

## Settings

`familykeeper config list | get <key> | set <key> <value> | unset <key>`, or **Admin → Settings**, which explains more of
them. The ones you are most likely to want:

| setting | what it does |
|---|---|
| `site.title` | the site's name (default: the surname of the person the tree starts from, and "family tree") |
| `site.url` | the address the family opens, for links in invitations, e-mails and calendars |
| `site.locale` | the language: `da` is Danish, anything else English. It also sets how names sort, such as `en`, `da` or `de` |
| `site.languages` | the languages everything on the site should be in: `da, en`. Not set: the site's own and the one the research is written in |
| `site.historyPacks` | the world's history on the timeline, from `packs/history/`: `["world","dk"]` (there are `world`, `dk` and `pl`) |
| `site.historyExtra` | your own events there: `[{"from":1893,"to":1914,"title":"…","text":"…","da":{"title":"…","text":"…"}}]`, `da` for readers in Danish |
| `site.hideSystems` | sources the site never names, by their id in the tree: `["geni"]` |
| `site.hideLinksTo` | web sites the site never links to: `["example.com"]`. The data keeps the links |
| `tree.rootPerson` | who the tree starts from, for people the site does not know (a person id) |
| `privacy.assumeDeceasedAfterYears` | someone born longer ago, with no death recorded, counts as deceased (default 100) |
| `backup.dir`, `backup.everyHours`, `backup.keep` | [scheduled backups](#backups) |
| `mail.host`, `mail.from`, … | [the weekly e-mail](deploying.md#the-weekly-e-mail) |
| `ai.backend`, `ai.model`, `ai.familyContext` | [how the site asks Claude](photo-dating.md#connecting-claude), and what it is told about the family |
| `places.model`, `places.contact` | the model that reads place names (default `ai.model`), and a contact address given to OpenStreetMap |
| `storage.maxUploadMB` | the largest file that can be uploaded (default 4096) |
| `research.…` | [research](research.md#settings) |

## Backups

The easy way is a daily backup by the server: [setup.md, step 8](setup.md#8-turn-on-backups). How to get copies off the machine, and how to
practise a restore: [deploying.md](deploying.md#backups-that-leave-the-machine).

```sh
familykeeper backup family-copy.fkdb          # a consistent copy, safe while the site runs
familykeeper backup --scheduled               # one now, into backup.dir, as the server does
familykeeper backup --to-dir <dir> --keep 7   # a dated one into another folder
familykeeper check family-copy.fkdb           # is it sound? Changes nothing
familykeeper restore family-copy.fkdb         # put it in place (stop the site first; --force over a database that is there)
```

- A backup from an older version is brought up to date when it is restored.
- `--no-secrets` leaves out passwords, sign-in codes, the mail password and calendar keys, for a copy you hand to someone.
- **Media next to the database:** a sidecar is copied along with the backup. A folder is copied, new files only, by scheduled
  backups (to `<backup.dir>/media`) and with `--with-media <dir>`. The backup you download on Admin → Data holds only the database,
  without passwords and other sign-in secrets: after restoring it, everyone needs a new invitation. The owner can also download one with them.
- **Records kept for research** (the folder `family.records` beside the database) are not in any backup. Import them from their CSV again: [research](research.md#records-kept-on-the-site).
- `familykeeper status`, **Admin → Data** and the Admin overview show the last backup, and warn when there is none, when it is older than twice
  the schedule, or when the last try failed.

## A static or public copy of the site

`familykeeper serve` shows the site straight from the database, so every change shows at once and there is nothing to build.
`familykeeper build` writes a copy as plain files to `dist/`:

- **private** (the default): everything, living people and contact details included. Serve it with `familykeeper serve --static`, behind the
  sign-in. Never put it on the open web.
- **`--public`**: for distant relatives, on any static host. It leaves out contact details, the names of uploaders and photos of people who may be living.
  Sentences, captions and albums that name one of them are left out too, by first name in texts about their closest relatives and by full name elsewhere; look the copy through all the same.
  Those people keep only their first name, birth surname, sex and family links, and show as *Living*. Someone counts as possibly living
  unless there is a death or burial, or a birth year (their own, or estimated from relatives) longer ago than
  `privacy.assumeDeceasedAfterYears`.

A static copy has no sign-in, admin pages, memories or comments, and changes only when you build it again. **Look through a public copy before you put it online.**

## A tree still built from files

Before version 0.2.0, and with [adapters](formats.md#adapters), the tree was not kept in tables but built from the imported
files whenever one changed: the GEDCOM, enrichment files, external trees and corrections. `familykeeper status` says *built from the
imported files* for such a database, and Admin → Data offers *Import a new GEDCOM export*.

There, a newer GEDCOM can be imported again and again, and these work too ([formats.md](formats.md)):

```sh
familykeeper import enrichment album-details.json  # photo dates, captions, tags, albums, links
familykeeper import external-tree cousins.json     # a relative's tree joined to yours
```

People can't be changed on the site, though. To change that, move the tree into the database, once:

```sh
familykeeper backup before-the-move.fkdb
familykeeper tree store --check      # tries it and changes nothing
familykeeper tree store
```

The stored tree must give back exactly the tree the files built, or nothing is kept. After that, those files are refused, as on any
new site.
