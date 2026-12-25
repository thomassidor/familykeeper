// What waits for the people who look after the tree, counted in one place: the To do page, the number in the
// header and the Admin overview. Two kinds: `answer`, where somebody or something stands still until it is
// decided (a person who says who they are, a research question, a name someone gave a face), and `time`, what
// can be put right whenever there is time (the page adds the checks on the tree itself, core/checks.mjs).
//
//   inbox({ admin, looksAfter, runsResearch, reviews, dates, suggestions, offers, claims, review, research, decided, faces, duplicates, places, photos })
//     -> { waiting, rows: [{ id, tier: 'answer' | 'time', n, href }] }   rows with nothing in them are left out
//        looksAfter, runsResearch, reviews, dates: what a contributor was given besides (server/auth.mjs RIGHTS); an admin has all
//   photosToReview(photos)   how many photos have a date to look at

import { photoNeedsReview } from '../site/js/life.js';

export const photosToReview = (photos) => photos.filter(photoNeedsReview).length;

export function inbox({ admin = false, looksAfter = admin, runsResearch = admin, reviews = runsResearch, dates = looksAfter, suggestions = 0, offers = 0, claims = 0, review = 0, research = 0, roles = 0, decided = 0, faces = {}, duplicates = 0, places = {}, photos = 0 }) {
  const rows = [
    ['suggestions', 'answer', suggestions, '#/todo'],
    ['offers', 'answer', offers, '#/todo'],
    admin && ['claims', 'answer', claims, '#/admin/users'],
    reviews && ['review', 'answer', review, '#/review'],
    reviews && ['roles', 'answer', roles, '#/review/roles'],
    runsResearch && ['research', 'answer', research, '#/admin/research'],
    ['faces-check', 'answer', faces.toCheck || 0, '#/faces'],
    runsResearch && ['decided', 'answer', decided, '#/admin/research'],
    looksAfter && ['duplicates', 'time', duplicates, '#/admin/duplicates'],
    ['faces-name', 'time', faces.unnamed || 0, '#/faces'],
    looksAfter && ['places-missing', 'time', places.missing || 0, '#/admin/places?show=missing'],
    looksAfter && ['places-waiting', 'time', places.waiting || 0, '#/admin/places'],
    dates && ['photos', 'time', photos, '#/review/photos'],
  ].filter((r) => r && r[2] > 0).map(([id, tier, n, href]) => ({ id, tier, n, href }));
  return { waiting: rows.filter((r) => r.tier === 'answer').reduce((s, r) => s + r.n, 0), rows };
}
