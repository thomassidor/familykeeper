// The name of the site: what an admin gave it (the setting site.title), or else the surname of the person the tree
// starts from. It is in the header, the browser tab and on the start page.
import { t } from './util.js';
import * as D from './data.js';
import { setTitle } from './header.js';

export const defaultName = () => { const surname = D.surname(D.person(D.rootId())); return surname ? t('{surname} family tree', { surname }) : t('Family tree'); };
export const siteName = () => D.site().title || defaultName();
/** Show it in the header, and keep it for the pages' titles. */
export function showName() { document.body.dataset.siteTitle = siteName(); setTitle(siteName()); }
