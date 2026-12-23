# familykeeper

A private family history website and research workbench. You give it a GEDCOM export from any
genealogy program, your photos and films, and whatever else you know. It gives you a fast site for
the family behind a sign-in, with a tree, life stories, every photo on one page, a timeline, a map of where
the family lived and moved, and tools for dating photos and doing research. **Everything lives in one SQLite file**, so a backup is one file.

**Website:** [familykeeper.thomassidor.com](https://familykeeper.thomassidor.com/) ·
**[Try the live demo](https://familykeeper.thomassidor.com/demo/)**: a made-up family, no sign-in

| | |
|---|---|
| ![Home page of the demo family](docs/screenshots/home.jpg) | ![A person's page](docs/screenshots/person.jpg) |
| ![The tree](docs/screenshots/tree.jpg) | ![The map, through time](docs/screenshots/map.jpg) |
| ![The timeline](docs/screenshots/timeline.jpg) | ![Photo dating](docs/screenshots/photo-dating.jpg) |

*The made-up demo family (`familykeeper init --demo`).*

```
familykeeper database (family.fkdb)
  files   sources/*.ged, photos, films, enrichment/, external/, corrections, research   --+
  tables  sign-in, photo tags, photo dates, AI observations, research plan, settings       |
                                                                                           v
          core/pipeline.mjs: GEDCOM -> media files -> adapters -> enrichment -> external trees -> research
                                                                                           |
                         the tree, cached in the database; rebuilt when any input changes <-+
                              |                                   |
               familykeeper serve (site + admin)     familykeeper build -> dist/
```

## Set it up

You need a machine that stays on and [Docker](https://docs.docker.com/get-started/get-docker/). Then:

```sh
mkdir -p familykeeper/import familykeeper/backups && cd familykeeper
curl -fO https://raw.githubusercontent.com/thomassidor/familykeeper/main/compose.yaml
docker compose up -d
docker compose logs familykeeper       # shows a link: open it to choose your name and password
```

The rest is in the browser: import the GEDCOM file of a tree you have (or add the first person), and invite the family
with a link each. The start page lists what is left to do.

**[The setup guide](docs/setup.md)** goes through it step by step, also on Windows and a NAS: what you should see, your
photos, an address with HTTPS, backups, updating, and what to do when something goes wrong.

Only want to look? The [live demo](https://familykeeper.thomassidor.com/demo/) needs nothing installed.

### Without Docker

With Node 22.13 or newer (tested with Node 24; the database uses the built-in `node:sqlite`):

```sh
git clone https://github.com/thomassidor/familykeeper
cd familykeeper
npm install
npm start                              # makes the database family.fkdb here, and shows the link to set it up
```

`familykeeper …` in this documentation is then `npx familykeeper …` in that folder (with Docker: `docker compose exec
familykeeper familykeeper …`). To bring a tree and its photos from the command line, in any order:

```sh
familykeeper import gedcom my-family.ged --dry-run   # what it would add
familykeeper import gedcom my-family.ged
familykeeper import photos photos/                   # they find their people by the file names in the GEDCOM
```

To look around in the made-up demo family on your own machine, without a sign-in and without keeping anything:
`npx familykeeper demo`. That is what the live demo runs; you can put one online too
([docs/deploying.md](docs/deploying.md#a-public-demo)). `npx familykeeper init --demo --db demo.fkdb` makes a demo family you
can change, and prints a code to sign in with (`npx familykeeper serve --db demo.fkdb`).

Run `familykeeper` alone for every command. `npm test` runs the tests.

`--host 0.0.0.0` makes the server reachable from other devices; put it behind HTTPS before exposing it
to the internet. Behind a reverse proxy, `--trust-proxy` (or `TRUST_PROXY`) says whose `X-Forwarded-For`
to believe, so the wait after wrong sign-in attempts is each visitor's own: `loopback` (the
default, a proxy on the same machine), `private` (also the private networks, e.g. a proxy reaching a
container), `none`, or a comma-separated list of addresses.

## Who signs in, and what they may do

Everyone signs in with their own user name and password, and has one of three roles:

| role | may |
|---|---|
| **Viewer** | see the whole site |
| **Contributor** | also add people, link relatives, take wrong family links out and change details (names, dates, places, occupation, about), once the tree is kept in the database (below) |
| **Admin** | also manage users, photos, research, data and settings |

Add people on **Admin → Users** with a name and a user name, or with `familykeeper user add "Anna"
--login anna --role contributor`. You get a **link**, shown once and good for a day: send it to
Anna, who opens it and chooses her password. (Or tell her the setup code in it, for *I have a code* on
the sign-in page.) A forgotten password: **Reset sign-in** (or `familykeeper user reset-sign-in <id>`)
stops the old one and makes a new link. A new role takes effect at once; turning an account off signs that person out. Accounts are
turned off, never deleted, so the change log can always say who did what.

The first account is the owner's, an admin: whoever opens the link the first start shows chooses its name, user name and
password. Until then the site shows nothing to anyone. (`familykeeper init` makes a database without starting the site
and prints a sign-in code instead.) Personal codes, from there and from older versions, keep working until
their owner chooses a password. No account is shared by several people, so
every change in the log has a name.

**Every change is logged**: who made it, when, and what it was, with the value before and after. See it
on **Admin → Change log** (filter by who made it, by kind of change, or by a person in the tree), on a
person's page (**History**), or with `familykeeper log`.

**Any change can be undone** from the change log or a person's History (**Undo**), or with
`familykeeper revert <id>` (the ids are in `familykeeper log`): a change to a person's details, an
added, linked, unlinked or removed person (they come back with their events, photos and families), a
marriage, a photo tag or date, a place on the map. The undo is a new change in the log, and can itself
be undone. It is refused, with the reason, when the same thing was changed again since (undo the later
change first). Contributors undo their own changes to the tree; admins any change.

**Photos, films and documents** are added on a person's page (**Add photos or files**, contributors
and admins): several at once, each with what it shows and when (a JPEG's camera date when none is
given), and who is in them; the file goes on each of them. Whoever added a file, or an admin,
changes or removes it (**Change or remove files**). Removed files are kept under `media/removed/`
in the data folder, so a removal can be undone like any change.

**Print**: every person page prints cleanly. *Family book* makes a printable book (or PDF) of a
person's ancestors or descendants, a page each, and *Pedigree poster* draws their ancestors as an
SVG to download and print large.

**Danish or English**: the whole site, the sign-in page, the weekly e-mail and the birthday calendar
come in Danish when `site.locale` is `da`, with Danish dates. Anyone can switch language at the
foot of any page; the choice is kept in their browser.

**Places**: search finds people by place and occupation ("born in Bristol", "worked as carpenter"),
and the Places index lists every place in the tree with who was born, married, lived and died there.

**To do**: contributors and admins get a list of what in the tree may need putting right (impossible
dates, children born after a parent died, lifespans over 110, people with no dates or linked to no
one), plus faces to name, likely duplicates and places not on the map, each linked to where it is fixed.

**What's new, on this day, calendar and e-mail**: the home page shows the birthdays and anniversaries
coming up and what happened on this day in the family's history. **What's new** lists what the family
added lately. Under **Your account**, everyone gets a private calendar link with
the family's birthdays and anniversaries, and can ask for a weekly e-mail. For the e-mail, set
`mail.host`, `mail.from`, `mail.user` and `site.url` (`familykeeper config set …`), then the password
with `familykeeper mail password`, and check it with `familykeeper mail test <your address>`.

**You in the tree**: link each user to their own person (Admin → Users, or **This is me** on their
page, which an admin confirms). The tree and home page then start from them, and every person page
says how that person is related to them: "Your second cousin once removed", with the line between
you. **How are they related?** finds the relationship between any two people.

**Memories and comments**: everyone signed in, viewers too, writes memories on a person's page and
comments under a photo in the photo viewer. The writer changes or removes their own; an admin can remove any, and a removal can be undone from the change log.

**Who is in a photo**: contributors open a photo (**Mark who is in this photo** in the photo viewer),
drag a box around a face and say who it is, and confirm or correct the AI's suggestions; dating a
photo stays on the admin pages. **Who is this?** (in the menu) lists the faces nobody has named yet.
Anyone signed in can answer. A contributor's answer names the face; a viewer's answer is a
suggestion that waits under *Names to check* for a contributor to confirm. A person's round picture, in
the tree, the search and on their page, is their face when it is marked and confirmed. A photo of only
that person stays their picture; among photos with others in them, the one with the biggest face is used.

**Several sets of parents**: a child's link to each family says how they belong to it: by birth,
adopted, step or foster (**Edit details** → Parents, or **Add relative** → kind; from GEDCOM's `PEDI`
and `_FREL`/`_MREL`, and written back the same way). The person page lists each set under its own
heading; the tree follows the parents by birth, and a **Show** menu on the tree switches to another set.

**People who are in the tree twice** are listed on **Admin → Duplicates** (or `familykeeper
duplicates`): the same name, and birth and death years, parents or a partner that fit. **Compare and
merge** shows where the two differ and what comes over; the merge keeps one person and moves the
other's life events, photos, sources, other names, family links and photo tags to it, and merges
families that become the same (the same two partners). Old links to the other person, and research
filed under the old id, find the kept one. A merge is undone like any change. **Not the same person**
hides a pair for good. `familykeeper merge <keep> <other> [--take name,birth] [--dry-run]` does the
same from the command line.

## Keeping the tree in the database

A new familykeeper builds its tree from what you import: a GEDCOM export, your adapters, enrichment
files, corrections. That suits a family whose tree is kept somewhere else and imported again from time
to time. When the site is to become *the* place the tree is kept, move it into the database once:

```sh
familykeeper backup before-the-move.fkdb
familykeeper tree store --check      # tries it and changes nothing
familykeeper tree store
```

The tree is stored as people, families, family members, events and photo links, and checked: the
stored rows must give back exactly the tree the files built, or nothing is kept. From then on:

- contributors and admins add people, link relatives, take wrong family links out and change details on
  each person's page (**Edit details**, **Add relative**): names, birth and death, the life events
  (baptism, confirmation, schooling, work, homes, emigration, military service, burial …, each with a
  date, a place, a description, a note and its sources), marriages, engagements and divorces, and the
  person's sources; each change goes straight into the rows and
  the change log, and shows on the site at once (a site served with `--static` shows it after the
  next `familykeeper build`).
- the same changes can be made from the command line, with the same checks and change log:

  ```sh
  familykeeper person I12                                  # details and family links, with the ids
  familykeeper person set I12 birthDate=1871-03-02 deathDate=1938-10-14 --dry-run
  familykeeper person set I12 spouseGiven=Anna spouseSurname=Berg spouseSex=F marriageDate=1895-05-20
  familykeeper person set I12 spouse=I40 marriagePlace=Bath  # someone already in the tree
  familykeeper person set I12 spouseGiven=Hugo spouseSurname=Stone family=new   # a later spouse, in a
                                                           # family of their own (not the children's parent)
  familykeeper person add given=Karl surname=Berg --as child --of I12
  familykeeper person event I12 add type=baptism date="2 March 1871" place=Bath source="Parish register|p. 12"
  familykeeper person event I12 rm 3                        # the number familykeeper person I12 lists
  familykeeper duplicates                                   # people who may be in the tree twice
  familykeeper merge I12 P-4b2c… --take birth               # one person: I12, with the other's birth
  ```
- research is still attached from the research files on every build, as before.
- the imported files stay in the data folder as the record of where the tree came from. A new GEDCOM,
  corrections, additions, enrichment or external tree is refused, since it would no longer change
  anything.
- `familykeeper export gedcom family.ged` (or **Admin → Data → Download the tree as GEDCOM**) takes
  the tree to another genealogy program.

## Where the data lives

One file: the database. Which one is decided in this order: `--db <file>`, the `FAMILYKEEPER_DB`
environment variable, `"db"` in `familykeeper.json` (in the current folder or the familykeeper folder;
see `familykeeper.example.json`), else `./family.fkdb`. `familykeeper build` writes the site to `dist/`
in the familykeeper folder, or to `"dist"` in `familykeeper.json`: set that when familykeeper is a
checkout (a git submodule, say) that should never hold the family's own files.

Inside it:

- **a data folder**: path → content, each distinct file stored once (`familykeeper files ls`).
  `sources/*.ged`, `media/…`, `enrichment/*.json`, `external/*.json`, `corrections.json`,
  `additions.json`, `research/*.json`. [docs/formats.md](docs/formats.md) describes each format.
- **the tree**: built from those files by `core/pipeline.mjs` and cached, or, once it is kept in the
  database, put together from its own tables (`core/tree-store.mjs`) with the research attached from
  the files. Any change to a file, a pipeline setting, the stored tree or the code rebuilds it on the
  next read. `familykeeper materialize` rebuilds it now and shows the log.
- **tables**: who is where in which photo, dates set by hand, the AI's photo observations, the research
  plan and its log, settings, the audit log and import history. The sign-in code hashes and session
  secret have a table of their own, which `backup --no-secrets` leaves out.

### Changing the data

Every change is checked first (a GEDCOM must parse, corrections need known operations, a research finding
needs sources, …) and reports what it does to the tree: people added, removed or changed, warnings, photo
tags that no longer attach. Add `--dry-run` to see that without storing anything. Every change is in the
audit log (`familykeeper log`), imports in the import history (`familykeeper history`).

```sh
familykeeper import gedcom newer-export.ged        # corrections, research, tags and dates stay
familykeeper import enrichment album-details.json  # photo dates, captions, tags, albums, links
familykeeper import external-tree cousins.json     # a relative's tree joined to yours
familykeeper files put corrections.json corrections.json
```

The same is on **Admin → Data**: status, backup download, GEDCOM import, the data folder (download,
replace, upload, remove), settings and recent changes. Each change shows a preview before it is
stored.

### Photos, films and big collections

Photos and films are stored in the database by default. For a big collection, keep the bytes next to it:

```sh
familykeeper storage                 # where media lives now, and how much
familykeeper storage move sidecar    # a second SQLite file next to the database (family.media.fkdb)
familykeeper storage move folder     # one file per photo, named by its hash (family.media/)
familykeeper check --media           # read every stored file back and check its hash
```

Every copy is checked against its hash before the switch, and an interrupted move picks up where it
stopped. Files over 8 MB are stored in 1 MB chunks, so films stream and seek without being read whole.
Uploads through the admin page stream to the store (limit: `storage.maxUploadMB`, default 4096).

### Settings

`familykeeper config list | get <key> | set <key> <value>`, or **Admin → Data → Settings**. The ones you
are most likely to want:

| setting | what it does |
|---|---|
| `site.title` | the site's name (default: "*surname* family tree" from the root person) |
| `site.locale` | the site's language (`da` is Danish, anything else English) and how names sort and fold, e.g. `en`, `da`, `de` |
| `site.historyPacks` | timeline packs from `packs/history/`, e.g. `["world","dk"]` |
| `site.historyExtra` | your own timeline events, `[{"from":1893,"to":1914,"title":"…","text":"…"}]` |
| `site.hideSystems` | sources the site never names, by their id in the tree (e.g. `["geni"]` for a Geni import): no "Source: …" labels, credits or document references for them |
| `site.hideLinksTo` | web sites the site never links to, e.g. `["example.com"]`: a source you no longer use (the data keeps the links) |
| `tree.rootPerson` | who the site starts from (a person id) |
| `privacy.assumeDeceasedAfterYears` | people born longer ago than this count as deceased (default 100) |
| `ai.model`, `ai.familyContext` | the model for photo dating, and a sentence about the family it is told |
| `places.model`, `places.contact` | the model that reads place names (default `ai.model`), and a contact (an e-mail or web address) given to OpenStreetMap with each search |
| `pipeline.gedcom`, `pipeline.gedcomDialect`, `pipeline.adapters` | which GEDCOM, how to read it, which adapters must be there |
| `storage.media` | `inline`, `sidecar` or `folder` (use `storage move` to change it) |

### Research

The research orchestrator runs rounds of research agents over the research plan (areas and leads, in the
database). It is plain code: it picks the ready leads, writes each task's brief, and gives the agents
its tools. Those tools enforce each source's rules for every agent together: seconds between requests,
requests per task and per day, how many tasks at once, no signing in, no off-limits sites, nothing about
people who may be living. A source's pause after a round holds for every request of a later round. The
daily request budget (`research.budget.requestsPerDay`, all sources together) and each source's daily cap
count the last 24 hours; `research status` shows how much is used and when enough is free for a round,
and no round starts that would stop at its first request. Every request is logged; a finding citing a
page the task never opened is flagged; an archive that refuses requests is blocked and its tasks stop
(a single 403 refuses only that page; a second within an hour blocks the archive). A redirect to another
source counts against that source. A source pack can say how to tell a real search result from made-up
data (`resultCheck`), which some archives serve after too many searches; such an answer blocks the source
too. A finding resting only on other people's trees (a pack's `secondary` pages) is at most *possible*
and proposes no tree fix. Results come back as research groups, checked like any other change, and as
proposals for you (tree fixes, plan changes, questions).

Each task ends with an outcome (answered, partly, not found, or blocked on you), and its lead's next
state follows from it. Only a few of a task's open questions become suggested leads
(`research.newLeadsPerTask`, 3), never one like a lead that exists; the planner proposes at most
`research.newLeadsPerRound` (6). Leads about the root person's direct ancestors go before side lines of
the same priority. A task whose agent stops calling tools for `research.staleTaskMinutes` (90) is ended
with what it recorded, so its round closes.
A tree fix shows the correction the researcher proposes; approving it (on **Admin → Research**, or
`research approve <id>`, optionally with your own `field=value` correction) makes it in the tree kept in
the database, with the same checks and change log as an edit on the site.

A decision an agent makes (a command Claude Code runs is recorded as an agent's, whatever `--by` says) is
recorded as the agent's. Tree fixes and finding checks an agent decided stand, but are listed under
**Decided by Claude** on **Admin → Research** (and `research confirm`) until you confirm them, undo them in
the change log, or take the decision back to make it yourself.

**Needs you** on **Admin → Research** lists what waits for you, each as a question that opens to who it is
about, the record, the tree's value next to the record's, and what each answer does. Only a tree fix you
approve changes the tree. A finding you call wrong is marked as wrong on the person's page, a website you say
no to is not opened again, and what you write to a question or about a lead goes into the briefs of later
rounds and to the planner.

After each round, and with `research crosscheck` or the button on that page, plain rules (no model) take off the
list what is answered already: a plan change the plan has, a suggested lead like one that exists or waits, a
tree fix the tree has, a finding check whose finding is gone or whose second reading agrees. In autonomous
mode, suggestions and plan changes left from before go into the plan, as new ones do. Each item keeps its reason,
is in the change log, and can be put back, under **Answered without you** or with `research crosscheck --undo 12`; the
cross-check then leaves it to you. It never changes the tree. `--dry-run` shows what it would do.

A tree fix that waits also shows what plain rules think of it, field by field: **certain** or not, and why. Certain
takes two independent records (a scan and an index of one baptism are one) that agree, a second reading of the image
that gives the same value, no other finding that says otherwise, a person recorded as dead, and an empty field or
the same date made more precise. A partner, a marriage, someone who may be living, or another value than the
tree's is never certain. The opinion decides nothing. It is kept with the fix, and `research opinions` shows how
often it agreed with what you decided or confirmed (`--past` also works it out for fixes decided earlier).
When several waiting fixes are certain, one button makes them all (or `research approve --certain`, with
`--dry-run` to see them first). Each is judged again right before, and one that is no longer certain stays on the
list. Another button confirms everything an agent decided (`research confirm --all`). Agents can use neither.

After a round, two checks run (setting `research.review`, on by default):

- **The verifier** re-opens every page a finding cites, through the same rate-limited fetcher, and
  checks that it shows the finding's quote, the person's name and the year. A finding its pages do not
  back up waits for you as a *check-finding* item. A scan has no text to compare, so a finding that
  cites one is left to the second reading. It is plain code, so it cannot be talked into agreeing. That shows the words are on the page, not that the record was read right, so:
- **A second reading**: after a Claude Code round, `verify_round` also asks for a reader sub-agent per
  finding that keeps a record image (up to `research.readingsPerRound` a round, 24, first the findings behind tree fixes that wait for you, also from earlier rounds). The reader sees the image and
  the person's name, not the finding, and transcribes the entry; code compares its date, name and place
  with the finding's (and its dates with those the finding would correct), and a difference waits for you as a *check-finding* item with both readings.
  A page behind your own sign-in cannot be re-opened by the verifier, so for a record read in your
  browser this is the only check. The researcher gives the scan's own address, and if that archive is on
  its pause after a round, the scan is noted and `verify_round` fetches it once the pause is over.
- **The planner** (Claude API) reads the round and the plan, and proposes:
  - which leads are done or should wait;
  - new leads;
  - questions only you can answer.

  Its proposals wait in the same queue as the researchers'. Leads that exist already, unknown areas
  and dropped topics are set aside.

  It also keeps the plan in order: it gives leads a priority (1 is taken first), merges a lead into another
  that asks the same (the one that stays takes over the people and reasons), and moves what only you can
  decide to **Needs you**, so no round spends a task on it. After every `research.tidyEveryRounds` (5) Claude
  Code rounds it goes through the whole plan that way; ask Claude to "put the research plan in order" to do
  it now (`plan_round` with `tidy`). In autonomous mode the changes apply at once; otherwise they wait for
  you, the new priorities as one item.

Rounds run here with the Claude API do both. After a Claude Code round, the session calls
`verify_round`; from the command line, run `research verify <round>` or `research review <round>`
(which verifies, then plans).

The tools are meant to get the agents to the records:

- `fetch_page` shows a page's text with its links and images, and also the data in its scripts and the
  addresses they use (many archives fill their menus from such data, or from a JSON API). `find` picks
  lines out of a long page and `offset` reads on, without a new request; `format: "source"` gives the page
  as received; `render: true` runs the page's JavaScript in a headless browser first (needs the optional
  `playwright-core` package and an installed Chrome or Edge, or `research.browserPath`).
- `fetch_image` takes an image's address, or a viewer address that a source pack knows how to turn into
  one (`images` rules in `packs/sources/*.json`). A pack's `howto` notes on a source go into every brief
  that uses it.
- `record_pages` notes which pages of a book were read, for whom or not, with the names of the family's surnames
  seen on them. The notes are kept with the research, go into the briefs of later tasks that use the same archive,
  and are searched with `find_pages` (or `research pages <words>`), so a book is read once and not once per person.
- With `familykeeper research browser on`, agents run by Claude Code may also use Claude in Chrome: for
  sites the fetch tools cannot read, and for sources that need your sign-in (access `owner` or `login`),
  in the session you already have there. They claim every page with `browser_visit` first, so the same
  limits and the same record of what was read apply, and report a CAPTCHA or block page with
  `report_block`. They never sign in, type a password, accept terms or solve a CAPTCHA. Off-limits sites
  stay off limits.

```sh
familykeeper research pack dk                # the archives of a region pack (packs/sources/), with their rules
familykeeper research status                 # what the next round takes, what waits and why
familykeeper research round --runner api     # run a round here with the Claude API (needs credentials)
familykeeper research queue                  # what waits for you;  research approve 12 / reject 12
familykeeper research opinions                # what plain rules think of the tree fixes, and how often you agreed
familykeeper research crosscheck --dry-run    # which items in the queue are answered already
familykeeper research approve --certain       # every waiting tree fix the rules are certain of;  --dry-run
familykeeper research pages <words>           # which pages of which books are read already
familykeeper research verify 7               # re-open the pages round 7's findings cite;  --group <g> for one group
familykeeper research review 7               # verify, then let the planner propose the next steps
familykeeper research approve 14 birthDate=1871-03-02   # a tree fix, with the correction to make
familykeeper research sources                # the sources and their limits;  research source <id> --interval 30
familykeeper research pause                  # stop everything;  research resume
familykeeper research browser on             # agents (Claude Code) may also use Claude in Chrome;  off
```

From Claude Code, add the tools as an MCP server and ask it to run a round:

```sh
claude mcp add familykeeper -- node /path/to/familykeeper/bin/familykeeper.mjs mcp --db /path/to/family.fkdb
```

It calls `start_round` and starts one sub-agent per task; each sub-agent uses the familykeeper tools, web
search to find pages, and Claude in Chrome when the browser is on. The same controls are on
**Admin → Research**.

The sub-agents run as agent definitions with only those tools (no shell, no WebFetch, no page scripts in
the browser), so the archive rules hold even for an agent that would rather not keep them.
`start_round` refuses to start a round until they are installed, in `.claude/agents` next to
`familykeeper.json`:

```sh
familykeeper research agents                 # familykeeper-researcher (-browser), -reader, -planner
familykeeper research confirm                # tree fixes and findings an agent decided;  research confirm 12
```

To add a question of your own to the plan, or change one, ask Claude: "write a lead to find …" or "drop the
lead about …". It reads the plan with `list_leads` and writes with `save_lead`. That applies at once and is
in the change log; what the researchers and the planner suggest still waits for you under **Needs you**.

#### Rounds on a schedule

A Claude session that starts by itself can run a round, for example every night. Its instructions are on
**Admin → Research**, under **Rounds on a schedule** (or `familykeeper research schedule`):

- **In the Claude app:** make a scheduled task in the folder where the agents are installed, with that text. The
  computer must be on and the app open.
- **With cron or the Task Scheduler:** `claude -p "$(familykeeper research schedule)"` in that folder.

The session must have the `familykeeper` tools, and may use them without asking. The limits hold as for any
round, and `start_round` starts none while research is paused, in manual mode, with too little of the daily
request budget left, or once `research.planLimitPercent` of your Claude plan is used (when the session can see
it).

#### An archive that turned the research away

Some archives need more than time: one that served made-up data is used again only after a *test query*, a search
with a known answer, shows what it should. Under **Sources** on **Admin → Research** such an archive lists
searches that gave a sure finding there before, each with the words its answer must show. Choose one, or write your
own under **Change**. The next round tries it first; when it fails, the archive rests another day.

#### Research from anywhere: claude.ai, the Claude apps, Claude Code on another machine

A site online can offer the same tools at `<site.url>/mcp`. Claude signs in to it with OAuth. Turn it on
(it needs `site.url` with https):

```sh
familykeeper config set research.remote 1
```

- **In claude.ai or a Claude app:** add a custom connector with the address `https://family.example.org/mcp`.
- **In Claude Code:** `claude mcp add --transport http familykeeper https://family.example.org/mcp`, then
  `/mcp` to sign in. Keep the name `familykeeper`: the research agents' tools are named after it.

Claude sends you to the site, where you sign in and allow the app on **Admin → Connect**. Only admins
can, and the page says which app it is and where it goes back to. An app works in the name of the admin
who allowed it. It stops working when that admin is no longer an admin, is turned off, or gets a new
password or a reset sign-in. **Admin → Users** lists the connected apps; Disconnect ends one at once.
Every change an app makes is logged as an agent's (`agent:claude-ai`, `agent:claude-code`).

If you keep a copy of the site's database on your computer, add `"liveSite": "https://family.example.org"`
to the `familykeeper.json` that names it. `familykeeper mcp` then refuses to run on the copy, so no research
ends up there by mistake.

How a round runs depends on the app:

- **Claude Code** works as it does locally: one sub-agent per task, in parallel. Install the agents in
  the folder Claude Code starts in, with `familykeeper research agents`. What the agents used is only known on
  your computer: `familykeeper research usage --report --tasks 12,13` prints it without opening a database, and the
  session gives it to the site (`record_usage`).
- **claude.ai** has no sub-agents, so a round there is one task, done in the conversation.
  `verify_round` then gives the prompts for the second readings and the plan, one per new conversation,
  so they are done by Claude without seeing the finding they check. There is no browser there, and the
  brief says so.

The pages are fetched by the server, within each archive's limits, so they come from the server's
address.

For a one-off task without the orchestrator, an agent can work in a scratch folder:

```sh
familykeeper research brief hartwell-1881 --people I1,I2 --out /tmp/hartwell-1881
#   the agent reads TASK.md and BRIEF.md there and writes hartwell-1881.json, .md and images/
familykeeper research import /tmp/hartwell-1881 --dry-run
familykeeper research import /tmp/hartwell-1881
```

### Your own sources: adapters

If a source fits neither GEDCOM, an enrichment file nor an external tree, write an adapter: a folder
`adapters/<name>/index.mjs` next to your `familykeeper.json`. It runs at its place in the pipeline, can
declare its own file kinds, checks and settings, and can add a `familykeeper import <name>` command.
`core/adapters.mjs` documents the interface. Adapters stay in your private copy.

### Backups

`familykeeper backup <file>` writes a consistent copy even while the server runs (SQLite `VACUUM INTO`).
With media in a sidecar, the sidecar is copied next to the backup; with `--with-media <dir>`, media in a
folder is copied too, only the files the target does not have yet. `familykeeper restore <file>` puts one
back (stop the server first) and upgrades it if it is from an older version. `familykeeper check <file>`
tests a backup without changing anything. Keep copies on another drive.

**Scheduled backups.** Set a folder on another disk (or one that syncs to the cloud) and the server
writes a dated backup there every day, checks it, and keeps the newest 14:

```sh
familykeeper config set backup.dir "D:/familykeeper-backups"
familykeeper config set backup.everyHours 24     # the default
familykeeper config set backup.keep 14           # the default
familykeeper backup --scheduled                  # one now, the same way (cron / Task Scheduler can run this)
familykeeper backup --to-dir <dir> --keep 7      # into another folder
```

The server runs them in a separate process, so the site keeps answering. Each backup and each failure
is in the change log; `familykeeper status`, **Admin → Data** and the Admin overview show the last one
and warn when there is none, it is older than twice the schedule, or the last try failed. Media kept in
a folder (`storage.media folder`) is copied, new files only, to `<backup.dir>/media`.

## Admin: photo dating and tagging

Sign in with the admin code and open **Admin**.

- **Photo dating** shows every photo on one timeline: a faint band for the years that are possible at all
  (the tagged people alive, before the upload), a bar for the span the photo was probably taken in
  (green confirmed, amber probable, purple possible), a dot for the best year, ◆ the source's date (hollow
  when it is a scan date) and │ the upload. Filter by confidence, sort by uncertainty, zoom. Tick several
  photos (Shift-click ticks a range, *Select all* the whole list) to approve or reject their dates in one
  go. A rejected estimate is not used again unless new evidence gives another one.
- **A photo's page**: drag a box around a face and say who it is; move or resize boxes; review the AI's
  suggested boxes; mark tags from the source that are wrong as "not in photo". On the right: the date,
  every piece of evidence with its span and whether it was used, and what the AI saw. Set a date by hand
  or accept or reject the estimate. Family members see the boxes as names in the photo viewer.

How a date is worked out (`server/dating/`):

1. **The AI observes** (`prompt.md`, `analyze.mjs`): who is who and where (head boxes), apparent ages,
   written dates, whether it is a copy of an older print, the print type, clothes and setting, the occasion.
   It does not decide the date.
2. **Rules deduce** (`rules.mjs`), each with a strength: facts that must hold (born before, died after,
   uploaded after, the file existed), written dates, camera dates, birth year + apparent age per person,
   *a family photo without the youngest children was probably taken before the first of them was born*,
   wedding and confirmation photos, the source's date, print type and setting. The years with the most
   weight win; disagreeing evidence is shown, not hidden.
3. **A date set by hand** always wins.

```sh
familykeeper ai-date --undated        # Claude reads them; also a button on the admin page
familykeeper make-tasks --undated     # or: task files for Claude Code agents, nothing to set up
familykeeper import-answers           #     then store their answers
```

### How the site asks Claude

Photo dating and place lookup ask Claude in one of two ways:

- **On a Claude plan, through Claude Code.** Install it on the server (the container image has it; on Windows take
  the native installer, not npm) and sign in with
  `claude auth login`, or set `CLAUDE_CODE_OAUTH_TOKEN` to a token from `claude setup-token` (with Docker: in `.env`).
  It counts towards the plan's limits. `FAMILYKEEPER_CLAUDE` is the path to `claude` when it is not on the PATH.
- **On the Claude API:** `ant auth login` or `ANTHROPIC_API_KEY`. Expect roughly $0.05–0.20 per photo.

With both, the API is used; the setting `ai.backend` (`auto`, `api`, `claude-code`) chooses.

## The map

**Map** (`#/map`) shows every event with a place on a map, through time. Drag the slider or press Play:
places light up as things happen there, every person is a dot at the place they were then, and travels
to the next place, leaving a fading line. Where someone was between two events is a guess from the
places of their own events, their children's births and the homes found in research. Click a person to
see their route, numbered, and play their life; click a place for everything that happened there. A
person's page has **Show on map**. The map underneath is in colour but kept plain: land, woods, water,
borders, the main roads and the names of places, without buildings, symbols, road numbers or small roads.
It is OpenFreeMap's map of OpenStreetMap's data, drawn in the browser by MapLibre (shipped with the site,
in `site/vendor/maplibre`, and loaded only on this page): each viewer's browser fetches the map data from
tiles.openfreemap.org, which sees their address and the area they look at. The map of Admin → Places is
OpenStreetMap's own, with every detail, loaded from tile.openstreetmap.org (the site's own address is
sent along, as OpenStreetMap's tile policy asks).

Where the places are is kept in the database. **Admin → Places** (or `familykeeper places geocode`)
finds the place names not on the map yet: Claude reads them in batches, with how each one is used and
the other places of the same people (so "ST LUKES HOSP." becomes the hospital's town, and two villages
of the same name are told apart), and OpenStreetMap's Nominatim then looks each one up, one request a
second. When OpenStreetMap's answer is far from where Claude expected the place, Claude's own estimate
is used and marked as such. Only place names are sent, never people. Put any place right on Admin →
Places by clicking the map; a place set by hand is never changed by a later search.

```sh
familykeeper places                        # every place name and where it is (--missing: only the rest)
familykeeper places geocode                # find the new ones (--scope missing|all, --limit N)
familykeeper places set "Millbrook" 51.45 -2.59 --kind town     # or by hand
```

## Features

- **Tree** (`#/tree/<id>`): ancestors above, the person with siblings (left) and spouses (right),
  descendants with their spouses below. Drag, pinch or scroll to pan and zoom; keyboard too.
- **Person page**: life events with places and ages, family as cards, photos with a lightbox, films and
  recordings that play in the page, life story and notes, links to the person on other sites, sources,
  research findings, and what was corrected.
- **Map**: everyone's places and moves through time (above).
- **Photos** (`#/photos`): every photo from every source on one page, oldest first, to filter by
  caption, person (or nobody named), decade and source; an imported album is one of the sources.
- **Timeline** (with the history packs you chose), **image cloud**, **search** (accent- and
  spelling-insensitive: `Muller` finds `Müller`), **surname index**, **home** with counts and highlights.
- Light/dark theme, responsive layout, keyboard- and screen-reader-friendly.

Data quirks handled on display only: ALL-CAPS surnames and places are title-cased (short abbreviations
such as USA stay), stray GEDCOM slashes and repeated words in names are removed.

## Privacy: public vs private builds

`familykeeper build` copies `site/` to `dist/` with the tree, the photos it uses and thumbnails.
`familykeeper serve` makes thumbnails as they are asked for, and of every photo in the background
after it starts; both keep them in the cache folder, by the photo's content hash.

- **private** (the default): everything, living people and contact details included, as the live
  site shows it. Serve it with `familykeeper serve --static`, behind sign-in. Do not publish it openly.
- **`--public`**: removes all contact data, and treats a person as possibly living unless there is evidence
  otherwise (a death or burial, or a birth year, own or estimated from relatives, older than
  `privacy.assumeDeceasedAfterYears`). Possibly living people keep only first name, birth surname, sex and
  family links, and show as "Living".

## Deploying

Run `familykeeper serve` on a machine that has the database, behind HTTPS (a reverse proxy such as
Caddy). It serves the site straight from the database, so every change shows at once and there is
nothing to build. **[docs/setup.md](docs/setup.md)** does it with Docker, step by step.
**[docs/deploying.md](docs/deploying.md)** has the other ways: a machine with Node, a hosting platform, a path of
a domain, and backups that leave the machine. `familykeeper serve --static` serves a site made with `familykeeper build` instead;
`dist/` alone also works on any static host, but without sign-in and admin pages, so only do that for
a `--public` build.

## Layout

```
bin/familykeeper.mjs       the command line
core/                      database, data folder, media store, pipeline, cache, imports, checks, backup,
                           demo, adapters loader, site config, places; research/ (orchestrator and its tools)
importers/                 gedcom/ (GEDCOM + dialects, media files), enrichment.mjs, external-tree.mjs
packs/                     history/ (timeline events), sources/ (archives and their rules)
server/                    web server, admin APIs, photo catalog, dating/ (AI prompt, rules), geocode.mjs
site/                      the site: vanilla JS modules + CSS, no build step; map/ (the web map, routes)
scripts/                   build-site.mjs and helpers; screenshots.mjs remakes docs/screenshots and website/img
demo/                      the made-up demo family (make-demo.mjs writes it, draw.mjs draws its pictures)
docs/setup.md              setting a site up, step by step; docs/deploying.md: the other ways
docs/formats.md            every file format
docs/screenshots/          the demo family, for this README
website/                   the project's website (one static page, no script; see website/README.md)
test/                      node:test
```
