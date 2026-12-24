// To do (contributors and admins): what waits, each linking to where it is answered (core/inbox.mjs): first what stands
// still until someone decides, then what can be done whenever there is time. The family's suggestions and the photos
// they sent are answered here. What may be wrong in the tree itself is on To review (tree-checks.js).
import { html, t, tn, dayAndTime } from '../util.js';
import * as D from '../data.js';
import { refreshInbox } from '../header.js';
import { api, at } from '../api.js';
import { peoplePicker } from './person-edit.js';
import { inboxLists } from './inbox-list.js';

export async function renderTodo(app) {
  app.innerHTML = String(html`<section class="panel todo-page" aria-labelledby="td-h"><h1 id="td-h" tabindex="-1">${t('To do')}</h1>
    <p class="muted">${t('Everything that waits for you, the most important first.')}</p>
    <div class="td-body"><p class="muted">${t('Checking…')}</p></div></section>`);
  let [st, { items: asked }, { items: sent }] = await Promise.all([api('/api/checks'), api('/api/suggestions'), api('/api/offers')]);
  const OWN = ['suggestions', 'offers'];   // these stand on this page itself
  let answering = null;   // { id, status }: a suggestion being answered
  const root = app.querySelector('.todo-page');

  const suggestions = () => html`<section class="td-else" aria-labelledby="td-s"><h2 id="td-s">${t('Suggestions from the family')}</h2>
    <ol class="td-sugg">${asked.map((x) => html`<li data-s="${x.id}">
      <p><strong>${x.author}</strong> · ${x.kind === 'person' ? html`<a href="#/person/${encodeURIComponent(x.subject)}">${x.label || x.subject}</a>` : html`<a href="${D.photoHref(x.subject)}">${x.label ? `“${x.label}”` : t('a photo')}</a>`} <span class="muted small">${dayAndTime(x.at)}</span></p>
      <blockquote class="wn-quote">${x.body}</blockquote>
      ${answering?.id === x.id ? html`<form class="td-answer"><label for="td-a">${answering.status === 'done' ? t('It is put right. A few words to {name} (optional)', { name: x.author }) : t('Left as it is. Tell {name} why (optional)', { name: x.author })}</label>
        <textarea id="td-a" name="answer" rows="2" maxlength="3000"></textarea><p><button class="btn btn-small btn-primary">${t('Send')}</button> <button type="button" class="btn btn-small btn-quiet" data-s-cancel>${t('Cancel')}</button></p></form>`
        : html`<p><button type="button" class="btn btn-small" data-s-answer="done">${t('I have put it right')}</button> <button type="button" class="btn btn-small btn-quiet" data-s-answer="declined">${t('Leave it as it is')}</button></p>`}</li>`)}</ol></section>`;

  // photos viewers sent (core/offers.mjs): put on the site, corrected first if need be, or left out
  const pickers = new Map();
  const offers = () => html`<section class="td-else" aria-labelledby="td-o"><h2 id="td-o">${t('Photos from the family')}</h2>
    <ol class="td-offers">${sent.map((o) => { const src = (size) => at(`/data/${o.path.split('/').map(encodeURIComponent).join('/')}${size}`); return html`<li data-o="${o.id}">
      <a class="pm-thumb" href="${src('')}" target="_blank" rel="noopener"><img src="${src('?thumb=sm')}" alt="${o.caption || t('Photo')}" loading="lazy"></a>
      <form class="pe-form td-offer"><p><strong>${o.author}</strong> <span class="muted small">${dayAndTime(o.at)}</span></p>
        <label class="pe-field"><span>${t('What it shows')}</span><textarea name="caption" rows="2" maxlength="2000">${o.caption}</textarea></label>
        <label class="pe-field"><span>${t('When')}</span><input name="date" value="${o.date}" maxlength="100"></label>
        <div class="pm-people"></div>
        <p class="td-row"><button class="btn btn-small btn-primary">${t('Put it on the site')}</button> <button type="button" class="btn btn-small btn-quiet" data-o-no>${t('Leave it out')}</button> <span class="td-out small" aria-live="polite"></span></p>
      </form></li>`; })}</ol></section>`;
  async function answerOffer(id, li, body) {
    li.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await api(`/api/offers/${id}`, { method: 'POST', body });
      sent = sent.filter((o) => o.id !== id);
      pickers.delete(id);
      li.remove();
      if (!sent.length) root.querySelector('.td-offers')?.closest('section').remove();
      refreshInbox(true);
    } catch (err) { li.querySelector('.td-out').innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); li.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
  }

  function draw() {
    // what was being typed about a photo stays when the page is drawn again
    const kept = root.querySelector('.td-offers')?.closest('section');
    const { waiting, later } = inboxLists({ ...st.inbox, rows: st.inbox.rows.filter((r) => !OWN.includes(r.id)) });
    root.querySelector('.td-body').innerHTML = String(html`
      ${asked.length ? suggestions() : ''}${sent.length ? offers() : ''}
      ${asked.length + sent.length && !st.inbox.rows.some((r) => r.tier === 'answer' && !OWN.includes(r.id)) ? '' : waiting}${later}
      ${st.items.length ? html`<ul class="td-rows"><li><a href="#/review/tree">${tn(st.items.length, '{n} thing in the tree to check', '{n} things in the tree to check')}</a></li></ul>` : ''}
      ${st.warnings.length ? html`<details class="td-group"><summary><strong>${t('Warnings from the last build')}</strong> <span class="count">${st.warnings.length}</span></summary>
        <ul class="td-list">${st.warnings.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}`);
    const now = root.querySelector('.td-offers')?.closest('section');
    if (now && kept) now.replaceWith(kept);
    else for (const o of now ? sent : []) pickers.set(o.id, peoplePicker(now.querySelector(`[data-o="${o.id}"] .pm-people`), o.people.filter((id) => D.person(id)), t('Who is in it')));
  }

  root.addEventListener('submit', async (e) => {
    if (e.target.matches('.td-offer')) {
      e.preventDefault();
      const li = e.target.closest('[data-o]'), id = Number(li.dataset.o);
      await answerOffer(id, li, { add: true, caption: e.target.caption.value, date: e.target.date.value, people: pickers.get(id)?.get() || [] });
      return;
    }
    if (!e.target.matches('.td-answer')) return;
    e.preventDefault();
    try {
      await api(`/api/suggestions/${answering.id}`, { method: 'PATCH', body: { status: answering.status, answer: e.target.answer.value } });
      asked = asked.filter((x) => x.id !== answering.id);
      answering = null;
      draw(); refreshInbox(true);
    } catch (err) { alert(err.message); }
  });
  root.addEventListener('click', async (e) => {
    const no = e.target.closest('[data-o-no]');
    if (no) {
      const li = no.closest('[data-o]'), o = sent.find((x) => x.id === Number(li.dataset.o));
      const why = prompt(t('Leave this photo out? Tell {name} why, if you like.', { name: o.author }), '');
      if (why !== null) await answerOffer(o.id, li, { add: false, answer: why });
      return;
    }
    const sa = e.target.closest('[data-s-answer]');
    if (sa) { answering = { id: Number(sa.closest('[data-s]').dataset.s), status: sa.dataset.sAnswer }; draw(); root.querySelector('#td-a').focus(); return; }
    if (e.target.closest('[data-s-cancel]')) { answering = null; draw(); return; }
  });
  draw();
}
