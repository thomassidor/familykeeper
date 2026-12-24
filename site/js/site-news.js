// What is new on the site itself, for the people who use it (#/changelog): one entry for each release they notice
// something of, the newest first, with a few short lines in plain words. What it means for whoever runs the site is in
// CHANGELOG.md. can: only for those who may do it (server/auth.mjs RIGHTS); href: where it is.
import { N_ } from './i18n.js';

export const SITE_NEWS = [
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
