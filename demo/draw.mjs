// The demo family's pictures, drawn as SVG and aged like the photos they stand for: people dressed for
// their time in front of drawn places, printed in sepia, black and white or the colours of old film.
// Used by make-demo.mjs only.
//
//   await photo({ look, scene, people, front }) -> { jpeg, faces }   faces: { key: [x, y, w, h] } (fractions)
//   await paper(lines, …) -> jpeg                                    a record: a census page, a letter
//   sceneSvg / finish: the parts, which the film uses frame by frame

import sharp from 'sharp';

export const W = 960, H = 720;
const f1 = (n) => Math.round(n * 10) / 10;
let shadeId = 0;

// ---------- a person ----------
const SKIN = { fair: '#f0cdb0', rosy: '#eec0a4', olive: '#d9aa82', tan: '#c08e66', brown: '#8d5b3c', deep: '#6d432b' };
const HAIR = { black: '#241d1b', brown: '#54382a', chestnut: '#7a4a2c', blond: '#d1a65a', red: '#a9502a', grey: '#a6a19b', white: '#e4e0d8' };
const dark = (hex, k = 0.75) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`;

/**
 * One person standing with their feet at (x, y), `h` pixels tall. Options: sex, child, skin, hair, style (hair:
 * short, parted, bald, bun, bob, long, plaits, curls, waves), beard, moustache, glasses, hat, wear (suit, work, shirt,
 * dress, gown, pinafore, sailor, uniform, nurse, casual, tee, summer, wedding), top, bottom, arms (down, hips,
 * front, wave, out), extra (SVG drawn over them, in their own units: the head's radius).
 * Returns { svg, face: [x0, y0, x1, y1] }.
 */
export function figure(o) {
  const { x, y, h } = o;
  const child = Boolean(o.child), F = o.sex === 'F';
  const r = h / (child ? 9.2 : 12.4);                        // the head's half width: everything is measured in it
  const skin = SKIN[o.skin || 'fair'], hair = HAIR[o.hair || 'brown'];
  const top = o.top || '#3b4250', bottom = o.bottom || '#3a3634', wear = o.wear || (F ? 'dress' : 'suit');
  const id = `s${shadeId++}`;
  const U = h / r;                                           // the height in units
  const head = -U + 1.25, chin = head + 1.22, sh = chin + 0.62;   // y of the head's middle, the chin, the shoulders (feet at 0)
  const sw = child ? 1.55 : F ? 1.78 : 2.15;                 // half the shoulders
  const waist = sh + (0 - sh) * 0.36, hip = sh + (0 - sh) * 0.46;
  const skirted = F && !['casual', 'tee'].includes(wear);
  const p = [];
  const path = (d, fill, more = '') => p.push(`<path d="${d}" fill="${fill}" ${more}/><path d="${d}" fill="url(#${id})"/>`);
  const line = (d, stroke, w, more = '') => p.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`);
  const n = (v) => f1(v * 100) / 100;

  // hair that hangs behind the shoulders
  if (['long', 'waves'].includes(o.style)) path(`M${-1.12} ${n(head - 0.2)} C-1.7 ${n(chin)} -1.6 ${n(sh + 1)} -1.25 ${n(sh + 1.5)} L1.25 ${n(sh + 1.5)} C1.6 ${n(sh + 1)} 1.7 ${n(chin)} 1.12 ${n(head - 0.2)}Z`, hair);

  // legs and shoes
  const long = ['gown', 'wedding', 'nurse'].includes(wear) || (wear === 'dress' && o.long);
  const hem = long ? -0.35 : wear === 'pinafore' || child ? hip * 0.42 : hip * 0.36;
  if (!skirted) {
    const cut = o.shorts ? hip * 0.45 : -0.3;
    if (o.shorts) { line(`M-0.62 ${n(cut)} L-0.66 -0.4 M0.62 ${n(cut)} L0.66 -0.4`, skin, 0.62); }
    path(`M${-sw * 0.62} ${n(hip - 0.4)} L${sw * 0.62} ${n(hip - 0.4)} L${n(sw * 0.62)} ${n(cut)} L0.18 ${n(cut)} L0 ${n(hip + 0.9)} L-0.18 ${n(cut)} L${n(-sw * 0.62)} ${n(cut)}Z`, bottom);
  } else if (!long) line(`M-0.42 ${n(hem - 0.1)} L-0.44 -0.35 M0.42 ${n(hem - 0.1)} L0.44 -0.35`, o.stockings || dark(skin, 0.94), 0.5);
  if (!long) for (const s of [-1, 1]) p.push(`<ellipse cx="${n(s * (skirted ? 0.55 : 0.78))}" cy="-0.16" rx="0.62" ry="0.27" fill="${o.shoes || '#241f1d'}"/>`);

  // arms behind the body when at the front of something; else over it. Hands at the ends.
  const sleeve = o.sleeve || (['wedding'].includes(wear) ? top : top);
  const aw = child ? 0.66 : F ? 0.66 : 0.86;
  const hy = hip + 0.15;
  const POSE = {
    down: [[-sw - 0.28, (sh + hy) / 2, -sw - 0.12, hy], [sw + 0.28, (sh + hy) / 2, sw + 0.12, hy]],
    hips: [[-sw - 1.15, waist - 0.2, -sw * 0.62, waist + 0.25], [sw + 1.15, waist - 0.2, sw * 0.62, waist + 0.25]],
    front: [[-sw - 0.35, waist, -0.28, waist + 0.75], [sw + 0.35, waist, 0.28, waist + 0.75]],
    wave: [[-sw - 0.28, (sh + hy) / 2, -sw - 0.12, hy], [sw + 1.2, sh + 0.7, sw + 1.25, head - 0.3]],
    out: [[-sw - 0.28, (sh + hy) / 2, -sw - 0.12, hy], [sw + 0.9, sh + 1.7, sw + 2, sh + 2.2]],
    play: [[-sw - 0.7, sh + 1.7, 0.7, chin - 0.1], [sw + 1.3, sh + 1.5, 1.6, chin - 0.3]],
    hold: [[-sw - 0.5, waist - 0.3, -0.9, waist - 0.75], [sw + 0.5, waist - 0.3, 0.9, waist - 0.75]],
  };
  const short = ['tee', 'summer'].includes(wear);
  const arms = (POSE[o.arms || 'down'] || POSE.down).map(([ex, ey, hx, hyy], i) => {
    const s = i ? 1 : -1, sx = s * (sw - aw * 0.42), sy = sh + aw * 0.5;
    const a = `M${n(sx)} ${n(sy)} Q${n(ex)} ${n(ey)} ${n(hx)} ${n(hyy)}`;
    const mid = [n((sx + 2 * ex + hx) / 4), n((sy + 2 * ey + hyy) / 4)];
    return `<path d="${a}" fill="none" stroke="${short ? skin : sleeve}" stroke-width="${short ? aw * 0.74 : aw}" stroke-linecap="round"/>
      <path d="${a}" fill="none" stroke="#000" stroke-opacity="${i ? 0.16 : 0.06}" stroke-width="${short ? aw * 0.74 : aw}" stroke-linecap="round"/>
      ${short ? `<path d="M${n(sx)} ${n(sy)} L${n(sx + (mid[0] - sx) * 0.34)} ${n(sy + (mid[1] - sy) * 0.34)}" stroke="${sleeve}" stroke-width="${aw * 1.05}" stroke-linecap="round"/>` : ''}
      <circle cx="${n(hx)}" cy="${n(hyy + 0.12)}" r="${aw * 0.46}" fill="${skin}"/>`;
  }).join('');
  const armsLast = ['front', 'hold', 'hips', 'play'].includes(o.arms);
  if (!armsLast) p.push(arms);

  // the body
  const shoulders = `M-0.5 ${n(sh - 0.35)} C${n(-sw * 0.8)} ${n(sh - 0.22)} ${n(-sw)} ${n(sh)} ${n(-sw)} ${n(sh + 0.75)}`;
  const back = `C${n(sw)} ${n(sh)} ${n(sw * 0.8)} ${n(sh - 0.22)} 0.5 ${n(sh - 0.35)}Z`;
  if (skirted) {
    const w = child ? 0.95 : 0.98, hw = long ? (wear === 'wedding' ? 3 : 2.35) : wear === 'summer' ? 2 : 1.7;
    path(`${shoulders} L${n(-w)} ${n(waist)} C${n(-hw * 0.85)} ${n(hip)} ${n(-hw)} ${n((hip + hem) / 2)} ${n(-hw)} ${n(hem)} Q0 ${n(hem + 0.3)} ${n(hw)} ${n(hem)} C${n(hw)} ${n((hip + hem) / 2)} ${n(hw * 0.85)} ${n(hip)} ${n(w)} ${n(waist)} L${n(sw)} ${n(sh + 0.75)} ${back}`, top);
    // folds in the skirt, a belt
    line(`M-0.45 ${n(hip + 0.4)} L${n(-hw * 0.5)} ${n(hem - 0.2)} M0.1 ${n(hip + 0.6)} L0.12 ${n(hem - 0.2)} M0.55 ${n(hip + 0.4)} L${n(hw * 0.55)} ${n(hem - 0.2)}`, '#000', 0.08, 'stroke-opacity=".18"');
    if (o.belt !== null) line(`M${n(-w)} ${n(waist)} Q0 ${n(waist + 0.16)} ${n(w)} ${n(waist)}`, o.belt || dark(top, 0.62), 0.26);
    if (wear === 'pinafore' || wear === 'nurse' || o.apron) path(`M-0.72 ${n(sh + 0.35)} L0.72 ${n(sh + 0.35)} L0.86 ${n(waist)} L${n(hw * 0.72)} ${n(hem - 0.35)} Q0 ${n(hem - 0.05)} ${n(-hw * 0.72)} ${n(hem - 0.35)} L-0.86 ${n(waist)}Z`, o.apron || '#f4f0e6');
    if (wear === 'nurse') line(`M0 ${n(sh + 0.75)} V${n(sh + 1.55)} M-0.4 ${n(sh + 1.15)} H0.4`, '#b8322c', 0.28);
    if (o.long || wear === 'gown') line(`M0 ${n(sh + 0.1)} V${n(waist - 0.2)}`, '#fff', 0.12, 'stroke-dasharray=".02 .34" stroke-opacity=".75"');
  } else {
    const e = hip + (wear === 'suit' || wear === 'uniform' ? 0.75 : 0);
    path(`${shoulders} L${n(-sw * 0.74)} ${n(waist)} L${n(-sw * 0.8)} ${n(e)} L${n(sw * 0.8)} ${n(e)} L${n(sw * 0.74)} ${n(waist)} L${n(sw)} ${n(sh + 0.75)} ${back}`, top);
    if (wear === 'suit') {
      p.push(`<path d="M-0.52 ${n(sh - 0.36)} L0 ${n(waist - 0.35)} L0.52 ${n(sh - 0.36)}Z" fill="${o.shirt || '#f3efe6'}"/>`);
      p.push(`<path d="M-0.13 ${n(sh - 0.1)} L0.13 ${n(sh - 0.1)} L0.2 ${n(waist - 0.75)} L0 ${n(waist - 0.45)} L-0.2 ${n(waist - 0.75)}Z" fill="${o.tie || '#2b2b33'}"/>`);
      line(`M-0.56 ${n(sh - 0.34)} L-0.02 ${n(waist - 0.3)} L-0.02 ${n(e - 0.05)} M0.56 ${n(sh - 0.34)} L0.02 ${n(waist - 0.3)}`, '#000', 0.09, 'stroke-opacity=".4"');
      if (o.flower) p.push(`<circle cx="0.95" cy="${n(sh + 0.75)}" r="0.24" fill="#fff"/><circle cx="0.95" cy="${n(sh + 0.75)}" r="0.1" fill="#d9b44a"/>`);
    }
    if (wear === 'work') {   // a waistcoat over a shirt
      p.push(`<path d="M-0.5 ${n(sh - 0.34)} L0 ${n(sh + 0.9)} L0.5 ${n(sh - 0.34)}Z" fill="${sleeve}"/>`);
      line(`M0 ${n(sh + 1)} V${n(e - 0.1)}`, '#000', 0.1, 'stroke-dasharray=".02 .45" stroke-opacity=".6"');
      if (o.apron) path(`M-0.95 ${n(sh + 1)} L0.95 ${n(sh + 1)} L1.35 ${n(waist)} L1.4 ${n(hip * 0.45)} L-1.4 ${n(hip * 0.45)} L-1.35 ${n(waist)}Z`, o.apron);
    }
    if (wear === 'uniform') {
      line(`M0 ${n(sh)} V${n(e)}`, '#000', 0.1, 'stroke-opacity=".35"');
      line(`M0.16 ${n(sh + 0.5)} V${n(e - 0.4)}`, '#d8bd74', 0.2, 'stroke-dasharray=".02 .7"');
      line(`M${n(-sw * 0.76)} ${n(waist)} H${n(sw * 0.76)}`, '#4a3423', 0.36);
      for (const s of [-1, 1]) p.push(`<rect x="${s * 0.95 - 0.42}" y="${n(sh + 0.95)}" width=".84" height=".72" rx=".1" fill="#000" fill-opacity=".14"/>`);
    }
    if (wear === 'shirt' || wear === 'casual') line(`M-0.45 ${n(sh - 0.3)} L0 ${n(sh + 0.35)} L0.45 ${n(sh - 0.3)} M0 ${n(sh + 0.4)} V${n(e - 0.1)}`, '#000', 0.09, 'stroke-opacity=".3"');
    if (o.braces) line(`M-0.95 ${n(sh - 0.1)} L-0.8 ${n(e)} M0.95 ${n(sh - 0.1)} L0.8 ${n(e)}`, o.braces, 0.2);
    if (o.stripes) for (let k = 1; sh + k * 0.95 < e - 0.1; k++) line(`M${n(-sw * 0.78)} ${n(sh + k * 0.95)} H${n(sw * 0.78)}`, o.stripes, 0.24, 'stroke-opacity=".85"');
  }
  if (wear === 'sailor') {
    path(`M-1.15 ${n(sh - 0.05)} L0 ${n(sh + 1.25)} L1.15 ${n(sh - 0.05)} L0.45 ${n(sh - 0.35)} L0 ${n(sh + 0.35)} L-0.45 ${n(sh - 0.35)}Z`, '#f2efe8');
    line(`M0 ${n(sh + 1.15)} L-0.35 ${n(sh + 1.9)} M0 ${n(sh + 1.15)} L0.35 ${n(sh + 1.9)}`, '#2b3a5c', 0.24);
  }

  // neck, collar
  path(`M-0.42 ${n(chin - 0.45)} L0.42 ${n(chin - 0.45)} L0.5 ${n(sh - 0.2)} Q0 ${n(sh + 0.3)} -0.5 ${n(sh - 0.2)}Z`, dark(skin, 0.9));
  if (['gown', 'nurse'].includes(wear) || (F && o.long)) path(`M-0.52 ${n(sh - 0.62)} H0.52 L0.6 ${n(sh - 0.12)} Q0 ${n(sh + 0.14)} -0.6 ${n(sh - 0.12)}Z`, o.collar || '#efe9dc');
  else if (F && skirted && wear !== 'summer') p.push(`<path d="M-0.6 ${n(sh - 0.34)} Q-0.55 ${n(sh + 0.35)} 0 ${n(sh + 0.2)} Q0.55 ${n(sh + 0.35)} 0.6 ${n(sh - 0.34)} Q0 ${n(sh + 0.12)} -0.6 ${n(sh - 0.34)}" fill="${o.collar || '#f4efe4'}"/>`);
  if (o.brooch) p.push(`<circle cx="0" cy="${n(sh - 0.02)}" r=".17" fill="#d6b25e" stroke="#7b5b22" stroke-width=".05"/>`);
  if (o.sash) line(`M${n(-sw * 0.8)} ${n(sh + 0.1)} L${n(sw * 0.72)} ${n(waist + 0.2)}`, o.sash, 0.7);
  if (armsLast) p.push(arms);

  // the head: ears, face, features
  for (const s of [-1, 1]) p.push(`<ellipse cx="${s * 0.98}" cy="${n(head + 0.12)}" rx=".17" ry=".27" fill="${dark(skin, 0.92)}"/>`);
  const face = child ? `M-0.98 ${n(head - 0.1)} C-1 ${n(head - 1.35)} 1 ${n(head - 1.35)} 0.98 ${n(head - 0.1)} C0.98 ${n(head + 0.85)} 0.5 ${n(chin)} 0 ${n(chin)} C-0.5 ${n(chin)} -0.98 ${n(head + 0.85)} -0.98 ${n(head - 0.1)}Z`
    : `M-0.96 ${n(head - 0.15)} C-0.98 ${n(head - 1.4)} 0.98 ${n(head - 1.4)} 0.96 ${n(head - 0.15)} C0.96 ${n(head + 0.6)} ${F ? 0.5 : 0.66} ${n(chin)} 0 ${n(chin)} C${F ? -0.5 : -0.66} ${n(chin)} -0.96 ${n(head + 0.6)} -0.96 ${n(head - 0.15)}Z`;
  path(face, skin);
  const old = o.old;
  const ey = head + 0.1;
  for (const s of [-1, 1]) {
    p.push(`<ellipse cx="${s * 0.39}" cy="${n(ey)}" rx=".15" ry=".1" fill="#fbf7f0"/><circle cx="${n(s * 0.39 + (o.look || 0) * 0.05)}" cy="${n(ey)}" r=".088" fill="${o.eyes || '#33261f'}"/>`);
    line(`M${n(s * 0.39 - 0.18)} ${n(ey - 0.08)} Q${n(s * 0.39)} ${n(ey - 0.18)} ${n(s * 0.39 + 0.18)} ${n(ey - 0.08)}`, '#2a1e19', 0.055);
    line(`M${n(s * 0.39 - 0.2)} ${n(ey - 0.3)} Q${n(s * 0.39)} ${n(ey - 0.41)} ${n(s * 0.39 + 0.2)} ${n(ey - 0.3)}`, o.hair === 'white' || o.hair === 'grey' ? '#8d877f' : dark(hair, 0.85), F || child ? 0.07 : 0.11);
    p.push(`<circle cx="${s * 0.55}" cy="${n(head + 0.48)}" r=".2" fill="#c8553d" fill-opacity="${child ? 0.22 : F ? 0.17 : 0.08}"/>`);
    if (old) line(`M${n(s * 0.24)} ${n(head + 0.5)} Q${n(s * 0.42)} ${n(head + 0.66)} ${n(s * 0.46)} ${n(head + 0.86)} M${n(s * 0.62)} ${n(ey + 0.02)} L${n(s * 0.76)} ${n(ey - 0.05)} M${n(s * 0.62)} ${n(ey + 0.1)} L${n(s * 0.76)} ${n(ey + 0.12)}`, '#5b3a28', 0.04, 'stroke-opacity=".5"');
  }
  line(`M0.02 ${n(ey + 0.02)} Q0.15 ${n(head + 0.42)} 0.1 ${n(head + 0.47)} Q0 ${n(head + 0.54)} -0.1 ${n(head + 0.47)}`, '#6d4430', 0.06, 'stroke-opacity=".65"');
  const smile = o.smile ?? 0.08;
  line(`M-0.27 ${n(head + 0.76)} Q0 ${n(head + 0.76 + smile * 1.6)} 0.27 ${n(head + 0.76)}`, F ? '#a3453c' : '#83483a', F ? 0.1 : 0.075);
  if (o.beard) path(`M-0.95 ${n(head + 0.12)} C-0.98 ${n(head + 1)} -0.62 ${n(chin + (o.beard === 'full' ? 0.75 : 0.12))} 0 ${n(chin + (o.beard === 'full' ? 0.85 : 0.16))} C0.62 ${n(chin + (o.beard === 'full' ? 0.75 : 0.12))} 0.98 ${n(head + 1)} 0.95 ${n(head + 0.12)} C0.72 ${n(head + 0.5)} 0.5 ${n(head + 0.56)} 0.32 ${n(head + 0.6)} Q0 ${n(head + 0.54)} -0.32 ${n(head + 0.6)} C-0.5 ${n(head + 0.56)} -0.72 ${n(head + 0.5)} -0.95 ${n(head + 0.12)}Z M-0.24 ${n(head + 0.74)} Q0 ${n(head + 0.9)} 0.24 ${n(head + 0.74)} Q0 ${n(head + 0.68)} -0.24 ${n(head + 0.74)}Z`, hair, 'fill-rule="evenodd"');
  if (o.moustache) path(`M0 ${n(head + 0.55)} C0.22 ${n(head + 0.5)} 0.5 ${n(head + 0.62)} 0.6 ${n(head + 0.72)} C0.4 ${n(head + 0.8)} 0.15 ${n(head + 0.74)} 0 ${n(head + 0.66)} C-0.15 ${n(head + 0.74)} -0.4 ${n(head + 0.8)} -0.6 ${n(head + 0.72)} C-0.5 ${n(head + 0.62)} -0.22 ${n(head + 0.5)} 0 ${n(head + 0.55)}Z`, hair);
  if (o.glasses) { for (const s of [-1, 1]) p.push(`<circle cx="${s * 0.39}" cy="${n(ey)}" r=".29" fill="#fff" fill-opacity=".14" stroke="${o.glasses === true ? '#3b3230' : o.glasses}" stroke-width=".07"/>`); line(`M-0.1 ${n(ey)} H0.1`, '#3b3230', 0.06); }

  // the hair on the head
  const crown = (low, side) => `M${-1.06 - side} ${n(head + low)} C${-1.3 - side} ${n(head - 1.6)} ${1.3 + side} ${n(head - 1.6)} ${1.06 + side} ${n(head + low)}`;
  const style = o.style || (F ? 'bun' : 'short');
  if (style === 'short') path(`${crown(0, 0)} C0.96 ${n(head - 0.3)} 0.86 ${n(head - 0.52)} 0.6 ${n(head - 0.62)} C0.2 ${n(head - 0.5)} -0.4 ${n(head - 0.5)} -0.75 ${n(head - 0.7)} C-0.88 ${n(head - 0.5)} -0.96 ${n(head - 0.3)} -1.06 ${n(head)}Z`, hair);
  if (style === 'parted') path(`${crown(0.02, 0)} C0.94 ${n(head - 0.4)} 0.7 ${n(head - 0.62)} -0.35 ${n(head - 0.95)} C-0.7 ${n(head - 0.7)} -0.92 ${n(head - 0.4)} -1.06 ${n(head + 0.02)}Z`, hair);
  if (style === 'bald') path(`M-1.05 ${n(head + 0.2)} C-1.22 ${n(head - 0.3)} -1.1 ${n(head - 0.7)} -0.86 ${n(head - 0.82)} C-0.9 ${n(head - 0.4)} -0.94 ${n(head - 0.1)} -0.92 ${n(head + 0.16)}Z M1.05 ${n(head + 0.2)} C1.22 ${n(head - 0.3)} 1.1 ${n(head - 0.7)} 0.86 ${n(head - 0.82)} C0.9 ${n(head - 0.4)} 0.94 ${n(head - 0.1)} 0.92 ${n(head + 0.16)}Z`, hair);
  const fringe = `C0.9 ${n(head - 0.45)} 0.5 ${n(head - 0.7)} 0 ${n(head - 0.95)} C-0.5 ${n(head - 0.7)} -0.9 ${n(head - 0.45)}`;
  if (style === 'bun') { path(`${crown(0.12, 0.02)} ${fringe} -1.08 ${n(head + 0.12)}Z`, hair); if (!o.hat) { p.splice(0, 0, `<circle cx="0" cy="${n(head - 1.32)}" r=".5" fill="${hair}"/>`); } }
  if (style === 'long' || style === 'waves') path(`${crown(0.75, 0.1)} C1 ${n(head)} 0.72 ${n(head - 0.55)} -0.3 ${n(head - 0.92)} C-0.75 ${n(head - 0.5)} -0.95 ${n(head)} -1.16 ${n(head + 0.75)}Z`, hair);
  if (style === 'bob') path(`${crown(0.85, 0.12)} C0.98 ${n(head + 0.7)} 0.96 ${n(head)} 0.86 ${n(head - 0.4)} L-0.86 ${n(head - 0.42)} C-0.96 ${n(head)} -0.98 ${n(head + 0.7)} -1.18 ${n(head + 0.85)}Z`, hair);
  if (style === 'plaits') { path(`${crown(0.2, 0.02)} ${fringe} -1.08 ${n(head + 0.2)}Z`, hair); for (const s of [-1, 1]) { line(`M${s * 1.06} ${n(head + 0.2)} Q${s * 1.35} ${n(chin)} ${s * 1.12} ${n(sh + 0.9)}`, hair, 0.42); p.push(`<circle cx="${s * 1.13}" cy="${n(sh + 0.75)}" r=".22" fill="${o.ribbon || '#c94f45'}"/>`); } }
  if (style === 'curls') { for (let k = 0; k <= 10; k++) { const a = Math.PI * (1.08 - k * 0.116); p.push(`<circle cx="${n(Math.cos(a) * 1.08)}" cy="${n(head - 0.18 - Math.sin(a) * 0.98)}" r=".4" fill="${k % 2 ? hair : dark(hair, 0.9)}"/>`); } if (F) for (const s of [-1, 1]) for (const k of [0.2, 0.62]) p.push(`<circle cx="${s * 1.14}" cy="${n(head + k)}" r=".33" fill="${hair}"/>`); }

  // hats
  const hatC = o.hatColour || '#2f2a28';
  if (o.hat === 'bowler') { path(`M-1.02 ${n(head - 0.6)} C-1.05 ${n(head - 1.95)} 1.05 ${n(head - 1.95)} 1.02 ${n(head - 0.6)}Z`, hatC); line(`M-1.45 ${n(head - 0.6)} Q0 ${n(head - 0.42)} 1.45 ${n(head - 0.6)}`, hatC, 0.24); }
  if (o.hat === 'cap') { path(`M-1.15 ${n(head - 0.5)} C-1.5 ${n(head - 1.5)} 1.5 ${n(head - 1.5)} 1.15 ${n(head - 0.5)} Q0 ${n(head - 0.72)} -1.15 ${n(head - 0.5)}Z`, hatC); line(`M-0.85 ${n(head - 0.52)} Q0 ${n(head - 0.28)} 0.85 ${n(head - 0.52)}`, dark(hatC, 0.7), 0.2); }
  if (o.hat === 'fedora' || o.hat === 'straw') { path(`M-0.95 ${n(head - 0.62)} L-0.82 ${n(head - 1.6)} Q0 ${n(head - 1.4)} 0.82 ${n(head - 1.6)} L0.95 ${n(head - 0.62)}Z`, hatC); line(`M-0.95 ${n(head - 0.78)} H0.95`, o.band || '#1c1917', 0.26); line(`M-1.65 ${n(head - 0.6)} Q0 ${n(head - 0.38)} 1.65 ${n(head - 0.6)}`, hatC, 0.2); }
  if (o.hat === 'picture') { path(`M-1.95 ${n(head - 0.62)} Q0 ${n(head - 1.05)} 1.95 ${n(head - 0.62)} Q0 ${n(head - 0.25)} -1.95 ${n(head - 0.62)}Z M-0.95 ${n(head - 0.7)} C-1 ${n(head - 1.7)} 1 ${n(head - 1.7)} 0.95 ${n(head - 0.7)}Z`, hatC); p.push(`<circle cx=".75" cy="${n(head - 1.1)}" r=".32" fill="${o.band || '#d9b9a4'}"/><circle cx="1.1" cy="${n(head - 0.9)}" r=".24" fill="${dark(o.band || '#d9b9a4', 0.85)}"/>`); }
  if (o.hat === 'cloche') path(`M-1.2 ${n(head - 0.02)} C-1.35 ${n(head - 1.75)} 1.35 ${n(head - 1.75)} 1.2 ${n(head - 0.02)} Q0 ${n(head - 0.5)} -1.2 ${n(head - 0.02)}Z`, hatC);
  if (o.hat === 'scarf') { path(`M-1.18 ${n(head + 0.4)} C-1.45 ${n(head - 1.7)} 1.45 ${n(head - 1.7)} 1.18 ${n(head + 0.4)} C0.98 ${n(head - 0.5)} 0.5 ${n(head - 0.8)} 0 ${n(head - 0.82)} C-0.5 ${n(head - 0.8)} -0.98 ${n(head - 0.5)} -1.18 ${n(head + 0.4)}Z`, hatC); line(`M-1.1 ${n(head + 0.4)} Q-0.7 ${n(chin + 0.15)} 0 ${n(chin + 0.2)} Q0.7 ${n(chin + 0.15)} 1.1 ${n(head + 0.4)}`, hatC, 0.3); }
  if (o.hat === 'peaked') { path(`M-1.08 ${n(head - 0.56)} L-1.35 ${n(head - 1.25)} Q0 ${n(head - 1.75)} 1.35 ${n(head - 1.25)} L1.08 ${n(head - 0.56)}Z`, hatC); line(`M-0.9 ${n(head - 0.5)} Q0 ${n(head - 0.22)} 0.9 ${n(head - 0.5)}`, '#1d1916', 0.22); p.push(`<circle cx="0" cy="${n(head - 0.95)}" r=".2" fill="#d8bd74"/>`); }
  if (o.hat === 'garrison') path(`M-1.02 ${n(head - 0.5)} L-0.7 ${n(head - 1.45)} L1 ${n(head - 1.25)} L1.08 ${n(head - 0.42)}Z`, hatC);
  if (o.hat === 'veil') { p.splice(0, 0, `<path d="M-1.2 ${n(head - 0.7)} C-2.2 ${n(sh)} -2.7 ${n(hip)} -2.9 -0.5 L2.9 -0.5 C2.7 ${n(hip)} 2.2 ${n(sh)} 1.2 ${n(head - 0.7)}Z" fill="#fff" fill-opacity=".45"/>`); for (let k = -3; k <= 3; k++) p.push(`<circle cx="${k * 0.32}" cy="${n(head - 1 + k * k * 0.035)}" r=".21" fill="${k % 2 ? '#fff' : '#f0e2d0'}"/>`); }
  if (o.hat === 'nurse') { path(`M-1.18 ${n(head + 0.3)} C-1.4 ${n(head - 1.65)} 1.4 ${n(head - 1.65)} 1.18 ${n(head + 0.3)} L1.55 ${n(sh + 0.3)} L1.05 ${n(sh + 0.1)} C1.02 ${n(head - 0.5)} 0.6 ${n(head - 0.75)} 0 ${n(head - 0.78)} C-0.6 ${n(head - 0.75)} -1.02 ${n(head - 0.5)} -1.05 ${n(sh + 0.1)} L-1.55 ${n(sh + 0.3)}Z`, '#f6f3ea'); line(`M0 ${n(head - 1.2)} V${n(head - 0.86)} M-0.17 ${n(head - 1.03)} H0.17`, '#b8322c', 0.12); }
  if (o.extra) p.push(typeof o.extra === 'function' ? o.extra({ head, chin, sh, waist, hip, sw }) : o.extra);

  const svg = `<g transform="translate(${f1(x)} ${f1(y)})">${o.noShadow ? '' : `<ellipse cx="0" cy="0" rx="${f1(r * 2.4)}" ry="${f1(r * 0.42)}" fill="#000" fill-opacity=".22"/>`}
    <g transform="scale(${o.flip ? -f1(r * 100) / 100 : f1(r * 100) / 100} ${f1(r * 100) / 100})"><defs><linearGradient id="${id}" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".1"/><stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".26"/></linearGradient></defs>${p.join('')}</g></g>`;
  const cy = y + head * r;
  return { svg, face: [x - r * 1.3, cy - r * 1.55, x + r * 1.3, cy + r * 1.5] };
}

// ---------- places ----------
const rect = (x, y, w, h, fill, more = '') => `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="${fill}" ${more}/>`;
const grad = (id, stops, more = 'x1="0" y1="0" x2="0" y2="1"') => `<linearGradient id="${id}" ${more}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
const defs = (s) => `<defs>${s}</defs>`;
const blob = (x, y, r, c, k = 1) => [[-0.6, 0.15, 0.62], [0, -0.25, 0.8], [0.62, 0.1, 0.6], [0.1, 0.3, 0.75], [-0.3, -0.35, 0.5], [0.4, -0.4, 0.5]].map(([dx, dy, q], i) => `<circle cx="${f1(x + dx * r)}" cy="${f1(y + dy * r)}" r="${f1(q * r * k)}" fill="${i % 2 ? c : dark(c, 0.88)}"/>`).join('');
const tree = (x, y, h, c = '#5d7a4a') => `${rect(x - h * 0.035, y - h * 0.5, h * 0.07, h * 0.5, '#5b4632')}${blob(x, y - h * 0.68, h * 0.3, c)}`;
const cloud = (x, y, s) => `<g fill="#fff" fill-opacity=".75"><ellipse cx="${x}" cy="${y}" rx="${70 * s}" ry="${17 * s}"/><ellipse cx="${x - 22 * s}" cy="${y - 14 * s}" rx="${32 * s}" ry="${20 * s}"/><ellipse cx="${x + 20 * s}" cy="${y - 18 * s}" rx="${38 * s}" ry="${25 * s}"/></g>`;
const sash = (x, y, w, h, glass = '#5b6d78') => `${rect(x - 5, y - 5, w + 10, h + 12, '#efe8d8')}${rect(x, y, w, h, glass)}${rect(x, y, w * 0.5, h, '#fff', 'fill-opacity=".12"')}<path d="M${x + w / 2} ${y}V${y + h}M${x} ${y + h / 2}H${x + w}" stroke="#efe8d8" stroke-width="4"/>`;
const door = (x, y, w, h, c) => `${rect(x - 8, y - 8, w + 16, h + 8, '#efe8d8')}${rect(x, y, w, h, c)}${rect(x + w * 0.14, y + h * 0.08, w * 0.72, h * 0.36, '#000', 'fill-opacity=".14"')}${rect(x + w * 0.14, y + h * 0.54, w * 0.72, h * 0.36, '#000', 'fill-opacity=".14"')}<circle cx="${x + w * 0.86}" cy="${y + h * 0.52}" r="4" fill="#d6b25e"/>`;
const bricks = (id, a, b, w = 34, h = 15) => `<pattern id="${id}" width="${w}" height="${h * 2}" patternUnits="userSpaceOnUse">${rect(0, 0, w, h * 2, b)}${rect(1, 1, w - 2, h - 2, a)}${rect(-w / 2 + 1, h + 1, w - 2, h - 2, dark(a, 0.94))}${rect(w / 2 + 1, h + 1, w - 2, h - 2, a)}</pattern>`;
const words = (x, y, size, text, fill, more = '') => `<text x="${x}" y="${y}" font-family="Liberation Serif, Times New Roman, Georgia, serif" font-size="${size}" text-anchor="middle" fill="${fill}" ${more}>${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;

export const SCENES = {
  studio: ({ colour = '#8d8272' } = {}) => `${defs(`<radialGradient id="bg" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="${colour}"/><stop offset="1" stop-color="${dark(colour, 0.45)}"/></radialGradient>`)}${rect(0, 0, W, H, 'url(#bg)')}
    <path d="M700 0 C690 180 740 330 705 600 L960 600 V0Z" fill="${dark(colour, 0.5)}" fill-opacity=".7"/><path d="M760 0 C745 200 800 330 770 600 M840 0 C825 200 880 330 850 600 M915 0 C905 200 945 330 925 600" stroke="#000" stroke-opacity=".2" stroke-width="10" fill="none"/>
    <path d="M0 585 H960 V720 H0Z" fill="${dark(colour, 0.58)}"/><path d="M90 615 H870 L960 720 H0Z" fill="#7a4a3c" fill-opacity=".55"/>`,
  terrace: ({ year = 1880 } = {}) => `${defs(bricks('br', year > 2000 ? '#c69a77' : '#a9765a', '#75553f') + grad('sky', [[0, '#a9bccb'], [1, '#e4e2d6']]))}${rect(0, 0, W, H, 'url(#sky)')}${rect(0, 50, W, 560, 'url(#br)')}${rect(0, 36, W, 22, '#e6dcc6')}
    ${[60, 300, 640, 850].map((x) => sash(x, 95, 82, 128)).join('')}${[70, 630, 820].map((x) => sash(x, 320, 100, 160)).join('')}${door(330, 290, 130, 320, year > 2000 ? '#2d6a73' : '#37503f')}
    <path d="M310 285 L395 235 L480 285Z" fill="#efe8d8"/>${rect(0, 600, W, 120, '#b9ad97')}${rect(290, 596, 210, 22, '#d8cdb6')}<path d="M0 640H960M0 684H960" stroke="#000" stroke-opacity=".13" stroke-width="3"/>
    <path d="M10 600V505M40 600V505M70 600V505M100 600V505M130 600V505M160 600V505M190 600V505M0 520H205" stroke="#2f3634" stroke-width="6"/><path d="M640 600V505M670 600V505M700 600V505M730 600V505M760 600V505M790 600V505M820 600V505M850 600V505M880 600V505M910 600V505M940 600V505M625 520H960" stroke="#2f3634" stroke-width="6"/>`,
  workshop: () => `${rect(0, 0, W, H, '#6d5a45')}${Array.from({ length: 13 }, (_, i) => rect(i * 76, 0, 73, 600, i % 2 ? '#7a664e' : '#735f48')).join('')}${defs(grad('win', [[0, '#eef0e4'], [1, '#c8cfc4']]))}
    ${rect(585, 70, 270, 230, '#4d3d2d')}${rect(597, 82, 246, 206, 'url(#win)')}<path d="M720 82V288M597 150H843M597 220H843" stroke="#4d3d2d" stroke-width="9"/><path d="M597 288 L843 288 L620 720 L240 720Z" fill="#fff" fill-opacity=".1"/>
    <g stroke-linecap="round"><path d="M70 90V210M110 80V200" stroke="#cfa56b" stroke-width="13"/><path d="M58 90H84M98 78H124" stroke="#4b4f52" stroke-width="24"/><path d="M175 90 L290 150 L175 170Z" fill="#a7abab"/><path d="M165 80 V185" stroke="#cfa56b" stroke-width="18"/><path d="M340 85V190M370 85V175M400 85V165" stroke="#8f9494" stroke-width="7"/><path d="M340 60V85M370 60V85M400 60V85" stroke="#b5824a" stroke-width="13"/></g>${rect(40, 50, 400, 9, '#4d3d2d')}
    ${rect(0, 590, W, 130, '#57452f')}<path d="M0 640H960M0 690H960" stroke="#000" stroke-opacity=".2" stroke-width="3"/>${Array.from({ length: 26 }, (_, i) => `<path d="M${(i * 137) % 940} ${620 + ((i * 53) % 90)} q12 -14 22 0 t18 -4" fill="none" stroke="#e2c08c" stroke-width="5"/>`).join('')}`,
  bench: () => `${rect(380, 470, 540, 34, '#a87b4b')}${rect(380, 500, 540, 9, '#7a5634')}${rect(420, 508, 40, 190, '#8d6640')}${rect(840, 508, 40, 190, '#8d6640')}${rect(520, 446, 330, 24, '#d9b27a')}<path d="M590 446 v-24 h95 v24z M610 422 q12 -26 34 0" fill="#7d5431"/><path d="M700 440 q18 -26 34 0 t30 0" fill="none" stroke="#efd29e" stroke-width="7"/>`,
  shore: () => `${defs(grad('sky', [[0, '#9fb6c4'], [1, '#ece6d5']]) + grad('sea', [[0, '#7d97a1'], [1, '#5c757e']]))}${rect(0, 0, W, 360, 'url(#sky)')}${cloud(220, 110, 1.1)}${cloud(700, 80, 0.8)}<path d="M0 335 Q160 290 330 330 T700 318 T960 330 V370 H0Z" fill="#6d7f6c"/>${rect(0, 355, W, 170, 'url(#sea)')}<path d="M40 400h90M300 420h140M620 395h110M160 460h120M700 455h170M470 480h110" stroke="#fff" stroke-opacity=".4" stroke-width="5" stroke-linecap="round"/><path d="M0 505 Q240 475 480 515 T960 500 V720 H0Z" fill="#b7a27d"/>
    <path d="M520 470 H890 Q870 590 805 600 H590 Q545 580 520 470Z" fill="#6b4630"/><path d="M520 470H890" stroke="#d8c39b" stroke-width="11"/><path d="M545 520H872M565 558H852" stroke="#000" stroke-opacity=".25" stroke-width="4"/><path d="M700 470V150" stroke="#6b4c33" stroke-width="12"/><path d="M712 170 L712 445 L865 430Z" fill="#efe6d0"/><path d="M688 200 L688 440 L590 440Z" fill="#e2d6bb"/>
    <path d="M60 520V380M250 520V380M60 400Q155 460 250 400M60 440Q155 500 250 440" stroke="#5b4632" stroke-width="7" fill="none"/>`,
  mill: () => `${defs(grad('sky', [[0, '#a8bdc8'], [1, '#f1e7cf']]))}${rect(0, 0, W, 470, 'url(#sky)')}${cloud(240, 120, 1.2)}<path d="M0 455 H960 V720 H0Z" fill="#c4a762"/><path d="M0 470H960M0 500H960M0 540H960M0 590H960M0 650H960" stroke="#8d7337" stroke-opacity=".35" stroke-width="7" stroke-dasharray="5 11"/>
    <path d="M610 490 L640 210 H790 L820 490Z" fill="#eadfc8"/><path d="M730 210 H790 L820 490 H745Z" fill="#000" fill-opacity=".14"/><path d="M622 212 Q715 105 808 212Z" fill="#6a4a35"/>${door(685, 390, 58, 100, '#5b4632')}${rect(697, 290, 36, 42, '#4c5a60')}
    <g stroke="#53402e" stroke-width="8" transform="rotate(18 715 200)"><path d="M715 200V20M715 200V380M715 200H535M715 200H895"/><g fill="#f5efe0" fill-opacity=".9" stroke-width="3"><rect x="719" y="24" width="40" height="150"/><rect x="671" y="226" width="40" height="150"/><rect x="540" y="156" width="150" height="40"/><rect x="740" y="204" width="150" height="40"/></g></g><path d="M20 455 V395 L95 350 L170 395 V455Z" fill="#e4d8bd"/><path d="M8 400 L95 345 L182 400" stroke="#8a6b45" stroke-width="15" fill="none"/>`,
  ship: () => `${defs(grad('sky', [[0, '#a9b7bf'], [1, '#dfddd2']]))}${rect(0, 0, W, 420, 'url(#sky)')}${rect(0, 330, W, 110, '#6f8790')}<path d="M80 365h110M380 380h150M650 360h90" stroke="#fff" stroke-opacity=".35" stroke-width="5"/><path d="M0 332 V270 L60 250 V215 H95 V250 L160 262 V300 L240 310 V332Z" fill="#8c958f"/>
    ${rect(620, 0, 340, 480, '#e9e4d6')}${rect(620, 0, 14, 480, '#000', 'fill-opacity=".12"')}${[700, 830].map((x) => `<circle cx="${x}" cy="190" r="40" fill="#b8a16a"/><circle cx="${x}" cy="190" r="29" fill="#41555e"/>`).join('')}<path d="M700 -10 V70 H905 V-10Z" fill="#b2452f"/><path d="M700 52H905" stroke="#1f1f1f" stroke-width="28"/>
    ${rect(0, 440, W, 280, '#9a7950')}<path d="M0 480H960M0 530H960M0 590H960M0 660H960" stroke="#000" stroke-opacity=".2" stroke-width="4"/><g transform="translate(790 470)"><circle r="56" fill="none" stroke="#f3eee0" stroke-width="24"/><path d="M-56 0h24M32 0h24M0 -56v24M0 32v24" stroke="#b2452f" stroke-width="24"/></g>`,
  rail: () => `<g stroke="#f4f0e4" stroke-linecap="round"><path d="M0 455H960" stroke-width="16"/><path d="M0 520H960M0 580H960" stroke-width="7"/>${Array.from({ length: 9 }, (_, i) => `<path d="M${30 + i * 118} 455V660" stroke-width="10"/>`).join('')}</g>`,
  porch: () => `${defs(grad('sky', [[0, '#bccad0'], [1, '#e9e6d9']]))}${rect(0, 0, W, H, 'url(#sky)')}${rect(60, 0, 840, 590, '#ece5d2')}${Array.from({ length: 24 }, (_, i) => `<path d="M60 ${i * 25}H900" stroke="#000" stroke-opacity=".1" stroke-width="3"/>`).join('')}${sash(150, 170, 120, 210)}${sash(690, 170, 120, 210)}${door(410, 150, 140, 380, '#6d4430')}
    ${rect(0, 70, W, 34, '#d8cfb8')}<path d="M0 70 L960 70 L900 0 H60Z" fill="#6f6257"/>${[45, 315, 610, 880].map((x) => rect(x, 100, 30, 440, '#f6f1e3')).join('')}${rect(0, 530, W, 36, '#a08a6c')}${rect(250, 566, 460, 34, '#8f7a5e')}${rect(220, 600, 520, 34, '#a08a6c')}${rect(190, 634, 580, 90, '#8f7a5e')}${blob(80, 610, 90, '#6c8357')}${blob(885, 615, 90, '#6c8357')}`,
  street: () => `${defs(grad('sky', [[0, '#b3bfc6'], [1, '#e8e2d2']]) + bricks('b2', '#a87d63', '#8c6b57'))}${rect(0, 0, W, H, 'url(#sky)')}${rect(0, 90, 300, 480, 'url(#b2)')}${rect(300, 150, 330, 420, '#cbbd9f')}${rect(630, 60, 330, 510, '#b9aa8c')}${[40, 180].map((x) => sash(x, 140, 70, 110)).join('')}${[340, 440, 540].map((x) => sash(x, 200, 60, 95)).join('')}${[670, 780, 880].map((x) => sash(x, 120, 60, 110)).join('')}
    ${rect(20, 330, 260, 240, '#37503f')}${rect(40, 380, 220, 140, '#7d8f94')}${rect(20, 330, 260, 36, '#24382c')}${rect(650, 340, 290, 230, '#5a3b34')}${rect(675, 392, 240, 130, '#7d8f94')}${rect(0, 560, W, 160, '#a59a87')}<path d="M0 575H960" stroke="#d8cdb6" stroke-width="16"/><path d="M590 575V250M575 250h30v-40h-30z" stroke="#2c302f" stroke-width="9" fill="#f3e7b5"/>`,
  lake: ({ t = 0, modern = false } = {}) => `${defs(grad('sky', [[0, modern ? '#5fa3d6' : '#6fb0cf'], [1, '#dcecec']]) + grad('sea', [[0, '#2f7f9e'], [1, '#5fb0b8']]))}${rect(0, 0, W, 330, 'url(#sky)')}${cloud(180 + t * 14, 90, 1)}${cloud(700 + t * 9, 140, 0.8)}<circle cx="860" cy="80" r="42" fill="#fff6d2"/>${rect(0, 318, W, 200, 'url(#sea)')}
    <path d="M${-60 + Math.sin(t * 2) * 12} 360h120M250 ${345 + Math.sin(t * 3) * 3}h150M${560 + Math.sin(t * 2) * 14} 372h130M120 405h170M430 418h190M740 ${400 + Math.cos(t * 3) * 3}h170" stroke="#fff" stroke-opacity=".5" stroke-width="5" stroke-linecap="round"/>
    <g transform="translate(${640 - t * 22} ${316 + Math.sin(t * 4) * 2.5}) rotate(${f1(Math.sin(t * 3) * 2)})"><path d="M-52 0H52L36 20H-36Z" fill="#fff"/><path d="M0 0V-118" stroke="#6b4c33" stroke-width="5"/><path d="M5 -114L5 -10L58 -10Z" fill="${modern ? '#f2b33d' : '#d9503f'}"/><path d="M-5 -100L-5 -10L-40 -10Z" fill="#fff"/></g>
    <path d="M0 478 Q200 ${462 + Math.sin(t * 2.5) * 5} 480 486 T960 474 V720 H0Z" fill="#e9d3a0"/><path d="M0 482 Q200 ${466 + Math.sin(t * 2.5) * 5} 480 490 T960 478" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="7"/>`,
  blanket: () => `<path d="M230 650 L700 640 L780 716 L150 720Z" fill="#c8463d"/><path d="M290 649L215 719M380 647L330 719M470 645L445 718M560 643L560 717M640 641L675 716M208 672H735M178 696H760" stroke="#fff" stroke-opacity=".75" stroke-width="7"/><path d="M430 672 h92 l-9 -52 h-74z" fill="#b5824a"/><path d="M438 622 q38 -52 76 0" fill="none" stroke="#8d6236" stroke-width="8"/>`,
  classroom: () => `${rect(0, 0, W, H, '#cfc7a8')}${rect(0, 520, W, 200, '#8a6a47')}${rect(90, 70, 640, 330, '#6d4d31')}${rect(105, 85, 610, 300, '#2f4a40')}${words(300, 145, 34, 'Where did they come from?', '#eef2e6', 'font-style="italic"')}
    <g fill="none" stroke="#eef2e6" stroke-width="4" stroke-linecap="round"><path d="M150 230 q30 -50 80 -30 q40 -20 60 20 q-10 60 -60 60 q-70 10 -80 -50"/><path d="M520 200 q50 -30 90 10 q40 50 -10 90 q-60 20 -80 -30 q-20 -40 0 -70"/><path d="M515 240 Q400 170 300 235" stroke-dasharray="10 10"/><path d="M318 222 L298 236 L322 244"/></g>${words(230, 330, 26, 'Ohio', '#eef2e6')}${words(565, 345, 26, 'Europe', '#eef2e6')}${rect(90, 400, 640, 14, '#8a6a47')}
    ${rect(780, 60, 130, 90, '#f4efe0')}<path d="M780 60h130M780 78h130M780 96h130M780 114h130M780 132h130" stroke="#b2452f" stroke-width="8"/>${rect(780, 60, 56, 45, '#2b3a5c')}${rect(770, 55, 8, 200, '#8a6a47')}`,
  desk: () => `${rect(560, 480, 360, 26, '#a87b4b')}${rect(580, 505, 320, 160, '#8d6640')}${rect(610, 440, 110, 14, '#7a3b34')}${rect(618, 454, 100, 13, '#2b3a5c')}${rect(606, 466, 116, 14, '#4c6a4f')}<circle cx="800" cy="461" r="19" fill="#c23d32"/><path d="M800 443q4 -14 13 -14" stroke="#4d3a26" stroke-width="4" fill="none"/>`,
  shop: ({ sign = 'LINDQVIST', fill = '#3f5a4c', wares = 'jars' } = {}) => `${rect(0, 0, W, H, '#d9cdb2')}${Array.from({ length: 13 }, (_, i) => `<path d="M${i * 80} 0V120" stroke="#000" stroke-opacity=".12" stroke-width="3"/>`).join('')}${rect(60, 60, 840, 78, fill)}${rect(70, 70, 820, 58, 'none', 'stroke="#e8d49a" stroke-width="4"')}${words(480, 116, 46, sign, '#f0dfae', 'letter-spacing="7"')}${rect(60, 138, 840, 470, dark(fill, 0.8))}${rect(90, 170, 280, 330, '#5e6b68')}${rect(590, 170, 280, 330, '#5e6b68')}${door(415, 175, 130, 430, dark(fill, 1.15))}${rect(428, 190, 104, 170, '#73817d')}
    ${[250, 335, 430].map((y) => rect(90, y, 280, 9, '#caa871') + rect(590, y, 280, 9, '#caa871')).join('')}${[0, 1, 2].flatMap((row) => [0, 1, 2, 3, 4].flatMap((k) => [110, 610].map((x0) => (wares === 'jars' ? `${rect(x0 + k * 51, 206 + row * 90 + (row === 2 ? 5 : 0), 32, 42, ['#c98f4e', '#a9503f', '#e4d6b4', '#6e8a62', '#c7b14f'][(k + row) % 5], 'rx="6"')}${rect(x0 + 3 + k * 51, 199 + row * 90 + (row === 2 ? 5 : 0), 26, 9, '#4d3d2d')}` : `<ellipse cx="${x0 + 16 + k * 51}" cy="${234 + row * 90 + (row === 2 ? 5 : 0)}" rx="25" ry="16" fill="${['#c98f4e', '#b67538', '#dcae6c'][(k + row) % 3]}"/><path d="M${x0 + 4 + k * 51} ${229 + row * 90 + (row === 2 ? 5 : 0)}l8 9M${x0 + 16 + k * 51} ${227 + row * 90 + (row === 2 ? 5 : 0)}l8 9" stroke="#7a4a22" stroke-width="3"/>`)))).join('')}
    ${rect(0, 605, W, 115, '#a89c86')}<path d="M0 620H960M0 670H960" stroke="#000" stroke-opacity=".14" stroke-width="4"/>`,
  living: () => `${rect(0, 0, W, H, '#c9a86a')}${Array.from({ length: 25 }, (_, i) => `<path d="M${i * 40} 0V540" stroke="#b28d4c" stroke-width="12" stroke-opacity=".35"/>`).join('')}${rect(0, 540, W, 180, '#8a4b32')}<path d="M60 600H900L960 720H0Z" fill="#c97b3d"/><path d="M90 618H870L915 702H45Z" fill="none" stroke="#f0d9a0" stroke-width="7"/>
    ${sash(80, 120, 170, 220, '#2b3a5c')}<path d="M50 90 Q80 260 55 400 H20 V90Z M280 90 Q250 260 275 400 H310 V90Z" fill="#a2472f"/><g fill="#fff">${[[110, 160], [150, 210], [200, 150], [220, 250], [120, 290], [185, 300]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5"/>`).join('')}</g>${rect(390, 110, 160, 110, '#6b4630')}${rect(402, 122, 136, 86, '#7fa3a0')}<path d="M402 190 L450 150 L490 185 L515 165 L538 190 V208 H402Z" fill="#55724f"/>
    <path d="M790 90 L880 280 H835 L915 420 H860 L950 590 H630 L720 420 H665 L745 280 H700Z" fill="#2f6b45"/><path d="M790 60l10 22 24 2 -18 16 6 24 -22 -13 -22 13 6 -24 -18 -16 24 -2z" fill="#f5cf4d"/>${rect(772, 590, 36, 40, '#6b4630')}${[[760, 250, '#d9503f'], [815, 220, '#f5cf4d'], [730, 370, '#4f86c6'], [800, 340, '#d9503f'], [850, 390, '#f5cf4d'], [700, 530, '#d9503f'], [770, 500, '#f5cf4d'], [830, 540, '#4f86c6'], [890, 560, '#d9503f'], [845, 480, '#fff']].map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="12" fill="${c}"/>`).join('')}${rect(655, 620, 90, 60, '#4f86c6')}${rect(692, 620, 14, 60, '#fff')}${rect(845, 610, 70, 74, '#d9503f')}${rect(873, 610, 13, 74, '#f5cf4d')}`,
  stage: () => `${rect(0, 0, W, H, '#2a2226')}<path d="M0 0H960V90Q880 130 800 90Q720 130 640 90Q560 130 480 90Q400 130 320 90Q240 130 160 90Q80 130 0 90Z" fill="#7d2b2e"/><path d="M0 0H130Q90 300 125 600H0ZM960 0H830Q870 300 835 600H960Z" fill="#8f3235"/><path d="M480 0 L160 620 H800Z" fill="#fff4cf" fill-opacity=".14"/>${rect(0, 590, W, 130, '#6d4a30')}<path d="M0 625H960M0 670H960" stroke="#000" stroke-opacity=".25" stroke-width="4"/>${words(480, 210, 40, 'THE LAKESIDE SIX', '#f2dfae', 'letter-spacing="8"')}`,
  lawn: () => `${defs(grad('sky', [[0, '#6fa9d6'], [1, '#e2eff2']]))}${rect(0, 0, W, 440, 'url(#sky)')}${cloud(260, 80, 0.9)}${tree(70, 470, 420, '#4f8a4a')}${tree(880, 470, 440, '#5a9450')}${tree(620, 420, 230, '#6ba35c')}<path d="M0 420 Q480 385 960 420 V720 H0Z" fill="#74a856"/><path d="M320 250 L480 175 L640 250Z" fill="#fff"/>${rect(330, 248, 8, 170, '#e9e4d8')}${rect(622, 248, 8, 170, '#e9e4d8')}<path d="M320 250q20 26 40 0t40 0 40 0 40 0 40 0 40 0 40 0 40 0" fill="#f1ede2"/><path d="M90 190 Q290 290 480 200 T880 180" fill="none" stroke="#fff" stroke-width="3"/>${Array.from({ length: 12 }, (_, i) => { const u = i / 11, y = [196, 222, 238, 240, 230, 212, 198, 205, 214, 214, 203, 184][i]; return `<path d="M${100 + u * 760} ${y}l24 0-12 26z" fill="${['#e2574c', '#f2b33d', '#4f86c6', '#fff'][i % 4]}"/>`; }).join('')}`,
  bridge: () => `${defs(grad('sky', [[0, '#8fb4d1'], [1, '#eef0ea']]))}${rect(0, 0, W, 510, 'url(#sky)')}${cloud(520, 70, 0.9)}<path d="M0 260 Q90 240 150 330 L210 520 H0Z" fill="#7d8b63"/><path d="M960 240 Q860 230 800 320 L740 520 H960Z" fill="#6f7f5a"/>${rect(140, 90, 62, 300, '#c8b490')}${rect(158, 130, 26, 90, '#eef0ea')}${rect(758, 80, 62, 300, '#c8b490')}${rect(776, 120, 26, 90, '#eef0ea')}<path d="M0 150 Q80 120 171 96 Q480 400 789 86 Q880 110 960 140" fill="none" stroke="#5d5548" stroke-width="7"/>${Array.from({ length: 21 }, (_, i) => { const u = i / 20, x = 171 + u * 618, y = (1 - u) ** 2 * 96 + 2 * u * (1 - u) * 400 + u * u * 86; return `<path d="M${f1(x)} ${f1(y)}V305" stroke="#5d5548" stroke-width="3"/>`; }).join('')}${rect(0, 302, W, 17, '#8f8471')}<path d="M170 520 Q480 440 790 520Z" fill="#8a9a94"/><path d="M0 500 H960 V720 H0Z" fill="#86a566"/><path d="M0 500H960" stroke="#5d6b45" stroke-width="8"/><g stroke="#3a4340" stroke-width="7"><path d="M0 470H960M0 530H960"/>${Array.from({ length: 17 }, (_, i) => `<path d="M${i * 60} 470V545"/>`).join('')}</g>`,
  road: () => `${defs(grad('sky', [[0, '#c3cbcc'], [1, '#ebe6d8']]))}${rect(0, 0, W, 400, 'url(#sky)')}${tree(110, 430, 330, '#66785a')}${tree(860, 420, 300, '#6d7f60')}${rect(0, 400, W, 320, '#a2946f')}<path d="M0 545H960V720H0Z" fill="#b3a68d"/>
    <g transform="translate(0 -14)"><path d="M245 420 H600 V545 H245Z" fill="#2b2b2d"/><path d="M285 420 V290 H520 L560 420Z" fill="#232325"/><path d="M308 312 H400 V408 H308Z M418 312 H506 L534 408 H418Z" fill="#a9b4b2"/><path d="M600 455 H775 Q800 460 800 545 H600Z" fill="#2f2f32"/><path d="M790 470V545" stroke="#b9b6aa" stroke-width="16"/><circle cx="800" cy="478" r="22" fill="#eee3b2" stroke="#8d897c" stroke-width="6"/><path d="M190 560 Q200 480 300 480 Q380 480 400 560 H620 Q640 480 730 480 Q800 480 820 560" fill="none" stroke="#1b1b1c" stroke-width="16"/>${[300, 725].map((x) => `<circle cx="${x}" cy="575" r="62" fill="#1a1a1b"/><circle cx="${x}" cy="575" r="46" fill="#d5cdb4"/><circle cx="${x}" cy="575" r="12" fill="#1a1a1b"/>${[0, 30, 60, 90, 120, 150].map((a) => `<path d="M${x - 46} 575H${x + 46}" stroke="#1a1a1b" stroke-width="5" transform="rotate(${a} ${x} 575)"/>`).join('')}`).join('')}</g>`,
  yard: () => `${defs(grad('sky', [[0, '#86b7d6'], [1, '#e5edea']]))}${rect(0, 0, W, 460, 'url(#sky)')}${rect(120, 130, 560, 330, '#d8e0d6')}${Array.from({ length: 13 }, (_, i) => `<path d="M120 ${140 + i * 25}H680" stroke="#000" stroke-opacity=".08" stroke-width="3"/>`).join('')}<path d="M90 140 L400 10 L710 140Z" fill="#7b4b3e"/>${sash(180, 210, 110, 130)}${sash(520, 210, 110, 130)}${door(355, 230, 95, 230, '#b5503c')}${tree(840, 500, 420, '#5c8f4b')}<path d="M0 450H960V720H0Z" fill="#7fae5b"/><path d="M340 460H465L560 720H230Z" fill="#cfc6b2"/>`,
};

export const sceneSvg = (inner, defsMore = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defsMore}${inner}</svg>`;

// ---------- how the print looks ----------
let seed = 7;
const rnd = () => { seed = (Math.imul(seed, 48271) >>> 0) % 2147483647; return seed / 2147483647; };
/** Film grain: grey noise around the middle, to lay over a picture. */
function grain(w, h, strength) {
  const b = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = 128 + (rnd() + rnd() + rnd() - 1.5) * 255 * strength; b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = Math.max(0, Math.min(255, v)); b[i * 4 + 3] = 255; }
  return { input: b, raw: { width: w, height: h, channels: 4 }, blend: 'overlay' };
}
const LOOKS = {
  sepia: { grey: true, tint: [0.93, 0.79, 0.6], lift: 34, grain: 0.085, vignette: 0.5, scratches: 5, border: '#e8dcc0', blur: 0.7 },
  albumen: { grey: true, tint: [0.96, 0.84, 0.68], lift: 46, grain: 0.085, vignette: 0.6, scratches: 8, border: '#d9c7a0', blur: 1 },
  bw: { grey: true, tint: [0.98, 0.97, 0.94], lift: 14, grain: 0.075, vignette: 0.36, scratches: 3, border: '#f4f2ec', blur: 0.5 },
  slide: { sat: 1.3, tint: [1.05, 0.98, 0.84], lift: 10, grain: 0.055, vignette: 0.36, blur: 0.5 },
  faded: { sat: 0.72, tint: [1.05, 0.95, 0.82], lift: 34, grain: 0.06, vignette: 0.25, border: '#f6f1e6', blur: 0.5 },
  digital: { sat: 1.06, tint: [1, 1, 1], lift: 0, grain: 0.02, vignette: 0.1 },
};
/** The picture as a print of its time: an SVG, or a drawn frame. */
export async function finish(svg, look = 'bw', { quality = 74, width = W } = {}) {
  const L = LOOKS[look];
  let img = sharp(Buffer.from(svg));
  if (L.blur) img = img.blur(L.blur);
  if (L.grey) img = img.greyscale().normalise({ lower: 1, upper: 99 }).toColourspace('srgb');
  else img = img.modulate({ saturation: L.sat });
  let buf = await img.png({ compressionLevel: 1 }).toBuffer();
  buf = await sharp(buf).removeAlpha().linear(L.tint.map((t) => t * (1 - L.lift / 255)), L.tint.map((t) => t * L.lift)).png({ compressionLevel: 1 }).toBuffer();
  const over = [];
  over.push({ input: Buffer.from(sceneSvg(`<defs><radialGradient id="v" cx=".5" cy=".47" r=".78"><stop offset=".45" stop-color="#1a0f05" stop-opacity="0"/><stop offset="1" stop-color="#1a0f05" stop-opacity="${L.vignette}"/></radialGradient></defs>${rect(0, 0, W, H, 'url(#v)')}`)) });
  over.push(grain(W, H, L.grain));
  if (L.scratches) over.push({ input: Buffer.from(sceneSvg(Array.from({ length: L.scratches }, () => { const x = rnd() * W, y = rnd() * H; return `<path d="M${f1(x)} ${f1(y)}q${f1((rnd() - 0.5) * 30)} ${f1(rnd() * 60)} ${f1((rnd() - 0.5) * 24)} ${f1(rnd() * 130)}" fill="none" stroke="#fff" stroke-opacity="${f1(0.2 + rnd() * 0.3)}" stroke-width="${f1(0.6 + rnd())}"/><circle cx="${f1(rnd() * W)}" cy="${f1(rnd() * H)}" r="${f1(1 + rnd() * 2.6)}" fill="#fff" fill-opacity=".35"/>`; }).join(''))) });
  if (L.border) over.push({ input: Buffer.from(sceneSvg(`<path d="M0 0H${W}V${H}H0Z M26 26V${H - 26}H${W - 26}V26Z" fill="${L.border}" fill-rule="evenodd"/><rect x="26" y="26" width="${W - 52}" height="${H - 52}" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="2"/>`)) });
  const out = sharp(await sharp(buf).composite(over).png({ compressionLevel: 1 }).toBuffer());
  return (width === W ? out : out.resize(width)).jpeg({ quality, mozjpeg: true }).toBuffer();
}

/**
 * A photo: a scene (name, or [name, options]), the people in it (figure()'s options, with a `key` each), and what
 * stands in front of them. `zoom` { x, y, k } comes closer; `upright` keeps the middle, as a portrait.
 * Later people stand in front.
 */
export async function photo({ look = 'bw', scene = 'studio', people = [], front = '', zoom = null, upright = false }) {
  shadeId = 0;
  seed = people.reduce((s, p) => s + p.x * 31 + p.y, 7);     // the same picture gets the same grain and scratches every time
  const [name, opts] = [].concat(scene);
  const drawn = people.map((p) => ({ key: p.key, ...figure(p) }));
  const z = zoom || { x: W / 2, y: H / 2, k: 1 };
  const tx = W / 2 - z.x * z.k, ty = H / 2 - z.y * z.k;
  const svg = sceneSvg(`<g transform="translate(${f1(tx)} ${f1(ty)}) scale(${z.k})">${SCENES[name](opts)}${drawn.map((d) => d.svg).join('')}${front}</g>`);
  const faces = {};
  for (const d of drawn) {
    if (!d.key) continue;
    const [x0, y0, x1, y1] = [(d.face[0] * z.k + tx) / W, (d.face[1] * z.k + ty) / H, (d.face[2] * z.k + tx) / W, (d.face[3] * z.k + ty) / H].map((v) => Math.max(0, Math.min(1, v)));
    faces[d.key] = [x0, y0, x1 - x0, y1 - y0].map((v) => Math.round(v * 1000) / 1000);
  }
  let jpeg = await finish(svg, look, { quality: upright ? 88 : 74 });
  if (upright) {
    const w = H * 0.8, left = (W - w) / 2;
    jpeg = await sharp(jpeg).extract({ left, top: 28, width: w, height: H - 56 }).resize(400).jpeg({ quality: 76, mozjpeg: true }).toBuffer();
    for (const b of Object.values(faces)) { b[0] = (b[0] * W - left) / w; b[2] = b[2] * W / w; b[1] = (b[1] * H - 28) / (H - 56); b[3] = b[3] * H / (H - 56); b.forEach((v, i) => { b[i] = Math.round(v * 1000) / 1000; }); }
  }
  return { jpeg, faces };
}

/** A record on old paper: `rows` of { text, x, y, size, hand (written, else printed), anchor } and `rules` (SVG paths). */
export async function paper({ width = 900, height = 640, rows = [], rules = '', stamp = '' }) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const text = rows.map((r) => `<text x="${r.x}" y="${r.y}" font-size="${r.size || 22}" text-anchor="${r.anchor || 'start'}" fill="${r.hand ? '#2b2f52' : '#3a2f24'}" ${r.hand ? 'font-family="URW Chancery L, Z003, Liberation Serif, Times New Roman, serif" font-style="italic"' : `font-family="Liberation Serif, Times New Roman, Georgia, serif" ${r.bold ? 'font-weight="bold"' : ''}`} ${r.spacing ? `letter-spacing="${r.spacing}"` : ''}>${esc(r.text)}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><radialGradient id="p" cx=".5" cy=".5" r=".8"><stop offset="0" stop-color="#f0e4c6"/><stop offset=".7" stop-color="#e6d5ae"/><stop offset="1" stop-color="#c3a873"/></radialGradient></defs><rect width="${width}" height="${height}" fill="url(#p)"/>
    <g fill="#8b6a35" fill-opacity=".12"><ellipse cx="${width * 0.82}" cy="${height * 0.2}" rx="70" ry="52"/><ellipse cx="${width * 0.12}" cy="${height * 0.86}" rx="90" ry="40"/></g><path d="M${width / 2} 0V${height}M0 ${height / 2}H${width}" stroke="#7a5c2c" stroke-opacity=".16" stroke-width="3"/>
    <path d="${rules}" stroke="#7a5c3c" stroke-opacity=".55" stroke-width="1.6" fill="none"/>${text}${stamp}</svg>`;
  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  return sharp(base).composite([grain(width, height, 0.07)]).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
}
