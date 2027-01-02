# Research by Claude

familykeeper can let Claude look for your family in archives: parish registers, censuses, emigration records. It works in **rounds**. A
round takes a few questions from a plan, gives each to a research agent, and brings back findings with their sources. The rules are kept
by the program around the agents, not left to them.

- [How it works](#how-it-works)
- [The first round](#the-first-round)
- [What waits for you](#what-waits-for-you)
- [How findings are checked](#how-findings-are-checked)
- [The plan](#the-plan)
- [Archives and their rules](#archives-and-their-rules)
- [Records kept on the site](#records-kept-on-the-site)
- [Likely in the censuses](#likely-in-the-censuses)
- [Books read whole](#books-read-whole)
- [A browser of its own](#a-browser-of-its-own)
- [Rounds on a schedule](#rounds-on-a-schedule)
- [From claude.ai, the Claude apps, or another computer](#from-claudeai-the-claude-apps-or-another-computer)
- [Settings](#settings), and [commands](#commands)
- [A single task without rounds](#a-single-task-without-rounds)

## How it works

| word | meaning |
|---|---|
| **area** | a part of the family history with questions of its own, such as one branch |
| **lead** | one question that records can answer, small enough for one task: *Find the baptism of Thomas Hartwell, Bristol, about 1842* |
| **round** | a few leads worked on at the same time, one agent each |
| **finding** | what a record says about a person, with its source and how sure it is: *confirmed*, *probable* or *possible* |
| **tree fix** | a proposed correction to the tree, which waits for you |

What always holds:

- **Only you change the tree.** A finding shows on the person's page; the tree changes when you approve a tree fix.
- **No research about living people.** Someone born less than 100 years ago with no death recorded counts as possibly living.
  So does someone without a birth year, unless their marriage or their children's dates show that they were born earlier.
- **Archives are treated politely.** Each one's limits hold for all agents together, and every request is logged.
- **Agents never** sign in, type a password, accept terms or solve a CAPTCHA.
- **Other people's trees are only a hint.** A finding that rests on them is never more than *possible*, and proposes no tree fix.

You need Claude, in one of two ways: **Claude Code** on a Claude plan, which is what the rest of this page assumes, or the **Claude API**, paid by
use (`familykeeper research round --runner api`, or the button on Admin → Research runs).

## The first round

This is for Claude Code on the computer that has the database. Is the site online, or do you use claude.ai? Do step 1 there, then see
[further down](#from-claudeai-the-claude-apps-or-another-computer).

1. **Add the archives of your region**, with their rules. The packs are `general`, `dk` (Denmark) and `pl` (Poland):

   ```sh
   familykeeper research pack general
   ```

   Other sites can be used too; a new one starts with careful limits.

2. **Install the agents** in the folder you will start Claude Code in, and give Claude Code the tools:

   ```sh
   familykeeper research agents
   claude mcp add familykeeper -- node /path/to/familykeeper/bin/familykeeper.mjs mcp --db /path/to/family.fkdb
   ```

   The agents go in `.claude/agents` next to `familykeeper.json`, or in the current folder without one. They have only the research tools: no shell, no other way to the web. No round starts
   without them. Start a new Claude Code session afterwards. After an update of familykeeper, run `research agents` again when the
   changelog says so.

3. **Ask Claude for a plan.** A new site has none. For example:

   > Make an area in the family research for the Hartwells of Bristol. I want to know where they came from before 1840. Then write
   > three leads for it.

   Look at them on **Admin → Research runs → Plan**. (`familykeeper research area "The Hartwells of Bristol"` makes an area without Claude.)

4. **Ask Claude to run a round.** It starts an agent for each task, has the findings checked, and lets a planner suggest what to do next.

5. **Answer what waits for you** on **Admin → Research runs**.

`familykeeper research status` says what the next round would take, and why something waits.

## What waits for you

**Research → To review** has one kind of item on each tab: corrections to the tree, two people who may be one, what the tree itself
hints at, questions for the family, what the research cannot do itself, records to look at, and photo dates. **Needs you**, on **Admin →
Research runs**, has what is about the research plan. Each opens to who it is about, the record, the tree's value next to the record's,
and what each answer does.

**Research → Tree with suggestions** has the same corrections as a tree: the people the research found as dashed cards where they would
come, one family at a time, and a number on those in the tree with a correction waiting. Press one for the record and the same answers.
The families with nothing waiting are left out.

- **A tree fix** changes the tree when you approve it, with the same checks and change log as an edit on the site. You can correct it
  first.
- **The same person?** shows two people side by side. A yes makes them one, with the details you choose; undo it under History on their page.
  A no is remembered. Only somebody in the family can answer it.
- **Can you help?** is what no researcher can do: a sign-in, a payment, a letter, a visit. Only those who run the research see it. The planner
  turns each into a question with steps, or gives it back to the researchers.
- **Someone to add to the tree**: a parent or child the records name. For a child you say who the other parent is. You can also add them
  yourself with **Add to the tree**, on **Research → New people**, which fills in the form from the record. To have someone put on the list,
  ask Claude: *propose Oswin Quarrel as the father of …* (`propose_change`). The tree changes when you approve it.
- **Pictures among the photos** that have little to do with the family: *Take it off the photos* on the picture's page, or for many at once ask
  Claude: *which of the research's pictures show nobody of ours, nor their home or work?* (`research_photos`). They stay with their findings. A photograph is also in the Photos of the person its finding is about, marked *From research*.
- **A whole line of ancestors**: when the research goes further back than the tree, each new person is a parent of the one
  before them, who is not in the tree yet either. The line is one item, with a record for every step. Say yes as far up as
  you believe it; a no takes along everybody who hangs on that step. With a large tree each person takes up to a second
  or so, and the card shows how many are added. When somebody
  cannot be added, the card says why for each of them; a line that hangs on somebody who waits in another question says
  whom to answer first. To put ancestors found earlier in order, ask Claude
  *draw the lines for the area …*: the `familykeeper-crosschecker` sub-agent reads what was found (`crosscheck_material`
  with `lines: true`) and answers with `steps`. It looks nothing up.
- **The same thing proposed more than once** is one item: the version that says the most, with the others inside. Where the
  research has two answers of which the tree can hold one (two fathers, two birth dates), the item says *More than one
  answer*. Say yes to the best one, and the others leave the list, unless they say something it does not.
- **A life story**: ask Claude *write the life story of Thomas Hartwell*, or *who has the most to tell and no life story yet?* Claude
  writes from what the site knows alone, and puts a small number after what rests on a finding. Read it, change the words if you like,
  and put it on the page. Claude writes none about people who may be living.
- **Several languages**: what is written on the site can be read in all of its languages (`site.languages`, see
  [data.md](data.md)). At the end of a round the `familykeeper-translator` sub-agent, on a smaller model, translates
  what has no translation yet: findings, what waits for review, life stories, captions, occupations and the research plan. What was
  written is kept, and is what the research goes on with. Texts about people who may be living are not sent.
  To have it done between rounds, ask Claude: *translate what is missing on the site*.
- **A finding to check**: when you call it wrong, it is marked as wrong on the person's page, and later rounds are told.
- **Why it is wrong**: a no to a correction, to a finding or to two people being one asks why, and can be sent without. What you
  write, such as what the record says word for word, is kept with the answer and becomes a lead at the top of the plan: a researcher
  opens the source again with your words in mind and records what it really shows. Your words are not cited as a source. A later yes
  about the same finding takes the lead off the plan again.
- **A new website**: one you say no to is not opened again.
- **Changes to the plan**, and **questions only you can answer**: what the family knows, has at home or must decide, or something to pay for.
  Each says why it is for you, and what to do, step by step. Answer in words, with photos, or both: later rounds read the words in their
  briefs and look at the photos, which only contributors and admins can open. You are never asked to open a website or read a record; a
  question that does is turned away, and an older one has **Let a researcher do it**, which makes it a lead.

**How certain is it?** Every finding to check and every tree fix has one verdict, on the list and when you open it:

- **Sure match**, **strong match** or **unsure** is the researcher's own rating.
- **In doubt**: a check found something that does not fit, whatever the researcher said: a second reader read something else or did not find
  the entry, the web page does not show it, or another finding says otherwise.
- **Not rated**: no research finding is attached, for example when you asked for the change yourself.

**How certain is this?**, inside the item, lists what speaks for it (✓) and against it (!), and what is not known (–): whether a second
reader, who did not see the answer, read the same; how many separate records say so; and whether it rests on other people's trees.

**When are the fixed rules certain of a tree fix?** Plain rules (no AI) give an opinion, field by field: *certain* or not, and why. Certain takes all of these:

- two independent records that agree (a scan and an index of one baptism are one);
- a second reading of the image with the same value, and no finding that says otherwise;
- a person recorded as dead;
- an empty field, or the same date made more precise.

A partner, a parent, a child, a marriage, or another value than the tree has is never certain. The opinion decides nothing, but one button makes every
fix that is certain, each judged again right before.

**Approving many at once.** The tree fixes are listed with what changes, the record's words, its picture and what speaks for or against them, the sure matches first. Tick the
right ones and approve them together. Those that ask for a choice, are in doubt or have a text to read are answered one at a time. Each is looked at again right before it is
made: if the tree has changed so that it would do something else than the page showed, it stays on the list.

**Answered without you.** After each round the same kind of rules take off the list what is answered already, such as a fix the
tree has, or a suggested lead like one in the plan. The planner also says when two questions to you ask the same: one stays, says which other
one its answer counts for, and the research behind both gets to read it. Each keeps its reason and can be put back. This never changes the tree.

**Decided by Claude.** If you let Claude approve or reject something for you, it stands, but is listed until you confirm it, undo it, or take the
decision back. A command that Claude Code runs counts as Claude's. Agents can't confirm their own decisions.

## How findings are checked

After a round:

1. **The verifier** opens every page that a finding cites again, and checks that it shows the quote, the person's name and the year.
   It is plain code, so it can't be talked into agreeing. A finding its page does not back up waits for you.
   The text is also compared when the researcher reads it. So a page that is gone later, or shows something else, still counts.
   A page read only in a browser is not opened again, since it would show nothing: that is said, not held against the finding.
2. **A second reading.** A scan has no text to compare. So another agent sees the image and the person's name, not the finding, and writes down
   what the entry says. When the image is a part of a page, the whole page is kept too, for the year and the parish in its headings.
   Code compares the two, and a difference waits for you with both readings. This is done in rounds with Claude Code, for up to
   `research.readingsPerRound` (24) findings a round, first those behind tree fixes that wait. Findings that show the same entry share a reading,
   as do those about the people of one household in a census; one that it does not back up is read by itself.
   A scan that could not be fetched, because its archive rested or a day's requests were used up, is noted. The check after this round or a
   later one fetches it by itself, puts it on its finding, and has it read.
   A finding that cites a scan it did not keep gets it the same way.
3. **The planner** reads the round and the plan, and suggests which leads are done, new leads, and questions for you.

For a round in Claude Code, the session does this by itself (`verify_round`, `plan_round`). A round with the API does the first and the third
(turn them off with `research.review`). By hand: `familykeeper research verify <round>`, and `research review <round>`, which also plans.

A page behind your own sign-in can't be opened again by the verifier. For a record read in your browser, the second reading is the
only check.

**Every finding shows its source** when it can: the scan, or for a page that has only text a copy of the lines that were read. Older findings
that lack it get it with *Fetch the missing pictures* on **Admin → Research runs**, or `familykeeper research pictures --fetch`. It says first how
many there are. It takes no Claude, only requests within each archive's limits, and at most half of what each has left that day, so
it may take some days. A scan that another finding has already is used again. What needs your sign-in, or is off limits, is not fetched; the
finding says so.

## What a round takes

What you put first (see [the plan](#the-plan)), then by priority, then your direct ancestors before side lines, and spread over the archives, so that research goes on when one is used up:

- **A lead waits while its archive can't be used**, or has fewer requests left today than a task usually makes there (the middle of the last
  20 tasks), counting what the round's other tasks will need.
- **An archive with half of its day used is spared.** Leads for other archives go first, if they are at most one priority lower. The same goes
  for an archive that rests after a round: a round takes one lead for it when others are ready, and a lead of which one archive can't be used
  now comes later. A lead of priority 1 never gives way.
- **A lead that was worked on in the last day waits for its closed archive**, whatever its priority: what the other archives had was read then.
- **Which archive a lead needs** is read from its title, *where* and *how*, or else its reason. When it names none, the archives that the
  research it follows from used most are taken. Name the archive in *where* to be sure; after each round the planner fills it in
  on leads that name none.

`familykeeper research status`, and the top of **Research runs**, say what each archive has left today, and when more leads can run.

## The plan

Ask Claude to change it: *write a lead to find …*, *drop the lead about …*, *make an area for …*, *put the research plan in order*. That
applies at once and is in the change log. What researchers and the planner come up with by themselves waits for you.

- **What goes first** is on the Plan tab of **Research runs**: put areas, or whole family lines, on top in the order you want. Rounds take what is ready
  in number 1, then number 2, then the rest. Only a lead you gave priority 1 yourself goes before them, and an archive that rests is
  still left alone. The planner knows the list, and does not change it.
- **What the tree lacks** is on the same tab: the direct ancestors whose parents are not known, and what looks for them. The plan is
  there to fill such gaps, so each lead says which one it would fill: somebody's parents, birth, marriage or death, or a doubt about
  what the tree says of them. A lead that fills none is a story, and stories get a share of the tasks (`research.storyShare`, 20%).
  When a direct ancestor has no lead, the planner writes one if it can name a record. Once the tree has what a lead looked for, it is
  done by itself.
- **Someday** is for what no round takes: a lead whose last two follow-ups brought nothing new about its person (nothing confirmed, and
  no correction), and an open question that fills no gap. *Take it up again* on the lead makes it ready, and its follow-ups are then
  counted from there. A lead you gave priority 1 yourself never goes there.
- Leads have a priority: 1 is taken first. Of two alike, the one about the root person's direct ancestors goes first.
- When a round finds something interesting or surprising, good or bad, the planner may write a sentence for it on the start page, under *Did you know?*. Most rounds have none. For the older
  ones, ask Claude to *go through the findings for what is worth telling*: it starts the planner with `plan_round`, `facts: true`.
- After every `research.tidyEveryRounds` (5) rounds the planner goes through the whole plan: it sets priorities, merges leads that ask
  the same, and moves what only you can decide to *Needs you*.
- **Compare the findings of a family** when much has been found: ask Claude to. One sub-agent reads all that is known about the
  people of one area side by side, and says which open leads and questions that answers (they leave the list; you find them, with the
  answer, at the bottom of **Research runs** and can put them back), what follows from several findings together (recorded as a finding
  that names them, never more certain than the weakest), and where findings contradict each other. When an open lead looks into the same thing, it is noted there, and you are asked only when it is certain. It opens no archives. Claude first
  lists the areas, with how much is new in each since the last time.
- A lead can have its own model or effort: `familykeeper research lead <id> model <model>` or `effort <level>`.

**How much runs by itself** is the mode, on Admin → Research runs or with `familykeeper research mode`:

| mode | rounds | changes to the plan | tree fixes |
|---|---|---|---|
| `manual` (default) | you start each one | wait for you | wait for you |
| `supervised` | also on a schedule | wait for you | wait for you |
| `autonomous` | also on a schedule | apply at once | wait for you |

`familykeeper research pause` stops everything: no new rounds, and running tasks are told to finish.

## Archives and their rules

**Admin → Research runs → Sources** (or `familykeeper research sources`) shows every archive with its limits: seconds between requests,
requests per task and a day, how many tasks at once, and the pause after a round. The top of **Research runs** says when a round can start:
how many requests are free, when the used ones come back (24 hours after each), and which archives rest until when.

- **An archive that refuses is left alone.** One refusal (403) is about that page. A second within an hour blocks the archive for six hours. When it refuses again within a day of that, the break is twice as long, up to three days.
- **An archive you are signed in to may sign you out.** The first researcher to see it says so, and nobody spends a task on that archive until you have signed in again: one question on **Research → To review** asks for it, and answering it opens the archive.
- **Some archives serve made-up data** after too many searches. A pack can say how to tell, and such an answer blocks the archive too, when a researcher gets it. An empty page does not, and neither does the check after a round. It is
  used again only after a *test query*, a search with a known answer, shows what it should. Its entry under Sources suggests searches that gave a sure
  finding there before; choose one, or write your own under **Change**. When the test fails, the archive rests another day.
- **A book is read once.** Agents note which pages they read and the family names on them, and later tasks see it
  (`familykeeper research pages <words>`).

**Sites that need your sign-in, or that the tools can't read.** With `familykeeper research browser on`, agents in Claude Code may also use
Claude in Chrome, in the session you already have there. The same limits hold and every page is noted. They still never sign in, and
sites that are off limits stay so. That needs the computer with your Chrome to be on; the research can also have
[a browser of its own](#a-browser-of-its-own).

A **PDF** is shown to Claude in Chrome by your site, at an address that cannot be guessed and works for two hours. At their own address many
sites send a PDF as a download, which would be saved on your computer instead.

**Read the terms of an archive you sign in to.** Some forbid automated reading or AI tools, also with your own account, and may close it. `research.forbiddenDomains` keeps
a site out of the research altogether.

**Pages made by JavaScript** are read with a browser on the server, when there is one: the optional `playwright-core` package and Chrome or
Edge, or the one `research.browserPath` names.

Your own archives go in a pack: [formats.md](formats.md#packs-packs).

## Records kept on the site

Some archives give out whole censuses or church books as data, typed by volunteers. With such a file on the site, researchers search it there
(`find_records`) instead of asking the archive's own search page again and again. It takes a fraction of a second, costs no requests, and shows
the whole household each time. It needs Node 24 (the Docker image has it): the first versions of Node 22 can't search such a file.

```sh
familykeeper records import census.csv --set census-1880 --dry-run   # how the first rows are read; stores nothing
familykeeper records import census.csv --set census-1880             # make the set; the same name again replaces it
familykeeper records                                                 # the sets there are, their years and counties
familykeeper records find "Kristoffer Iversen" --born 1840 --place Testby    # search as a researcher does
familykeeper records remove census-1880
```

- **What it takes.** A million rows took about half a minute and 330 MB of memory on a desktop computer, and gave a file of about 170 MB.
  `--counties "First,Second"` keeps only those counties, and a county counts when its name contains the word.
- **Where it is.** Each set is a file of its own in the folder `family.records` beside `family.fkdb`. The database does not grow, and an update of
  familykeeper leaves the sets alone. They are not in the backups, so keep the CSV.
- **On a server**, three ways:
  - Import on your own computer (`--out <folder>` says where to) and send the finished `census-1880.fkdb` under **Admin → Research runs → Sources**.
    It goes in small parts, so a set of hundreds of MB is fine. Keep the page open until it is there.
  - Import there. With Docker, put the CSV in the folder `import` beside `compose.yaml`, then
    `docker compose exec familykeeper familykeeper records import /import/census.csv --set census-1880`.
  - Import on your own computer, copy the finished file to the server the same way, and put it in place
    with `familykeeper records import /import/census-1880.fkdb`.

  The site finds it by itself, without a restart.
- **Names are matched by sound and old spelling.** Kristoffer finds Christoffer, Lauritz finds Laurids, Iversdatter finds Iversdtr. and Iversen, and Aarhus finds Århus.
  First names that stood for each other (Peder, Peter, Per) are in lists, `packs/records/names-*.json`. When nobody fits, the search tries names a
  letter or two off, then the first name alone or without the place, and says so.
- **What a finding may say.** The record counts as a typed copy, so a finding that rests on it alone is at most *probable* until somebody sees the
  original. The finding keeps the reference and the household. The check after a round compares it with the record here and asks no archive.
- **Links between records** that a program made, such as life courses, are not imported. Researchers are told they are hints, never proof.
- **Whose data it is.** The credit line, the terms and the address are kept with the set, and shown wherever a record is cited. Read the terms
  first: some data is for private use and research only, and a site others can see may be something else. familykeeper downloads nothing itself.

After updating to the version that brought this, run `familykeeper research agents` and start a new Claude Code session: the researchers get the
new tool that way.

### Danish censuses from Link-Lives

Link-Lives has the Danish censuses of 1787, 1801, 1834, 1840, 1845, 1850, 1860, 1880, 1885 and 1901 as far as volunteers have typed them, 13.6 million rows in all.
The columns are known to familykeeper, and were tried on the files of 1880; look at `--dry-run` first for another year.

The site can fetch them itself: an admin chooses the years under Admin → Research runs → Sources, and agrees to the terms there. It takes
about 5 to 10 minutes for the download (1.6 GB, whichever years you choose; only those are kept) and about 5 for each year after that, in a
process of its own of up to 450 MB of memory. The disk needs room for the sets and, while it works, some 5 times the biggest. After a restart
of the site, start it again: it goes on from what it has. On the command line:

```sh
familykeeper records fetch                                                        # what there is, and on what terms
familykeeper records fetch link-lives --sets "census-1880,census-1850" --agree    # fetch these, once you agree to the terms
```

Or do it by hand:

1. Read the page of the data, <https://doi.org/10.5279/dk-ra-14001>, and the terms in section 2.7 of its guide. Downloading means that you agree to them.
2. Download the data (one zip file of 1.6 GB with everything) and unpack it. The censuses are in the folder `main_datasets`, two files for each year: `census_1880__v1__cl.csv` as it was
   typed, and `census_1880__v1__std.csv` with standard values.
3. Import the first with the second beside it, one set for each year:

   ```sh
   familykeeper records import census_1880__v1__cl.csv --with census_1880__v1__std.csv --set census-1880
   ```

   What is shown is then what was typed. The second file gives the households and years of birth, and more names to find somebody by. What
   only it has is shown in [ ]. One file alone works too.

### Any other file

A CSV with a header row will do, with commas, semicolons, tabs or `|` between the columns. When the columns are not known, say which is what:

```sh
familykeeper records import parish.csv --set parish-1880 --map "name=Full name,year==1880,parish=Place,age=Age,household=House no" \
  --title "Census of Testby, typed by the local archive" --credit "Testby local archive" --terms "For private use" --address https://archive.example.org
```

`year==1880` gives every row that value. The import without `--map` lists the columns of the file and what a record can have. For more than one
file of a kind, write the columns down as [a pack](formats.md#packs-packs). Rows that can't be read are skipped, and the import says how many and why.

## Likely in the censuses

With censuses on the site, it can look for the whole family in them at once. **Research → Likely in the censuses** lists the households that may
be somebody's in the tree, the surest first, and a family that lived together once. Each opens to what fits, what does not, and
the household as the census has it. It is for admins and those who run the research.

- **Make it a lead** puts one lead in the plan for everybody of that household. It names the census, so a round searches the copy here
  and asks no archive for it.
- **Not them** is remembered. The next best household may take its place, and you can take the answer back under *Not them*.
- **Found already** has what the research cited before, or found in another copy of that census.

**A match is a place to look, never proof.** Nothing here changes the tree or makes a finding. When this was tried on Danish censuses, all the
households at 90% or more that could be checked were right, but of people who could not be in a census, one in a hundred got as much. So expect a
few wrong ones among the sure, most of all for common names whose family the tree does not know.

**How it is worked out.** Each thing that fits or does not counts for as much as it tells: how rare the names are in that census, the year
of birth or the birthday, the place of birth, places where they lived, and the partner, children, parents, brothers and sisters who should be there that
year. A first name may be a letter off. Homes in the tree and whatever the research found are left out, as they may come from a census themselves.
People who [may be living](#how-it-works) are never looked for.

**When.** The site does it by itself when a census is added, and within a day when the tree changes, or when you press *Compare now*. It takes a minute
or two for each census and up to 350 MB of memory, in a process of its own. Only sets of one year that say who lived together are used. On the command line:

```sh
familykeeper records match          # what changed since the last time
familykeeper records match --all    # everything again
```

It also says how often the household that the research had found by itself came first, which tells how far to trust the rest. The list is
kept beside the sets and can be made again; your answers are in the database, and in its backups.

## Books read whole

A researcher reads a page of a church book for one person, and the next one has to open the same page for somebody else. The scans they looked
at are kept, so their pages can be read once and for all: every entry, with everybody named in it. Ask Claude to *read the books we have
scans of*. It uses `read_books`:

1. Without a book it lists the books there are whole scans of, and how many are read.
2. With a book and a number of pages it hands them out to `familykeeper-reader` sub-agents, a few pages each. No archive is asked: only scans
   that are kept already are read. It costs tokens instead, more for a page with many entries. Begin with twenty pages or so.
3. With the book alone it shows how good the reading is: the findings research made on the same pages before, and how many of them are among the
   entries, with the same name and date.

From then on researchers search the entries by name with `find_records`, together with the records above, and their brief says which books are
read. Names are matched as there, and Polish names also find their Latin (Wojciech, Adalbertus) and the woman's form of a surname (Kowal, Kowalowa). An entry is one reading that nobody has checked, so it only says where to look. The researcher opens the scan, reads the entry, and cites
that. The scan comes from the copy kept here, so it costs no request.

### Printed books

A parish history, a yearbook or a list of a school's pupils names hundreds of people, and a search finds only those you thought of. With text
in its PDF, such a book can be read whole too. Ask Claude to *read this book whole* and give the address of the PDF:

1. `read_books` with `url` (and `title`) fetches the file once, within the archive's limits, and keeps its text page by page. A PDF that has only
   pictures of the pages is refused.
2. With the book's number and `max` it hands out pages, from page `from` if you want to skip a preface. Readers write down everybody the text
   tells something about, each with a quote.
3. Every quote is looked up in the text. An entry whose quote or names are not there is left out, so nothing a reader made up gets in. Readers leave out people who may be
   living.
4. With the book alone it lists who of your tree the entries may be about, and why: a relative named beside them, a year or a place that fits.
   A name alone is not enough, and nobody who may be living is listed. These are places to look. Say which you want looked into, and it
   becomes a lead for a round.

Begin with some twenty pages, and see what they give and cost before you read the rest. Everybody else in the book can be found by name in later
rounds, which read and cite its pages from the copy kept here. The container has what this needs; elsewhere install `poppler-utils`.

## A browser of its own

Rounds that need a sign-in can run on a computer at home that is always on, such as a NAS, without your own Chrome. The research browser is
[the browser of buildbox](https://github.com/thomassidor/buildbox/tree/main/browser#readme): a container with a Chrome of its own, beside the box where
Claude Code runs. You sign in to the archives in it yourself, from your phone.

- **It opens only pages that were counted.** `browser_visit` gives a signed pass for one page, good once and for three minutes. Without one
  the browser opens nothing: a link, a form or a script that leads elsewhere is stopped.
- **Only sites you name are read with a sign-in.** Others that need one are left out of its rounds.
- **It can send a picture of what it shows**, for a scan in a viewer that no address gives, such as a newspaper page. `fetch_image` with
  `from_browser` makes an address on your site for that one picture, good once and for a few minutes. Nothing is kept so from a site that
  needs your sign-in. It takes a browser from 27 December 2026 or later, and research through the site (`research.remote`).

To set it up:

1. **On the site**, under Admin → Settings, set `research.ownBrowser` to `1`. Then ask Claude for the research status: it says the *key for
   passes*.
2. **On the box**, follow [the browser's own steps](https://github.com/thomassidor/buildbox/tree/main/browser#setting-it-up) in the folder where the rounds will run,
   with that key. They end with you signed in to the archives.
3. **In the same folder**, install the agents and add the site:

   ```sh
   familykeeper research agents
   claude mcp add --transport http familykeeper https://family.example.org/mcp
   ```

   Use `/mcp` in Claude Code to sign in to it. Keep the names `familykeeper` and `buildbox-browser`: the agents' tools are named after them.
4. **Name the archives** you signed in to in the setting `research.ownBrowserSites`, with commas.
   When a site's sign-in is at another address of its own (`auth.example.org` for `maps.example.org`), name what they share,
   `example.org`: a page may then go by way of the sign-in and back.

Then ask Claude there to run a round. It starts it with the research browser; a session with your own Chrome goes on as before. When an archive
signs you out, *To review* asks you to sign in again.

## Rounds on a schedule

A Claude session that starts by itself can run a round, for example every night. Set the mode to `supervised` or `autonomous` first. The text
to give it is on **Admin → Research runs**, under **Rounds on a schedule** (or `familykeeper research schedule`):

- **In the Claude app:** make a scheduled task in the folder where the agents are installed, with that text. The computer must be on
  and the app open.
- **With cron or the Task Scheduler:** `claude -p "$(familykeeper research schedule)"` in that folder.

The session needs the `familykeeper` tools, and leave to use them without asking. No round starts while research is paused, in manual
mode, with too little of the day's requests left, or once `research.planLimitPercent` of your Claude plan is used (when the session
can see it).

## From claude.ai, the Claude apps, or another computer

A site online can offer the same tools at `<site.url>/mcp`. It needs `site.url` with https, at the root of its domain:

```sh
familykeeper config set research.remote 1
```

- **In claude.ai or a Claude app:** add a custom connector with the address `https://family.example.org/mcp`.
- **In Claude Code:** `claude mcp add --transport http familykeeper https://family.example.org/mcp`, then `/mcp` to sign in. Keep the
  name `familykeeper`: the agents' tools are named after it.

Claude sends you to the site, where you sign in and allow the app. Only admins can, and the page says which app it is. The app can read the
whole tree, living people included, and works in the name of the admin who allowed it. It stops when that admin is no longer one, is turned off, or gets a new password, and a year
after it was allowed: connect it again then. **Admin → Users** lists the connected apps; Disconnect ends one at once.

How a round runs depends on the app:

- **Claude Code** works as on the computer with the database: one agent per task, at the same time. Install the agents in the folder it starts in, with
  `familykeeper research agents` from a copy of familykeeper there. What the agents used is known only on that computer; the session
  passes it on (`familykeeper research usage --report --tasks 12,13`).
- **claude.ai** has no agents of its own, so a round is one task, done in the conversation. You then get the prompts for the second
  readings and the plan, each for a new conversation, so that Claude does them without having seen the findings. There is no browser.

The server fetches the pages, so they are asked for from its address. A call can take a minute or two, waiting for an archive's next free slot.

**A copy of the database on your computer?** Put `"liveSite": "https://family.example.org"` in the `familykeeper.json` that names it.
`familykeeper mcp` then refuses to run there, so no research ends up in the copy by mistake.

## Settings

With `familykeeper config set`, or on **Admin → Settings**. How many leads a round takes, and how many requests a round and a day
may use, can also be changed on **Admin → Research runs**, under **Change the limits**:

| setting | default | what it does |
|---|---|---|
| `research.language` | `English` | the language findings, questions and life stories are written in |
| `research.budget.tasksPerRound` | 3 | leads in one round |
| `research.budget.requestsPerRound`, `….requestsPerDay` | 300, 800 | requests to all archives together |
| `research.budget.usdPerTask`, `….usdPerRound`, `….usdPerDay` | 3, 10, 25 | the most a round with the Claude API may cost, in dollars |
| `research.model`, `research.effort` | `ai.model`, `high` | the model researchers run on, and how hard they think |
| `research.droppedTopics` | | what you don't want asked about again, one per line |
| `research.forbiddenDomains` | | sites that are never opened, with commas |
| `research.exceptions` | | people to research although they may be living, from historical records only: `[{"person":"I12","note":"…"}]` |
| `research.browser` | off | Claude in Chrome for rounds in Claude Code |
| `research.ownBrowser`, `research.ownBrowserSites` | off | the [research browser](#a-browser-of-its-own), and the sites you are signed in to there, with commas |
| `research.planLimitPercent` | | no new round once this much of your Claude plan is used |
| `research.newLeadsPerTask`, `research.newLeadsPerRound` | 3, 6 | new leads suggested by a researcher and by the planner |
| `research.staleTaskMinutes` | 90 | a task whose agent went quiet for this long is ended, with what it recorded |

## Commands

```sh
familykeeper research status                 # what the next round takes, what waits and why
familykeeper research plan                   # the areas and leads
familykeeper research round --runner api     # run a round here with the Claude API

familykeeper research queue                  # what waits for you
familykeeper research approve 12             # or: reject 12 --note "…"
familykeeper research approve 14 birthDate=1871-03-02   # a tree fix, with your own correction
familykeeper research approve --certain --dry-run       # the tree fixes the rules are certain of
familykeeper research opinions               # what the rules think of each, and how often you agreed
familykeeper research confirm                # what Claude decided;  confirm 12, or confirm --all
familykeeper research crosscheck --dry-run   # what is answered already;  --undo 12 puts one back

familykeeper research verify 7               # check round 7's findings again
familykeeper research readings 7             # its second readings
familykeeper research pictures               # how many findings show their source;  --fetch gets the missing ones
familykeeper research usage                  # record what Claude Code used, from its transcripts
familykeeper research requests               # every request that was made
familykeeper research source <id> --interval 30         # change an archive's limits
```

## A single task without rounds

An agent can also work in a folder, without a plan:

```sh
familykeeper research brief hartwell-1881 --people I1,I2 --out /tmp/hartwell-1881
#   the agent reads TASK.md and BRIEF.md there, and writes hartwell-1881.json, .md and images/
familykeeper research import /tmp/hartwell-1881 --dry-run
familykeeper research import /tmp/hartwell-1881
```

The format is in [formats.md](formats.md#research).
