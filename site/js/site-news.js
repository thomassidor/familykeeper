// What is new on the site itself, for the people who use it (#/changelog): one entry for each release they notice
// something of, the newest first, with a few short lines in plain words. What it means for whoever runs the site is in
// CHANGELOG.md. can: only for those who may do it (server/auth.mjs RIGHTS); href: where it is.
import { N_ } from './i18n.js';

export const SITE_NEWS = [
  { version: '0.52.0', date: '2027-01-02', items: [
    { text: N_('The full tree starts with your own line, close together. A number under somebody opens the family folded there, and "Open all" shows everybody.'), href: '#/full-tree' },
    { text: N_('Dragging a tree no longer stops after a moment.'), href: '#/tree' },
  ] },
  { version: '0.51.0', date: '2027-01-02', items: [
    { text: N_('The full tree is easier to follow: parents stand over their children, and no two families have their lines on top of each other.'), href: '#/full-tree' },
    { text: N_('In the tree around one person, each marriage has its own line to its children. On a phone, twice as many people fit side by side.'), href: '#/tree' },
  ] },
  { version: '0.50.0', date: '2027-01-01', items: [
    { text: N_('A couple who divorced have a mark of their own between them in the trees: two strokes across their line.'), href: '#/tree' },
  ] },
  { version: '0.49.1', date: '2027-01-01', items: [
    { text: N_("The photographs the research found about somebody are among the photos on that person's page."), href: '#/photos' },
  ] },
  { version: '0.49.0', date: '2027-01-01', items: [
    { text: N_('Likely in the censuses no longer counts a whole country as a place where somebody lived.'), can: 'research', href: '#/likely' },
  ] },
  { version: '0.48.0', date: '2026-12-31', items: [
    { text: N_('The site compares the tree with its censuses, and lists the households that may be somebody of the family.'), can: 'research', href: '#/likely' },
  ] },
  { version: '0.47.0', date: '2026-12-28', items: [
    { text: N_('Claude can read a whole printed book, such as a parish history, and list who of the family may be in it.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.46.0', date: '2026-12-27', items: [
    { text: N_('A tree with the people the research found, beside their family. Press one to see the record, and say yes or no.'), can: 'review', href: '#/suggested-tree' },
  ] },
  { version: '0.45.0', date: '2026-12-27', items: [
    { text: N_('On To review you can choose to see only what adds something, or only the sure ones.'), can: 'review', href: '#/review' },
    { text: N_('When a correction asks you something, it shows what is likely and why. You can also leave it to the research.'), can: 'review', href: '#/review' },
  ] },
  { version: '0.44.0', date: '2026-12-27', items: [
    { text: N_('On a phone, the bar at the bottom has a picture for each part of the site.') },
    { text: N_('What the research finds in old newspapers can be kept with a picture of the notice.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.43.0', date: '2026-12-27', items: [
    { text: N_('A picture the research found says whom it has to do with when you open it.'), href: '#/photos' },
    { text: N_('The research plan can be read in your own language, once it is translated.'), can: 'research', href: '#/admin/research/plan' },
  ] },
  { version: '0.42.0', date: '2026-12-27', items: [
    { text: N_('Under To review, several versions of the same person are one item. Where the research has more than one answer, it says so.'), can: 'review', href: '#/review' },
  ] },
  { version: '0.41.0', date: '2026-12-26', items: [
    { text: N_('In church books that were read whole, Polish names find their Latin: Wojciech finds Adalbertus.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.40.0', date: '2026-12-26', items: [
    { text: N_('The site can fetch whole Danish censuses by itself: choose the years under Sources.'), can: 'research', href: '#/admin/research/sources' },
  ] },
  { version: '0.39.0', date: '2026-12-26', items: [
    { text: N_('A census made ready on your own computer can be sent to the site under Sources.'), can: 'research', href: '#/admin/research/sources' },
  ] },
  { version: '0.38.0', date: '2026-12-26', items: [
    { text: N_('Whole pages of church books can be read once, so that the research finds everybody named on them.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.37.0', date: '2026-12-26', items: [
    { text: N_('The research can search whole censuses that are kept on this site, without asking an archive.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.36.0', date: '2026-12-26', items: [
    { text: N_('The research plan shows which ancestors have no known parents, and what looks for them.'), can: 'research', href: '#/admin/research/plan' },
  ] },
  { version: '0.35.0', date: '2026-12-26', items: [
    { text: N_('Whole lines of ancestors can be added at once under To review: say yes as far up as you believe it.'), can: 'review', href: '#/review' },
  ] },
  { version: '0.34.14', date: '2026-12-25', items: [
    { text: N_('When you answer that something is wrong, you can write why, or what the record really says. A researcher looks into it.'), can: 'review', href: '#/review' },
  ] },
  { version: '0.34.11', date: '2026-12-25', items: [
    { text: N_('The photographs the research found are now among the photos.'), href: '#/photos' },
    { text: N_('The start page shows four photos, and four others each time you open it.'), href: '#/' },
    { text: N_('The page of a world event has a new layout: who, what they did, and where it is known from.'), href: '#/events' },
  ] },
  { version: '0.34.7', date: '2026-12-25', items: [
    { text: N_('Each correction under To review shows how much a yes changes, from only adding something to changing the family.'), can: 'review', href: '#/review' },
  ] },
  { version: '0.34.0', date: '2026-12-25', items: [
    { text: N_('Did you know? The start page tells one thing about the family, and another one each time you open it.'), href: '#/' },
  ] },
  { version: '0.33.0', date: '2026-12-25', items: [
    { text: N_('The research can now read all it found about a family side by side. What it already answers leaves the lists.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.32.0', date: '2026-12-25', items: [
    { text: N_('The research can have a browser of its own on a computer at home, so rounds no longer wait for yours.'), can: 'research', href: '#/admin/research' },
  ] },
  { version: '0.31.0', date: '2026-12-25', items: [
    { text: N_('A wrong father or mother can be taken out with one answer under To review. Everyone stays in the tree.'), can: 'review', href: '#/review' },
  ] },
  { version: '0.30.0', date: '2026-12-25', items: [
    { text: N_('A calmer page for each person: who they were in a few lines, then family, story, photos and life events.') },
    { text: N_('Jobs and homes are among the life events, and each event is there once, also when a source has another date.') },
    { text: N_('Press Sure match, Strong match or Unsure to read what it means.') },
    { text: N_('What waits for your answer about somebody is at the top of their page.'), can: 'review' },
    { text: N_('A form with something written in it asks before it closes.') },
  ] },
  { version: '0.29.0', date: '2026-12-25', items: [
    { text: N_('See what the family took part in, and what hit them: the war, the resistance, emigration.'), href: '#/events' },
    { text: N_('Contributors can add a role in a world event on somebody’s page, under More.') },
    { text: N_('Roles Claude suggests wait under To review.'), can: 'review', href: '#/review/roles' },
  ] },
  { version: '0.28.0', date: '2026-12-24', items: [
    { text: N_('Open a finding on somebody’s page to see its source large: the scan, or the lines that were read.') },
    { text: N_('Answer a finding right there, with the same buttons as under To review.'), can: 'review' },
    { text: N_('Somebody who was proposed twice is now one item under To review.'), can: 'review', href: '#/review' },
    { text: N_('A suggestion that rests only on a typed copy of a record now says so.'), can: 'review' },
    { text: N_('Choose which directions of the research go first.'), can: 'research', href: '#/admin/research/plan' },
    { text: N_('Fetch the pictures of sources that older findings lack.'), can: 'research', href: '#/admin/research' },
    { text: N_('This page: what is new on the site, in short.') },
  ] },
];
