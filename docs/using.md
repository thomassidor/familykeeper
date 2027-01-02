# Using the site

For the family, and for whoever looks after the site. To set one up, see [setup.md](setup.md).

- [Finding your way](#finding-your-way)
- [Who may do what](#who-may-do-what), and [adding people who sign in](#adding-people-who-sign-in)
- [You in the tree](#you-in-the-tree)
- [Adding and changing people](#adding-and-changing-people), [undoing a change](#every-change-is-logged-and-can-be-undone)
- [Photos, films and documents](#photos-films-and-documents)
- [Memories and comments](#memories-and-comments)
- [The map](#the-map)
- [Birthdays, calendar and weekly e-mail](#birthdays-calendar-and-weekly-e-mail)
- [Printing](#printing)
- [Keeping the tree right](#keeping-the-tree-right): to do, duplicates

## Finding your way

The menu has four rooms, and a fifth for admins. On a phone they are the bar at the bottom.

| room | pages |
|---|---|
| **Family** | the tree around one person, the full tree, surnames, *How are they related?*, the family book and the pedigree poster |
| **Places & time** | the map, the timeline, world events and who had a part in them, and every place with who was born, married, lived and died there |
| **Photos** | all photos (by person, decade or source), the image cloud, and *Who is this?* |
| **Research** | the findings from the archives, with their sources, *What's new*, and for contributors and admins, **To review** and **Tree with suggestions**; for those who run the research, **Likely in the censuses** |
| **Admin** | overview (with AI dating), research runs, places on the map, duplicates, data and settings, users, change log |

**Search** (press `/`) forgives spelling and accents: `Muller` finds `Müller`. It also finds people by place and
occupation (*born in Bristol*, *worked as carpenter*), and the site's own pages.
The search page also finds words in photo captions, stories, memories and comments, and what the research found.

**A finding opens** where you are, from its line under *Research* or from a life event it shows: its source large, as a scan or as the lines
that were read, or why there is no picture of it. Whoever may review also sees what it would change in the tree, and answers it there.
**Sure match**, **Strong match** and **Unsure** say how certain it is: press the label to read what it means.

**Changes to the site**, in the menu under your initials, on *What's new* and at the bottom of the start page, says in short what each version added.

**In the tree**, ancestors are above and descendants below. Older brothers and sisters are to the left, younger ones to the right;
more than three are small cards. Somebody who married more than once stands between the first two they married, and each marriage
has its own line to its children. Drag, pinch or scroll to move and zoom; the keyboard works too. The full tree starts
with the ancestors, brothers and sisters and descendants of the person the tree starts from. A number under somebody, like *+27*, opens the closest
family folded there, one step at a time, and − folds it again; *Open all* shows everybody, and *Find* opens the way to whoever you look for.
Point at someone to light up all their ancestors.
A couple who divorced have two strokes across the line between them, and a dashed line where it is long enough to see; a corner
of the tree says so when it shows one. The divorce is put in on either one's page, under **Edit**, with or without a date.

**A person's page** opens with who they were, in a few lines from the tree, and how you are related. Then their family, story, photos, life
events and memories, and at the end what the research found, a line for each finding. The life events have the jobs and homes too, and each
event once: when a source has another date than the tree, the event says so (*A source says 23 February 1842*). For whoever reviews the
research, a line at the top says what waits for an answer about this person. Printing, the family book, the poster and adding a relative
are under **More**.

**English or Danish**: `site.locale` sets the site's language (`da` for Danish). Anyone can switch for themselves (it is kept on their account, and their e-mails follow it) at the foot of
any page. The sign-in page, the weekly e-mail and the calendar come in Danish too.

**Light or dark**: in the menu under your initials.

## Who may do what

| role | may |
|---|---|
| **Viewer** | see the whole site, write memories and comments, ask someone in the family, suggest a change, send photos, answer *Who is this?* |
| **Contributor** | also add and change people and family links, add photos and files, make albums, say who is in a photo, answer suggestions, and undo their own changes |
| **Admin** | also manage users, photo dates, places, research, data and settings, remove any memory or comment, and undo any change |
| **Owner** | the admin the other admins cannot shut out: see below |

On **Admin → Users** a contributor can be given more: **looks after the tree** (duplicates, places on the map and photo dates, which can ask the
AI), **runs the research** (its plan, its rounds and what it asks; not its limits and sources) or **reviews** (below).

**Reviewing** is for somebody who knows the family and has no use for the rest. They get **Research → To review**: corrections to the tree,
questions the family may be able to answer, and photo dates to approve. They cannot run the research, start the AI, or see what costs money or
is yours to decide. Press **Only one family** next to it to keep them to one person's family: that person's ancestors, everyone who descends
from those, and their partners. They are then sent nothing else, and can answer nothing else. Choose, for example, your partner's mother to let
her look after her own side. Anybody who sees everything can use the same choice as a filter, there and on the findings.

Everyone has an account of their own, so every change in the log has a name.

**The owner** is the first admin, and is marked on **Admin → Users**. No other admin can turn off that account, take its role or change how it
signs in. Only the owner can download a backup with the sign-in secrets, sign everyone out, and hand the site to another admin with
**Make owner** (or `familykeeper user owner <id>`).

## Adding people who sign in

On **Admin → Users**, add someone with a name, a user name and a role. You get a **link**, shown once and good for a day. Send
it to them in a private message: it opens the site, where they choose a password. (Or tell them the setup code in it, for
*I have a code* on the sign-in page.)

- **A forgotten password:** **Reset sign-in** stops the old one and makes a new link.
- **Another role** takes effect at once.
- **Someone who should no longer get in:** turn the account off, which signs them out and ends their calendar link. Accounts are never
  deleted, so the log can always say who did what.
- **Sign everyone out:** makes a new key for the sign-ins, for when a phone is lost or a backup with the sign-in secrets is in the wrong hands.
  Everyone signs in again with their password; calendar links, personal codes and unused invitations need to be made again.

From the command line: `familykeeper user add "Anna" --login anna --role contributor`, `familykeeper user list` and
`familykeeper user reset-sign-in <id>`.

A site from before version 0.4.0 may have people who sign in with a *personal code*. It keeps working until they choose a password
on **Your account**.

## You in the tree

Press **This is me** on your own page; an admin confirms it. (Admins can also set it on **Admin → Users**.) The tree and the
start page then start from you, and every person's page says how they are related to you, such as *Your second cousin
once removed*, with the line between you. **How are they related?** finds the relationship between any two people.

## Adding and changing people

Contributors and admins have these buttons on every person's page:

- **Edit**: names, birth and death; the life events (baptism, confirmation, schooling, work, homes,
  emigration, military service, burial and more), each with a date, a place, a description, a note and its sources; marriages,
  engagements and divorces; and the person's own sources.
- **Add**, on the card with the life events: one new event, without the rest of the form.
- **Add relative**, under **More**: a parent, partner, child, brother or sister, someone new or someone already in the tree. A father or mother
  nobody has added has a button of their own under **Family**, and so has a relative a finding names, under **Research**.
- **Add photos**, on the card with the photos.

Closing a form with something written in it asks first.

Dates can be as rough as what you know: `1871-03-02`, `2 March 1871`, `1871`, `about 1870`, `before 1871` or `after 1869`.

**Several sets of parents.** A child belongs to a family by birth, or as adopted, step or foster child. Each set has its own heading
on the person's page. The tree follows the parents by birth; its **Show** menu switches to another set.

No such buttons, though you are a contributor? Then the tree is still built from imported files:
see [data.md](data.md#a-tree-still-built-from-files).

The same changes work from the command line: [data.md](data.md#changing-people-from-the-command-line).

## Every change is logged, and can be undone

The log says who made a change, when, and the value before and after. See your own under your initials, **Your changes**; what was done to a
person under **History** on their page (contributors); and everything on **Admin → Change log** or with `familykeeper log`.

**Undo** is next to each change (or `familykeeper revert <id>`). It works for details, people who were added, linked, taken out or
removed, marriages, memories, files, albums, photo tags and dates, merges and places on the map. The undo is a change in the log too, and
can itself be undone. When the same thing was changed again since, it is refused and says why: undo the later change first.
Everyone undoes their own memories and comments, contributors their other changes too, and admins any.

## Photos, films and documents

**Add them** on a person's page with **Add photos or files**, or photos of anybody on **Photos → Add photos**: several at once, each with what it
shows, when, and who is in it.
Without a date, a JPEG's camera date is used. The file shows on the page of everyone in it. Contributors correct what a file
shows, when it is from and who is in it with **Change or remove files**; whoever added it, or an admin, can also remove it.

**Viewers send photos**, on a person's page or on **Photos → Send photos**, up to 40 MB each. They are not on the site yet: they wait on
**To do**, where a contributor puts them on the site, corrected if need be, or leaves them out. The sender is told either way.

**Nobody knows who it is?** Add the photo on **Photos** and leave *Who is in them* empty. It is under *Person: Nobody named* until someone
says who it is. Other files (films, documents) belong to at least one person.

**Every photo has its own page**, with what is known about it, its albums and the comments: open the photo and choose **Page of this photo**.
**Send or copy the link** there gives an address to send to someone; they sign in to see it.

**Albums.** Contributors make them on **Photos → New album**. **Choose photos** marks several to put in an album or take out; one photo
at a time also works on the photo's page. The page also says where the photo comes from and why it is on the site. An album can hold any photo on the site. Its name and text are changed by whoever made it, or an
admin. Removing an album leaves its photos.

For a whole folder at once, see [setup.md, step 6](setup.md#6-bring-your-photos).

**Say who is in a photo.** Open the photo and choose **Mark who is in this photo**: drag a box around a face and say who it is.
Contributors can also confirm or correct what the AI suggested.

**Who is this?** goes through the photos with faces nobody has named yet, one at a time, and everyone can answer. It offers the likeliest names
from the tree with the reason; *I don't know* and *Not them* are answers too, and each can be undone. A contributor's answer names the face. A viewer's is
a suggestion that a contributor checks on the same page; those photos come first.

**The round picture** of a person is their face, once it is marked and confirmed. A photo of only that person comes
first; among photos with others in them, the one with the biggest face.

When was it taken? Admins find out on **Photo dating**: see [photo-dating.md](photo-dating.md).

## Memories and comments

Everyone, viewers too, can write a memory on a person's page and a comment under a photo. You can change or remove your own. An
admin can remove any, but not change the words. A removal can be undone under **Your changes** or in the change log.

**Answer** under a memory or a comment starts a conversation. Everyone in it is told of the next answer, and whoever added a photo or wrote about
it is told of a new comment.

**Ask someone.** On a photo's page, or under **More** on a person's page, choose who in the family may know and write a question. When they
answer there, you are told.

**Something wrong?** This button is on people and photos, for what you cannot put right yourself. What you write waits at the top of **To do** for contributors and admins, who put it
right or leave it, and can send a few words back.

**Did you know?** on the start page tells one thing about the family, another one each time. Press **Another one** for the next. When it comes
from the research, it says how certain it is, and **Where it comes from** opens the finding.

What is there for you is under **For you**, on the start page and on **What's new**. To get it by e-mail too, turn that on under
**Your account**.

## The map

**Map** shows every event with a place, through time. Drag the slider or press Play: places light up as things happen
there, and every person is a dot that travels from place to place, leaving a fading line. Click a person to follow their
route, or a place for everything that happened there. **Show on map** on a person's page opens it on them.

Where someone was between two events is a guess, from their own events, their children's births and the homes found in research.

How places get on the map, and what the map loads from elsewhere: [data.md](data.md#places-on-the-map).

## Birthdays, calendar and weekly e-mail

The start page shows the birthdays and anniversaries of the next two weeks, and what happened on this day in the family's
history, someone to meet, and the newest of **What's new**: what the family added and the research found.

Under **Your account** (in the menu under your initials) everyone can:

- get a private **calendar link** with the family's birthdays and anniversaries, for Google, Apple or Outlook calendars;
- ask for the **weekly e-mail**: what comes up in the week, and what is new;
- ask for an e-mail when someone answers them or asks them something;
- change their user name and password.

The e-mail needs a mail account, which an admin sets once: [deploying.md](deploying.md#the-weekly-e-mail).

## Printing

- **Print this page** on a person's page gives it in black on white, without menus and buttons.
- **Family book**: a person's ancestors or descendants, with a cover, a list of who is in it and a page each, to print or save as a PDF.
- **Pedigree poster**: three to nine generations of ancestors as an SVG file, which a print shop can print at any size.

The tree, the book and the poster open on you; the button with a name, or **Change person**, changes who they are about.
**World events** shows what people in the family did in the great events of their time, or what these did to them: a soldier, somebody
in the resistance, a refugee, an emigrant. Each role says whether a record or the family tells it. Who only lived then is in a folded list
below. Contributors add a role on somebody's page: **More → Add a role in a world event**. Some roles only admins see until they decide
otherwise: a conviction, a camp, collaboration, violence, and any role of somebody who may be living. Ask Claude (connected to the site)
to go through what the site already holds and suggest roles: it calls `role_material` and `propose_roles`, and you say yes or no under
**Research → To review**.

**Direct line only**, on the timeline, the map and the image cloud, shows you with your ancestors and descendants, or anybody else you choose
beside it. On the timeline, crowded years have more photos than there is room for: the button at the top of them moves up to the rest. Drag the line between the photos and
the events to give either more room.

## Keeping the tree right

**To do** (at the top of every page, with its number, for contributors and admins) has what waits for an answer, and what can be done when
there is time: faces to name, and for admins likely duplicates and places not on the map. Each links to where it is done.

**Research → To review → Mistakes in the tree?** lists what may need putting right: impossible dates, children born after a parent died, very
young or old parents, lives over 110 years, and people with no dates or linked to no one. Put it right on the person's page. One that is right
as it is can be marked so, and does not come back.

**People who are in the tree twice** are on **Admin → Duplicates**, with why the site thinks so. **Compare and merge** shows where
the two differ and what comes over. One person stays and gets the other's life events, photos, sources, other names, family links
and photo tags; families that become the same are merged too. Old links to the other person open the one that stayed. **Not the same person** hides a
pair for good.
