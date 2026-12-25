// The rows of what waits (core/inbox.mjs, from /api/checks), on To do and on the Admin overview.
import { html, t, tn } from '../util.js';

const LABEL = {
  suggestions: (n) => tn(n, '{n} suggestion from someone in the family', '{n} suggestions from the family'),
  offers: (n) => tn(n, '{n} photo from the family to look at', '{n} photos from the family to look at'),
  claims: (n) => tn(n, '{n} person says who they are in the tree', '{n} people say who they are in the tree'),
  review: (n) => tn(n, '{n} thing the research found, to review', '{n} things the research found, to review'),
  research: (n) => tn(n, '{n} change to the research plan', '{n} changes to the research plan'),
  roles: (n) => tn(n, '{n} role in a world event to look at', '{n} roles in world events to look at'),
  decided: (n) => tn(n, '{n} decision an agent made, to confirm', '{n} decisions an agent made, to confirm'),
  'faces-check': (n) => tn(n, '{n} name someone gave a face, to check', '{n} names someone gave a face, to check'),
  'faces-name': (n) => tn(n, '{n} face in photos to name', '{n} faces in photos to name'),
  duplicates: (n) => tn(n, '{n} likely duplicate to look at', '{n} likely duplicates to look at'),
  'places-missing': (n) => tn(n, '{n} place not found on the map', '{n} places not found on the map'),
  'places-waiting': (n) => tn(n, '{n} place not looked up yet', '{n} places not looked up yet'),
  photos: (n) => tn(n, '{n} photo date to look at', '{n} photo dates to look at'),
};

const list = (rows, id, title, none) => (rows.length || none ? html`<section class="td-else" aria-labelledby="${id}"><h2 id="${id}">${title}</h2>
  ${rows.length ? html`<ul class="td-rows">${rows.map((r) => html`<li><a href="${r.href}">${LABEL[r.id](r.n)}</a></li>`)}</ul>` : html`<p class="muted">${none}</p>`}</section>` : '');

/** { waiting, later }: the two lists, ready to put in a page. `waiting` says so when nothing waits. */
export const inboxLists = (box) => {
  const rows = box.rows.filter((r) => LABEL[r.id]);
  return {
    waiting: list(rows.filter((r) => r.tier === 'answer'), 'td-w', t('Waiting for your answer'), t('Nobody is waiting for an answer.')),
    later: list(rows.filter((r) => r.tier === 'time'), 'td-l', t('When you have time')),
  };
};
