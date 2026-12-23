// A person's life story: a text written from what the tree and the records say. Someone writes it in the edit form, or Claude writes it
// and an admin approves it (propose_story, core/research/tools.mjs). [finding-id] in it names the finding a sentence rests on, shown as a
// small number that leads to it.
//
//   storyHtml(p, text)    the paragraphs, with the numbers
//   storyPlain(text)      the text without the ids
import { html, t } from './util.js';
import * as D from './data.js';

// a finding's id: letters, digits and dashes, ending in a number ("smith-1880-f2"); a year in brackets is none
const REF = /\s*\[((?=[a-z0-9-]*[a-z])[a-z0-9][a-z0-9-]*-f?\d+)\]/gi;
const arr = (x) => (Array.isArray(x) ? x : []);
export const storyPlain = (text) => String(text || '').replace(REF, '');

export function storyHtml(p, text) {
  const numbers = new Map();
  const find = (id) => {
    const own = arr(p?.research?.findings).find((f) => f.id === id);
    if (own) return { f: own, href: `#finding-${id}`, here: true };
    const other = D.allPeople().find((q) => !D.isPrivate(q) && arr(q.research?.findings).some((f) => f.id === id));
    return other ? { f: other.research.findings.find((f) => f.id === id), href: `#/person/${encodeURIComponent(other.id)}` } : null;
  };
  const ref = (id) => {
    const at = find(id);
    if (!at) return '';   // a finding that is gone: the sentence stands without its number
    if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    const label = t('Source: {title}', { title: at.f.title || t('Finding') });
    return html`<sup class="story-ref"><a href="${at.href}" title="${label}" aria-label="${label}"${at.here ? html` data-finding="${id}"` : ''}>${numbers.get(id)}</a></sup>`;
  };
  return String(text || '').trim().split(/\n{2,}/).filter((x) => x.trim())
    .map((para) => html`<p>${para.split(REF).map((x, i) => (i % 2 ? ref(x) : x))}</p>`);
}
