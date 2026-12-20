// Danish. The key is the English text in the code (site/js/i18n.js); keep {placeholders} as they are.
// The texts are kept in parts by area of the site. The site loads the parts itself (i18n.js), the admin
// part only when an admin page opens; this file is all of them together (the tests).
import site from './da-site.js';
import pages from './da-pages.js';
import more from './da-more.js';
import admin from './da-admin.js';

export default { ...site, ...pages, ...more, ...admin };
