'use strict';
// Speaking to an agent. The microphone is the one of the device showing this
// page; the text goes to the agent that was open when recording started,
// wherever it runs, or to the text box whose own button was used (the team,
// a swarm). The words appear while you talk; each finished sentence is
// read again by the server, which may correct it.
const RATE = 16000;
let rec = null; // the recording in progress, or being finished
let voiceInfo = null;
fetch('../voice', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((v) => { voiceInfo = v; for (const m of document.querySelectorAll('.mic')) m.hidden = !v; warmVoice(); }).catch(() => {});

// The server keeps the recogniser loaded while a page that can listen is in use.
function warmVoice() { if (voiceInfo?.ready && window.isSecureContext && !document.hidden && !rec) fetch('../voice/warm', { method: 'POST', headers: { 'X-Clawd-Token': token() } }).catch(() => {}); }
setInterval(warmVoice, 5 * 60e3);
document.addEventListener('visibilitychange', warmVoice);

function voiceSay(msg, bad) { $('v-msg').textContent = msg; $('v-msg').classList.toggle('bad', !!bad); }
function voiceBar(on, field) {
  if (on) { // under the eyes of whoever speaks
    if (!field) $('files').before($('voice')); else if (field.form.classList.contains('composer')) field.form.before($('voice')); else field.closest('.l-idea').after($('voice'));
    $('v-auto').parentNode.hidden = !!field && !field.form.classList.contains('composer'); // starting a swarm takes a click
  }
  $('voice').hidden = !on;
}
const inTerminal = (r) => !r.field && termLive(r.key);
const autoSend = () => $('v-auto').checked && !$('v-auto').parentNode.hidden;
$('v-auto').checked = store.get('dialogue-voice-auto', false);
$('v-auto').addEventListener('change', () => store.set('dialogue-voice-auto', $('v-auto').checked));

async function startVoice(field = null, btn = $('mic')) {
  if (rec?.stopped) { rec.finish(); await rec?.over; } // enough corrections
  if (rec || tape || (!field && !current)) return;
  if (!voiceInfo?.ready) { flash('Speech recognition is not installed on the server.'); return; }
  if (!window.isSecureContext || !navigator.mediaDevices) { offerHttps(); return; }
  const a = agents.get(current);
  const r = rec = { field, btn, key: field ? '' : current, name: field ? field.dataset.voice : a ? nameOf(a) : 'this agent', peak: 0, t0: Date.now(), out: [], sent: 0, seg: [], start: null, shown: '', from: 0, pasted: 0, stopped: false, abort: new AbortController() };
  r.finished = new Promise((ok) => { r.finish = ok; });
  voiceBar(true, field); btn.classList.add('on'); btn.setAttribute('aria-pressed', 'true');
  $('v-stop').hidden = false; voiceSay('Opening the microphone…');
  try {
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (rec !== r) { r.stream.getTracks().forEach((t) => t.stop()); return; }
    openLive(r);
    r.ctx = new AudioContext(); r.to16k = resampler(r.ctx.sampleRate);
    await r.ctx.audioWorklet.addModule('recorder.js');
    if (r.ctx.state === 'suspended') await r.ctx.resume();
    if (rec !== r) { closeMic(r); return; }
    r.node = new AudioWorkletNode(r.ctx, 'recorder', { numberOfOutputs: 0 });
    r.node.port.onmessage = (e) => onSound(r, e.data);
    r.src = r.ctx.createMediaStreamSource(r.stream); r.src.connect(r.node); // kept: some browsers collect it otherwise
    r.stream.getAudioTracks()[0].onended = () => { if (rec === r && !r.stopped) stopVoice(); }; // unplugged
    r.t0 = Date.now(); r.timer = setInterval(() => tick(r), 250); tick(r);
    if (r.stopAsked) stopVoice();
  } catch (err) {
    if (rec !== r) return;
    closeMic(r); endVoice(r);
    flash({ NotAllowedError: 'Microphone refused: allow it for this site (icon to the left of the address), then try again.',
      NotFoundError: 'No microphone found on this device.', NotReadableError: 'The microphone is already in use by another application.' }[err.name] || 'The microphone does not open: ' + err.message, 9e3);
  }
}
function tick(r) {
  if (rec !== r || r.stopped) return;
  if (inTerminal(r) && !r.shown) pasteReady(r);
  const s = Math.floor((Date.now() - r.t0) / 1e3), t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  // A dead input gives exact or near silence, not background noise.
  if (s >= 4 && r.peak < 0.002) voiceSay(`${t} · No sound received: check which microphone the browser uses`, true);
  else if (!r.ready && s >= 1) voiceSay(`${t} · Speak, I'm recording: the words will show once recognition has loaded…`);
  else voiceSay(`${t} · Listening, for ${r.name}${inTerminal(r) && heardText(r, r.pasted) ? ': ' + heardText(r, r.pasted).slice(-160) : ''}`);
}
function onSound(r, x) {
  if (r.stopped) return;
  let e = 0; for (const v of x) e += v * v;
  const level = Math.sqrt(e / x.length);
  r.peak = Math.max(r.peak, level);
  $('v-level').style.transform = `scaleX(${Math.min(1, level * 9)})`;
  r.out.push(r.to16k(x)); sendSound(r);
}
// To 16 kHz, 16 bits, chunk after chunk: a windowed sinc, which also removes
// what the lower rate cannot carry.
function resampler(from) {
  const step = from / RATE, cut = Math.min(1, 1 / step) * 0.92, half = Math.ceil(12 / cut), FINE = 128;
  const table = new Float32Array((half + 1) * FINE + 1);
  for (let i = 0; i < half * FINE; i++) { const d = i / FINE, y = Math.PI * d * cut; table[i] = cut * (i ? Math.sin(y) / y : 1) * (0.5 + 0.5 * Math.cos(Math.PI * d / half)); }
  let tail = new Float32Array(half), at = half; // position of the next output in tail + chunk
  return (x) => {
    const b = new Float32Array(tail.length + x.length); b.set(tail); b.set(x, tail.length);
    const out = [];
    for (; at + half < b.length; at += step) {
      let v = 0; const i0 = Math.ceil(at - half), i1 = Math.floor(at + half);
      for (let i = Math.max(0, i0); i <= i1; i++) v += b[i] * table[Math.round(Math.abs(i - at) * FINE)];
      out.push(Math.max(-1, Math.min(1, v)) * 32767);
    }
    const keep = Math.max(0, Math.floor(at) - half); tail = b.slice(keep); at -= keep;
    return Int16Array.from(out);
  };
}
// The answer to this request carries the text for as long as the recording lasts.
async function openLive(r) {
  try {
    const res = await fetch('../voice/live', { method: 'POST', headers: { 'X-Clawd-Token': token() }, signal: r.abort.signal });
    if (!res.ok) throw new Error((await res.text()).trim());
    const rd = res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      const l = (buf + value).split('\n'); buf = l.pop();
      for (const x of l) heardLine(r, x);
    }
    if (!r.ending) throw new Error('recognition stopped');
  } catch (err) { if (!r.cancelled && !r.closed) { r.error = err.name === 'TypeError' ? 'the server is not answering' : err.message; if (!r.stopped) { r.finish(); stopVoice(); } } }
  r.finish();
}
function heardLine(r, l) {
  if (l === 'r') { r.ready = true; tick(r); return; }
  if (l.startsWith('s ')) { r.id = l.slice(2); sendSound(r); return; }
  const m = /^([pc]) (\d+) ?(.*)$/.exec(l); if (!m || r.cancelled || r.closed) return;
  const g = r.seg[m[2]] ||= { text: '', skip: 0 };
  if (m[1] === 'c') g.fixed = true;
  if (m[3] && !(g.fixed && g.skip)) g.text = m[3];
  writeHeard(r);
}
// One request at a time, in order, with what was heard meanwhile.
async function sendSound(r) {
  if (r.sending || !r.id || r.ended || r.cancelled || r.closed) return;
  const n = r.out.reduce((k, c) => k + c.length, 0);
  if (n < RATE / 8 && !r.stopped) return;
  r.sending = true; r.ending = r.stopped;
  const last = r.stopped, pcm = new Int16Array(n); let o = 0;
  for (const c of r.out) { pcm.set(c, o); o += c.length; }
  r.out = [];
  try {
    for (let i = 0; ; i++) { // asking twice is harmless: the number tells
      let res;
      try { res = await fetch(`../voice/live/${r.id}?n=${r.sent}${last ? '&end=1' : ''}`, { method: 'POST', headers: { 'X-Clawd-Token': token(), 'Content-Type': 'application/octet-stream' }, body: pcm, signal: AbortSignal.any([r.abort.signal, AbortSignal.timeout(30e3)]) }); } catch (err) {
        if (i === 3 || r.abort.signal.aborted) throw new Error('the server is not answering');
        await new Promise((ok) => setTimeout(ok, 500 * (i + 1))); continue;
      }
      if (!res.ok && !(last && i && res.status === 410)) throw new Error((await res.text()).trim());
      break;
    }
    r.sent++; r.ended = last;
  } catch (err) { if (!r.cancelled && !r.closed) { r.error ||= err.message; r.finish(); stopVoice(); } return; } finally { r.sending = false; }
  sendSound(r);
}
// The rest of a word cut by sending is dropped.
const heardText = (r, from) => r.seg.slice(from).map((g) => (g.skip && /\S/.test(g.text[g.skip - 1] || ' ') ? g.text.slice(g.skip).replace(/^\S+/, '') : g.text.slice(g.skip)).trim()).filter(Boolean).join(' ');
// Puts the text where it belongs, in place of its previous version.
function writeHeard(r) {
  if (inTerminal(r) && !r.shown) { // a terminal takes no corrections: whole sentences
    pasteReady(r); tick(r); return;
  }
  const el = r.field || (r.key === current ? $('input') : null), s = el ? el.value : drafts[r.key] || '';
  if (r.shown && s.slice(r.start, r.start + r.shown.length) !== r.shown) {
    const i = s.indexOf(r.shown);
    if (i >= 0) r.start = i;
    else { // edited or sent meanwhile: that part is no longer ours
      r.from = r.seg.length - 1;
      for (const g of r.seg.slice(0, -1)) g.skip = Infinity;
      const g = r.seg[r.from]; g.skip = g.fixed ? Infinity : g.was || 0; r.shown = '';
    }
  }
  if (!r.shown) r.start = s.length;
  let text = heardText(r, Math.max(r.from, r.pasted));
  for (const g of r.seg) g.was = g.text.length;
  if (text && r.start && !/\s/.test(s[r.start - 1])) text = ' ' + text;
  if (text === r.shown) return;
  const end = r.start + r.shown.length;
  if (el) {
    const a = el.selectionStart, b = el.selectionEnd, move = (p) => (p >= end ? p + text.length - r.shown.length : Math.min(p, r.start + text.length));
    el.setRangeText(text, r.start, end, 'preserve'); el.setSelectionRange(move(a), move(b));
    r.shown = text; el.dispatchEvent(new Event('input')); el.scrollTop = el.scrollHeight;
  } else { r.shown = text; drafts[r.key] = s.slice(0, r.start) + text + s.slice(end); store.set('dialogue-drafts', drafts); }
}
// A corrected sentence, or one whose correction is late: a slow server must
// not keep back words that are already there.
const PATIENCE = 4e3;
function pasteReady(r) {
  for (let g; (g = r.seg[r.pasted]);) {
    const over = r.seg[r.pasted + 1]; // the next one began: this one is complete
    if (over) g.over ||= Date.now();
    if (!g.fixed && !(g.over && Date.now() - g.over > PATIENCE)) return;
    pasteNext(r);
  }
}
function pasteNext(r) {
  const t = r.seg[r.pasted++].text.trim();
  if (t) { termPaste((r.inTerm ? ' ' : '') + t); r.inTerm = true; }
}
function closeMic(r) { clearInterval(r.timer); r.stream?.getTracks().forEach((t) => t.stop()); if (r.ctx && r.ctx.state !== 'closed') r.ctx.close().catch(() => {}); }
function endVoice(r) { if (rec === r) { rec = null; voiceBar(false); } r.btn.classList.remove('on'); r.btn.setAttribute('aria-pressed', 'false'); $('v-level').style.transform = 'scaleX(0)'; }
function stopVoice() {
  const r = rec; if (!r || r.stopped) return;
  if (!r.node) { r.stopAsked = true; return; } // still opening
  r.stopped = true; $('v-stop').hidden = true; $('v-level').style.transform = 'scaleX(0)';
  const auto = autoSend();
  closeMic(r); sendSound(r);
  r.btn.classList.remove('on'); r.btn.setAttribute('aria-pressed', 'false');
  voiceSay('Checking…');
  // The words are there already: corrections get a moment, not more.
  const late = setTimeout(r.finish, auto ? 3e3 : inTerminal(r) ? PATIENCE : 30e3);
  r.over = r.finished.then(() => { clearTimeout(late); if (rec === r) settle(r, auto); });
}
function settle(r, auto) {
  if (inTerminal(r) && !r.shown) while (r.pasted < r.seg.length) pasteNext(r);
  r.closed = true; r.abort.abort(); endVoice(r); warmVoice();
  const texts = r.seg.some((g) => g.text);
  if (r.error) flash('One part was not transcribed: ' + r.error, 9e3);
  else if (!texts) flash('I heard nothing.', 5e3);
  // What was recognised is in the message box; send it as if Enter was hit.
  if (r.field) { if (auto && texts && !r.error) r.field.form.requestSubmit(); else if (!coarse && r.field.offsetParent) r.field.focus(); return; }
  if (auto && texts && !r.error) {
    if (r.inTerm && termLive(r.key)) { setTimeout(() => { if (termLive(r.key)) termType('\r'); }, 300); return; }
    const text = r.key === current ? $('input').value : drafts[r.key] || '';
    if (text.trim()) submit(r.key, text);
  } else if (r.key === current && !coarse) { if (termLive(r.key)) term.focus(); else $('input').focus(); }
}
function cancelVoice() { const r = rec; if (!r) return; r.cancelled = true; r.stopped = true; r.abort.abort(); closeMic(r); endVoice(r); r.finish(); warmVoice(); }

// Click to start and again to finish, or hold while speaking.
let downAt = 0, startedNow = false;
for (const m of document.querySelectorAll('.mic')) {
  const field = m.dataset.for ? $(m.dataset.for) : null, start = () => startVoice(field, m);
  if (field) m.innerHTML = $('mic').innerHTML;
  m.addEventListener('pointerdown', (e) => { if (e.button) return; downAt = Date.now(); startedNow = !rec || rec.stopped; if (startedNow) { m.setPointerCapture?.(e.pointerId); start(); } });
  m.addEventListener('pointerup', () => { if (!downAt) return; if (!startedNow || Date.now() - downAt > 600) stopVoice(); downAt = 0; });
  m.addEventListener('pointercancel', () => { downAt = 0; });
  m.addEventListener('contextmenu', (e) => e.preventDefault());
  m.addEventListener('click', (e) => { if (e.detail === 0) { if (rec && !rec.stopped) stopVoice(); else start(); } }); // keyboard
}
// Its box is no longer on screen: nobody would know that the mic is open.
addEventListener('hashchange', () => { if (rec?.field && !rec.stopped) stopVoice(); });
$('v-stop').addEventListener('click', () => stopVoice());
$('v-cancel').addEventListener('click', cancelVoice);
addEventListener('pagehide', cancelVoice);

function offerHttps() {
  if (!voiceInfo.https) { flash('The browser only opens the microphone on an https page: start the server with --https-port.', 9e3); return; }
  $('https').hidden = false;
  $('https-go').href = `https://${location.hostname}:${voiceInfo.https}${location.pathname}${location.hash}`;
  $('https-go').focus();
}
$('https-no').addEventListener('click', () => { $('https').hidden = true; });
