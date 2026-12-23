// Small dialogs for saying something to someone on the site: "Something wrong?" (a suggestion, which waits
// on To do) and asking somebody in the family about a photo or a person (server/talk-api.mjs).
import { html, t } from '../util.js';
import * as D from '../data.js';
import { api } from '../api.js';
import { modal, busy } from './person-edit.js';
import { shareLink } from './photo.js';

const hrefOf = (x) => (x.photo ? D.photoHref(x.photo) : `#/person/${encodeURIComponent(x.person)}`);
const thanks = (dlg, text) => {
  dlg.querySelector('form').innerHTML = String(html`<p>${text}</p><div class="pe-actions"><button type="button" class="btn btn-primary pe-ok">${t('Close')}</button></div>`);
  const b = dlg.querySelector('.pe-ok');
  b.addEventListener('click', () => dlg.close());
  b.focus();
};

/** x: { person | photo, name } */
export function openSuggest(x, opener) {
  modal(t('Something wrong or missing?'), html`<form class="pe-form" novalidate>
      <p class="muted">${t('Write what should be different about {name}, and how you know it if you can. Those who look after the tree see it and answer you.', { name: x.name })}</p>
      <label class="pe-field"><span>${t('What is wrong, or missing?')}</span><textarea name="body" rows="5" maxlength="3000"></textarea></label>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">${t('Send')}</button><button type="button" class="btn pe-cancel">${t('Cancel')}</button></div></form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    dlg.querySelector('.pe-cancel').addEventListener('click', close);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = form.elements.body.value;
      busy(form, true);
      try {
        await api('/api/suggestions', { method: 'POST', body: { ...(x.photo ? { photo: x.photo } : { person: x.person }), body } });
        thanks(dlg, t('Thank you. You will see the answer under “For you” on What\'s new.'));
      } catch (err) { dlg.querySelector('.pe-out').innerHTML = String(html`<p class="dt-bad">${err.message}</p>`); busy(form, false); }
    });
    form.elements.body.focus();
  });
}

export async function openAsk(x, opener) {
  const { people } = await api('/api/ask');
  modal(x.photo ? t('Ask about this photo') : t('Ask about {name}', { name: x.name }), html`<form class="pe-form" novalidate>
      ${people.length ? html`<label class="pe-field"><span>${t('Who may know?')}</span><select name="to" required><option value="">${t('Choose someone')}</option>${people.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label>
      <label class="pe-field"><span>${t('Your question')}</span><textarea name="text" rows="3" maxlength="1000">${x.photo ? t('Do you know who this is, or where and when it was?') : t('What do you remember about {name}?', { name: x.name })}</textarea></label>
      <p class="muted small">${t('They see it when they visit the site, and by e-mail if they asked for that.')}</p>`
      : html`<p>${t('Nobody else has a user here yet.')}</p>`}
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions">${people.length ? html`<button type="submit" class="btn btn-primary">${t('Ask')}</button>` : ''}<button type="button" class="btn" data-link>${t('Send the link yourself')}</button><button type="button" class="btn pe-cancel">${t('Cancel')}</button></div></form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form'), out = dlg.querySelector('.pe-out');
    dlg.querySelector('.pe-cancel').addEventListener('click', close);
    dlg.querySelector('[data-link]').addEventListener('click', () => shareLink(hrefOf(x), form.elements.text?.value || x.name, out));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const to = form.elements.to.value, text = form.elements.text.value;
      if (!to) { form.elements.to.focus(); return; }
      busy(form, true);
      try {
        const r = await api('/api/ask', { method: 'POST', body: { ...(x.photo ? { photo: x.photo } : { person: x.person }), to, text } });
        thanks(dlg, x.photo ? t('{name} has your question. The answer comes as a comment on the photo, and under “For you”.', { name: r.name }) : t('{name} has your question. The answer comes as a memory on the page, and under “For you”.', { name: r.name }));
      } catch (err) { out.innerHTML = String(html`<p class="dt-bad">${err.message}</p>`); busy(form, false); }
    });
  });
}
