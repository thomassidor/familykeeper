// Rules engine for dating photos. It turns everything known about a photo into "constraints"
// (year ranges with a strength), then picks the years that satisfy the most weight.
//
// Where the evidence comes from:
//   - the tree: birth, death and marriage years, and who the siblings are
//   - the photo's file and source data: camera/scanner dates (EXIF), the source's date, upload year
//   - tags placed by hand (who is where in the photo)
//   - the AI's observations (apparent ages, written dates, print type, clothing, occasion);
//     the AI only reports what it sees — the deductions are made here, so they can be checked
//   - a date set by hand, which always wins
//
// Each rule says why it applies, so the admin page can show the reasoning.

export const WEIGHT = { hard: Infinity, decisive: 8, strong: 5, medium: 3, weak: 1 };
const MIN_YEAR = 1750;

const possessive = (s) => (/^the /.test(s) ? `${s}'s` : /s$/i.test(s) ? `${s}'` : `${s}'s`);
const SCANNER = /scan|perfection|canoscan|epson|vuescan|silverfast|hp.?scan|plustek|nikon super ?coolscan|reflecta/i;
const DIGITAL_CAMERA = /canon|nikon|olympus|sony|panasonic|fujifilm|fuji|samsung|apple|iphone|pentax|kodak|minolta|casio|leica|huawei|xiaomi|google|oneplus|motorola|lg|htc|ricoh|sigma|nokia|sanyo|konica/i;

const iou = (a, b) => {
  if (!a || !b || a.x == null || b.x == null) return 0;
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const uni = a.w * a.h + b.w * b.h - inter;
  return uni > 0 ? inter / uni : 0;
};
const yearOf = (s) => { const m = String(s || '').match(/^(\d{4})/); return m ? +m[1] : null; };
const span = (from, to) => (from === to ? `${from}` : `${from ?? '…'}–${to ?? '…'}`);

/**
 * @param {object} input
 *   photo   catalogue entry (sourceTagged, sourceDate, sourceLabel, uploadedYear, legacyEstimate, title, key)
 *   exif    camera data from the file or null
 *   tags    rows from photo_tags for this photo
 *   manual  row from photo_dates or null; with source 'rejected' it is an estimate an admin turned down, which
 *           is not used again as long as the evidence gives the same one
 *   run     latest dating run (with .observations) or null
 *   life(id) → {id, name, sex, birth, death}
 *   familiesAsParent(id) → [{id, parents, marriage, children:[life]}]
 *   nowYear
 */
export function datePhoto(input) {
  const { photo, exif, tags = [], run, life, familiesAsParent } = input;
  const turnedDown = input.manual?.source === 'rejected' ? input.manual : null;
  const manual = turnedDown ? null : input.manual;
  const nowYear = input.nowYear || new Date().getFullYear();
  const obs = run?.observations || null;
  const C = [];
  const add = (c) => { C.push({ id: `${c.rule}${C.filter((x) => x.rule === c.rule).length || ''}`, ...c }); };

  const subject = obs?.subject || null;                    // people | place_or_object | gravestone | document | graphic
  const showsLivingPeople = !subject || subject === 'people';
  const legacy = photo.legacyEstimate;
  // a copy (scan or re-photo of an older print): its file and source dates only date the copy
  const refs = obs?.refs || {};
  const legacyImplausible = legacy?.sourceDatePlausible === false || legacy?.geniDatePlausible === false;
  const isCopy = obs ? Boolean(obs.isCopyOfOlderPhoto) : legacyImplausible;
  const src = photo.sourceLabel || 'the source';

  const present = new Map();   // id -> {id, via:Set, ageMin, ageMax, identification}
  if (obs && obs.isPhotograph === false) {
    return finish({ status: 'not-a-photo', note: obs.notes || 'Not a photograph (a drawing, graphic or coat of arms).' });
  }

  // ---------- who is in the photo ----------
  const rejected = new Set(tags.filter((t) => t.status === 'rejected' && t.person_id).map((t) => t.person_id));
  const mark = (id, via, extra = {}) => {
    if (!id || rejected.has(id) || !life(id)) return;
    const e = present.get(id) || { id, via: new Set() };
    e.via.add(via);
    Object.assign(e, extra);
    present.set(id, e);
  };
  for (const t of tags) if (t.status === 'confirmed' && t.person_id) mark(t.person_id, 'tag');
  for (const id of photo.sourceTagged || []) mark(id, `tagged on ${src}`);
  for (const p of obs?.people || []) {
    let id = p.ref ? refs[p.ref] : null;
    let identification = p.identification;
    // a person tagged by hand at the same place overrides the AI's identification
    const box = p.boxNorm || null;
    const byTag = box && tags.find((t) => t.status === 'confirmed' && t.person_id && iou(t, box) > 0.3);
    if (byTag) { id = byTag.person_id; identification = 'certain'; }
    if (!id || (identification !== 'certain' && identification !== 'likely' && identification !== 'guess')) continue;
    mark(id, 'ai', { ageMin: p.ageMin, ageMax: p.ageMax, identification, how: p.how || '' });
  }
  const sure = (e) => e.via.has('tag') || (e.via.has('ai') && e.identification !== 'guess');

  // ---------- a date set by hand ----------
  if (manual) {
    const from = manual.from_year ?? manual.year, to = manual.to_year ?? manual.year;
    add({ rule: 'manual', strength: 'hard', from, to, label: manual.source === 'accepted' ? 'Estimate accepted by an admin' : 'Date set by an admin', detail: manual.note || '' });
  }

  // ---------- file and source data ----------
  if (photo.uploadedYear) add({ rule: 'upload', strength: 'hard', from: null, to: photo.uploadedYear, label: `Uploaded to ${src} in ${photo.uploadedYear}`, detail: 'A photo cannot be taken after it was uploaded.' });

  const exifYear = yearOf(exif?.taken) ?? yearOf(exif?.digitized);
  const fileYear = exifYear ?? yearOf(exif?.modified);
  const scannerFile = exif && (SCANNER.test(`${exif.make || ''} ${exif.model || ''} ${exif.software || ''}`));
  const cameraFile = exif && !scannerFile && exifYear && DIGITAL_CAMERA.test(`${exif.make || ''} ${exif.model || ''}`);
  if (fileYear) add({ rule: 'file', strength: 'hard', from: null, to: fileYear, label: `The image file existed in ${fileYear}`, detail: `${exif.make || exif.software || 'File'} ${exif.model || ''} date ${exif.taken || exif.digitized || exif.modified}`.trim() });
  if (cameraFile && !isCopy) {
    add({ rule: 'camera', strength: 'strong', from: exifYear, to: exifYear, label: `Camera date ${exif.taken || exif.digitized}`, detail: `Taken with a ${[exif.make, exif.model].filter(Boolean).join(' ')}; camera clocks are usually right but can be off.` });
  }

  const srcY = photo.sourceDate?.year;
  if (srcY) {
    const scanDate = isCopy || scannerFile || (!obs && legacyImplausible) || (obs?.sourceDateIsScanDate ?? obs?.geniDateIsScanDate) === true;
    add({ rule: 'source-upper', strength: 'strong', from: null, to: srcY, label: `${possessive(src)} date ${photo.sourceDate.raw}`, detail: 'A source\'s date is when the photo or its scan was made, so the photo is no later.' });
    if (!scanDate) add({ rule: 'source', strength: 'medium', from: srcY, to: srcY, label: `${possessive(src)} date ${photo.sourceDate.raw} as the date taken`, detail: 'Often the real date for digital photos, but often a scan date for old ones.' });
  }

  // ---------- written dates and the occasion ----------
  for (const w of obs?.writtenDates || []) {
    if (!w.year) continue;
    const who = w.personRef && refs[w.personRef] ? life(refs[w.personRef])?.name : null;
    if (w.refersTo === 'photo') {
      add({ rule: 'written', strength: 'decisive', from: w.year, to: w.year, label: `Written on the photo: "${w.text}"`, detail: w.where || '' });
    } else if (w.refersTo === 'unclear' || !w.refersTo) {
      add({ rule: 'written-unclear', strength: 'medium', from: w.year, to: w.year, label: `Written on the photo: "${w.text}" (may not be the date taken)`, detail: w.where || '' });
    } else {
      // a birth or other event date: the photo is no earlier than it
      add({ rule: 'written-event', strength: 'strong', from: w.year, to: null,
        label: `"${w.text}" is ${w.refersTo === 'birth' ? 'a birth date' : 'the date of an event'}${who ? ` (${who})` : ''}`,
        detail: `Written ${w.where || 'on the photo'}; the photo was taken at or after ${w.year}.`, person: w.personRef ? refs[w.personRef] : undefined });
    }
  }

  // ---------- the people ----------
  // a birth date written on the photo stands in for a birth year the tree does not have
  const writtenBirth = new Map((obs?.writtenDates || []).filter((w) => w.refersTo === 'birth' && w.year && w.personRef && refs[w.personRef]).map((w) => [refs[w.personRef], w.year]));
  for (const e of present.values()) {
    const L0 = life(e.id);
    const L = L0.birth == null && writtenBirth.has(e.id) ? { ...L0, birth: writtenBirth.get(e.id), birthFromPhoto: true } : L0;
    if (!showsLivingPeople) continue;
    const strength = sure(e) ? 'hard' : 'strong';
    if (L.birth && !L.birthFromPhoto) add({ rule: 'born', strength, from: L.birth, to: null, label: `${L.name} was born in ${L.birth}`, detail: `In the photo (${[...e.via].join(', ')}), so it was taken after the birth.`, person: e.id });
    if (L.death) add({ rule: 'died', strength, from: null, to: L.death, label: `${L.name} died in ${L.death}`, detail: `Shown alive (${[...e.via].join(', ')}), so taken before the death.`, person: e.id });
    if (L.birth && Number.isFinite(e.ageMin) && Number.isFinite(e.ageMax)) {
      const child = e.ageMax <= 16;
      const strengthAge = e.identification === 'guess' ? 'weak' : child ? 'strong' : 'medium';
      add({ rule: 'age', strength: strengthAge, from: L.birth + e.ageMin, to: L.birth + e.ageMax,
        label: `${L.name} looks ${e.ageMin === e.ageMax ? e.ageMin : `${e.ageMin}–${e.ageMax}`}`,
        detail: `Born ${L.birth}${L.birthFromPhoto ? ' (the date written on the photo; not in the tree)' : ''} + apparent age. ${e.how || ''}`.trim(), person: e.id });
    }
  }

  // Family photo without the youngest children: probably taken before they were born.
  if (showsLivingPeople) {
    const familyPhoto = !obs || obs.groupKind === 'family_group' || obs.groupKind === 'group';
    const seen = new Set();
    for (const e of present.values()) {
      for (const f of familiesAsParent(e.id)) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        const inPhoto = f.children.filter((c) => present.has(c.id));
        const needed = obs ? 1 : 2;   // without the AI's view, ask for two tagged children to call it a family photo
        if (!familyPhoto || inPhoto.length < needed) continue;
        const youngest = Math.max(...inPhoto.map((c) => c.birth ?? -Infinity));
        if (!Number.isFinite(youngest)) continue;
        const missing = f.children.filter((c) => !present.has(c.id) && c.birth != null && c.birth > youngest
          && !(c.death != null && c.death - c.birth <= 2));   // a baby who died young would be missing anyway
        if (!missing.length) continue;
        const first = missing[0];
        const parentsShown = f.parents.filter((id) => present.has(id)).map((id) => life(id)?.name).join(' and ');
        add({ rule: 'missing-child', strength: 'medium', from: null, to: first.birth,
          label: `${first.name} (born ${first.birth}) is not in this photo`,
          detail: `${parentsShown || 'The parents'} with ${inPhoto.length} of their children; the younger ${missing.length > 1 ? `${missing.length} children are` : 'child is'} missing, so the photo is probably from before ${first.birth}.`,
          person: first.id });
      }
    }
  }

  // Occasions that pin the date to a known event.
  if (obs?.occasion === 'wedding' && showsLivingPeople) {
    for (const e of present.values()) {
      for (const f of familiesAsParent(e.id)) {
        if (f.marriage && f.parents.length === 2 && f.parents.every((id) => present.has(id))) {
          add({ rule: 'wedding', strength: 'strong', from: f.marriage, to: f.marriage, label: `Wedding photo; the couple married in ${f.marriage}`, detail: f.parents.map((id) => life(id)?.name).join(' and ') });
          break;
        }
      }
    }
  }
  if (obs?.occasion === 'confirmation' && showsLivingPeople) {
    for (const e of present.values()) {
      const L = life(e.id);
      if (L.birth && (e.ageMax ?? 99) <= 17) add({ rule: 'confirmation', strength: 'strong', from: L.birth + 13, to: L.birth + 15, label: `Confirmation photo of ${L.name}`, detail: 'Confirmation is usually at 13–15.', person: e.id });
    }
  }

  // ---------- how the photo looks ----------
  if (obs?.process?.from || obs?.process?.to) add({ rule: 'process', strength: 'weak', from: obs.process.from, to: obs.process.to, label: 'Print and photo type', detail: obs.process.description || '' });
  if (obs?.setting?.from || obs?.setting?.to) add({ rule: 'setting', strength: 'weak', from: obs.setting.from, to: obs.setting.to, label: 'Clothes, hair and setting', detail: obs.setting.description || '' });
  if (obs?.overall?.year) add({ rule: 'overall', strength: 'weak', from: obs.overall.from ?? obs.overall.year, to: obs.overall.to ?? obs.overall.year, label: 'AI overall impression', detail: obs.overall.reasoning || '' });

  // An earlier analysis (agents' results merged into tree.json) counts only until the AI has looked.
  if (!obs && legacy?.year) {
    add({ rule: 'earlier', strength: legacy.confidence === 'confirmed' ? 'decisive' : 'medium', from: legacy.from ?? legacy.year, to: legacy.to ?? legacy.year,
      label: `Earlier analysis: ${legacy.label || `c. ${legacy.year}`}`, detail: legacy.basis || '' });
  }

  return finish({ status: 'dated' });

  // ---------- combine ----------
  function finish(extra) {
    const presentList = [...present.values()].map((e) => ({ id: e.id, name: life(e.id)?.name, via: [...e.via], ageMin: e.ageMin ?? null, ageMax: e.ageMax ?? null }));
    if (extra.status === 'not-a-photo') return { key: photo.key, status: 'not-a-photo', note: extra.note, estimate: null, hard: null, constraints: C, present: presentList };

    // hard bounds
    let lo = MIN_YEAR, hi = nowYear;
    const hard = C.filter((c) => c.strength === 'hard');
    for (const c of hard) { if (c.from != null) lo = Math.max(lo, c.from); if (c.to != null) hi = Math.min(hi, c.to); }
    let hardConflict = false;
    if (lo > hi) {           // contradicting hard facts (usually a wrong tag): fall back to the widest view
      hardConflict = true;
      lo = Math.min(...hard.map((c) => c.from ?? Infinity), nowYear); hi = Math.max(...hard.map((c) => c.to ?? -Infinity), MIN_YEAR);
      if (lo > hi) [lo, hi] = [hi, lo];
    }
    // limits for display: the hard facts plus the life dates of everyone tagged (when they agree)
    let llo = lo, lhi = hi;
    for (const c of C) if (c.rule === 'born' || c.rule === 'died') { if (c.from != null) llo = Math.max(llo, c.from); if (c.to != null) lhi = Math.min(lhi, c.to); }
    const limits = llo <= lhi ? { from: llo, to: lhi } : { from: lo, to: hi };
    for (const c of C) c.satisfied = null;
    for (const c of hard) c.satisfied = !hardConflict || ((c.from ?? -Infinity) <= hi && (c.to ?? Infinity) >= lo);

    // score each year by the weight of the soft constraints it satisfies
    const soft = C.filter((c) => c.strength !== 'hard');
    const inC = (c, y) => (c.from == null || y >= c.from) && (c.to == null || y <= c.to);
    let best = -1, years = [];
    for (let y = lo; y <= hi; y++) {
      const s = soft.reduce((a, c) => a + (inC(c, y) ? WEIGHT[c.strength] : 0), 0);
      if (s > best) { best = s; years = [y]; } else if (s === best) years.push(y);
    }
    // the block of top-scoring years (if the top is split, take the span and call it uncertain)
    let from = years[0], to = years[years.length - 1];
    const split = years.length !== to - from + 1;
    for (const c of soft) c.satisfied = (c.from == null || c.from <= to) && (c.to == null || c.to >= from);
    // a constraint that only overlaps part of a split block is not "satisfied" in a useful sense
    const sat = soft.filter((c) => c.satisfied && (c.from != null || c.to != null));
    const ranged = sat.filter((c) => c.from != null && c.to != null);

    const manualC = C.find((c) => c.rule === 'manual');
    const writtenOK = sat.some((c) => c.rule === 'written' || (c.rule === 'earlier' && c.strength === 'decisive'));
    const evidence = sat.filter((c) => c.strength !== 'weak' && c.rule !== 'source-upper');
    const independent = new Set(evidence.map((c) => (c.rule === 'age' ? `age:${c.person}` : c.rule)));
    const conflicts = soft.filter((c) => !c.satisfied && WEIGHT[c.strength] >= WEIGHT.medium);
    const preciseStrong = evidence.some((c) => WEIGHT[c.strength] >= WEIGHT.strong && c.from != null && c.to != null && c.to - c.from <= 5);

    let confidence, year;
    if (manualC) {
      from = manualC.from; to = manualC.to; year = Math.round((from + to) / 2);
      confidence = 'confirmed';
    } else if (!ranged.length || best <= 0) {
      return { key: photo.key, status: 'undated', estimate: null, hard: limits, hardConflict, constraints: C, present: presentList, conflicts: conflicts.length };
    } else {
      // weighted centre of the satisfied ranged constraints, kept inside the block
      let sw = 0, sy = 0;
      for (const c of ranged) {
        const a = Math.max(c.from, from), b = Math.min(c.to, to);
        sw += WEIGHT[c.strength]; sy += WEIGHT[c.strength] * (a + b) / 2;
      }
      year = Math.min(to, Math.max(from, Math.round(sy / sw)));
      if (writtenOK) confidence = 'confirmed';
      else if (independent.size >= 2 && to - from <= 10 && !split) confidence = 'probable';
      // one strong, precise piece of evidence (an original camera file's date, a young child's age) is enough
      // when nothing of weight disagrees and the range stays narrow
      else if (preciseStrong && to - from <= 4 && !split) confidence = 'probable';
      else confidence = 'possible';
      if (confidence === 'probable' && conflicts.some((c) => WEIGHT[c.strength] >= WEIGHT.strong)) confidence = 'possible';
    }

    if (turnedDown && !manualC && turnedDown.year === year && turnedDown.from_year === from && turnedDown.to_year === to) {
      return { key: photo.key, status: 'undated', rejected: { year, from, to }, estimate: null, hard: limits, hardConflict, constraints: C, present: presentList, conflicts: conflicts.length };
    }

    const top = [...sat].sort((a, b) => WEIGHT[b.strength] - WEIGHT[a.strength]);
    const ages = top.filter((c) => c.rule === 'age');
    const parts = [];
    if (manualC) parts.push(manualC.label + (manualC.detail ? `: ${manualC.detail}` : ''));
    for (const c of top) {
      if (c.rule === 'age') continue;
      if (c.rule === 'earlier') parts.push(c.detail || c.label);
      else if (['written', 'written-event', 'written-unclear', 'camera', 'wedding', 'confirmation', 'missing-child', 'source'].includes(c.rule)) parts.push(c.label);
    }
    if (ages.length) parts.push(ages.length === 1 ? ages[0].label : `the apparent ages of ${ages.length} people`);
    if (!parts.length) parts.push(...top.slice(0, 2).map((c) => c.label.charAt(0).toLowerCase() + c.label.slice(1)));
    const basis = [...new Set(parts)].slice(0, 4).join('; ');
    const label = confidence === 'confirmed' && from === to ? `${year}` : `c. ${year}`;

    return {
      key: photo.key,
      status: manualC ? 'manual' : 'dated',
      estimate: { year, from, to, confidence, label, basis, source: manualC ? 'manual' : obs ? 'engine+ai' : 'engine' },
      hard: limits,
      hardConflict,
      split,
      sourceDatePlausible: srcY ? Boolean(C.find((c) => c.rule === 'source')?.satisfied) : null,
      constraints: C,
      present: presentList,
      conflicts: conflicts.length,
      score: best,
    };
  }
}

export { span };
