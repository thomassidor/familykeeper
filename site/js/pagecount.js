// Counting which kinds of pages are opened, with tallykeeper behind /_tk/ on the
// site's own address. Off unless the setting site.countPages is 1. What is sent is a page view of "/person" or
// "/photos": one of the words below and nothing else, never which person or photo, a search, or who is signed in.
// tallykeeper's own script is not used: it would come with the session cookie, and see the page's address.

const KINDS = new Set(['home', 'tree', 'person', 'search', 'surnames', 'surname', 'places', 'place', 'book', 'poster', 'research', 'full-tree', 'timeline', 'events',
  'cloud', 'map', 'photos', 'todo', 'review', 'suggested-tree', 'likely', 'whats-new', 'changelog', 'my-changes', 'account', 'relationship', 'faces', 'photo', 'admin']);
/** The kind of page an address (#/person/…) opens, as one of the words above; null for any other. */
export const kindOf = (view) => (KINDS.has(view || 'home') ? view || 'home' : null);

/** What is sent for a page of this kind; `root` is the site's own address. */
export const pageView = (kind, root) => ({ n: 'pageview', u: new URL(kind === 'home' ? '.' : kind, root).href, d: new URL(root).hostname.replace(/^www\./, '') });

let last = null;
export function countPage(view, { on, root = new URL('.', document.baseURI).href, send = fetch, nav = navigator } = {}) {
  const kind = kindOf(view);
  // the same page again (a filter, a tab) is not a new one; someone whose browser asks not to be counted is not
  if (!on || !kind || kind === last || nav.globalPrivacyControl === true || nav.doNotTrack === '1' || nav.webdriver) return false;
  last = kind;
  // no cookie, and no address of the page: only the site's
  send('/_tk/e', { method: 'POST', body: JSON.stringify(pageView(kind, root)), keepalive: true, credentials: 'omit', referrerPolicy: 'strict-origin' }).catch(() => {});
  return true;
}
