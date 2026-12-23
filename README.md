# familykeeper

A private website for your family's history, on a machine you choose. Bring the tree you have as a GEDCOM file, or start from
one person. The family signs in and finds the tree, life stories, photos and films, a map of where everyone lived and
moved, and a timeline. Behind that is a workbench for dating old photos and for research that names its sources.
**Everything lives in one SQLite file**, so a backup is one file.

**[Try the live demo](https://familykeeper.thomassidor.com/demo/)**: a made-up family, no sign-in ·
**[Set it up](docs/setup.md)** · [Website](https://familykeeper.thomassidor.com/) · [What's new](CHANGELOG.md)

| | |
|---|---|
| ![Home page of the demo family](docs/screenshots/home.jpg) | ![A person's page](docs/screenshots/person.jpg) |
| ![The tree](docs/screenshots/tree.jpg) | ![The map, through time](docs/screenshots/map.jpg) |
| ![The timeline](docs/screenshots/timeline.jpg) | ![Photo dating](docs/screenshots/photo-dating.jpg) |

*The made-up demo family.*

## What it does

**For the family**, in the browser of any phone, tablet or computer, in English or Danish:

- **The tree**: around one person or everyone at once, with adopted, step and foster families.
- **A page for every person**: life events, family, photos, films, their story, sources, and how they are related to you.
- **A map through time**: press Play and watch the family move.
- **Every photo on one page**, by person, decade and source, and *Who is this?* for faces nobody has named.
- **A timeline** beside the history of the time, and a **search** that forgives spelling.
- **Memories and comments** from everyone; birthdays on the start page, in a calendar and in a weekly e-mail.
- **On paper**: a family book, and a pedigree poster.

**For whoever looks after it:**

- **Three roles**: viewers, contributors who add and change people, and admins.
- **Every change is logged and can be undone.**
- **A to-do list** of what may be wrong in the tree, and a way to merge two records of one person.
- **Photo dating**: rules work out when a photo was taken, from the tree, the file and what an AI sees in it.
- **Research** by Claude, within each archive's limits, where every finding has a source and you decide what changes the tree.
- **Daily backups**, and a GEDCOM export: nothing is locked in.

The AI is optional. Without it, everything but research and looking up places works, and photo dating has less to go on.

## Set it up

You need a machine that stays on, and [Docker](https://docs.docker.com/get-started/get-docker/). Then:

```sh
mkdir -p familykeeper/import familykeeper/backups && cd familykeeper
curl -fO https://raw.githubusercontent.com/thomassidor/familykeeper/main/compose.yaml
docker compose up -d
docker compose logs familykeeper       # shows a link: open it to choose your name and password
```

The rest is in the browser, and the start page lists what is left to do. **[The setup guide](docs/setup.md)** goes through it step by
step, also on Windows and a NAS: your tree and photos, an address with HTTPS, backups, inviting the family, updating, and what to do
when something goes wrong.

### Without Docker

With [Node](https://nodejs.org/) 22.13 or newer:

```sh
git clone https://github.com/thomassidor/familykeeper
cd familykeeper
npm install
npm start                    # makes the database family.fkdb here, and shows the link to set it up
```

Then go on from [step 5 of the setup guide](docs/setup.md#5-bring-your-tree). To put such a site online, see
[docs/deploying.md](docs/deploying.md#on-a-machine-with-node).

### The demo on your own machine

```sh
npx familykeeper demo                               # the public demo: look around as a guest; nothing is kept
npx familykeeper init --demo --db demo.fkdb         # or a demo family you can change: prints a code to sign in with,
npx familykeeper serve --db demo.fkdb               #   under "I have a code"
```

## Documentation

| | |
|---|---|
| [Setting it up](docs/setup.md) | from nothing to a site your family signs in to; updating, restoring, troubleshooting |
| [Using the site](docs/using.md) | roles, adding and changing people, photos, the map, undo, printing, duplicates |
| [Dating photos](docs/photo-dating.md) | how a date is worked out, and connecting Claude to the site |
| [Research](docs/research.md) | research by Claude: rounds, what waits for you, the archives' rules |
| [The data](docs/data.md) | the database, importing and exporting, the command line, settings, backups, a public copy |
| [Other ways to put it online](docs/deploying.md) | Node, hosting platforms, a path of a domain, a public demo, e-mail, off-site backups |
| [Data formats](docs/formats.md) | every file format, history and archive packs, and adapters for your own sources |
| [A repository for your own setup](docs/own-setup.md) | settings, adapters and notes under version control, and nothing of your family in what you publish |
| [Security](SECURITY.md) | how the family's data is protected, and how to report a problem |

`familykeeper` alone lists every command.

## Privacy

The site is behind a sign-in and shows everything, living people included. It sends nothing about the family anywhere by itself:

- the map pages load their map from OpenFreeMap or OpenStreetMap ([what they see](docs/data.md#places-on-the-map));
- Claude is asked about photos and places only when an admin says so ([what is sent](docs/photo-dating.md#connecting-claude)), and does
  research only once you set it up.

For distant relatives, `familykeeper build --public` makes a copy without contact details, where anyone who may be living shows only as
*Living* ([more](docs/data.md#a-static-or-public-copy-of-the-site)).

## How it works

```
the database (family.fkdb)
  tables       the tree, users, photo tags and dates, places, research plan, settings, change log
  data folder  photos and films, the imported GEDCOM, research groups
        |
        |  core/          reads and changes them: every change is checked and logged
        |
        +-- familykeeper serve    the site and its admin pages, straight from the database
        +-- familykeeper build    a static copy of the site (private or public)
        +-- familykeeper mcp      the research tools, for Claude
        +-- familykeeper …        the command line
```

Plain JavaScript on Node, with its built-in SQLite: no framework and no build step.

```
bin/familykeeper.mjs   the command line
core/                  database, tree, media, imports, checks, undo, backups; research/ (rounds and their tools)
importers/             GEDCOM and its dialects, enrichment files, external trees
server/                web server, admin APIs, dating/ (photo dating), geocode.mjs (places)
site/                  the site: JavaScript modules and CSS
packs/                 history/ (timeline events), sources/ (archives and their rules)
demo/                  the made-up demo family
scripts/               the static build, screenshots, a check of the setup guide
docs/, website/        this documentation, and the project's website
test/                  npm test
```

[CONTRIBUTING.md](CONTRIBUTING.md) says how to help. familykeeper is open source under the [MIT licence](LICENSE).
