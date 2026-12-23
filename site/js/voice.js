// Telling a memory by voice (memories.js): record in the browser, listen, and send it; or choose a sound file, where the browser has no
// recorder or does not let the site use the microphone. Nothing leaves the page before the form is sent.
//
//   voiceBox(el, onChange)   puts the controls in el. Returns { get(): { blob, seconds } | null, clear() }
import { html, t } from './util.js';

const MAX_MINUTES = 20;
const KINDS = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export function voiceBox(el, onChange = () => {}) {
  let rec = null, stream = null, timer = null, started = 0, took = null, url = null;
  const release = () => { clearInterval(timer); stream?.getTracks().forEach((x) => x.stop()); stream = null; };
  const set = (v) => { if (url) URL.revokeObjectURL(url); url = v ? URL.createObjectURL(v.blob) : null; took = v; draw(); onChange(took); };

  function draw(note = '') {
    el.innerHTML = String(took ? html`<span class="voice-took"><audio controls src="${url}"></audio> <button type="button" class="btn btn-small btn-quiet" data-v="drop">${t('Discard the recording')}</button></span>`
      : rec ? html`<button type="button" class="btn btn-small voice-stop" data-v="stop">${t('Stop recording')}</button> <span class="voice-time" role="timer">0:00</span>`
        : note || !canRecord() ? html`${note ? html`<span class="small" role="status">${note}</span> ` : ''}<label class="voice-file small">${t('Choose a sound file')} <input type="file" accept="audio/*"></label>`
          : html`<button type="button" class="btn btn-small btn-quiet" data-v="start">${t('Tell it by voice')}</button>`);
  }

  async function start() {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) {
      draw(e.name === 'NotFoundError' ? t('No microphone was found.') : t('The site is not allowed to use the microphone.'));
      return;
    }
    if (!el.isConnected) { release(); return; }
    const mimeType = KINDS.find((k) => MediaRecorder.isTypeSupported?.(k));
    const parts = [];
    rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48000 });
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.onstop = () => {
      const blob = new Blob(parts, { type: (rec.mimeType || mimeType || 'audio/webm').split(';')[0] });
      const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
      release(); rec = null;
      if (el.isConnected && blob.size) { set({ blob, seconds }); el.querySelector('audio')?.focus(); } else if (el.isConnected) draw(t('Nothing was recorded.'));
    };
    started = Date.now();
    rec.start(1000);
    draw();
    el.querySelector('[data-v=stop]').focus();
    timer = setInterval(() => {
      const s = (Date.now() - started) / 1000, out = el.querySelector('.voice-time');
      // the page was left, or it is long enough
      if (!el.isConnected || s >= MAX_MINUTES * 60) { if (rec?.state === 'recording') rec.stop(); return; }
      if (out) out.textContent = clock(Math.floor(s));
    }, 500);
  }

  el.addEventListener('click', (e) => {
    const what = e.target.closest('[data-v]')?.dataset.v;
    if (what === 'start') start();
    if (what === 'stop' && rec?.state === 'recording') rec.stop();
    if (what === 'drop') set(null);
  });
  el.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) set({ blob: f, seconds: null }); });
  draw();
  return { get: () => took, recording: () => Boolean(rec), clear: () => { if (took) set(null); } };
}
