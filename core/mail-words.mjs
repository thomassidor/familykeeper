// The words of what the server writes for people to read outside the site: the weekly e-mail
// (core/digest.mjs) and the calendar feed (core/ics.mjs), in the reader's language, else the site's (site.locale:
// "da…" is Danish, anything else English). The site itself is translated in site/js/i18n.

const and = (list, word) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1)}`);
const cut = (s) => (s.length > 160 ? `${s.slice(0, 160)}…` : s);

const EN = {
  locale: 'en-GB',
  familyTree: 'The family tree',
  birthdays: 'Family birthdays',
  hello: (name) => `Hello ${name},`,
  thisWeek: (title) => `This week on ${title}.`,
  comingUp: 'COMING UP',
  newOnSite: 'NEW ON THE SITE',
  turns: (who, years) => `${who} turns ${years}`,
  anniversary: (who, years) => `${and(who, 'and')}, ${years}${years % 100 >= 11 && years % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][years % 10] || 'th'} wedding anniversary`,
  added: (by, name) => `${by} added ${name}`,
  changed: (by, name) => `${by} changed details of ${name}`,
  addedToTree: (name) => `${name} was added to the tree`,
  found: (name, n, title) => `The research found ${n === 1 ? 'something' : `${n} things`} about ${name}${title ? `: ${cut(title)}` : ''}`,
  story: (name) => `The life story of ${name} was written`,
  album: (by, title) => `${by} made the album "${title}"`,
  file: (by, photo, title, people, n = 1) => `${by} added ${n > 1 ? `${n} ${photo ? 'photos' : 'files'}` : photo ? 'a photo' : 'a file'}${title ? ` "${title}"` : ''}${people.length ? ` of ${people.join(', ')}` : ''}`,
  memory: (by, name, text) => `${by} wrote ${name ? `a memory of ${name}` : 'a comment on a photo'}: "${cut(text)}"`,
  named: (by, name) => `${by} found ${name} in a photo`,
  more: (n) => `… and ${n} more.`,
  all: (url) => `All of it: ${url}/#/whats-new`,
  why: (url) => `You get this e-mail because you asked for it.${url ? ` Turn it off on ${url}/#/account` : ' Turn it off under Your account on the site.'}`,
  someone: 'Someone',
  notice: {
    reply: (by, about) => `${by} answered you${about ? ` about ${cut(about)}` : ''}`,
    comment: (by, about) => `${by} wrote a comment on ${about ? `the photo "${cut(about)}"` : 'a photo'}`,
    ask: (by, about) => `${by} asks you about ${about ? cut(about) : 'a photo'}`,
    answer: (by, about) => `${by} followed your suggestion${about ? ` about ${cut(about)}` : ''}`,
    kept: (by, about) => `${by} looked at your suggestion${about ? ` about ${cut(about)}` : ''} and left it as it is`,
    'photo-added': (by, about) => `${by} put your photo${about ? ` "${cut(about)}"` : ''} on the site`,
    'photo-kept': (by, about) => `${by} did not add your photo${about ? ` "${cut(about)}"` : ''}`,
  },
  seeIt: (url) => `See it and answer: ${url}`,
  subject: (title) => `${title}: this week`,
  birthday: (who) => `${who}'s birthday`,
  wedding: (who) => `${and(who, 'and')}: wedding anniversary`,
  born: (year) => `Born ${year}`,
  married: (year) => `Married ${year}`,
};

const DA = {
  locale: 'da-DK',
  familyTree: 'Slægtstræet',
  birthdays: 'Fødselsdage i familien',
  hello: (name) => `Hej ${name}`,
  thisWeek: (title) => `Denne uge på ${title}.`,
  comingUp: 'DE NÆSTE DAGE',
  newOnSite: 'NYT PÅ SIDEN',
  turns: (who, years) => `${who} fylder ${years}`,
  anniversary: (who, years) => `${and(who, 'og')}: ${years} års bryllupsdag`,
  added: (by, name) => `${by} tilføjede ${name}`,
  changed: (by, name) => `${by} rettede oplysninger om ${name}`,
  addedToTree: (name) => `${name} blev føjet til træet`,
  found: (name, n, title) => `Forskningen fandt ${n === 1 ? 'noget' : `${n} ting`} om ${name}${title ? `: ${cut(title)}` : ''}`,
  story: (name) => `Livshistorien om ${name} er skrevet`,
  album: (by, title) => `${by} lavede albummet „${title}"`,
  file: (by, photo, title, people, n = 1) => `${by} tilføjede ${n > 1 ? `${n} ${photo ? 'billeder' : 'filer'}` : photo ? 'et billede' : 'en fil'}${title ? ` „${title}"` : ''}${people.length ? ` af ${people.join(', ')}` : ''}`,
  memory: (by, name, text) => `${by} skrev ${name ? `et minde om ${name}` : 'en kommentar til et billede'}: „${cut(text)}"`,
  named: (by, name) => `${by} fandt ${name} på et billede`,
  more: (n) => `… og ${n} mere.`,
  all: (url) => `Det hele: ${url}/#/whats-new`,
  why: (url) => `Du får denne e-mail, fordi du har bedt om den.${url ? ` Slå den fra på ${url}/#/account` : ' Slå den fra under Din konto på siden.'}`,
  someone: 'Nogen',
  notice: {
    reply: (by, about) => `${by} svarede dig${about ? ` om ${cut(about)}` : ''}`,
    comment: (by, about) => `${by} skrev en kommentar til ${about ? `billedet „${cut(about)}"` : 'et billede'}`,
    ask: (by, about) => `${by} spørger dig om ${about ? cut(about) : 'et billede'}`,
    answer: (by, about) => `${by} fulgte dit forslag${about ? ` om ${cut(about)}` : ''}`,
    kept: (by, about) => `${by} så på dit forslag${about ? ` om ${cut(about)}` : ''} og lod det stå, som det er`,
    'photo-added': (by, about) => `${by} har lagt dit billede${about ? ` "${cut(about)}"` : ''} på siden`,
    'photo-kept': (by, about) => `${by} har ikke tilføjet dit billede${about ? ` "${cut(about)}"` : ''}`,
  },
  seeIt: (url) => `Se det og svar: ${url}`,
  subject: (title) => `${title}: denne uge`,
  birthday: (who) => `${who} har fødselsdag`,
  wedding: (who) => `${and(who, 'og')}: bryllupsdag`,
  born: (year) => `Født ${year}`,
  married: (year) => `Gift ${year}`,
};

/** The words for a site language ("da", "da-DK" → Danish; anything else English). */
export const mailWords = (locale) => (/^da\b/i.test(locale || '') ? DA : EN);
