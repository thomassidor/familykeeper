# Changelog

## 0.52.0 (2027-01-02)

- **The full tree starts with your own line, and the other branches are folded.** Since 0.51.0 a tree of some hundred people was about ten times as wide as it is high, and the lines of the ancestors ran far to the side between everybody else. Now it opens with the ancestors, brothers and sisters and descendants of the person the tree starts from, close together, with each couple right over their child. Everybody else is behind a number on the person they belong to, like *+27*: that opens the closest family, one step at a time, and − folds it again. *Find* opens the way to somebody who is folded. *Open all* shows everybody, as before. A tree of up to 40 people starts open.
- **Every parent is in a row above their children**, also where relatives of different generations married. Somebody could be beside their own parents, with a line that went up and over them.
- Lines that go the same way no longer cross when they don't need to.
- **Dragging a tree no longer stops after a moment.** When text on the page was selected, the browser dragged that text instead of the tree. In Safari, dragging could also select the names in the tree.
- **Whoever you point at is blue in the dark theme too**, and the direct line steps back meanwhile. Both were gold.
- The names of the generations in the full tree have a margin of their own, or on a phone the room between the rows, and are no longer on top of people. The lines are easier to see.

## 0.51.1 (2027-01-02)

- **A yes to a whole line of ancestors is much faster, and shows how far it is.** For each person it added, the site built the whole tree three times and wrote it to the disk each time. Now it builds it once for each, and writes it once for every few. On a made-up family with 1,000 people and 2,500 findings, adding 12 ancestors took less than half as long. Meanwhile the card has a bar and says how many are added. The ticked corrections, *Make the corrections the rules are certain of* and a single yes or no are faster for the same reason.

## 0.51.0 (2027-01-02)

- **The full tree has a new layout: parents stand over their children.** In a large tree half of the couples stood to the side of their children, sometimes several screens away. Now a couple is over the middle of them, a family is together in one place, and whoever married in has their own family on their own side. The line of each family has a height of its own, so no two run on top of each other, and it turns with a round corner: where lines only cross, they go straight on. Brothers and sisters are in one row, also the unmarried ones. Rows are much lower, so that more generations fit on the screen, and a large tree is wider than it was. The names of the generations are between the rows, no longer over the people. The tree with suggestions is drawn the same way.
- **In the tree around one person, each marriage has its own line to its children.** Somebody who married more than once stands between the first two they married, and the line to a third goes under the cards. Older brothers and sisters are left, younger ones right, and more than three become small cards, so the parents stay above the person in the middle.
- **On a phone the cards in the tree around one person stand upright**, so about twice as many fit side by side.
- Brothers and sisters whose parents are not in the tree stand together and are joined by a line, and a family that is not connected to the rest is drawn in one piece.

## 0.50.1 (2027-01-01)

- **A yes to a whole line of ancestors no longer does nothing.** A line could start one person above the tree: its first person was a parent of somebody who waited in another question, because the research had named them by their finding and not by their number. The button then added nobody. Such a line is now part of the line it hangs on, so one yes adds them all, from the tree upwards. If a line still hangs on somebody who waits elsewhere, it has no yes, and says whom to answer first.
- **The card says why somebody was not added.** When a yes to several corrections leaves some on the list, each reason is on its card, in your language, and stays there. Until now a short message said only how many were left, and a refusal could end up inside a folded step.
- The message after the last item on *To review* is shown again.
- A researcher who names a finding that two waiting parents were drawn from is told to give the number of the one it means.

## 0.50.0 (2027-01-01)

- **A divorced couple no longer looks like a married one in the trees.** In the tree around one person, the full tree and the tree with suggestions, a couple with a divorce has two strokes across their line, on a small disc between the two cards, and a corner of the tree says what the mark means. Where the line is long enough to see, in the tree around one person, it is dashed too. A divorce counts with or without a date. Somebody who married again has the mark towards the one they divorced and a plain line to the other; a couple who never married and a couple of whom one has died look as before. A couple who married each other again, with a marriage dated after the divorce, count as together. A site built with `--public` has no divorces of people who may be living, so it does not show theirs.

## 0.49.1 (2027-01-01)

- **A person's page has the photographs the research found about them.** A photograph that came with a finding, of their town, house or ship, was only among all the photos, so the page could say the research found two photographs beside an empty Photos box. Now they are in the person's Photos, after their own and marked *From research*; opened, each says which finding it came with. They never become the person's portrait, and a picture taken off the photos is not there.

## 0.49.0 (2027-01-01)

- **The history packs are about the whole country.** Poland's had mostly what happened in Galicia; now it also has the Duchy of Warsaw, the uprisings of 1830 and 1863, and the end of labour dues in all three parts. Denmark's no longer has the seasonal workers in the beet fields, which is the history of one region. To keep that on your timeline, add an event of your own in the setting `site.historyExtra`.
- **Likely in the censuses leaves out every country as a place.** It knew only five, so for a family from England or the USA the country counted as a place that fits or does not. The censuses are compared with the tree once more after the update, by themselves.
- **The leak check works without the database.** `familykeeper leak-check <folder> --tree tree.json` takes the family's names from the file that `familykeeper export-files` writes, also for the git hooks. See [a repository for your own setup](docs/own-setup.md#nothing-of-your-family-in-public).
- `familykeeper migrate-legacy` is gone, with `generated` and `migrateLegacy` of adapters. It brought in a project folder from before the first public version. Databases of every version still open.

## 0.48.1 (2026-12-31)

- **Likely in the censuses counts right how often it agrees with the research.** It also counted findings that are only possible or that somebody said are wrong, and people for whom a household was cited that they are not in themselves, so the number looked worse than it is. The matches are the same.
- A household from a finding that somebody said is wrong is no longer put before a better one.

## 0.48.0 (2026-12-31)

- **Likely in the censuses**, a page of its own under Research, for those who run the research. The site compares everybody in the tree with every census kept on it, by names, years, places and the family who should be there, and lists the households that may be theirs: how sure, what fits and what does not, and the household as the census has it. A family is listed once. *Make it a lead* gives it to a coming round, and *Not them* is remembered. Nothing in the tree changes, and nobody who may be living is looked for. What the research found already is kept apart.
- It is compared again when a census is added, and within a day when the tree changes, in a process of its own: a minute or two for each census and up to 350 MB of memory. `familykeeper records match` does it on the command line, and says how often a household the research had found by itself came first.
- The database gets a table for the answers.

## 0.47.3 (2026-12-29)

- **A site whose sign-in is at another address of its own opens in the research browser.** Name what the addresses share in `research.ownBrowserSites` (`example.org` for `maps.example.org` and `auth.example.org`): a page may then go by way of the sign-in and back, where it used to stop halfway. Addresses that are off limits stay so.

## 0.47.2 (2026-12-28)

- **The list of who of the tree may be in a printed book tells people with common names apart.** Another second given name (Karen Sofie, not Karen Cathrine), another wife or husband, and years after a death now speak against a person, and entries of other people with a similar name are no longer listed under them. A birth that the book has a year earlier than the tree is found.

## 0.47.1 (2026-12-28)

- **The list of who of the tree may be in a printed book is better.** It counts where somebody lived, lists each person once with everything the book says under that name, leaves out what cannot be (a farm at ten), says when the book gives them another wife or husband than the tree, and no longer takes a patronymic for an uncommon surname because of the person's married name.
- Pupils of the last ninety-five years are left out of a printed book's index, as they may be alive.

## 0.47.0 (2026-12-28)

- **A printed book can be read whole.** Give Claude the address of a parish history or a yearbook in PDF: `read_books` fetches it once, keeps its text page by page, and hands it out to readers, who write down everybody it tells something about. Each entry comes with a quote, and one whose quote is not in the text is left out. The entries are compared with the tree, which gives a list of who may be in the book and why, and later rounds find everybody else by name (`find_records`). Researchers read and cite the pages from the copy kept here, without a request.
- The container has `poppler-utils`, which reads the text of a PDF. The database's format is as it was.
- **Requests to one archive get their turn in the order they came.** With two tasks at an archive that allows a request every 30 seconds, one of them could be passed over until it gave up ("Try again in 30 s").
- A picture kept from the research browser may be given any name: `.png` becomes `.jpg` instead of an error.

## 0.46.0 (2026-12-27)

- **Tree with suggestions**, a page of its own under Research, for those who may review: the people the research found and nobody has said yes to yet, as dashed cards where they would come in the tree, with how certain each is. Whole lines of ancestors past the tree are drawn too. A number on somebody in the tree says how many corrections wait. Pressing a card opens the item as on To review, with the record and the same answers. One family at a time, of everyone or of one family line; the families with nothing waiting are left out.
- Each correction on To review has a link to its place in that tree.

## 0.45.0 (2026-12-27)

- **To review can be filtered** by how much a yes changes (Only adds, Small change …) and by how certain it is (Sure match, Strong match …). The choice is in the page's address, so it stays through answers, a reload and another family line. What the filter hides is never sent along with the ticked ones.
- **What a correction asks comes with what is likely, and why.** Whose child somebody is: whether the record names that partner or somebody else, whether the records of the other children name the same one, and whether the years fit. Whether somebody new is in the tree already: the years and parents of the one who is, and what tells them apart. An answer that the records give is chosen beforehand; the family still says yes.
- **"I don't know" is an answer.** Who the other parent is: the child is added with the one parent, and a lead in the plan finds out. Whether it is somebody the tree has already: nothing changes, the correction leaves the list, and it comes back when the lead is finished. Nobody who may be living is looked into.
- When the other parent of a child is found, and the two have a family in the tree already, the child joins that family. The couple stood in the tree twice before.
- Researchers give the name of a child's other parent with the child they propose (`otherParent` in a finding's `change`), whenever a record says it.

## 0.44.0 (2026-12-27)

- **Rounds with the research browser keep pictures of scans in a viewer.** A newspaper page is shown in hundreds of tiles, so there was no picture to fetch: such findings had only the text the researcher copied, and nobody could read the entry a second time. `fetch_image` with `from_browser: true` now gives a pass, and the browser sends the picture it shows to this site, which keeps it with the finding. The archive is asked for nothing. Nothing is kept so from sites that need the owner's sign-in. The browser has to be updated too ([buildbox](https://github.com/thomassidor/buildbox/tree/main/browser#readme)).
- **On a phone, the bar at the bottom has an icon over each name**, and each name is on one line. In Danish one of them was broken over two lines, and the last ran to the edge of the screen. The dot for something new sits on its icon.

## 0.43.0 (2026-12-27)

- **The research plan can be read in the site's other languages.** Its areas and leads, and the new leads that wait for a yes, were shown on Research runs as the research wrote them. They are now translated like the rest (`texts_to_translate`, kind `plan`), last in line, and the page shows them in the reader's language, with the summaries and findings on it. Of finished leads only the title is translated.
- **Pictures have to do with the family.** Researchers and the planner are told that a picture has to show somebody of the family, or what was theirs in their own time: their house, farm, street, workplace, school or ship, or an event they took part in. General views of a region or a period are not looked for or kept any more.
- A picture from the research says whose finding it came with when it is opened large, not only on its own page.
- When the owner asks, Claude can list the research's pictures among the photos, take many off at once and put them back (`research_photos`). They stay with their findings.

## 0.42.5 (2026-12-27)

- **Research runs opens quickly on a site where much was researched.** It read the whole log of requests again for every lead and every archive, so it became slower with each round, and everybody else waited while it did. The logs are now read once. On a large test database with 20,000 requests the page's data went from about 12 seconds to one. To review and the start of a round use the same. (With Node 22.16 or later, as in the container.)
- While a round runs, the page asks every few seconds only for how the round is going, not for everything on it.
- The page no longer gets details of each research group that it does not show.

## 0.42.4 (2026-12-27)

- **To review, Research runs and the pages of people open quickly again on a site with much research.** They read the whole list of archives again for every address in every finding they weighed, so they became slower with each round, and as the server does one thing at a time, everybody else waited too. The list is now read once and kept until the database changes. On a large test database, To review went from 18 seconds to about one.
- The opinions on the corrections that wait are not worked out again while nothing has changed.

## 0.42.3 (2026-12-27)

- **A PDF that a site sends as a download can be read in Claude in Chrome.** Chrome saved such a file on the owner's computer, where it opened in another program and the researcher saw nothing. `fetch_page` now answers with an address on this site that shows the copy it has fetched already, so the archive is asked once. The address cannot be guessed and works for two hours; the copies are kept in memory, 60 MB together. This needs research from Claude to go through the site (`research.remote`). Rounds with the research browser are as before.

## 0.42.2 (2026-12-27)

- When several researchers want pages of the same archive at once, one may wait longer for its turn than Claude listens to a tool. `fetch_page` and `fetch_image` now say so in time, and the same call again gets the page: before, it was fetched and the answer lost ("The operation timed out"). Nothing more is asked of the archive.

## 0.42.1 (2026-12-27)

- Researchers with the research browser claim each search that puts its results in the same page, so that an archive's daily limit counts them. They keep to one or two tabs each, as the browser is shared.
- `research_status` says that the research browser's key it shows is the public half: rounds took it for a secret that had got out.

## 0.42.0 (2026-12-27)

- **Corrections that answer the same question are one item under To review.** The parents of somebody who waits in two versions are now seen as the parents of one person, all the way up the line, so an ancestor proposed three times is there once, with the other versions inside. A father's name with less in it ("Oswin Quarrel", "Oswin Pask Quarrel") is the same father.
- **Two answers of which the tree can hold one stand together too**, marked *More than one answer*: two fathers or two mothers of one person, or two birth dates or places. They cannot be ticked with others. A yes to one takes the others off the list, unless they say something it does not, or somebody else hangs on them.
- When ancestors hang on both answers, each keeps an item of its own, and each names the other.
- Adding a second father or mother to somebody who has one says so, and takes a yes of its own.
- An ancestor whose other version was approved no longer holds up the ones above them. Research goes on from one version of somebody who waits, not from each.

## 0.41.0 (2026-12-26)

- **Polish names find the Latin of the church books.** In the books that were read whole, Wojciech finds Adalbertus, Agnieszka finds Agnes, and a father in the genitive (*Josephi*) is found as Józef. A surname finds a wife's, a daughter's and a couple's form of it: Kowal finds Kowalowa, Kowalówna and Kowalów, Dudek finds Dudkowa, Nowicki finds Nowicka and Nowickich. The comparison with earlier findings uses the same, so it no longer calls people missing who are there. The names are in `packs/records/names-pl.json`; searches in typed censuses are as before.
- A researcher can name somebody who waits to be added by their number with or without the "#".
- A scan that was kept on the site already counts as opened when a researcher looks at it, so its finding is no longer marked "not fetched in this task".

## 0.40.1 (2026-12-26)

- A lead that asks for a census kept on the site ("in the census of 1845") goes ahead at once, whatever requests the archives have left, and leaves theirs to the others. The planner is told which censuses there are.
- The records kept on the site are listed by year under one title, in the reader's language.

## 0.40.0 (2026-12-26)

- The site can fetch the Danish censuses from Link-Lives by itself, so that nothing has to go through somebody's computer: choose the years under Admin → Research runs → Sources, on a phone too, and agree to the terms. On the command line: `familykeeper records fetch`. It runs in a process of its own beside the site; `research_status` says when it is at work, as a restart stops it (it then goes on from what it has). A pack of records can say where its files come from with `fetch`, and its title and terms in other languages with `in` (docs/formats.md).

## 0.39.3 (2026-12-26)

- A set of records leaves out a dash that stands alone in a column, which people typed for "nothing". The Danish censuses from Link-Lives were tried on the real files of 1880, and the guide has their right names.
- A second reading no longer "differs in the year" because somebody's own birth or death was compared with the dates of the entry that only names them, such as a child's confirmation that names a father who died before it. "Before 1821" is not compared as the year 1821. `verify_round` with `again: true` compares the second readings again too, and takes away a check that was there only for such a difference.

## 0.39.2 (2026-12-26)

- A lead whose title or reason names one archive or another ("in the 1801 census, on this site or that one") goes ahead with the one that can be used, and no longer waits for the first.

## 0.39.1 (2026-12-26)

- A round can leave archives out (`start_round` with `without`): leads that need one of them wait, leads that name another archive as well go ahead with that, and the round's researchers cannot open the ones left out.

## 0.39.0 (2026-12-26)

- **Send a finished census to the site from the browser.** Admin → Research runs → Sources shows the records kept on the site, takes a set made on your own computer with `familykeeper records import`, and takes one away again. Nobody needs access to the server's files for it.
- The check after a round no longer asks about a finding whose record is behind a sign-in only because the map it also cites does not show the record.
- A trail in the direction you put first goes on, also with priority 2, when the planner said after the last task what to look for next.
- The planner can name a second archive that has the same record, so a lead goes on while the first one cannot be used.

## 0.38.1 (2026-12-26)

- A trail that the planner puts first no longer stops because its follow-ups brought nothing new, when the planner said why after the last of them. Leads that stopped that way come back by themselves.

## 0.38.0 (2026-12-26)

- **Whole pages of church books can be read once, and searched ever after.** Ask Claude to *read the books we have scans of*: sub-agents write down every entry on the scans that are kept, with everybody named in it. Researchers then find anybody in them by name, and open the kept scan to read the entry themselves. No archive is asked. How: *Books read whole* in [docs/research.md](docs/research.md).
- It shows how good the reading is, by comparing the entries with what research found on the same pages before.
- A scan that is kept here is never fetched again, also when another task wants it.
- The second reading of a record that a line of ancestors rests on now looks for the right person: the one whose parents it names.
- A report of earlier research (`get_group`) says which new person a further one is the parent of.

## 0.37.0 (2026-12-26)

- **Research can search whole censuses on your own site.** Import a file of transcribed records, such as the Danish censuses from Link-Lives, with `familykeeper records import`, and the researchers search it without asking any archive. Old spellings find each other, and each answer shows the whole household.
- Such a record is a **typed copy**: a finding that rests on it alone is at most probable, the check after a round compares it, and the source says whose data it is and on what terms.
- You download the file yourself, as you have to accept its terms. How: *Records kept on the site* in [docs/research.md](docs/research.md). After updating, run `familykeeper research agents` and start a new Claude Code session.

## 0.36.0 (2026-12-26)

- **The research is planned from what the tree lacks.** Each lead now says which gap it would fill: the parents, birth, marriage or death of somebody, or a doubt about what the tree says. **Admin → Research runs → Plan** shows the direct ancestors without known parents, and what looks for them. After each round the planner goes through those nobody looks for.
- **A trail that leads nowhere stops.** When two follow-ups in a row bring nothing new about a person, their lead goes on a *someday* list. So does an open question that fills no gap. They stay in the plan, and *Take it up again* puts one back.
- **You decide how much goes to stories**, such as a war or a journey: a share of the tasks, 20% to begin with, on the same page.
- **A lead is done by itself** when the tree has what it looked for.

## 0.35.0 (2026-12-26)

- **Whole lines of ancestors can be added at once.** Research often found a grandparent before the parent was in the tree, and then nobody could add either. Now each step of a line builds on the one before it. Under **Research → To review → Corrections**, a line is one item: every person in it has their record and how certain it is, and you say yes as far up as you believe it. A no takes away everybody who hangs on that step.
- **Researchers go on from the people they find.** They no longer have to wait for your yes to look for the next parents, and each task says who is waiting already.
- **Ancestors found earlier are put in order too.** For each part of the plan, Claude can go through what was found and say who is whose parent. It looks nothing up, and leaves out what is only possible.

## 0.34.34 (2026-12-26)

- **Researchers can save pages from Polona, the digital library of Poland.** Its viewer gives no address for a picture, so several finds in old Polish newspapers were kept without one. Every task that uses Polona now says how to get the scan, and what its search does and does not show.

## 0.34.33 (2026-12-26)

- **What the research takes first is easier to find, above all on a phone.** It stood far down **Research runs**, on the *Plan* tab. A button at the top, *Choose what goes first*, now goes straight to it, and on a narrow screen the arrows stand below the name, so a long one has room.

## 0.34.32 (2026-12-26)

- **Corrections that ask something first stand with the others**, by how certain they are. *Who is the other parent?* and *Maybe in the tree already* were lists of their own further down; now the question is in the row, and your answer ticks it, so they can be approved together too.
- **The button *Take off what is answered already* is gone** from **Research runs**. The same happens by itself after every round. What it took off is still under *Answered without you*, where each item can be put back; `familykeeper research crosscheck` does it at once.

## 0.34.31 (2026-12-26)

- **The texts on a photo are in your language.** What an estimated date rests on (*print and photo type; clothes, hair and setting*) was shown in English everywhere. So was the AI's note about who somebody in a photo may be; its reason is now translated with the rest after a round. The note also gives people's names, where it had the AI's own codes for them (*P3*).
- **The buttons on the large photo are filled**, so you can see them on a light photo.
- **The line about where an imported photo comes from is gone from under the large photo.** It is on the photo's own page, as it is for the lists.

## 0.34.30 (2026-12-26)

- **Research first sees whether the kept picture is the right one.** Some findings rest on somebody else's entry, such as a cousin's baptism that names a grandfather. When such a finding did not say whose entry it was, the second reader looked for the wrong name, and research was sent to find another page. It is now told to compare the finding with what the reader saw first. When its new picture does not show the entry either, you are asked after all.

- **What's new is in your language.** The titles of what the research found were shown as the researcher wrote them, on the start page, on What's new and in the weekly e-mail, though they had a translation. They now use it. A finding that is not translated yet is counted, and its title follows when it is.
- **A document viewer is not taken for a page with a password.** Many archives show documents in a viewer that has a closed box for locked documents. Researchers were told that such a page asks for a password.

## 0.34.29 (2026-12-26)

- **Research looks for the right page itself.** When a second reader did not find the entry in the kept picture, you were asked whether the finding is right, which nobody can tell from the wrong page. A lead to find the page that shows it is now planned instead, and the question leaves your list. When the finding's web page or other findings speak against it too, you are still asked.
- **A lead waits while the archive it is about pauses.** Such a lead was taken when it also named an archive that was open, as a pause is short. But a task is done in minutes and a pause can last an hour, so the researcher came back with nothing. The lead now waits for the pause to end, and others go first.
- **An address names one site.** A lead with the address of a library's book at a web archive was taken for a lead about both, and was sent off while the web archive was closed. What comes after the site in an address no longer names another one.

## 0.34.28 (2026-12-26)

- **You are asked only once about the same photograph.** When two pieces of research found the same photograph, each could ask you who is in it. The planner, which joins questions that ask the same, saw only the words. It now also sees which pictures a question shows and where they come from.

## 0.34.27 (2026-12-26)

- **A round waits for the archive a lead really needs.** Three things sent researchers off too early:
  - A lead whose reason says which archive to use went ahead without it when it also mentioned another one that was open. It now waits, as it did when the title names the archive.
  - Skanoteka shows scans kept by metryki.genealodzy.pl, but had limits of its own, so its leads were taken when the scans could not be fetched. The two are now one archive with one limit, also where they were registered apart. A site's new addresses in a source pack now count without adding the pack again.
  - A lead that once had to wait until some date still said so after the planner had opened it again, and the researcher left the search undone. The task now says that the wait is over.

## 0.34.26 (2026-12-26)

- **An image kept by mistake can be removed for good.** A researcher could take back a finding or a note, but not an image. Now it can remove one that no finding shows, with the whole page it was cut from, also after its task has ended. Researchers are told to do so when a copy shows what an archive covers to protect people.

## 0.34.25 (2026-12-26)

- **A lead knows a site by the name people use for it.** A site such as scanhouse.society.example is called Scanhouse, but a lead that wrote only the name was not linked to it, and could wait for another archive it also mentioned. The name in front of a shared address now counts where a text writes it as a name.

## 0.34.24 (2026-12-26)

- **Putting the plan in order can also put right whom a lead is about.** The planner that tidies the whole plan saw people by name only, but had to give their ids, so most of its corrections were turned down. It now gets the ids with names and years, and a full name that only one person has is taken as it is.

## 0.34.23 (2026-12-26)

- **A finding that quotes two pages is no longer sent back to you by mistake.** The check after a round looked for the whole quote on one page at a time. A finding that rests on two pages, with a line quoted from each, was then put under To review as not backed up. Now the pages it cites are also read together.

## 0.34.22 (2026-12-26)

- **No more lost requests behind a web server.** familykeeper closed a connection after five seconds without a request, while a web server in front of it (Caddy, nginx) counts on using it again for a minute or two. A request sent just then was lost, and what was being saved came back as an error without a reason. It now keeps its connections open longer than they do.

## 0.34.21 (2026-12-26)

- **The planner can put right whom a lead is about.** A lead could be linked to a namesake from another century, and the leads that followed from it too. The planner saw it but could only say so; now it names the right people, and the lead shows on their page.

## 0.34.20 (2026-12-26)

- **A site that does not answer is left alone for a while.** When the last three requests to a site all failed without an answer, while other sites did answer, research tries it again after an hour (if it answered that day), a day, or three days. Until then its leads wait, instead of a researcher finding out once more that the server is down. The research page says *does not answer*.

## 0.34.19 (2026-12-26)

- **A page that checks the browser counts as a refusal.** Some sites first show a page like *Verifying Browser* that tests whether a person is there, and a browser may pass it by itself. The research tools now recognise it, close the site for a while and say so, and the researchers are told to stop at one in the browser too, also when it goes on by itself.
- **Google's address for programs shares the limits of the rest of Google.**

## 0.34.18 (2026-12-26)

- **An address in a lead names only the site it belongs to.** When two registered sites had addresses where one ends with the other (papers.town.example and town.example), a lead with the longer one was tied to both. While the longer one was closed, the lead still looked as if it could be researched, and a round spent a task on it.

## 0.34.17 (2026-12-26)

- **A new lead is no longer tied to a namesake from another century.** When a researcher leaves a question about somebody who is not in the tree yet, the people it names are looked up. Outside the closest family a first name and one of the surnames was enough; now the name has to end with the surname, and the years in the question have to fit the person's life. When nobody fits, the lead is about the people it came from.

## 0.34.16 (2026-12-25)

- **Google's addresses in different countries are one site to the research.** Each country's address (google.dk, books.google.fi) was a site of its own with its own limits, so a lead for Google Books was started while google.com had asked for a pause. They now share the limits, the count of requests and a pause.

## 0.34.15 (2026-12-25)

- **An archive is only read out of a lead when its name stands there as a word.** A name inside another word counted too: a first name with *geni* in it tied a lead to Geni, which is never opened, and every lead that named Danish Family Search also needed FamilySearch, so it waited when that one was signed out. The leads in the plan are matched again when the next round starts.

## 0.34.14 (2026-12-25)

- **A no can say why.** After *No, it is wrong* (and a no to a correction, or to two people being one), under To review and on a finding opened from a person's page, there is a field for what is wrong or what the record really says. It can be left empty. The words are kept with the answer and shown on the finding, and become a lead at the top of the plan: a researcher opens the source again and records what it shows.
- **The day of a wedding is no longer held against a birth date.** When a second reading finds an entry about another event than the finding, only the dates that entry gives for the finding's own event are compared. Checks that were asked only because of this leave the list at the next cross-check.
- **A partner who stays is no longer struck out** in the list of corrections when somebody is only added beside them.

## 0.34.13 (2026-12-25)

- **The settings have a page of their own, Admin → Settings**, with the name of the site at the top and the rest in groups that open and close: the site and the tree, e-mail, research and AI, backups and files, import, and others. *Admin → Data* is about the data only, and the name is no longer on the Admin overview.
- **What each setting does is said in Danish too**, and four that had no words are explained: `site.locale`, `site.historyExtra`, `site.hideSystems` and `site.hideLinksTo`.

## 0.34.12 (2026-12-25)

- **A correction that adds a partner, a parent or a child shows that those in the tree stay**: the box says what is there after a yes, with who comes marked as added. It had the name in the tree beside the new one, as if one took the place of the other.

## 0.34.11 (2026-12-25)

- **The photographs the research found are among the photos**, on the Photos page under the source *Found by the research*, and wherever else photos are shown. Their page names the finding they came with, and people can be marked in them like in any other photo. Scans of records stay with their findings. When a picture is taken for the wrong kind, contributors can take it off on its page, or put it there from the finding (*Show it among the photos*). A researcher now says of each picture whether it is a photograph.
- **Imported albums with only a number for a name are no longer shown as albums** (*Album 01*). Their photos stay, and the source can still be chosen. The line with the source above the photos is gone: where a photo comes from is on its own page.
- **After an answer under To review, or about a finding, the page keeps its translations**: the tree was loaded again without them, so texts turned back into the language they were written in until the page was opened again.

## 0.34.10 (2026-12-25)

- **The start page shows four photos drawn at random**, each with what is written about it, or else who is in it, and under that the year, the place and those the text does not name. *Show others* draws again. It was the same twelve portraits each time, with only a name.

## 0.34.9 (2026-12-25)

- **The name of the site can be changed on the Admin page.** It was only in the table of settings, as `site.title`. Left empty, the site is called after the surname of the person the tree starts from.
- **Settings have wide fields, and a long list gets a field of several lines** with each part on its own line. A list with a slip in it is refused with a word about what is wrong; it was stored and then counted as no list at all. A value may be up to 40,000 characters (was 2,000).
- What a save says stands beside that setting, and what is typed in the other fields stays.

## 0.34.8 (2026-12-25)

- ***World events* is laid out again**: under each person their roles stand in order of time, with the date on the left and what they did beside it. The role, the place and the source are one quiet line below, and the source opens when it is pressed. Changing a role is the **⋯** at the end of the line.
- The pictures there show the person: somebody who is only in a group photo without their face marked has the plain figure instead of a small cut of the whole group.
- The roles on a person's page look the same, gathered under each event.
- More room between *Sure match* and its like and the name beside it, under *Did you know?* and in the findings.

## 0.34.7 (2026-12-25)

- **Each correction under *To review* shows how much a yes changes**, with small bars and a word: *Only adds*, *Small change*, *Big change* or *Changes the family*. An opened one says why, detail by detail. It is worked out from what the tree has now, and is not how certain the correction is, which keeps its own chip.
- In each group the corrections that change the least come first. Before several are approved together, the page says how many of them are big changes.

## 0.34.6 (2026-12-25)

- **Each entry in the life events has a small button that says where it comes from**: the imported tree, or who added it and when, with its sources. There it can be corrected or taken away too. For those who may change the tree.
- *Mistakes in the tree?* has **Correct it** beside *It is right*. It opens the entry with the wrong date.
- *Your changes* says in words what was changed about a marriage.

## 0.34.5 (2026-12-25)

- **The historical background and the places of the research are translated too**, and so are notes on life events and marriages. They stayed in the language they were written in. What was written can be opened under each.
- A round no longer starts a task at an archive with only a handful of requests left for the day, when most tasks before only looked something up there.

## 0.34.4 (2026-12-25)

- **World events says when roles are suggested for people there**, to those who may answer, with a button that opens them. The page said *Nobody has a role here yet*, while *Did you know?* told of them.
- **What a research round finds about somebody in a war or another great event is suggested as a role right after the round.** Before, somebody had to ask for it. Nothing is shown before a yes.

## 0.34.3 (2026-12-25)

A review of the whole program found 24 things to put right. All of them are in this version.

**Nothing is lost when something fails halfway**
- A backup that fails, for lack of room for instance, leaves no file that looks like a good one, and pushes out none. A missing photo is told instead of stopping the backup.
- `restore --force` keeps the database that is there until the new one is in place, and puts it back when anything fails. It says when the photos did not come along.
- An upload when the disk is full gets an answer that says so. It stopped the server.

**Editing**
- **Two people can edit the same person at the same time.** Only what was changed is sent, so different details are both kept; when it is the same detail, the second one is told instead of undoing the first.
- An undo puts back exactly what was there: titles in a name, a note, an address, a date range, the order of events. What was changed since stays.
- Saving one life event leaves the sources and details of the others alone. A long text from an import no longer stops other changes.
- Merging two people keeps an adopted child adopted, and is refused when somebody would become their own ancestor.
- A changed or removed role in a world event can be undone.

**What others see**
- *What's new* and the weekly e-mail show a memory as it is now, and not at all once it is deleted; nor people, files and albums that were removed again. The e-mail is in each reader's own language.
- **`build --public` leaves out sentences, captions and albums that name somebody who may be living**, in life stories, notes and events too, and says how many.
- The files the tree was made from can be fetched by those who may download the tree.

**Dates and the family book**
- A date that spans a time says so: *between 1900 and 1905*, *1900–1905*. It was shown as its first year.
- The family book prints the life story, and has everybody when an ancestor is reached by two lines.
- Semicolons in the calendar are written as the format wants them.

**GEDCOM files**
- **A file with links on one side only, twice, or to nobody is put in order and comes in**, with a warning for each kind. It was refused.
- Notes, sources and causes on events come along, and so do a family's own notes and sources, and `FACT`. What the site has no place for is told.
- More ways of writing a date are read, such as `1900-05-03`, `25/3/1900` and `1850-1860`; one that cannot be read is told.

**Research**
- **To review says what each correction needs from you**: who the other parent is, whether somebody is in the tree already, a text to read. They stood together under *One at a time*.
- Approving many corrections at once lets the site answer others meanwhile.
- A download stops at its size limit, and never leads into the local network. Rounds through the Claude API keep one copy of each conversation, not one for every step.

## 0.34.2 (2026-12-25)

- **A lead that follows from a researcher's question is about the people the question names**, such as a brother found on the way. It took the people of the lead the researcher worked on, so their pages and *in my line* missed it. A question that names nobody in the tree still does.
- Researchers and the planner are asked for short titles, so a lead's title is cut off less often.
- The planner sees more of a finding when it writes a sentence for *Did you know?*, so a doubt further down is not missed. A sentence can be replaced, or taken away with an empty one (`propose_plan`, `facts`).

## 0.34.1 (2026-12-25)

- **A yes, a no or a number that Claude sends as text is read as what it is.** A session that read the tools before an update sends new fields that way, so `plan_round` with `facts: true` planned a round instead of going through the findings.

## 0.34.0 (2026-12-25)

- **Did you know?** The start page tells one thing about the family, another one each time it is opened, and *Another one* brings the next. Some facts are counted from the tree: who lived longest, the longest marriage, the most children, twins, a parent and child born on the same day of the year, the most common first name. Only exact dates count, and people hidden from the reader are left out.
- **The best of the research is told there in one sentence.** A finding's title is a note for researchers, so when a round finds something interesting or surprising, good or bad, the planner may write a sentence for it, with the certainty and where it comes from beside it. Only findings that are at least probable, not marked as wrong, and about people who are not living.
- For the findings you have already, ask Claude to *go through the findings for what is worth telling*: it starts the planner with `plan_round`, `facts: true`.

## 0.33.4 (2026-12-25)

- **What comparing findings makes certain is put to you, also when a lead looks into the same person.** A correction was only noted on that lead before, however certain it was. One that is only probable still waits for what the lead finds.

## 0.33.3 (2026-12-25)

- **Comparing findings can suggest a link between two people who are both in the tree**, such as a brother found among people with no parents. It sees the ids of everyone's parents, partners and children now, and `familykeeper-crosschecker` can look a person up in the tree. Living people are left out, as before.
- Run `familykeeper research agents` again in the folder where you compare findings: the agent has two more tools.

## 0.33.2 (2026-12-25)

- **Comparing the findings of a family starts no lead on what another lead looks into.** It is now shown what is open about the close relatives too, whose findings it reads. A new lead that is much like an open one about the same people is sent back with that one's id. A mistake that waits for your answer in one finding is not brought up again for another that says the same.

## 0.33.1 (2026-12-25)

- **Comparing the findings of a family no longer asks you what is being looked into already.** When an open lead looks into the same thing, what the findings say together is noted on that lead for the next researcher, and there is no correction to answer. The same findings give no second conclusion, for another area either.
- What came of comparing findings is kept beside the planner's note on a lead. It replaced that note before, and was shown as the planner's, "after round undefined".

## 0.33.0 (2026-12-25)

- **The findings of a family can be compared.** Research goes one task at a time, so a finding may answer what another task left open. Ask Claude to *compare the findings of a family*: a new agent, `familykeeper-crosschecker`, reads everything found about one area of the plan, with its open leads and waiting questions. It looks nothing up and changes nothing in the tree.
  - What the findings answer leaves the list, with the answer and the findings, and can be put back at the bottom of Admin → Research runs. A finding that is only possible closes nothing.
  - What follows from several findings together is recorded as a finding that names them. It is never more certain than the least certain of them, and does not count as a record of its own.
  - Findings that contradict each other become a lead, a record to look at under To review, or a question to the family.
- A finding pressed on a person's page opened twice, one on top of the other. It opens once.
- Run `familykeeper research agents` again in the folder where you want to do this: there is one more agent. Rounds of a site online go on without it; rounds on the computer with the database wait for it.

## 0.32.3 (2026-12-25)

- **Researchers with the research browser can do what they did in your own Chrome**: read PDFs that are too large for the fetch tool, search a whole book for a name, zoom in on small writing, and work the archives' viewers of scans. It needs the newest image of [buildbox's browser](https://github.com/thomassidor/buildbox/tree/main/browser#readme).
- Run `familykeeper research agents` again in the folder where your rounds run: the agent for the research browser has one more tool.

## 0.32.2 (2026-12-25)

- `familykeeper research agents` works on a computer without a database, such as a box that runs the rounds of a site online. It asked for one before.

## 0.32.1 (2026-12-25)

- When an archive's requests for the day are used up, Admin → Research runs and the research status say when enough of them for a task are free again. They named the time of the first one, which can be a good while earlier.
- Researchers with a browser are told that each image they turn to in a viewer counts as a request to the archive.

## 0.32.0 (2026-12-25)

- **Research can have a browser of its own**, on a computer at home that is always on, such as a NAS. Rounds that need a sign-in then run without your own Chrome. The browser is [buildbox's](https://github.com/thomassidor/buildbox/tree/main/browser#readme), where you sign in from your phone. It opens only pages that were counted against the archive's limits, and only the sign-in sites you name. It is off until you set it up: [A browser of its own](docs/research.md#a-browser-of-its-own).
- **A round can be started without a browser** (`start_round` with `browser: "none"`), for when the computer with your Chrome is off: it then takes only what needs none.
- **After this update, run `familykeeper research agents` again** in the folder where your rounds run: there is one more agent. Rounds on the computer with the database wait for it; others go on, and need it only for the research browser.

## 0.31.5 (2026-12-25)

- A question about a picture is also taken when a researcher names the finding without putting it in a list, as a session does that has not read the tools again since the update.

## 0.31.4 (2026-12-25)

- **A question about a picture shows the picture.** The researchers could ask who is in a photograph they had found, but whoever got the question could not see it. The pictures now stand above the answer, and tapping one enlarges it. Questions asked earlier show them too, when their research found a photograph.

## 0.31.3 (2026-12-25)

- **Corrections can say "before 1901" or "after 1899".** The researchers' instructions named only exact and rough dates, so a death known only from a widower's new marriage was never suggested.
- "Before" and "after" are compared as what they say: a death in 1888 no longer contradicts one before 1901.
- The hint for a date in the edit forms names "before 1900" too.

## 0.31.2 (2026-12-25)

- **A divorce or engagement without a date can be taken away.** The edit form showed only an empty date field, as if there were none. It now has a tick to clear.
- The place of a divorce or engagement is no longer lost when its date is changed in the form.

## 0.31.1 (2026-12-25)

- **The planner makes a correction of a note about a wrong parent.** Its instructions still said that no change could take a parent away.

## 0.31.0 (2026-12-25)

- **A wrong parent can be taken out with one answer.** When a record shows that somebody in the tree is not a person's father or mother, the suggestion under To review asks you just that. A yes takes only the link away: everyone stays in the tree, brothers and sisters keep their parents, and it can be undone in the change log. Before, you had to do it by hand on the person's page. On the command line it is `person set <id> notParents=<id>`.

## 0.30.4 (2026-12-25)

- **A new husband or wife can come with the date and place of their death.** Researchers were only told to give a birth date, so the rest had to be typed in after approving. A suggestion under To review shows both dates.
- **Translations drop an explanation nobody needs.** A Danish word explained in the English text is no longer explained in the Danish one.

## 0.30.3 (2026-12-25)

- **Researchers are told when the site's own machine has no browser.** Pages that build themselves with JavaScript, such as Geneteka's results, cannot be rendered there. The instructions still recommended it, which cost requests; now they say to open such a page in Claude in Chrome.
- **A lead also waits when the archive it is about has used up its day**, not only when that archive is blocked or signed out. A round took such a lead for the sake of a lesser site it mentioned, and could not answer it.

## 0.30.2 (2026-12-25)

- **A round knows better what a task needs of an archive.** It counted every task that had opened a page there, so two tasks about the same archive could start with too few requests left for the day and stop halfway. Now the tasks that did most of their work there count.
- **A lead waits for the archive it is about.** When the archive its title names first is blocked or signed out, a round no longer takes it because of another archive it mentions. A town in a lead is not taken for the website of that town either.

## 0.30.1 (2026-12-25)

- **Two roles of the same kind in one world event.** Claude can suggest a second one when another finding tells of something else, such as somebody who first carried letters for the resistance and later joined its militia. What is there already, or was answered with no, is not suggested again.

## 0.30.0 (2026-12-25)

- **A calmer page for each person.** It opens with a small photo beside the name, who they were in a few lines, and one row of buttons. Then come family, story, photos, life events, memories and research, in that order on a phone and for the keyboard too. *Add photos* is on the card with the photos, and cards are as wide as each other on phones and tablets.
- **Each life event once.** Jobs and homes are in the same list as the other events, with their sources. A birth or a death that a source dates otherwise is no longer there twice: the event says *A source says …*, which opens the finding. A finding stops saying that it differs from the tree when the tree has its date.
- **What waits for your answer about somebody is at the top of their page**, for whoever reviews the research, and opens there.
- **The research is a line for each finding**, over the whole width of the page; a press opens it where you are. A relative it names who is not in the tree has *Add to the tree* beside it.
- **Easier to add and change.** *Add* on the life events opens a form with one event. A father or mother who is not known has a button under *Family*. A form with something written in it asks before it closes, says *Saved.*, and leaves you where you were on the page.
- **The labels for how certain a finding is are the same everywhere** (*Sure match*, *Strong match*, *Unsure*), easier to read, and say what they mean when pressed.
- Fixed: a change of a date typed in words, such as *23 February 1842*, could not be undone. Messages about undoing are wholly in Danish on a Danish page, dates in a person's history are written out, and what an agent changed is called Claude's.

## 0.29.0 (2026-12-25)

- **World events**: a page under Places & time with what people in the family did in the great events of their time, or what these did to them: a soldier, somebody in the resistance, a refugee, an emigrant. Each role says whether a record or the family tells it, and stands on the person's page too. Who only lived then is in a folded list of its own.
- Contributors add a role on a person's page, under More. A role that may hurt somebody (a conviction, a camp, collaboration, violence), and any role of somebody who may be living, is for admins only until they decide to show it. Roles are not in the tree file the site hands out, nor in the public version of a site.
- Claude can go once through what the site already holds and suggest roles (`role_material`, `propose_roles`); they wait under Research → To review.
- What is written about a role is translated like the rest of the site; a hidden one is sent to nobody.
- Events of the history packs can have an `id`; those are the ones somebody can have a role in.

## 0.28.9 (2026-12-25)

- **A lead that names a site by its name waits for that site.** A site a researcher met on the way was only known by its full address, so a lead that wrote "WikiTree" was taken by a round while wikitree.com rested.

## 0.28.8 (2026-12-25)

- **The planner sees what the second reader of a record saw**, so a remark the finding leaves out, or a year that can be read another way, can become the next lead.

## 0.28.7 (2026-12-25)

- **An archive that has signed you out waits for you.** When a researcher finds that a site you are signed in to in Chrome asks for a sign-in, *To review* has one question about it, with what to do. Until you answer it, rounds take what needs other archives instead of starting tasks that cannot get anywhere.

## 0.28.6 (2026-12-25)

- **A round no longer starts a task whose archive is used up for the day because of a name.** When the research a lead came from had an archive's name in its own, the lead was taken to need that archive too.

## 0.28.5 (2026-12-25)

- **One second reading covers a whole household.** Findings about several people in one census entry, or another record of the same day on the same image, share a reader. It counts for everybody the reading names with a given name and a surname; anybody else gets a reading of their own.

## 0.28.4 (2026-12-25)

- **When two questions to the family ask the same, the easy one stays.** What somebody can answer from memory, or with what is at home, is no longer taken off the list for a question that asks them to write to an archive or to pay. The planner is shown which kind each question is.

## 0.28.3 (2026-12-24)

- **Jobs and homes that were lost are on their people's pages.** Researchers often wrote a name, or "father", where the id of somebody in the tree belongs, and those jobs and homes were shown nowhere. They now go to that person when only one in the closest family fits; when it is not certain who is meant, they are still left out. A researcher is told at once when a job or a home is nobody's.
- *Warnings from the last build* no longer lists what nobody can do anything about: jobs and homes of people who are not in the tree, and research on people who may be living, which is decided when a finding is recorded.

## 0.28.2 (2026-12-24)

- Findings that show the same entry share a second reading: a birth that names the parents is read once, not once for each finding from it. One that the reading does not back up still gets a reader of its own.

## 0.28.1 (2026-12-24)

- *Changes to the site* is in the menu under your initials and on *What's new*. Its link at the bottom of the page is not there on the wide pages, such as the tree, the map and *Admin*.

## 0.28.0 (2026-12-24)

- **Open a finding on somebody's page.** Its source is shown large: the scan, or a copy of the lines that were read, with the ones that match marked, or why there is no picture. Whoever may review sees what it would change in the tree and answers it there, with the same buttons as on *To review*; when nothing waits, they can say whether it is right. Everyone else can look.
- **A picture of the source on every finding, where there can be one.** Rounds keep it by themselves. For older findings *Research runs* says how many lack one and why, and *Fetch the missing pictures* gets them (`familykeeper research pictures --fetch`): without Claude, within each archive's limits, and with at most half of what each has left that day. A scan that is here already is used again.
- **Choose what goes first in the research plan**: areas or whole family lines, in your order, on the Plan tab of *Research runs*. Rounds take them before the rest.
- **Changes to the site**, a page linked at the bottom of every page, says in short and plain words what each version added, from this one on.
- **A person proposed twice is one item on *To review***. An exact date now takes the place of "about 1868" or just 1868. What still differs is shown together: the proposal that says the most, with the others inside it. Approving it takes the others off the list, unless they say something it does not. Two different claims (another occupation, dates that cannot both be right) stay two items.
- **A finding that rests only on a typed copy says so.** A transcribed census or an index can be misread, so such a finding is a strong match at most, also when it was recorded as certain.
- **The look at the original is planned by itself**, ahead of side searches, for corrections that wait on a typed copy. A lead that asks for it already is moved up instead. It leaves the plan when the corrections are turned down.
- Researchers no longer write which of two proposals to approve. Source packs can say which pages are typed copies (`transcription`), and where a viewer's page links to its scan (`scanPages`).

## 0.27.2 (2026-12-24)

- What is to be translated about someone with many findings is given out in several portions. Before, it came as one, too big for the sub-agent to receive.

## 0.27.1 (2026-12-24)

- An archive's search page without any results is no longer taken for made-up data when its search form stands in a table. That closed Geneteka for hours after one ordinary search. The Polish pack says how to get its results.

## 0.27.0 (2026-12-24)

- **The whole site in each of its languages**, not only the menus. Findings, life stories, notes, captions, albums and occupations are shown in the reader's language when there is a translation, and as they were written when there is none. A translated finding or story says so, and shows what was written. Search finds both.
- **A sub-agent translates after each round** (`familykeeper-translator`, on a smaller model): what is new, and what is there already a portion at a time. Nothing about people who may be living is sent. Run `familykeeper research agents` once after updating.
- **`site.languages`** says which languages those are. Not set: the site's own and the one the research is written in.
- **Your language is kept on your account**, so it follows you to another device. The weekly e-mail, the other e-mails and the calendar are in it too.
- In Danish now too: the world's history on the timeline, countries in place names, and what the server says when something cannot be done.

## 0.26.0 (2026-12-24)

- **What waits under *To review* can be translated** after the research's language is changed: ask Claude for it (`texts_to_translate`, `save_translations`). The page then shows the translation. What was written is kept beside it, so the rules that judge a finding and the next researcher still read the original.

## 0.25.1 (2026-12-24)

- The timeline's heading keeps its shape while you move through the years. What happened in a year stands on one line and is cut off when it's too long (point at it for all of it); before, a long one pushed the filters down to a row of their own.

## 0.25.0 (2026-12-24)

- **Divide the timeline yourself**: drag the line between the photos and the events (or move it with the arrow keys). The browser remembers it; a double click puts it back.
- The slider for the year on the timeline is there again.
- *To review* answers at once when another tab is chosen. Before, the old list stood there, out of place, until the photo dates had been fetched.
- Lists and cards are as wide as the heading above them.

## 0.24.1 (2026-12-24)

- The planner is told what form a correction to the tree has, can give several for one note, and may send again what only had the wrong form. Its corrections were set
  aside before.
- Claude is told on which page a change waits: corrections, possible doubles, questions and records on *Research → To review*, the rest on *Admin → Research runs*.

## 0.24.0 (2026-12-24)

- **Choose whose family you see.** The tree, the family book and the pedigree poster open on you, and a button at the top changes the person.
- **The direct line of anybody.** *Direct line only* on the timeline, the map and the image cloud shows your own line, and beside it you can choose somebody else: them, all
  of their ancestors and all of their descendants.
- **See every photo on the timeline.** In crowded years they are piled higher than their strip. A button says how many are above and moves up to them; dragging and
  Shift + scroll do too.
- **The family book looks like a book**: a cover with a portrait, a page with who is in it, and pages as they come out on paper.
- **The poster has room for long names**, on two lines, a colour for each grandparent's line, and the date in the site's language.

## 0.23.0 (2026-12-24)

- **Everything somebody can answer is on Research → To review, one kind on each tab**: corrections to the tree, *The same person?*, *Mistakes in the tree?*, questions, *Can
  you help?*, records to look at, and photo dates. The tabs say how many there are, and one choice at the top says whose family it is about.
- **Two people who may be one** are shown side by side, with what speaks for it and which details to keep. A yes makes them one, which can be undone; a no is not asked again.
- **Notes about the tree no longer pile up.** What researchers noted about errors and doubles stood on a tab nobody could answer. The planner now sorts them: a question of
  whether two are one, a correction to say yes to, a task for a researcher, or an explanation that stays on the person's page. What is settled goes away by itself.
- **Things only the owner can do become questions they can answer**, with steps, or go back to the researchers.
- **What may be wrong in the tree itself**, such as a death before a birth, moved from To do to To review, and is said in the site's language. To do is the button at the top.
- **The findings page is calmer**, and its research lines are divided by family line, with what each found. That list was a tab under Admin before.
- **AI dating is started on Admin → Overview**, which also says so when there is nothing left to look at. Its own page is gone.
- **A researcher can cut several parts out of one scan** without asking the archive for the scan again each time.

## 0.22.1 (2026-12-24)

- **The dot for news stands beside What's new** in the Research menu, not on a line of its own, and shows on its tab too.

## 0.22.0 (2026-12-24)

- **Reviewing stands apart from running the research.** The new page **Research → To review** has the corrections to the tree, the questions for the family, the records to
  look at, and the photo dates. Admin keeps what runs things: the research, its plan, limits and sources, and starting the AI on photos.
- **Let a contributor review.** Admin → Users has a third thing to give one: they get To review and nothing under Admin. What costs money or is the owner's to decide is not
  shown to them.
- **Only one family.** A reviewer can be kept to one person's family: their ancestors, everyone who descends from those, and their partners. The server sends them nothing
  else and takes no answer to anything else. Everybody else can use the same choice as a filter, on To review and on the findings.
- **What's new is in the Research menu**, with its dot.
- On a small screen the photo dates scroll with the page, and the timeline fills it.
- `familykeeper leak-check` also looks for the full dates of your family's events, however they are written. A date that is in a public text by chance goes in `allow.txt`.
- The photo-dating prompt has other examples of a specific clue; examples in comments and tests are made up.

## 0.21.3 (2026-12-24)

- **Researchers know their way around one more Danish archive**, Københavns Stadsarkiv: how to find a street's police census lists, and how to get the scans themselves,
  so they are kept and can be read a second time. Before, they were read in the browser and nothing was kept.

## 0.21.2 (2026-12-24)

- **A planner in a session from before an update can say which questions ask the same too.** Its tools do not show the new list, so it gives them as leads to merge.

## 0.21.1 (2026-12-24)

- **The coloured mark for how certain it is is back** on each correction in the list to tick: sure, strong or unsure.
- **You are not asked the same thing twice.** Researchers who work at the same time can ask you the same in different words. The planner now says which questions ask the same:
  one stays, shows what else its answer counts for, and the research behind both reads the answer. The other can be put back on the list.

## 0.21.0 (2026-12-24)

- **Approve many corrections to the tree at once.** Admin → Research runs → Needs you now shows each correction with what changes, what the record says, how certain it is
  and a small picture, without opening it. Tick the ones that are right and approve them together, with one button that stays in sight. Sure matches come first, and all those
  with nothing against them can be ticked in one go.
- **What needs a choice or a closer look stands apart**, to answer one at a time: whose child somebody is, somebody the tree may have already, a doubt, or a life story to read.
- Each correction is looked at again right before it is made. When it would no longer do what the page showed, it stays on the list. Each one can be undone in the change log.

## 0.20.16 (2026-12-24)

- **The planner sees which archive each lead needs**, also when only the lead's title or reason names it. Before, it spent time saying it again for up to 40 leads after a round.

## 0.20.15 (2026-12-24)

- **A word in a site's script no longer closes the site.** A settings file that named a CAPTCHA was taken for a refusal, and the whole site was left alone for six hours. When a
  page does refuse, the message now gives its words.

## 0.20.14 (2026-12-24)

- **A wife's record is no longer taken for her husband's.** When the plan had "Parents of Bo, who married Anna", a new suggestion "Parents of Anna, who married Bo" was refused as
  the same question. Now the planner is told which one it is like, and can say that it asks something else;
  the check that clears repeats from your list leaves it there.

## 0.20.13 (2026-12-24)

- **An archive that keeps refusing gets longer breaks.** Before, it was asked again after six hours, however often it had refused. Now each new refusal soon after a break
  doubles the next one, up to three days, and you get one item about it instead of one each time.
- **A researcher waits for the go-ahead before opening a page in the browser.** Some asked and opened the page in one step, so a page past an archive's daily limit opened
  before the "no" had arrived.
- **You can see why an answer was taken for made-up data.** The log keeps the first words of what the archive showed.

## 0.20.12 (2026-12-24)

- **The planner isn't asked after every round where the same questions can be looked up.** It can now name a site that isn't among the archives, by its address. Before, that
  was set aside, and the question came back after the next round.

## 0.20.11 (2026-12-24)

- **A record of an ancestor who isn't in the tree yet no longer puts a doubt on your list.** Such a finding is kept on somebody who is in the tree, and the check looked
  for that person's name on the page. Now it also looks for the person whose record it is, and a researcher who forgets to say whose it is hears it at once.

## 0.20.10 (2026-12-24)

- **You aren't asked the same thing twice in other words.** The planner now sees the questions that already wait for you, also those a researcher asked in the same round.

## 0.20.9 (2026-12-24)

- **A question isn't researched twice while it waits for a closed archive.** When a lead was worked on in the last day and one of its archives is still closed, it now
  waits for that archive, also with priority 1. Before, the next round took it again and found the same.
- **A photo or article about a place or a time no longer puts a doubt on your list because it names nobody.** Those that wait only for that are taken off after the next round.

## 0.20.8 (2026-12-24)

- **A portrait no longer puts a doubt on your list.** A finding's image is read a second time by somebody who doesn't know what it should say. When the image was a
  photo with nothing to read, that counted as "did not find the entry", and the finding waited for you as doubtful. Now it says nothing either way.

## 0.20.7 (2026-12-23)

- **A PDF that wasn't searched no longer looks like a search without result.** The researchers' page tool can't read a PDF or an image, but asked to find a
  word in one it answered that no line has it. It now says that nothing was searched, and how to read the file instead.
- **A question for the family is no longer lost over a missing detail.** When the planner's question had no steps, it was set aside as "research, not for the
  owner". The planner now hears what was missing and can send it again.

## 0.20.6 (2026-12-23)

- **The planner's archives arrive from sessions that are still open after an update.** Such a session doesn't know the field for them and sends
  the list as text, which was ignored without a word, so rounds went on without knowing where some leads look. Lists that come as text are now read, in
  every research tool, and the planner has a second way to give the archives.

## 0.20.5 (2026-12-23)

- **The same person is not asked about twice.** When a later round proposed somebody again with more about them, such as a birth date, both waited for
  the owner. The older one now leaves the list by itself; Admin → Research runs shows what was taken off, and it can be put back.

## 0.20.4 (2026-12-23)

- **Children found by research can go in the same family.** When research proposed several children of one person, each "in a family of their own",
  approving them made a family for every child. The page now asks for each one: with the children who have no other parent in the tree, with a
  partner who is, or in a family of their own.
- **A priority you set stays.** The planner puts the leads in order after each round, and could move one the owner had asked for first. It now leaves
  those alone.

## 0.20.3 (2026-12-23)

- **A blocked archive no longer ends the task.** When an archive refused a request or answered with made-up data, every task that had used it was
  stopped, and what they had read elsewhere but not written down yet could not be recorded. The archive is still left alone at once, but the tasks
  record what they have and go on with their other sources.
- **The planner no longer makes a lead wait because an archive's requests are used up**, as rounds see to that themselves.

## 0.20.2 (2026-12-23)

- **Someone who had a child in 1906 is no longer taken for a living person.** Without a birth year or a death of their own, people an import had marked
  as possibly living were closed to research, however old their children were. Their marriage and their descendants' dates now count too.
- **The planner says which archive a lead needs.** Older leads often named none, so a round guessed from the research they follow from, and
  could take one whose archive had no requests left. The planner now gets a list of those leads after each round, and fills in where they look.

## 0.20.1 (2026-12-23)

- **A photo says where it comes from, and why it is here.** Its page, and the page for dating it, name the source with a link to the original page,
  the album and the photo's place in it, who shared it, and the people it is here for. A photo with nobody named says that it came along with
  its album, and shows the photos beside it that do have a name or a caption, and who is named most often in the album.

## 0.20.0 (2026-12-23)

- **Questions you can answer.** The research may only ask what the family knows, has at home or must decide, or what has to be paid for. It
  says which, and gives the steps in plain words. It can't ask you to open a website or read a record any more. An answer can have photos,
  which later rounds look at. An older question that points to a website now starts with **Let a researcher do it**, which makes it a lead. Run `familykeeper research agents`
  again: the agents have a new tool.
- **Rounds spread their leads over the archives.** A round took leads by priority alone, and waited for an archive only when a lead's title
  named it. So round after round could go to one archive until its day was used up. A lead now knows its archive from its reason too, or from
  the research it follows from. It waits when fewer requests are left than a task needs, and leads for other archives go first when half of an
  archive's day is used, unless the lead has priority 1. Admin → Research runs shows what each archive has left, and when more leads can run.
- **A scan is fetched later when a day's requests are used up.** Researchers could only note a scan for later while its archive rested between
  rounds. When a daily limit was used up, the finding stayed without a scan, and nobody could check it. It is now noted then too, and the check
  after each round also fetches the scans that earlier rounds left, puts them on their findings and has them read a second time. Before,
  that took a new check of the same round.
- **`familykeeper leak-check <folder>`** looks for your family's names, places, ids, phone numbers and e-mail addresses in a folder you
  are about to publish, such as a clone of familykeeper you send changes from. With `--install-hooks` it checks that clone before
  each commit and push.
- **A page on [a repository for your own setup](docs/own-setup.md)**: settings, adapters and notes under version control, beside familykeeper.
- **`familykeeper research brief` has instructions for the agent on every site.** The workspace had an almost empty `BRIEF.md` unless you had
  written one. It now has the rules, the archives with their limits, and the format of the results.
- **An unknown command is an error.** It printed the list of commands and counted as a success.

## 0.19.1 (2026-12-23)

- **A research task's instructions always reach the researcher whole.** Claude Code sets aside an answer over 50,000 characters, so a long brief was
  cut off after its first page, before the rules. It now comes in parts, and says so at the top. The same goes for the report of an earlier research
  group, which stopped at 30,000 characters without a word. Run `familykeeper research agents` again to give the agents the new text.

## 0.19.0 (2026-12-23)

- **Research runs starts with when research can go on, and what is done so far.** It says whether a round can start now or when, how many requests
  are free, when the used ones come back hour by hour, and which archives rest until when. Beside it stand the findings, record images, finished
  leads and requests since the start, with the findings through time. The same numbers are in a table under each chart.

## 0.18.0 (2026-12-23)

- **A relative's death is no longer shown as the person's own.** A research finding on someone's page can be about the death or
  birth of their grandparent. It was listed among their own life events, and put them on the map and the timeline at that
  place. It now stays with the findings.
- **The search box finds places and occupations while you type**, as the search page did already, instead of "No matches".
- **The timeline opens where the family has the most to show**, not at the earliest date, where there is often nothing else.
- **"This is me" is only offered on people who can be you**: not on someone who has died or was born over 110 years ago.
- **A person's page starts with the person.** For someone nobody has written about it opens with a few sentences made from the tree: born, parents,
  marriages, children, work and death. Then come the photos. The research findings are folded behind one line with their number, and so are the notes about the
  records, which used to stand at the top. A page with much on it has links to its parts.
- **Fewer buttons on a person's page.** Adding a relative, changing files, printing, the family book and the poster are under **More**.
- **Everything that waits for you is in one place.** **To do** starts with what stands still until you answer: someone who says who they are in the
  tree, questions from the research, a name someone gave a face, decisions an agent made. Then comes what can be done when there is time: duplicates, places, photo
  dates, faces, and the checks on the tree. The number waiting is beside **To do** at the top of every page. The Admin overview shows the same lists, so it no
  longer leaves out the research.
- **Pages with the same name have their own.** Research is now **Findings** for the family and **Research runs** under Admin; Places under Admin is **Places on
  the map**. To do moved from Research to Family, as it is about the tree.
- **What's new tells the family's news.** It has what the research found about someone, and each day starts with memories, files and findings. Records joined
  and details put right by an agent are one line a day, without names such as "Command line". A dot beside **What's new** says there is something since your
  last visit. The weekly e-mail tells the same.
- **The start page changes from day to day.** It shows the newest memories, photos and findings, and someone to meet: another ancestor each day, with their
  picture and a few lines about them.
- **Every photo has its own page and address**, with who is in it, its albums and the comments, and a button that sends or copies the link. What's new
  links to the photo a comment is about.
- **Photos nobody can name.** Contributors add photos on the Photos page, also when nobody knows who is in them; they wait under *Nobody named*.
- **Albums made on the site.** Give an album a name and a text, choose photos for it, or add new ones straight to it. Any photo can be in an album.
- **Photos on a phone:** the search field stays, the other choices are behind **Filters**.
- **Answers.** Memories and comments can be answered. You are told when someone answers you, or comments on a photo you added or wrote about.
- **Ask someone in the family** about a photo or a person: they see the question when they visit, and you are told when they answer.
- **Something wrong?** Everyone can say what should be different about a person or a photo. It waits on To do, and they get an answer.
- **For you**, on the start page and What's new, has all of that; by e-mail too for those who turn it on under Your account.
- **Search finds what is written, too:** photo captions, stories about people, memories and comments, and what the research found, each with the
  piece of text around the words.
- **Life stories:** ask Claude for one (`story_material`, `propose_story`). It writes from the tree, the findings and the family's memories
  alone, with a small number after a sentence that leads to its source. You read it under Admin → Research runs, change it if you like, and
  approve it. Anyone who may edit can also write one by hand. Not about living people, unless someone in the family writes it.
- **Research lines are called by who they are about**, not by the name of their file.
- **Your changes**, under your initials: what you did on the site, with **Undo**. Viewers can undo what they did to their own memories and
  comments; before, only contributors could undo anything.
- **Nobody else changes your words.** Only who wrote a memory or comment can change it. An admin can still remove it.
- **The site has an owner**: the first admin. No other admin can turn off that account, take its role or change how it signs in. **Make
  owner** hands the site to another admin.
- **The backup downloaded on Admin → Data has no sign-in secrets**, as whoever had it could get in as anybody. The owner can still download one with
  them. The scheduled backups are as before.
- **Sign everyone out** (Admin → Users, the owner) makes a new key for the sign-ins, so a lost phone or an old copy of the database is worth
  nothing. When someone who downloaded a backup with the secrets is turned off, the site says to do this.
- **Resetting a sign-in and turning an account off also end the calendar link.** It went on showing the family's birthdays.
- **A photo or file that was removed is only served to admins.** Whoever knew its address could still open it.
- On a site whose tree is not in the database, contributors no longer see buttons for changes that are then refused.
- **Viewers can send photos.** They wait on **To do** until a contributor puts them on the site, corrected if need be, or leaves them out;
  the sender is told. Before, a viewer had no way to give the family a photo.
- **Contributors can correct what any photo shows, its date and who is in it**, not only on photos they added themselves. Each correction is in the log
  and can be undone. Removing a photo is still for whoever added it, or an admin.
- **A contributor can be given more than the others**, without making them an admin: *looks after the tree* (duplicates, places on the map and photo
  dates) or *runs the research*. It is a switch per person on **Admin → Users**.
- **Contributors can download the tree as GEDCOM**, on **Your account**.
- **A public build no longer shows a photo that someone living was marked in on the site.** It went by the names the tree had with a photo, and not by those
  given on *Who is this?* or by drawing a box, so such a photo could be published. If you publish a site made with `build --public`, build it
  again.
- **What you say about a face is remembered.** A name turned down is not suggested for that face again, by the site or by the AI. What a relative
  answered on *Who is this?* and boxes drawn by hand stay when the AI looks at the photo again; before, they could be thrown away. When two
  relatives say different names, both are shown.
- ***Who is this?* goes through one photo at a time**: the whole photo with its faces numbered, and for each face the three likeliest names to
  tap, *Not them*, *I don't know* and *Ask someone*. The surest come first, and what you don't know comes last. Every answer has an *Undo*.
- **Likely names come from the tree, with the reason**: who the photo came with a name for and is not on a face yet, close family of who is in it, who is
  often in photos with them or in the same album, a name in the caption, and whether the age and the date fit. It does not compare faces.
- **The AI no longer goes by how much faces look alike**, is not told its own earlier guesses as facts, and is told what the family said about
  a face.
- `familykeeper faces` says how often the right name is offered, on the faces that have one. It shows numbers only.
- **See which pages the family uses**, if you want to: `site.countPages` counts page views with tallykeeper, which you host yourself. It is off by
  default. Only the kind of page is counted, such as a person or the photos, never which one or by whom, and *Your account* tells everyone while it is on.

## 0.17.0 (2026-12-23)

No database change.

- **What waits for you says how certain it is.** Every tree fix and finding to check has one verdict, on the list and when you open it: sure
  match, strong match, unsure, or in doubt when a check found something that does not fit. **How certain is this?** then lists what
  speaks for and against it, such as whether a second reader read the same. Before, it was a word at the end of a line, and a second reading that
  agreed was not shown on a tree fix.
- **Inviting someone says what to do next.** The link opens in a window in front of you, no longer at the top of the page, with three steps:
  copy it, send it yourself (the site sends nothing), and they choose a password. On a phone, **Share** sends it from an app you have. Closing
  before the link is copied asks first. On a phone, the list of users no longer makes the page wider than the screen.

## 0.16.0 (2026-12-23)

No database change.

- **The research limits can be changed on Admin → Research**, under **Change the limits**: requests a day for all sources together, requests
  per round and leads per round. Before, they were only in the list on Admin → Data.
- **An app connected for research has to be allowed again after a year**, however much it is used. Before, access in use had no end.
- **keeperkit 0.11.0**: an app that asks only for access this site doesn't have is refused (`invalid_scope`) instead of being shown to an
  admin, and one request to `/mcp` holds at most 100 messages, of which 4 run at a time. Signing in works as before.

## 0.15.0 (2026-12-23)

No database change. The researchers' instructions change, but not their tools: installed agents keep working.

- **Parents and children found in the records can be added.** A researcher can propose one with a finding, and approving it on Admin →
  Research adds them; for a child it asks who the other parent is, and it says when the tree has someone like them already. On
  **Research → New people**, **Add to the tree** opens the form filled in from the record. Either way the finding then says they are in the tree.
- **Claude can put a change on your list when you ask** (`propose_change`): a correction, a partner, a parent or a child. The tree changes
  only when you approve it.
- **Research keeps more of what was read.** With a part of a scan the whole page is kept, so a second reader can see the year and the
  parish in its headings. A page's text is compared with the finding when it is read, so a page that is gone later still counts.
- A relative's birth or death date shows on the New people tab when the finding gives it in two parts, instead of "[object Object]".
- **The check after a round no longer blocks an archive** for an answer that does not show what was searched, and a results page without results
  no longer counts as made-up data. A page that was read only in a browser is listed as such, instead of as not backed up.

## 0.14.0 (2026-12-23)

No database change.

- **Research can be started on a new site.** Every lead belongs to an area of the research plan, and nothing could make the first one.
  Now Claude can, when you ask (`save_area`), and so can `familykeeper research area "<title>"`. How to begin is in
  [docs/research.md](docs/research.md#the-first-round).
- **The documentation is in parts.** The README is an introduction; new pages are about [using the site](docs/using.md), [the
  data](docs/data.md), [dating photos](docs/photo-dating.md) and [research](docs/research.md). They say what was wrong or missing before:
  a new site takes one GEDCOM and no enrichment files or external trees, `import photos` takes only pictures, and what is sent to Claude.
- `familykeeper` alone also lists `research pages`, `research schedule`, `research approve --certain`, `research confirm --all` and
  `research usage --report`. When films or documents are missing after an import, it names the command that takes them.
- **Admin → Data explains the research settings**, and fits a phone: each setting is stacked, with room for its value.
- `node scripts/serve.mjs` only serves a built site now (`familykeeper build`). The site itself is `familykeeper serve`.
- A clean-up of unused and repeated code.

## 0.13.1 (2026-12-23)

The database changes (schema 14), once and by itself at the first start: a backup from before it is needed to go back to 0.13.0.

- **AI photo dating no longer brings the server down.** Each analysis was kept with the whole picture in it, and every
  page load read them all, until the server ran out of memory and restarted (a 502 behind a proxy). Only the size of
  the picture is kept now, and pictures stored before are taken out. The dates and suggested names stay.
- When the server does not answer during an analysis of many photos, Admin → Photo dating says so and can be started
  again, instead of showing "Analysing…" for good.

## 0.13.0 (2026-12-23)

No database change. The research agents have new tools: run `familykeeper research agents` again, and start a new session.

- **The research plan keeps itself in order.** The planner gives leads a priority, merges leads that ask the same, and moves
  what only you can decide out of the rounds' way. Every `research.tidyEveryRounds` (5) rounds, or when you ask Claude to, it
  goes through the whole plan. In autonomous mode the changes apply at once; otherwise they wait for you.
- **A book is read once.** Researchers note which pages they read and the family names on them (`record_pages`), and later
  tasks see it, whoever they are about (`find_pages`, `research pages <words>`, and **Pages read** under Findings).
- **Several answers at once.** One button under **Needs you** makes every waiting correction the rules are certain of
  (`research approve --certain`), each judged again right before; one confirms all that Claude decided
  (`research confirm --all`).
- **Rounds on a schedule.** Admin → Research has the text for a scheduled task that runs one round by itself
  (`research schedule`). It starts none while research is paused, in manual mode, or when a limit is reached.
- **An archive that needs a test query** suggests searches with a known answer, from what was found there before. A test
  that fails is tried again a day later, not at every round.
- Up to 24 second readings a round, was 12 (`research.readingsPerRound`). A record noted without its image says so to the
  researcher, as nobody can read it a second time.
- What the agents used in a round on a site online can be recorded (`research usage --report`, `record_usage`).
- `serve --port 0` (and `demo --port 0`) takes any free port, and the start line and the setup link say which. The tests use it,
  so two of them can no longer be given the same port.

## 0.12.0 (2026-12-22)

No database change.

- **What waits for you gets shorter by itself.** After each round, and with a button under **Needs you** or `familykeeper
  research crosscheck` (`--dry-run` to look first), plain rules take off the list what the tree, the plan or a second
  reading has answered: a plan change the plan has already, a suggested lead like another, a tree fix the tree already
  has, and a check of a finding that is gone or that a second reading backs up.
- In autonomous mode, suggested leads and plan changes left from before it was turned on go into the plan too.
- Each one is listed with its reason under **Answered without you**, is in the change log, and can be put back
  (`research crosscheck --undo <id>`). The tree is never changed this way: tree fixes are still yours to decide.
- A check of a finding used to wait for you even when the second reading agreed. Now it does so only when the reading
  agreed on nothing but the name, which the reader had been told.
- **An opinion on each tree fix.** Plain rules say, field by field, whether a fix is certain, and what is missing when it is
  not: two separate records, a second reading of the picture, nothing that says otherwise, a person recorded as dead,
  and an empty field or the same date made more precise. It shows on the item under **Needs you** and decides nothing.
  `familykeeper research opinions` shows how often the opinions agreed with what you decided or confirmed (`--past`: also
  for fixes decided earlier).
- Second readings go first to the findings behind tree fixes that wait for you, also from earlier rounds. They count for
  what a finding would correct, too: a baptism entry that gives the birth date backs a birth date.
- **The tree goes as far as the family does.** *Generations up* and *down* offer as many as the tree has, instead of
  at most 8 and 6, and you can zoom out far enough to see them.
- **All ancestors, in every generation, on the full tree.** Point at someone and all their ancestors light up with the lines
  between them, not only the closest family; they stay lit while you drag the tree along. *Highlight direct line* now
  marks the lines too, and shows when the whole tree is on the screen.
- **Several photos at once on Photo dating.** Tick photos (Shift-click for a range, or *Select all*) and approve or reject their
  dates in one go, with an undo. Rejecting an estimate is new, also on a photo's own page: it is not used any more,
  until new evidence gives another one.
- **Place lookup and photo dating work on a Claude plan.** They only knew the paid Claude API. Now they also use Claude
  Code on the server, signed in with `claude auth login` or `CLAUDE_CODE_OAUTH_TOKEN`. The container image has it, and
  `ai.backend` chooses when both are set up. In the image `HOME` is now `/tmp`.

## 0.11.0 (2026-12-22)

No database change. Sites that exist keep working as they are: nothing below appears on them unless it says so.

- **Setting up a new site is nine steps, in one guide: [docs/setup.md](docs/setup.md).** With Docker it takes one file,
  `compose.yaml`, which now downloads the ready image. (In a copy of the repository `docker compose build` still builds
  it.) What differs per machine goes in a `.env` file: `DOMAIN`, `COMPOSE_PROFILES=https`, `BACKUP_DIR`, `LISTEN` and
  `SITE_PORT`.
- **No `init` needed.** The first `familykeeper serve` (or `npm start`) makes the database and shows a link. Whoever opens it
  first becomes the owner and chooses a name, a password and the site's name. There is no default password, and without
  the link the site shows nothing. `familykeeper init` still works as before.
- **Inviting someone is sending a link.** Admin → Users makes one that opens on *choose your password*. The setup code in
  it can still be typed. On every site.
- **A new site's start page lists what is left to set up**, for admins: photos, address, backups, family.
- **Photos find their people whenever they come.** `familykeeper import photos` after the GEDCOM left them on nobody; now
  they go on the people the GEDCOM names them for, by path or by file name, also from paths like
  `C:\Users\…\anna.jpg`. It says which are missing. A big folder is no longer read into memory at once.
- Admin → Data offers the GEDCOM import on a new, empty site. It was hidden there, though the start page pointed to it.
- `familykeeper import gedcom --dry-run` works on a new site.
- Admins can change people's names on Admin → Users.
- **Failures say what to do**, without a stack trace: an old Node, packages not installed, a port in use, a folder that can't be
  written in, a file that isn't there. `backup.dir` is checked when you set it.
- In the container `familykeeper` is a command: `docker compose exec familykeeper familykeeper status`.

## 0.10.3 (2026-12-22)

No database change.

- **Large trees are quicker to use, above all on a phone.** Measured with a made-up family of 5,000 people and 4,000
  photos: the full tree opens four times faster and photo dating almost three, and both move far more smoothly; the
  timeline opens at a crowded year in 3 seconds, not 43; and the image cloud takes a third of the time. The pages
  look the same. The full tree, the cloud and the timeline now lay out and draw only what is near the screen, so the
  Tab key goes through them area by area.
- On the timeline, photos stacked so high in a crowded year that they were above the strip, out of sight, are no
  longer fetched. The photo viewer still goes through all of them.
- **The server sends long answers compressed**: the photo dating list is 106 KB instead of 1.8 MB for 4,000 photos.
  On the first visit after an import, reading the camera data of 4,000 photos held up everyone else for five seconds;
  now for about one.
- The footer no longer shows under the spinner and then jumps down while a page loads.

## 0.10.2 (2026-12-22)

No database change.

- **Round pictures show more around the face**: the head and shoulders, instead of a face that filled half the circle.

## 0.10.1 (2026-12-22)

No database change.

- **A second reading looks for the right entry.** A finding can rest on somebody else's entry, as when a child's
  baptism names the grandfather. The reader was asked for the person the finding is about, did not find them, and a
  good finding looked doubtful. A researcher can now say whose entry the image shows (`entry` in `record_finding`),
  and the reader is asked for that one. If it is not said, the reader may take an entry that only names the person.
- A relative given as a first name and a surname counts as named. Before, only a whole name did, and the reader was
  asked for the wrong person.
- Readings done earlier keep their result.

## 0.10.0 (2026-12-22)

No database change.

- **A person's round picture is their face.** The tree, the search, their page, the home page, the family book and the
  image cloud showed the middle of a person's first photo, so everyone in a group photo had the same picture. Where
  someone marked the face and it is confirmed, they now show that face. A photo of only that person stays their
  picture; among photos with others in them, the one with their biggest face is used. Without a marked face nothing
  changes. **Enlarge photo** still opens the whole photo.
- The server cuts the faces out and keeps them in the cache folder with the thumbnails; a built site has them as files.

## 0.9.1 (2026-12-22)

No database change.

- **The front page counts every generation.** It counted only the ancestors of the person the tree starts from, so
  their children and grandchildren were left out: the demo family said 6 and has 7. It is now the longest line from
  parent to child anywhere in the tree, so the number can go up on your site too.
- The website and the README link to the [live demo](https://familykeeper.thomassidor.com/demo/).

## 0.9.0 (2026-12-22)

No database change.

- **Researchers can put right what they recorded.** Until its task ends, a researcher can correct a finding, a note or
  a search (it records it again with `replaces`, through the same checks, and it keeps its id) or take it back with
  `withdraw_record`. What is withdrawn is no result: it proposes nothing and nobody checks it. The research group's
  report says what was withdrawn and why. Before, a mistake stayed, next to a note asking to disregard it.
- **Letters like ø no longer end up as `\u00f8`** in findings. A model sometimes escapes a letter twice when it calls a
  tool; the tools now store the letter. Findings stored earlier are not changed.
- The research sub-agents have a new tool: run `familykeeper research agents` after updating, then start a new Claude
  Code session.

## 0.8.0 (2026-12-22)

No database change.

- **A public demo**: `familykeeper demo` shows the made-up demo family to anyone, with a button to look around as a
  guest instead of a sign-in. A guest sees the whole site and can change nothing; there is no admin and no account to
  sign in to. It makes a new database each time it starts and keeps nothing. See `docs/deploying.md`.
- **The site can be under a path** of a domain, such as `https://example.org/family/`: `--base /family` or
  `BASE_PATH`. Research from claude.ai needs the site at the root of its own domain, and says so.
- **A new demo family**: 79 people over seven generations, with their stories, 48 drawn photos from 1872 to 2023, a
  short film, records, three research groups, memories, and faces that nobody has named yet. The impossible dates in
  the old one are gone. A database you already have is not changed.

## 0.7.0 (2026-12-22)

No database change.

- **What waits for you under Admin → Research is easier to decide.** Each item is now a plain question in a short
  list. Open it for who it is about, the picture and words of the record, the tree's value next to the record's,
  and large buttons that each say what happens. The page writes the questions itself, in English or Danish, so
  items already waiting read better too; the researcher's own notes are kept behind a tap.
- **Your answers have an effect.** A finding you call wrong is marked as wrong on the person's page (the tree stays
  as it is). A website you say no to is not opened again; one you allow is no longer new. What you write to a
  question goes into the briefs of later rounds and to the planner, and the same question is not asked again.
- **Leads that need you have buttons**: "Done, carry on", with room for what you found, and "Drop it".
- **What Claude decided can be taken back**: "No, let me decide" puts the item back in the list. A change made in
  the tree is undone in the change log, as before.
- Researchers and the planner are told to write to you in plain sentences, with names instead of ids and codes.
- **Guessing at one account is slowed, wherever the guesses come from** (keeperkit 0.10.0).
  - An account takes 20 wrong passwords, then one more every 30 seconds. It is never locked, and a browser that has
    signed in to it before is not held up by others' guesses. For that, signing in sets a second cookie,
    `ft_known`, which lasts a year and signs nobody in.
  - After a wrong try an address waits a second, then two, four and so on, and the sign-in page says how long. Ten
    wrong tries in 15 minutes still make it wait for those to be over. A right sign-in forgets only the wrong tries
    at that same account.
- **Passwords are stored with three times the work** (scrypt with p=3). Everyone's password keeps working and is stored
  again the next time they sign in; nobody is signed out. A sign-in takes about half a second on a small home
  server, and no more memory than before.

## 0.6.4 (2026-12-22)

No database change.

- **The research tools can be kept off a copy of the database.** With `"liveSite"` in `familykeeper.json`,
  `familykeeper mcp` refuses to run on the database that file names and says where to connect instead. An app
  still set up for the local server could otherwise do its research on an outdated copy without anyone noticing.
- **Records read in your browser can be checked by a second reading.** A scan the researcher saw there was not
  kept when its archive was on the pause after a round, so nothing could check the finding. `fetch_image` now
  notes such a scan and `verify_round` fetches it after the round, within the archive's limits, for the second
  reading. Researchers are told to look for a scan's own address. The result names every finding that nothing
  has checked, and counts pages behind your sign-in apart from pages that could not be reached.
- **The second reader can look at a part of the image up close** (`get_reading` with `crop`).

## 0.6.3 (2026-12-22)

No database change.

- **Findings read on scans are no longer flagged for it.** The check of a round's findings compares text, and
  took an archive's image viewer, or an image sent without saying it is one, for a page that lacked the
  finding's words. It now tells scans apart, counts them on their own and leaves them to the second reading;
  one that keeps no image for a second reading is named. Checking a round again takes the old flags off your
  list, except where the second reading differs.

## 0.6.2 (2026-12-22)

No database change.

- **Checking a round's findings no longer times out.** `verify_round` opens every cited page again within each
  archive's limits, which can take many minutes, and the answer was lost when the connection gave up first.
  The check now runs on in the server: each call answers within half a minute, with how far it is or the
  result, and calling again never starts it over (`again` checks a round once more).

## 0.6.1 (2026-12-22)

No database change: a 0.6.0 database opens as it is, and 0.6.0 can open it again.

- **keeperkit 0.9.0**, with fixes from a review of it:
  - Someone signing in with the old password at the moment it is changed no longer gets in, and a new setup
    code ends a session that began with the one before. Someone halfway through choosing a password when the
    site is updated uses their code again.
  - Connecting an app: a flood of sign-ins or registrations keeps nobody out, and a connected app keeps
    working while claude.ai can't be reached for its metadata.
- **What research costs is counted closer:** Claude Haiku's higher price for long prompts, and a model that
  declined before another one answered, when that is billed.

## 0.6.0 (2026-12-22)

No database change: a 0.5.0 database opens as it is, and 0.5.0 can open it again.

- **Research leads from Claude.** Two new research tools, over `familykeeper mcp` and at `<site.url>/mcp`:
  `list_leads` reads the plan (its areas, their leads, one lead in full), and `save_lead` writes a new lead
  or changes one, when the owner asks for it.
  - A lead must have an area of the plan and people of the tree. One like a lead that is there already, about
    a dropped topic, or only about people who may be living is refused, with the reason.
  - It applies at once and is in the change log with who made it. What researchers and the planner suggest
    still waits for the owner, and their agents do not have these tools.

## 0.5.0 (2026-12-21)

No database change: a 0.4.0 database opens as it is, and 0.4.0 can open it again. Research from Claude
keeps its connected apps in tables of its own (`oauth_clients`, `oauth_grants`, `oauth_tokens`, made when
it is first used), which 0.4.0 leaves alone.

- **Research from anywhere.** With `research.remote` on (and `site.url` with https), the research tools are
  at `<site.url>/mcp`, for claude.ai, the Claude apps and Claude Code on any machine. They sign in with
  OAuth (keeperkit 0.8.0, `keeperkit/oauth` and `keeperkit/mcp`).
  - An admin allows each app on **Admin → Connect**, which says which app it is and where it goes back to.
    **Admin → Users** lists the connected apps, and Disconnect ends one.
  - An app works in the name of the admin who allowed it. It stops working when they are no longer an
    admin, are turned off, or get a new password or a reset sign-in.
  - Changes are logged as `agent:claude-code`, or `agent:claude-ai` for claude.ai.
  - Claude Code runs a round as before, one sub-agent per task. claude.ai has no sub-agents, so a round
    there is one task, done in the conversation, without a browser. Its second readings and its plan are
    prompts for new conversations.
  - `familykeeper mcp` (stdio) now runs on `keeperkit/mcp` too.

- **Password checks take turns** (keeperkit 0.6.0): 2 at a time, 16 waiting, 2 from one address, so many guesses
  sent at once can't use up the server's memory. Beyond that a sign-in gets "Too many sign-ins at once. Try again in
  a moment." (503) at once.

- **Calls to Claude go through keeperkit** (`keeperkit/llm`, now 0.5.2), like sign-in already did. Places,
  photo dating, the planner and the API research runner use its requests, prices and tool loop instead of
  Familykeeper's own copies. What they ask and how they are budgeted is unchanged.
  - Places, photo dating and the planner get their answers as structured output (a JSON schema) rather
    than a forced tool. An answer that does not fit is asked again once.
  - A researcher reply cut off by max_tokens now ends the task with that error, and `last_tool_at` is
    stamped on every tool call.

- **The planner reads a long plan.** `plan_round` gave the planner the whole plan, every lead with its
  place and people. With about 200 leads that was more than Claude Code passes to an agent, so the
  planner saw nothing and proposed nothing.
  - The areas the round worked in still come in full. Elsewhere a lead gives only its id, title and
    state, enough to see what exists.
  - A material that is still long comes in parts of at most 40,000 characters (`plan_round` takes
    `part`). The first part says how many there are, and the planner reads them all before it answers.
  - Run `familykeeper research agents` after updating: the planner's instructions changed.
- **Second readings look for the right entry, and fewer readings go to the owner by mistake.**
  - A finding about a relative (a son's baptism filed on his father, say) is now read as that relative's
    entry. Before, the reader looked for the father on the son's record and found nothing.
  - The reader gives every date in the entry, not just one: a birth with a baptism, a burial with a
    death. A reading agrees when one of them is the finding's date, or a relative's birth or death the
    finding gives.
  - The reader gives where the event took place and where they lived apart (`residence`), and either one
    can match the finding's place.
- **What the planner learns about a lead is kept.** When the planner proposed the state a lead already
  had, with a new reason (what the round learnt: entries still unread, a family of the same names that is
  not theirs), the reason was set aside and lost. It is now kept on the lead (`plannerNote`), replacing an
  older one. The next task's brief shows it as "Learnt so far", and so does the lead on Admin → Research.
  Nothing goes to the queue for it.
- **A finding's check shows its second reading.** When the page a finding cites did not show it (often the
  case with a scan, or a page behind a sign-in), the check said only that, even when readers of the
  finding's image had read the same entry. The reading's result now goes on that check, and its title says
  "a second reading of its image agrees" (or differs, or did not find the entry). The owner still decides.
  - `familykeeper research readings <round>` lists a round's readings.
  - `--compare` compares them with their findings again, after a change to the comparison, and puts the
    new results on their checks.
- **The planner** writes dates the records have not given yet as estimates ("about 1861", "1860–1866"),
  in titles too, and doesn't ask a question it has asked before, whether answered or not.

## 0.4.0 (2026-12-21)

No database change: a 0.3.0 database opens as it is, and 0.3.0 can open it again. Back on 0.3.0, though,
someone who has chosen a password has no code left: make one with `familykeeper user reset-code <id>`.

- **Sign in with a user name and a password.** The sign-in page asks for both; *I have a code* takes a code
  instead.
  - **Someone new:** an admin adds them on Admin → Users with a name and a user name, and gets a setup
    code (shown once, good for 24 hours). They sign in with it and choose their password; until they
    have, that session can do nothing else.
  - **A forgotten password:** **Reset sign-in** stops the old password and code, signs them out and makes
    a new setup code.
  - **People with a personal code:** the code works as before. After signing in with it they land on
    **Your account**, which asks them to choose a user name and password; the code then stops working.
  - **Your account** has *Signing in*: change your user name or password, with the current password.
  - **Admin → Users** shows each person's user name, which can be changed there, and how they sign in.
  - **Command line:** `familykeeper user add <name> --login <user name>` and `user reset-sign-in <id>`
    print a setup code. `user list` shows user names.
  - Passwords need at least 10 characters and are stored as a scrypt hash (keeperkit). Wrong passwords
    count toward the same sign-in limit as wrong codes. The change log records who chose or reset a
    password, never the password itself. No database change: migration 13 already added the columns.

## 0.3.0 (2026-12-21)

**Back up before you update: migration 13 can't be undone.** Once 0.3.0 has opened a database, 0.2.x
can't open it any more. To go back, restore the backup and run the old version.

- **npm 12 installs it.** npm 12 refuses dependencies from a URL by default, and keeperkit comes as
  a tarball from its GitHub release. The project's `.npmrc` allows that for the packages named in
  `package.json` only (`allow-remote=root`), and the image copies it before `npm ci`.
- **Sign-in on [keeperkit](https://github.com/thomassidor/keeperkit).** Personal codes, session cookies,
  the users table, the sign-in limit and which proxies' `X-Forwarded-For` is believed now come from
  keeperkit, a small package of ours with no dependencies that our other apps use too. Nothing changes for
  anyone: codes and sessions keep working, roles and cookie lifetimes are the same, and `--trust-proxy`
  takes the same values. The database gets the columns keeperkit has for a login name, a password and a
  setup code (migration 13, not used yet); `backup --no-secrets` empties them too. Run `npm install` once.

## 0.2.1 (2026-12-21)

- **The image has a Docker health check.** It asks `/healthz` every 10 seconds, so a platform that
  waits for Docker to call a new version healthy (and rolls back when it isn't) can switch to it.
  CI checks that the image becomes healthy. Built from 0.2.0 with only this change, so the database
  schema stays the same.

## 0.2.0 (2026-12-21)

- **Ready for a hosting platform.** Every version tag now publishes the image to
  `ghcr.io/thomassidor/familykeeper` for amd64 and arm64. `GET /healthz` answers `ok` without sign-in
  (503 when the database doesn't answer), so a proxy or platform can check the site. CI now also runs
  the image the way a locked-down host does: read-only, as a uid of its own, with no capabilities.
  `docs/deploying.md` lists what a platform needs to know.
- **A research request no longer fails on a closed connection.** When the server had been busy for a
  while between two requests to the same archive, fetch could reuse a kept-alive connection the archive
  had already closed, and the request failed with "fetch failed" (ECONNRESET) without ever reaching it.
  Such a request is now sent once more on a new connection; other failures and timeouts are not
  repeated. This was also why a research test failed now and then on Windows.
- **A website, and fresh screenshots.** `website/` is the project's own page (familykeeper.thomassidor.com):
  one static page in the Archive look, light and dark, with no script, for any static host. The README's
  screenshots show today's site again (the menus, Photos instead of Albums) and add the map and the
  timeline. `node scripts/screenshots.mjs` makes both sets again from a new demo database. The README
  links the website, and its "Known gaps" (only the first set of parents in the tree) is gone: the tree's
  **Show** menu switches between sets of parents.
- **Research keeps its rules without trusting the agents.**
  - Research sub-agents run as agent definitions with only the research tools (`familykeeper research
    agents` installs them; `start_round` refuses to start a round without them), so they cannot reach the
    web or the database around the archive rules with a shell, WebFetch or page scripts.
  - A command Claude Code runs is recorded as an agent's, whatever `--by` says. Tree fixes and finding
    checks an agent decided wait under *Decided by an agent* (Admin → Research, `research confirm`) until
    the owner confirms them.
  - After a round, a reader sub-agent reads each finding's record image again without seeing the finding;
    a reading that differs in the date, name or place goes to the owner.
  - `finish_task` takes an outcome (answered, partial, not-found, blocked), and the lead's next state
    follows from it.
  - Only a few open questions per task become suggested leads (`research.newLeadsPerTask`), never one like
    an existing lead; the planner proposes at most `research.newLeadsPerRound`. Leads about the root
    person's direct line go first within a priority.
  - A task whose agent stopped calling tools is ended after `research.staleTaskMinutes`, so its round
    closes; a retried `finish_task` records its questions once.
  - The limiter paces a rendered page's own data calls and counts a redirect against the source it leads
    to. A single 403 refuses only that page; a second within an hour blocks the source. A pack's
    `resultCheck` blocks a source whose search answers do not show what was searched (made-up results).
    `research status` lists registry limits that differ from their pack.
  - A finding resting only on other people's trees (a pack's `secondary` pages, such as member trees) is
    at most *possible* and proposes no tree fix. A finding naming a relative who may be living is marked
    private, and a person without a birth year is judged by their relatives' years.

- **Suggested leads keep the whole question.** A researcher's open question became a suggested lead
  whose title was the question's first 140 characters, cut mid-word, and the rest was lost. Now the
  title is its first sentence, or the start cut at a whole word with "…", and a longer question is kept
  whole in the lead's "why", which the queue, the plan and the next task's brief show. The planner's
  suggested leads are shortened the same way.
- **One Photos page for every photo.** Photos → All photos (`#/photos`) replaces Albums, which showed only
  the photos of imports that came with albums. It has every photo once, from people's pages, uploads
  and imported albums, tagged or not, oldest first (or newest first, or as added), 240 at a time. Filter
  by caption, person or nobody named, decade or undated, and source; an imported album is a choice
  under its source, with its link and credit. Old album addresses (`#/albums/<set>/<album>`) open the
  page with that album chosen. The start page counts photos the same way, now leaving out flags and
  coats of arms used as profile pictures.
- **A plainer map.** The map under Map is now in colour but shows only land, woods, water, borders, the
  main roads and the names of places: no buildings, shop or church symbols, road numbers, street names,
  small roads, paths or railways, and more roads only as you zoom in. It has a light and a dark version
  that follow the site's theme. It is OpenFreeMap's map (free, no key), drawn by MapLibre, which is
  shipped with the site and loaded only on Map; the site now lets the browser fetch from
  tiles.openfreemap.org. It zooms out to a third of the world at most. Admin → Places keeps
  OpenStreetMap's full map, for putting a place in exactly the right spot.
- **The Research page reads at a glance too.** It was one long scroll; now a summary sits on top
  (people researched, new people found in records, places, research lines, and how certain the
  findings are) and the rest is in tabs: Overview (the five latest research lines and the people with
  the most findings), People (with a search), New people, Background, Places, Tree problems and
  Research lines (newest first). A place now shows its description again (it was left out when the
  description came as `text`), with the people it is about. Problems already fixed in the tree are no
  longer listed. The address keeps the tab (`#/research/places`). The tabs are shared with
  Admin → Research (`site/js/tabs.js`).
- **No more shared codes.** The shared viewer and admin codes, the older way to sign in, are gone:
  everyone signs in with their own code, so every change in the log has a name. Admin → Users has no
  "Shared codes" panel and `familykeeper set-code` is no more. Upgrading removes the codes from the
  database and signs out whoever still used one. `init`, and a server started on a database with no
  admin account, make an admin account and give its code once (the server writes it to
  `sign-in-code.txt` in the cache folder). Memories and log entries from the shared codes keep the
  names they were made with.
- **Each research lead can run on its own model and effort.** `research.model` (default `ai.model`,
  else Claude Opus 5.5) and `research.effort` (default `high`) set them for all researchers;
  `familykeeper research lead <id> model <id>` or `effort <level>` sets them for one lead (`-` goes
  back to the settings), for example a cheaper model for re-reading an index. `start_round` now names
  the model and effort for each sub-agent it asks Claude Code to start, so a round no longer runs on
  whatever model the session that starts it uses. Each task records its model.
- **Rounds run with the Claude API cost less and finish more cleanly.**
  - Old tool results (pages, images) are cleared from the researcher's context on the server once it
    passes 100,000 tokens, keeping the newest four and clearing at least 30,000 tokens at a time (each
    clearing costs one cache write). Thinking is kept. The researcher is told to record what it will
    need as soon as it has it.
  - A task budget in tokens (`research.budget.tokensPerTask`, default 300,000; 0 for none) lets the
    model see its countdown. The dollar budgets still stop a task; the turn cap rises from 80 to 250 and
    is only a safety net now.
  - A model without a server-side fallback (Claude Haiku) is no longer sent one.
- **The cost of research is complete.** Web searches count ($10 per 1,000), an answer from a fallback
  model costs at that model's prices, and the planner's cost goes with its round, in the round's and
  the day's spend.
- **Research on a Claude subscription, without the Claude API.**
  - The planner after a round can run in Claude Code: `plan_round` gives it the round's material and
    the planner's instructions, and `propose_plan` takes its answer, with the same checks as the
    planner run with the API. `start_round` asks the session that runs the round to start a planning
    sub-agent once the researchers have finished.
  - The planner (either kind) now sees the new leads already waiting for the owner, and proposes
    neither those again nor a state already proposed for a lead, so the queue no longer fills with
    repeats.
  - With `research.planLimitPercent` set (for example 80), `start_round` tells the session that runs
    the rounds to start no new round once any of its plan's usage limits is at that percentage.
    `start_round` also asks it to verify the round and to record what the agents used
    (`familykeeper research usage`).
  - `research status` shows the model use in API list prices as a measure to compare tasks by, and
    mentions the API runner's daily stop only where tasks have run with the API.
- **The planner after a round runs again.** It asked the model for a forced tool choice, which current
  models refuse, and a round run with the Claude API handed it no model at all; both failures went
  only to the log. It now asks for the tool in its prompt, thinks at high effort, falls back to another
  model when one declines, and an answer without proposals is an error rather than an empty plan.
- **What Claude Code research costs.** `familykeeper research usage` reads Claude Code's own
  transcripts (its sub-agents' files under `~/.claude/projects/<the project folder>`, or
  `--transcripts <dir>`) and records each research task's model, tokens and cost at API prices.
  Running it again gives the same result; `--dry-run` only shows it. `research status` shows the
  model use recorded in the last 24 hours, next to the daily budget of the API runner, and how many
  tasks have none recorded. The prices live in `core/research/usage.mjs`.
- **fetch_image can keep an image without showing it.** Every image a researcher looks at stays in
  its context and is read again on every later turn, which is most of what a long task costs.
  `view: "none"` only keeps the image, `view: "small"` shows an 800 px copy, and the default is the
  1600 px copy as before. The brief says when to use them.
- **Admin → Research reads at a glance.** The page was one long scroll; now the research switch
  stays on top and the rest is in tabs: Overview (what waits for you, by kind; each family line's
  areas, open leads and findings; the next round; the latest events), Needs you (the queue by kind,
  each with a line on what it is and what its buttons do; suggested leads under the area they would
  join; and the leads only you can do), Plan (with a family-line filter; leads are one line until
  opened), Findings, Sources (blocked ones first) and Log. Approving or rejecting keeps you on the same
  tab and at the same place, so a long queue can be worked through. The address keeps the tab.
- **A calmer main menu: four rooms instead of a row of links.** The header now holds Family, Places &
  time, Photos and Research; each opens its pages, every one with a line on what it is for. The
  family's name is the way home, and What's new sits at the right (in the account menu where the
  header is narrow). The current room's pages show as tabs under the header, so the pages next to
  the one you are on are always a click away. Book, poster and "How are they related?" are in the
  menu for the first time. The links no longer move into a "More" menu as the window narrows: where
  space runs short, search folds into a button instead. On a phone the four rooms are a bar at the
  bottom of the screen. Search suggests pages too: typing "ma" offers the map.
- **Admin is a room in the main menu**, for admins only, instead of an item in the account menu. Its
  pages (Overview, Photo dating, Research, Places, Duplicates, Data, Users, Change log) are its tabs,
  in place of the admin pages' own row of links.
- **A corrected name keeps the old one as "as in the imported tree"**, without naming where the tree
  was imported from.
- **The map no longer moves people to where they studied.** An education lights up its place, but
  the school's town is not taken as where the person lived: their dot stays put.
- **A setting to stop linking to a site.** `site.hideLinksTo` (a JSON list of host names, e.g.
  `["example.com"]`) leaves out every link to those sites and their subdomains: a person's "Also on"
  links, and the web addresses of sources, photos and albums. The links stay in the data.
  `site.hideSystems` (a JSON list of source ids) goes with it: the site no longer names those
  sources: no "Source: …" labels from them, a photo's credit says who added it rather than where it
  was shared, their document references are left out, and the research page speaks of "the imported
  tree".
- **A faster site, above all on a phone.**
  - The server compresses text (brotli or gzip): the tree is about a ninth of the size on the wire.
  - The site's scripts and styles are served under a versioned address that browsers keep; photos and
    thumbnails are kept for an hour and then shown from the browser's copy while it checks for a new
    one. A second visit fetches almost nothing.
  - The photo overlay answers 304 when nothing changed. Camera data is read from each photo once and
    kept in the database, so an edit to the tree no longer makes the server read every photo again.
  - A new `lg` thumbnail size (1600 px) for a photo opened on its own.
  - A page loads only the code it needs: each page's view is fetched the first time it opens, the
    admin texts only on the admin pages, the editing form only when editing starts. Who is signed in,
    the tree, the site's settings, the photo overlay and the language are fetched at the same time.
  - The timeline draws only the years on screen (and half a screen each side), so it opens and filters
    several times quicker; the image cloud lays itself out with a grid instead of comparing every pair,
    and loads no photos while zoomed far out; the full tree is kept between visits; "Who is this?" uses
    thumbnails, loaded as they come into view; the photo viewer shows a thumbnail at once, then a large
    copy, with a link to the full size.
  - Fixed: after an edit, the timeline, image cloud and map no longer show the tree as it was before.

- **A quicker `familykeeper build`.** A rebuild keeps the photos and thumbnails of the last build that did
  not change (`<out>/.familykeeper-build.json` names their content), so it writes only what changed;
  a public build never starts from a private one. Thumbnails are made a few at a time, and are named by
  the photo's content, so two photos with the same file name no longer share one.

- **Start from nothing.**
  - `familykeeper init` without `--demo` keeps an empty tree in the database at once.
  - The start page says the tree is empty and offers **Add the first person** to anyone who may edit
    it. The relatives follow from that person's page.
  - The pages drawn from people (tree, full tree, timeline, cloud, map) point to the start page instead
    of failing.
  - Until someone is added, a GEDCOM import may still fill the empty tree; the tree is then kept in the
    database again. An import that fails leaves the empty start as it was.

- **The site in Danish.**
  - Every page is translated, the admin pages and the sign-in page included, with Danish dates and
    month names ("19. juni 1926").
  - Search understands "født i", "døde i", "gift i", "boede i", "arbejdede som".
  - Relationships are worded the Danish way: farfar, morbror, faster, fætter i 2. led, din fars
    fætter, svigerinde.
  - The language is the site's `site.locale` (`da` is Danish), or the reader's own choice from the
    link at the foot of every page.
  - The English text in the code is the key (`site/js/i18n.js`: `t()`, `th()`, `tn()`, `N_()`). The
    Danish is in `site/js/i18n/da-*.js`, and `test/i18n.test.mjs` checks that every text has it,
    with the same placeholders.
  - A few English labels changed so that one key does not need two Danish words: the role "Admin" is
    shown as "Administrator", and the life event is "Confirmation".

- **The weekly e-mail and the calendar feed in the site's language.** With `site.locale` set to Danish
  (`da`, `da-DK`), the e-mail digest and the birthday calendar are written in Danish, with Danish
  weekdays and months. The words are in `core/mail-words.mjs`.

- **A hosting guide** (`docs/deploying.md`). It covers:
  - a machine with Node (systemd, Caddy) or containers;
  - HTTPS;
  - the settings for a site online;
  - backups that leave the machine;
  - updating;
  - a restore drill, and what to do when the server is lost.

  `compose.yaml` now starts Caddy with HTTPS for `DOMAIN` with `--profile https`, and mounts a
  backup folder at `/backups` (`BACKUP_DIR`).
- **Research: a verifier and a planner after each round.**
  - **The verifier** re-opens every page a finding cites, within each archive's limits (logged like any
    request), and checks that the page shows the finding's quote, the person's name and the year. A
    finding its pages do not back up becomes a *check-finding* item for the owner.
  - **The planner** (Claude API) reads the round and the plan and proposes lead states (done, waiting
    until a date, needs you), new leads and questions. Its proposals go to the same queue as the
    researchers'. Leads that exist already, unknown areas and dropped topics are set aside.
  - Rounds run with `--runner api` do both (setting `research.review`, on by default). Claude Code
    rounds have a new MCP tool, `verify_round`. The command line has `research verify <round>` and
    `research review <round>`.
  - An approved "waiting" lead keeps its date, and a new lead keeps where to search.
- **Print: person pages, a family book, a pedigree poster.**
  - Person pages print cleanly: black on white whatever the theme, without the menu, buttons or
    forms.
  - The **family book** (`#/book/<id>?of=ancestors|descendants&gens=N`, *Family book* on a person's
    page) has a title page, then a page for each person: dates, photo, parents, partners and
    children, life events and story. It numbers ancestors the usual way (1, 2, 3 …) and writes the
    number beside every name that has its own page. Print it, or save it as PDF from the print
    dialog.
  - The **pedigree poster** (`#/poster/<id>?gens=N`) draws up to nine generations of ancestors as
    an SVG to download, which a print shop can print at any size.

- **Search by place and occupation; a Places index.**
  - The search page finds people by where they were born, married, lived, died or were buried, and
    by their occupation ("Bristol", "born in Bristol", "died in Akron", "lived in Uppsala",
    "worked as carpenter"). Name matches come first, and each result says why it matched.
  - **Places** (`#/places`, in the menu) lists every place named in the tree by country, with a
    filter. Each place's page (`#/place/<key>`) lists who was born, baptised, married, lived, died or
    was buried there, and links to the map, which now opens on a place with `#/map?place=<name>`.
- **A to-do list.** **To do** (`#/todo`, in the menu for contributors and admins) checks the tree:
  dates that cannot be right (died before being born, married at eight, events before birth or long
  after death), children born after a parent died, very young or very old parents, lifespans over 110,
  people with no dates, and people linked to no one. Adopted, step and foster children are not held
  to their parents' dates. Each check links to the person. One that is right as it is can be marked
  so and does not come back (`checksOk` in `tree_meta`, logged as `checks.ok`). The list also counts
  what waits elsewhere (faces to name; for admins, likely duplicates, places not on the map and
  warnings from the last build), and Admin's start page sums it up. `/api/checks`.

- **On this day, What's new, a calendar and a weekly e-mail.**
  - The home page shows what comes up in the next two weeks (birthdays of the living, wedding
    anniversaries of living couples) and what happened on this day in the family's history (births,
    deaths and marriages). Guessed dates ("about 1900") are left out.
  - **What's new** (`#/whats-new`, in the menu on the live site) lists what the family added and
    changed: people added or changed, files, memories and comments, people found in photos, records
    joined. Changes that were undone are left out, and it marks what is new since your last visit.
  - **Your account** (`#/account`, in the account menu, for users with their own code) shows who
    you are in the tree and gives a private calendar link
    (`/calendar/<id>-<key>.ics`, birthdays and anniversaries for Google, Apple or Outlook calendars;
    a new link on request). It also turns on the **weekly e-mail**: what comes up in the week and what
    is new, sent on `digest.day` at `digest.hour` through the mail account in `mail.host`, `mail.port`,
    `mail.secure`, `mail.user`, `mail.from`. The password is set with
    `familykeeper mail password`, which reads it from the input and keeps it a secret.
  - The e-mail goes out through a small built-in SMTP client (STARTTLS or TLS, AUTH PLAIN or LOGIN),
    so no new dependency.
  - New commands: `familykeeper mail test <address>`, `familykeeper digest [--user <id>]` (shows
    the e-mail) and `familykeeper digest --send`. New setting `site.url` for links in e-mails and the
    calendar. New user columns `email`, `digest` and `calendar_key` (schema 10).

- **You in the tree, and how you are related.** A user is linked to their own person: by an admin
  on Admin → Users (a new *In the tree* column), or by pressing **This is me** on their person page,
  which an admin then confirms or turns down (an admin's own choice holds at once). Once linked:
  - the tree and the home page start from you;
  - every person page says how they are related to you ("Your great-nephew", "Wife of your
    nephew"), with a link to the line between you;
  - a new page, **How are they related?** (`#/relationship?a=&b=`), finds the relationship between
    any two people.

  Relationships follow birth and adoptive parents (half-siblings are called so) and reach one
  marriage away (in-laws, step-parents and stepchildren). New columns `users.person_id` and
  `users.person_claim` (schema 9), `/api/me/person`.

- **Memories and comments.** Everyone signed in, viewers too, writes a memory on a person's page and a
  comment under a photo in the photo viewer. With a shared code they give their name, which the
  browser remembers. Whoever wrote one with their own code changes or removes it; admins can remove
  any. All of it is in the change log (a new "Memories and comments" filter), and a removal can be
  undone. Memories of a person merged into another show on the person kept. New table `memories`
  (schema 8), `/api/memories`.

- **Contributors mark people in photos; "Who is this?".** The photo page for marking faces (boxes,
  names, the AI's suggestions) opens for contributors from the photo viewer (*Mark who is in this
  photo*, `#/photo/<key>`), without the dating controls, which stay admin-only (`/api/photos/…`,
  `/api/tags/…`). A new page, **Who is this?** (`#/faces`, `/api/faces`), lists the faces nobody has
  named, with the people in the photo as quick answers. Anyone signed in can answer. A
  contributor's answer names the face; a viewer's is stored as a suggestion ("Suggested by …") that
  contributors confirm or reject under *Names to check*. Contributors can undo their own photo tag
  changes.

- **Contributors add photos, films and documents.** Add photos or files on a person's page: several
  files at once (jpg, png, gif, webp; mp4, mov, webm; mp3, m4a, wav, ogg; pdf, txt; nothing a
  browser would run), each with a caption and a date (the camera's date from a JPEG when none is
  given), and who is in them. Stored in the media store under `media/uploads/`, put on each person
  named, thumbnails as usual. Change or remove files: the uploader or an admin edits the caption,
  date and people, or takes it off the tree (the file is kept under `media/removed/`). Logged as
  `media.add`, `media.update`, `media.delete`, shown in each person's History, and undoable.
  `PUT/PATCH/DELETE /api/media`.

- **Several sets of parents.** A child's link to a family has a kind: birth, adopted, step or
  foster (`person.parentKinds`). Read from GEDCOM (`PEDI` on `FAMC`, `_FREL`/`_MREL` on `CHIL`) and
  exported the same way. The person page lists parents by kind (Adoptive parents, Step-parents,
  Foster parents) and step and foster siblings; the tree follows the birth parents and its **Show**
  menu switches to another set. Edit details sets the kind per family (logged as `person.parents`,
  undoable); Add relative adds adoptive, step or foster parents beside the ones in the tree
  (`familykeeper person add … --as parent --of <id> --kind adopted`).

- **Duplicates: merge two records of one person.** Admin → Duplicates (and `familykeeper duplicates`)
  lists people who may be in the tree twice, with why (the same name; birth or death years within
  two years; the same parents; a partner of the same name; the same birthplace). Compare and merge
  shows where they differ and lets you choose; the merge moves life events, photos, sources, other
  names, family links and photo tags to the kept person, merges families that become the same, and
  keeps the old id as an alias (`tree.merged`): old links open the kept person, and research filed
  under the old id is attached to it. Merges are undone exactly, from History or the change log.
  "Not the same person" hides a pair. `familykeeper merge <keep> <other> [--take …] [--dry-run]`.

- **Life events, marriages and sources on the site.** The edit form lists a person's life events
  (baptism, confirmation, education, occupation, residence, census, emigration, immigration, military
  service, burial and more): add, change or remove them, each with a date, a place, a description, a
  note and its sources (title, page, web address). Marriage, engagement and divorce of each of their
  families, and the person's own sources, are in the same form, and the whole form is one change.
  What an imported event has that the form does not show (an address, a date range) is kept. A
  change made by someone else meanwhile is noticed and refused. The person page shows each event's
  note and sources; the GEDCOM export writes them. History and the change log list what was added,
  changed and removed, and both kinds of change can be undone. `familykeeper person <id>` lists the
  life events and sources; `familykeeper person event <id> add … | rm <n>` changes them.

- **Undo.** The change log and a person's History have an **Undo** button, and `familykeeper revert
  <id>` does the same (`familykeeper log` now shows the ids). It puts back a person's details, takes
  out a person who was added or a link that was made, puts back a link that was taken out (with the
  family, if it went too), brings back a removed person with their events, photos and families, and
  puts back a marriage, a photo tag, a photo date or a place on the map. The undo is a new change that
  says what it undoes, and can itself be undone. It is refused when the same thing changed again
  since, or was undone already. Contributors undo their own changes to the tree; admins any.
  Unlinking and removing people moved into `core/tree-edit.mjs`; a removal now also keeps the
  families as they were, and a marriage change the whole event before and after.

- **Backups on a schedule.** With `backup.dir` set (a folder on another disk or a synced folder), the
  server writes a dated backup there every `backup.everyHours` (default 24), checks it and removes the
  oldest beyond `backup.keep` (default 14). It runs in a separate process, so the site keeps
  answering. `familykeeper backup --scheduled` does the same from cron or the Task Scheduler, and
  `backup --to-dir <dir> --keep N` into any folder. Every backup and failure is in the change log;
  `familykeeper status`, Admin → Data and the Admin overview show the last backup and warn when there
  is none, it is too old, or the last one failed.

- **The site shows every change at once.** `familykeeper serve` now serves the site straight from the
  database, as `--dev` did: an edit on a person's page, a photo tag or a new setting shows on the
  next page load, with no `familykeeper build` in between, and the contact details the private build
  shows are there too. A built `dist/` is served only with `--static` (for a `--public` build, say),
  which refuses to start without one. `--dev` still works and means the same as no flag. The Docker
  image no longer builds on start. Admin → Data says how the site is served.

- **Pages open quicker, and where you need them.** The first page after a start waited for the
  server to hash every file in the database once per photo and person it looked at: 15 seconds on a
  thousand photos. The hash is now kept until the database changes (SQLite's own change counters, so
  a change from the command line beside the server counts too): the first load takes about half a
  second. The **tree** opens with every generation you asked for on screen when they fit at a size
  you can read, and keeps its zoom when you click someone; the **full tree** and the **image
  cloud** open on the person the tree starts from, close enough to read (⤢ still shows everything);
  the **map** keeps the circles and their names inside the first view.

- **A person's page puts the family first.** Photos run across the whole page below both columns,
  oldest first, the first 24 with **Show all**; on a phone the family comes right after the name,
  not after every photo. Links to the person elsewhere are a line under the buttons. An event with
  nothing in it (an occupation with no title or date) is left out, a value that starts with its
  label ("Baptised 29 March … ") no longer repeats it, and a relative with no dates has no stray dot.
  Why a photo's tags were corrected shows only to those who can edit.

- **Smaller things found in a review of the site.** The header keeps the scrollbar's room on every
  page, so the same links fit on short and long pages; the site's title and the dev chip show at
  once, not after the load. The search box empties when you leave a page; its suggestions have
  portraits, say why someone matches when the name shown does not ("married name …"), and end with
  **All results**. **Add relative** does not offer a father or mother already in the tree and starts
  on the first relation that is open. The edit form shows a place stored in capitals as the page
  does, and sends it back unchanged when left alone. One place written several ways, or a hospital,
  is named once by the town it was found as (`places.json` now carries the found label as a fourth
  value), on the map and in "Where they were born". The timeline's axis is labelled in round steps,
  its top edge fades where more is above, and its help is two lines. Phones get one sideways-scrolling
  row of filters and tree controls. **Admin** opens on an overview of its pages; Photo dating names
  the one person in a photo in full and folds the note about AI credentials. Research notes say "the
  family tree" for `tree.json`. The footer no longer gives the GEDCOM's export date; the home page's
  numbers use lining figures and link to all photos; a page that is not found says so in its tab.

- **A map of the family through time.** **Map** shows every event with a place on a map; a time
  slider (or Play) moves through the years. Places light up as things happen there, every person is a
  dot at the place they were then and travels to the next, leaving a fading line, so emigrations and
  moves between villages show as they happened. Click a person for their numbered route (and **Play
  this life**), or a place for everything that happened there; a person's page has **Show on map**.
  Filters for the kinds of events, people, moves and the direct line. The background is OpenStreetMap.
  Where the places are is kept in the database (schema 7, a `places` table): **Admin → Places** and
  `familykeeper places geocode` find them (Claude reads the names, OpenStreetMap's Nominatim looks them
  up, one a second; only place names are sent), and any place can be set by hand by clicking the map.
  Every change is in the change log. The static build writes `data/places.json`; a public build only
  the places still named in its filtered tree. The demo family comes with its places.

- **The full tree, the timeline and the image cloud are quick again.** The live server
  (`serve --dev`) sent every photo at full size, so these pages loaded hundreds of megabytes and
  the browser shrank each one while drawing. It now makes small copies (160 and 480 pixels, by the
  size the page shows a photo at) the first time they are asked for and of every photo in the
  background after it starts, kept in the cache folder by the photo's content hash: the pages load
  a fiftieth of what they did, or less. A scan cut short at
  the end still gets a thumbnail. Panning and zooming change the picture once per screen frame,
  the full tree no longer measures its generation labels on every frame, and pointing at people in
  the full tree and the image cloud only redraws what changes. The timeline lays out its photos
  about three times faster, so zooming and the filters answer sooner. The layouts are unchanged.

- **A new site header: one row at every width.** The links that do not fit go under **More**, and
  when fewer than three fit (a tablet, a phone) all of them go under **Menu**; the header no longer
  grows to two or three rows. The current page is a gold bar on the header's bottom edge. The search
  field has an icon and shows its `/` shortcut, and on a phone it is a button that opens the field
  across the header. Who is signed in is an initials badge with a menu: name and role, Admin, the dark
  theme switch and Sign out. The dev-preview banner is a small chip beside the title.

- **A new spouse no longer becomes the parent of children by accident.** Adding a spouse to someone who
  is the only parent of children in the tree put the spouse into that family, as the children's other
  parent: right for "add the children's father", wrong for a later marriage. A change (a tree fix, or
  `familykeeper person set`) now says where the spouse goes with `family=new` (a family of their own)
  or `family=<id>` (that family, as its children's other parent), and is refused with that choice
  spelled out when it does not. `research approve <id> --family new|<id>`, and on Admin → Research
  **Accept, spouse in a family of their own**. Adding a partner on a person's page asks whether they
  are the other parent of the children with no other parent recorded. Researchers give
  `family: "new"` in a finding's `change` for a later marriage.

- **A person's History shows everything done to them, with who and why.** The History on a person's
  page (and Admin → Change log for one person) now also lists the relatives added or linked to them
  and the changes to their marriages, which were filed under the relative or the family and so did not
  show. Each entry shows why it was made when that is known, such as the research queue item and
  finding an approved tree fix came from. `familykeeper person …` and `familykeeper research …` take
  `--by <name>`, so the log names who made a change from the command line instead of "Command line".

- **Research waits for its budget instead of wasting rounds.** `research status` (and the MCP tool
  `research_status`, and Admin → Research) shows the requests made in the last 24 hours against the
  daily budget, how many a round needs (an eighth of the budget, at most a round's), and when enough are
  free; a source whose own daily cap is used up says until when. While too little is left, no round
  starts and the leads say why; before, a round's tasks started and stopped at their first request. A
  refusal for the budget or a cap now says when requests free up. A task that made no request and
  recorded no finding proposes nothing: its lead stays ready (before, it proposed "mark done").
- **A source's pause after a round holds for every request.** It was only checked when a round chose
  its leads, so a lead using another source could still reach a resting one. Now every request of a
  later round is refused until the pause ends (the round's own requests are not held up), and a test
  query no longer starts the pause.

- **Approving a tree fix corrects the tree.** A research finding that differs from the tree can carry
  the correction its record supports (`change`: the person's fields, a spouse, the marriage), and
  approving the tree fix makes it in the tree kept in the database, in the same transaction as the
  decision. Admin → Research shows the proposed correction, with **Accept and correct the tree** and
  **Accept, correct it myself**; `research approve <id> field=value …` gives the correction from the
  command line, `--no-apply` only records the decision, `--dry-run` shows what it would do. Before,
  approving recorded the decision and the correction had to be made by hand.
- **`familykeeper person`**: see a person's details and family links (`person <id>`), change them
  (`person set <id> birthDate=… spouseGiven=… marriageDate=…`) and add people
  (`person add … --as child --of <id>`), with `--dry-run`. The site, the command line and the queue now
  share one module for changing people and families (`core/tree-edit.mjs`), with the same checks and
  audit rows; a marriage date or place is written as `family.update`.

- **Fixes from a review of the whole app.**
  - Two requests could stop the server without signing in: one with `Origin: null` (sent by sandboxed
    frames and file:// pages), and one whose session cookie held a non-ASCII character. Both are now
    refused, and the whole request handler runs inside its error handling.
  - The research fetcher refused local and private addresses, but not when they were written as IPv6
    (`http://[::ffff:127.0.0.1]/`, which URL writes as `[::ffff:7f00:1]`), nor NAT64, 6to4 and
    multicast addresses. It now checks every address against one list of ranges.
  - Wrong sign-in codes sent all at once were checked before any of them was counted; each attempt
    is now counted as it arrives. Behind a reverse proxy every visitor shared one count, so ten wrong
    codes locked everyone out: **`--trust-proxy` / `TRUST_PROXY`** (default `loopback`) says whose
    `X-Forwarded-For` to believe. `compose.yaml` sets `private`.
  - Admin → Photo did not open photos whose key is a file path (those from an external tree or an
    enrichment file): the path was split at its slashes. API paths are now decoded one segment at a time.
  - With media in a sidecar or a folder, a downloaded backup left a copy of the media database (or its
    list) in the cache folder each time, and holds no media. The copies are removed, and Admin → Data
    says which media are not in the download.
  - Linking someone already in the tree could make them their own ancestor, or a parent in the family
    they are a child in. Both are refused.
  - A streamed upload that was refused left its bytes in the database.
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
