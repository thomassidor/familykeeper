// Adding people and changing their details (contributors and admins): the dialogs opened from a
// person's page. The server checks and stores every change (server/people.mjs) and logs who made it.
import { html, debounce, tidy } from '../util.js';
import * as D from '../data.js';
import { api, isLive, isAdmin } from '../api.js';
import { reloadTree } from '../app.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const DATE_HINT = 'For example 1901-03-02, 2 March 1901, 1901 or about 1900';

// the relation words people pick from, and what they mean to the server
const RELATIONS = [
  ['father', 'Father', 'parent', 'M'], ['mother', 'Mother', 'parent', 'F'], ['parent', 'Parent', 'parent', 'U'],
  ['partner', 'Husband, wife or partner', 'partner', null],
  ['son', 'Son', 'child', 'M'], ['daughter', 'Daughter', 'child', 'F'], ['child', 'Child', 'child', 'U'],
  ['brother', 'Brother', 'sibling', 'M'], ['sister', 'Sister', 'sibling', 'F'], ['sibling', 'Sibling', 'sibling', 'U'],
];

/** A modal dialog; resolves when it closes. `build(dialog, close)` fills and wires it. */
function modal(title, body, opener, build) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pe-dialog';
  dlg.setAttribute('aria-labelledby', 'pe-title');
  dlg.innerHTML = String(html`<div class="pe-head"><h2 id="pe-title">${title}</h2>
    <button type="button" class="btn btn-icon btn-quiet pe-close" aria-label="Close">×</button></div>${body}`);
  document.body.append(dlg);
  const close = () => dlg.close();
  dlg.querySelector('.pe-close').addEventListener('click', close);
  dlg.addEventListener('close', () => { dlg.remove(); opener?.focus?.(); });
  dlg.showModal();
  build(dlg, close);
  return dlg;
}

function fieldsHtml(f, { idPrefix = 'pe', isNew = false } = {}) {
  const id = (k) => `${idPrefix}-${k}`;
  const text = (k, label, extra = {}) => html`<label class="pe-field${extra.wide ? ' wide' : ''}" for="${id(k)}"><span>${label}</span>
    <input id="${id(k)}" name="${k}" value="${f[k] || ''}" autocomplete="off" ${extra.hint ? html`aria-describedby="${id(k)}-hint"` : ''} ${extra.placeholder ? html`placeholder="${extra.placeholder}"` : ''}>
    ${extra.hint ? html`<small id="${id(k)}-hint" class="muted">${extra.hint}</small>` : ''}</label>`;
  return html`<div class="pe-grid">
    ${text('given', 'Given names')}
    ${text('surname', 'Surname (at birth)')}
    ${text('marriedSurname', 'Married surname')}
    ${text('nickname', 'Nickname')}
    <fieldset class="pe-field pe-sex wide"><legend>Sex</legend>
      ${[['M', 'Male'], ['F', 'Female'], ['U', 'Unknown']].map(([v, l]) => html`<label><input type="radio" name="sex" value="${v}" ${f.sex === v ? 'checked' : ''}> ${l}</label>`)}
    </fieldset>
    ${text('birthDate', 'Born', { hint: DATE_HINT })}
    ${text('birthPlace', 'Birth place')}
    ${text('deathDate', 'Died', { hint: DATE_HINT })}
    ${text('deathPlace', 'Death place')}
    <label class="pe-check wide"><input type="checkbox" name="deceased" ${f.deceased ? 'checked' : ''}> Has died (also when the date is not known)</label>
    ${text('occupation', 'Occupation', { wide: true, hint: isNew ? 'Added to the life events.' : 'The latest occupation in the life events: change it here, or empty it to take it out.' })}
    <label class="pe-field wide" for="${id('about')}"><span>About</span>
      <textarea id="${id('about')}" name="about" rows="5">${f.about || ''}</textarea></label>
  </div>`;
}

function readFields(form) {
  const fd = new FormData(form);
  const out = {};
  for (const k of ['given', 'surname', 'marriedSurname', 'nickname', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'occupation', 'about']) out[k] = String(fd.get(k) ?? '');
  out.sex = String(fd.get('sex') || 'U');
  out.deceased = fd.get('deceased') === 'on';
  if (out.deathDate.trim() || out.deathPlace.trim()) out.deceased = true;
  return out;
}

const errorHtml = (e) => html`<p class="dt-bad">${e.message}</p>${e.data?.errors?.length ? html`<ul class="dt-bad small">${e.data.errors.map((x) => html`<li>${x}</li>`)}</ul>` : ''}`;

/** After a change: load the tree again when the site shows the database, else say when it will show. */
async function done(dlg, close, hash, msg) {
  if (isLive()) { close(); await reloadTree(hash); return; }
  dlg.querySelector('.pe-out').innerHTML = String(html`<p>${msg} It shows on the site after the next <code>familykeeper build</code>.</p>`);
  dlg.querySelector('.pe-actions').innerHTML = '<button type="button" class="btn btn-primary pe-ok">Close</button>';
  dlg.querySelector('.pe-ok').addEventListener('click', close);
}

/** Disable the form while a change is sent. Read its fields first: FormData skips disabled fields. */
function busy(form, on) { form.querySelectorAll('button, input, textarea, select').forEach((el) => { el.disabled = on; }); }

// ---------- edit ----------

export async function openEditPerson(p, opener) {
  const info = await api(`/api/people/${encodeURIComponent(p.id)}`);
  const f = info.fields;
  // places stored in capitals (as some imports have them) are shown as the page shows them; left
  // as shown, they are sent back as stored, so opening and saving the form changes nothing
  const shown = { ...f };
  for (const k of ['birthPlace', 'deathPlace']) if (typeof f[k] === 'string' && /\p{Lu}{2}/u.test(f[k]) && f[k] === f[k].toUpperCase()) shown[k] = tidy(f[k]);
  modal(`Edit ${D.displayName(p)}`, html`<form class="pe-form" novalidate>
      ${fieldsHtml(shown)}
      ${info.links.length ? html`<fieldset class="pe-links"><legend>Family links</legend>
        <p class="muted small">A link that is wrong can be taken out here; the people themselves stay in the tree.</p>
        <ul>${info.links.map((l) => html`<li><span>${l.label}</span>
          <button type="button" class="btn btn-small btn-quiet pe-unlink" data-family="${l.family}" data-role="${l.role}" aria-label="Take out the link: ${l.label}">Take out</button></li>`)}</ul>
      </fieldset>` : ''}
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions">
        <button type="submit" class="btn btn-primary">Save</button>
        <button type="button" class="btn pe-cancel">Cancel</button>
        <span class="pe-spacer"></span>
        ${info.canDelete ? html`<button type="button" class="btn btn-quiet dt-bad pe-delete">Remove person</button>` : ''}
      </div>
      ${info.edited ? html`<p class="muted small">Last changed on the site by ${info.edited.by || 'someone'}, ${when(info.edited.at)}.</p>` : ''}
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    dlg.querySelector('.pe-cancel').addEventListener('click', close);
    form.querySelector('[name=given]').focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fields = readFields(form);   // before the form is disabled: disabled fields are not read
      for (const k of ['birthPlace', 'deathPlace']) if (shown[k] !== f[k] && fields[k].trim() === shown[k]) fields[k] = f[k];
      busy(form, true); out.innerHTML = '';
      try {
        const r = await api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { fields } });
        if (r.unchanged) { close(); return; }
        await done(dlg, close, null, 'Saved.');
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
    dlg.querySelectorAll('.pe-unlink').forEach((b) => b.addEventListener('click', async () => {
      const label = b.closest('li').querySelector('span').textContent;
      if (!confirm(`Take out the link "${label}" for ${D.displayName(p)}? Nobody is removed from the tree; a family left with only one person goes. The change log keeps a record.`)) return;
      busy(form, true);
      try { await api(`/api/people/${encodeURIComponent(p.id)}/links/${encodeURIComponent(b.dataset.family)}/${b.dataset.role}`, { method: 'DELETE' }); await done(dlg, close, null, 'Link taken out.'); }
      catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    }));
    dlg.querySelector('.pe-delete')?.addEventListener('click', async () => {
      if (!confirm(`Remove ${D.displayName(p)} from the tree? Their family links go too, and a family left with only one person. The change log keeps a record of everything removed.`)) return;
      busy(form, true);
      const go = D.allParents(p)[0] || D.spouseFamilies(p).map((fam) => D.spouseIn(fam, p)).find(Boolean) || D.siblings(p).full[0];
      try { await api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); await done(dlg, close, go ? `#/person/${encodeURIComponent(go.id)}` : '#/', 'Removed.'); }
      catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

// ---------- add a relative ----------

export function openAddRelative(p, opener) {
  const spouseFams = D.spouseFamilies(p);
  const parentFams = (p.childOf || []).map((id) => D.family(id)).filter(Boolean);
  const famLabel = (fam) => { const sp = D.spouseIn(fam, p); return sp ? `with ${D.displayName(sp)}` : 'with no other parent recorded'; };
  const soloFams = spouseFams.filter((fam) => !D.spouseIn(fam, p) && (fam.children || []).length);
  const childrenLabel = (fam) => (fam.children || []).map((c) => D.person(c)).filter(Boolean).map(D.displayName).join(', ');
  const parentsLabel = (fam) => [D.person(fam.husband), D.person(fam.wife)].filter(Boolean).map(D.displayName).join(' and ') || 'unknown parents';
  const name = D.displayName(p);
  // a father or mother already in the tree is not offered again; the first open relation is picked
  const { father, mother } = D.parents(p);
  const taken = { father: father && D.displayName(father), mother: mother && D.displayName(mother), parent: father && mother ? 'both' : null };
  const first = RELATIONS.find(([v]) => !taken[v])?.[0];
  modal(`Add a relative of ${name}`, html`<form class="pe-form" novalidate>
      <div class="pe-grid">
        <label class="pe-field" for="pe-rel"><span>The new person is ${name}'s</span>
          <select id="pe-rel" name="rel">${RELATIONS.map(([v, l]) => html`<option value="${v}" ${taken[v] ? 'disabled' : ''} ${v === first ? 'selected' : ''}>${l}${!taken[v] ? '' : v === 'parent' ? ' (both are in the tree)' : ` (${taken[v]} is in the tree)`}</option>`)}</select></label>
        <label class="pe-field pe-family" for="pe-fam" hidden><span class="pe-fam-label">In which family</span><select id="pe-fam" name="family"></select></label>
        <fieldset class="pe-field pe-mode wide"><legend>Who</legend>
          <label><input type="radio" name="mode" value="new" checked> Someone new</label>
          <label><input type="radio" name="mode" value="existing"> Someone already in the tree</label>
        </fieldset>
        <div class="pe-existing wide" hidden>
          <label class="pe-field" for="pe-find"><span>Find them</span>
            <input id="pe-find" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="pe-found" placeholder="Type a name"></label>
          <ul id="pe-found" class="pe-found" role="listbox" aria-label="Matching people"></ul>
          <p class="pe-picked muted small" aria-live="polite"></p>
        </div>
      </div>
      <div class="pe-new">${fieldsHtml({ sex: 'M', surname: '' }, { idPrefix: 'pn', isNew: true })}</div>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">Add</button><button type="button" class="btn pe-cancel">Cancel</button></div>
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    const rel = form.querySelector('[name=rel]');
    const famWrap = form.querySelector('.pe-family'), famSel = form.querySelector('[name=family]');
    const newBox = form.querySelector('.pe-new'), oldBox = form.querySelector('.pe-existing');
    const find = form.querySelector('#pe-find'), found = form.querySelector('#pe-found'), picked = form.querySelector('.pe-picked');
    let existing = null;
    dlg.querySelector('.pe-cancel').addEventListener('click', close);

    const relation = () => RELATIONS.find((r) => r[0] === rel.value);
    function update() {
      const [, , as, sex] = relation();
      // which family: for a child, the other parent; for a parent or sibling, which parents
      let opts = [];
      if (as === 'child' && spouseFams.length) {
        opts = [...spouseFams.map((fam) => [fam.id, famLabel(fam)]), ['', 'with someone not in the tree']];
        form.querySelector('.pe-fam-label').textContent = 'Other parent';
      } else if ((as === 'parent' || as === 'sibling') && parentFams.length > 1) {
        opts = parentFams.map((fam) => [fam.id, `child of ${parentsLabel(fam)}`]);
        form.querySelector('.pe-fam-label').textContent = 'In which family';
      } else if (as === 'partner' && soloFams.length) {
        // children with no other parent recorded: is the partner their other parent, or a later partner?
        opts = [...soloFams.map((fam) => [fam.id, `yes, the other parent of ${childrenLabel(fam)}`]), ['new', 'no, a partner in a family of their own']];
        form.querySelector('.pe-fam-label').textContent = 'Parent of the children?';
      }
      famSel.innerHTML = String(html`${opts.map(([v, l]) => html`<option value="${v}">${l}</option>`)}`);
      famWrap.hidden = !opts.length;
      if (sex) form.querySelector(`[name=sex][value=${sex}]`).checked = true;
      // a child or sibling usually has the family's surname
      const sn = form.querySelector('#pn-surname');
      if (!sn.dataset.touched) sn.value = as === 'child' && p.sex === 'M' ? D.surname(p) : as === 'sibling' ? D.surname(p) : '';
      if (as === 'sibling' && !parentFams.length) out.innerHTML = String(html`<p class="muted">${name} has no parents in the tree yet. Add a parent first; siblings are added as their children.</p>`);
      else out.innerHTML = '';
    }
    form.querySelector('#pn-surname').addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
    rel.addEventListener('change', update);
    form.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', () => {
      const ex = form.querySelector('[name=mode]:checked').value === 'existing';
      newBox.hidden = ex; oldBox.hidden = !ex;
      (ex ? find : form.querySelector('#pn-given')).focus();
    }));
    const search = debounce(() => {
      const q = find.value.trim();
      const res = q ? D.search(q, 8).filter((x) => x.id !== p.id) : [];
      found.innerHTML = String(html`${res.map((x) => html`<li role="option" tabindex="-1" data-id="${x.id}" aria-selected="${existing === x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
      find.setAttribute('aria-expanded', String(Boolean(res.length)));
    }, 80);
    find.addEventListener('input', search);
    find.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); found.querySelector('li')?.focus(); } });
    found.addEventListener('keydown', (e) => {
      const li = e.target.closest('li');
      if (!li) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); (li.nextElementSibling || li).focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (li.previousElementSibling || find).focus(); }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); }
    });
    found.addEventListener('click', (e) => {
      const li = e.target.closest('li[data-id]');
      if (!li) return;
      existing = li.dataset.id;
      found.querySelectorAll('li').forEach((x) => x.setAttribute('aria-selected', String(x === li)));
      picked.textContent = `Picked: ${D.displayName(D.person(existing))} ${D.lifeYears(D.person(existing))}`;
    });
    update();
    rel.focus();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      out.innerHTML = '';
      const [, label, as] = relation();
      const relationBody = { to: p.id, as, ...(famWrap.hidden || !famSel.value ? {} : { family: famSel.value }) };
      const mode = form.querySelector('[name=mode]:checked').value;
      if (mode === 'existing' && !existing) { out.innerHTML = String(html`<p class="dt-bad">Find and pick the person first.</p>`); return; }
      const body = mode === 'existing' ? { existing, relation: relationBody } : { fields: readFields(form), relation: relationBody };
      busy(form, true);
      try {
        const r = await api('/api/people', { method: 'POST', body });
        await done(dlg, close, `#/person/${encodeURIComponent(mode === 'existing' ? p.id : r.id)}`, `Added as ${label.toLowerCase()}.`);
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

// ---------- history ----------

const FIELD = { given: 'given names', surname: 'surname', marriedSurname: 'married surname', nickname: 'nickname', sex: 'sex', birthDate: 'birth date',
  birthPlace: 'birth place', deathDate: 'death date', deathPlace: 'death place', deceased: 'has died', occupation: 'occupation', about: 'about',
  marriage: 'marriage', engagement: 'engagement', divorce: 'divorce' };
const show = (v) => (v === true ? 'yes' : v === false ? 'no' : v === '' || v == null ? '(empty)' : String(v).length > 80 ? `${String(v).slice(0, 80)}…` : String(v));

/**
 * One audit row about a person, as a short line (also used by Admin → Change log). forId: the person whose
 * history this is, when the row is about a relative added or linked to them, or a family of theirs.
 */
export function personChange(r, forId = null) {
  const d = r.detail || {};
  const changes = Object.entries(d.changes || d.fields || {}).map(([k, c]) => html`<li>${FIELD[k] || k}: ${r.action === 'person.add' ? show(c.to) : html`${show(c.from)} → <strong>${show(c.to)}</strong>`}</li>`);
  const relative = forId && r.entity === 'person' && r.entity_id !== forId;
  const what = d.restored ? 'put back in the tree'
    : r.action === 'family.update' ? `changed the family of ${(d.names || []).join(' and ') || 'this person'}`
    : relative && r.action === 'person.add' ? `added ${d.name || 'someone'} as ${d.relation?.as || 'a relative'}`
    : relative && r.action === 'person.link' ? `linked ${d.name || 'someone'} as ${d.relation?.as || 'a relative'}`
    : {
      'person.add': `added${d.linked ? ` as ${d.linked}` : ''}`,
      'person.link': `linked as ${d.linked || 'a relative'}`,
      'person.update': 'changed',
      'person.delete': 'removed from the tree',
      'person.unlink': `taken out of a family${d.unlinked ? ` (was ${d.unlinked})` : ''}`,
    }[r.action] || r.action;
  return { what, changes: changes.length ? html`<ul class="pe-changes">${changes}</ul>` : '', why: d.why ? html`<p class="muted small">Why: ${d.why}</p>` : '' };
}

/** "Undo" for a logged change that can be undone, or a note that it was (with the server's answer from /api/â€¦/history or /api/admin/log). */
export function undoHtml(r) {
  return html`${r.detail?.reverts ? html` <span class="muted small">(undid change #${r.detail.reverts})</span>` : ''}${r.undoneBy ? html` <span class="badge">undone</span>` : ''}${r.canUndo ? html` <button type="button" class="btn btn-small btn-quiet" data-undo="${r.id}">Undo</button>` : ''}`;
}

/**
 * Undo buttons in `root`: ask, undo the change (POST /api/revert/<id>), then after(result). A refusal
 * (changed again since, already undone) is shown beside the button.
 */
export function bindUndo(root, after) {
  root.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Undo this change? It is put back as it was before, as a new change in the log.')) return;
    b.disabled = true;
    try {
      const r = await api(`/api/revert/${b.dataset.undo}`, { method: 'POST' });
      await after(r);
    } catch (err) {
      b.disabled = false;
      b.insertAdjacentHTML('afterend', String(html` <span class="dt-bad small">${err.message}</span>`));
    }
  }));
}

export async function openHistory(p, opener) {
  const { history } = await api(`/api/people/${encodeURIComponent(p.id)}/history`);
  modal(`Changes to ${D.displayName(p)}`, html`${history.length ? html`<ol class="pe-history">${history.map((r) => {
    const c = personChange(r, p.id);
    return html`<li><div><strong>${r.actorName}</strong> ${c.what} <span class="muted small">${when(r.at)}</span>${undoHtml(r)}</div>${c.changes}${c.why}</li>`;
  })}</ol>` : html`<p class="muted">No changes made on the site yet.</p>`}
    ${isAdmin() ? html`<p class="small"><a href="#/admin/log?person=${encodeURIComponent(p.id)}">Open in the change log</a></p>` : ''}`, opener, (dlg, close) => {
    bindUndo(dlg, async () => {
      close();
      if (isLive()) await reloadTree();
      const again = D.person(p.id);
      if (again) openHistory(again, opener); else location.hash = '#/';
    });
  });
}
