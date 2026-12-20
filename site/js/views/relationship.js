// "How are they related?": pick two people; the page says how the second is related to the first and
// shows the line between them through their nearest common ancestor (#/relationship?a=&b=).
import { html, debounce } from '../util.js';
import * as D from '../data.js';
import { personCard } from './person.js';
import { relationship, describe, toYou, stepWord } from '../relationship.js';

function sentence(rel, a, b) {
  const me = D.myPerson();
  if (me && a.id === me.id && rel) {
    if (rel.kind === 'self') return 'This is you.';
    const words = toYou(rel);
    return /^Your /.test(words) ? `${D.displayName(b)} is your ${words.slice(5)}.` : `${D.displayName(b)} is the ${words.charAt(0).toLowerCase()}${words.slice(1)}.`;
  }
  return describe(rel, D.displayName(a), D.displayName(b));
}

export function renderRelationship(app, params) {
  const chosen = { a: D.person(params.get('a')) || D.myPerson() || D.person(D.rootId()), b: D.person(params.get('b')) };
  app.innerHTML = String(html`<section class="panel rel-page" aria-labelledby="rel-h">
    <h1 id="rel-h" tabindex="-1">How are they related?</h1>
    <p class="muted">Choose two people. The line between them goes through their nearest common ancestor, by birth or adoption, or one marriage away.</p>
    <div class="rel-pick">
      ${['a', 'b'].map((side) => html`<div class="rel-who" data-side="${side}">
        <label for="rel-${side}">${side === 'a' ? 'From' : 'To'}</label>
        <input id="rel-${side}" type="search" autocomplete="off" placeholder="Type a name">
        <ul class="pe-found" role="listbox" aria-label="Matching people"></ul>
      </div>`)}
    </div>
    <div class="rel-out" aria-live="polite"></div>
  </section>`);
  const $ = (s) => app.querySelector(s);

  function draw() {
    for (const side of ['a', 'b']) $(`#rel-${side}`).value = chosen[side] ? D.displayName(chosen[side]) : '';
    const { a, b } = chosen;
    if (!a || !b) { $('.rel-out').innerHTML = String(html`<p class="muted">Choose ${a ? 'the second person' : 'two people'}.</p>`); return; }
    history.replaceState(null, '', `#/relationship?a=${encodeURIComponent(a.id)}&b=${encodeURIComponent(b.id)}`);
    const rel = relationship(a.id, b.id);
    const path = rel?.path || [];
    $('.rel-out').innerHTML = String(html`<p class="rel-answer">${sentence(rel, a, b)}</p>
      ${path.length > 1 ? html`<ol class="rel-path">${path.map((id, i) => html`<li class="${id === rel.ancestor ? 'rel-ca' : ''}">
        ${personCard(D.person(id), i ? `${stepWord(path[i - 1], id)} of ${D.givenName(D.person(path[i - 1])).split(' ')[0] || D.displayName(D.person(path[i - 1]))}` : 'from here')}
        ${id === rel.ancestor && rel.up && rel.down ? html`<span class="badge">common ancestor</span>` : ''}</li>`)}</ol>` : ''}`);
  }

  const root = $('.rel-page');
  root.addEventListener('input', debounce((e) => {
    const box = e.target.closest('.rel-who');
    if (!box) return;
    const q = e.target.value.trim();
    box.querySelector('.pe-found').innerHTML = String(html`${(q ? D.search(q, 8) : []).map((x) => html`<li role="option" tabindex="0" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
  }, 80));
  const choose = (li) => {
    const box = li.closest('.rel-who');
    chosen[box.dataset.side] = D.person(li.dataset.id);
    box.querySelector('.pe-found').innerHTML = '';
    draw();
  };
  root.addEventListener('click', (e) => { const li = e.target.closest('.pe-found li'); if (li) choose(li); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.pe-found li')) { e.preventDefault(); choose(e.target); } });
  draw();
}
