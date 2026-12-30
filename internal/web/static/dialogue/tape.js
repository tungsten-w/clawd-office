'use strict';
// Sending the voice itself. Dictation (voice.js) turns speech into text, and
// may get it wrong; here the recording goes as it is to an agent that can
// hear, which today means Codex. It goes with what is in the message box.
const TAPE_MAX = 10 * 60; // seconds
const TAPE_TYPES = [['audio/webm;codecs=opus', 'webm'], ['audio/mp4', 'm4a'], ['audio/ogg;codecs=opus', 'ogg']];
let tape = null; // being recorded, or not sent yet

function tapeSay(msg, bad) { $('tape-msg').textContent = msg; $('tape-msg').classList.toggle('bad', !!bad); }
function renderTape() {
  const a = agents.get(current);
  $('tape').hidden = !(a?.provider === 'codex' && !a.sub);
  $('tape-bar').hidden = !tape;
  $('tape').classList.toggle('on', !!tape && !tape.blob);
  $('tape').setAttribute('aria-pressed', String(!!tape && !tape.blob));
}
// Why the open agent cannot hear, '' if it can. Unknown while it is offline.
function deaf() {
  if (!conv || agents.get(current)?.offline) return '';
  if (conv.audio === 'no') return 'The model of this session cannot hear. Choose one that can with /model (GPT-6.3 Astra), or dictate with the other button.';
  return conv.audio ? '' : `clawd-office is too old on ${agents.get(current)?.title || 'this machine'} to send a recording: update it there, or dictate.`;
}

async function startTape() {
  if (tape || rec || !current) return;
  const no = deaf(); if (no) { flash(no, 9e3); return; }
  if (!window.isSecureContext || !navigator.mediaDevices) { if (voiceInfo) offerHttps(); else flash('The browser only opens the microphone on an https page.', 9e3); return; }
  const type = window.MediaRecorder && TAPE_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t));
  if (!type) { flash('This browser cannot record sound.'); return; }
  const k = tape = { key: current, name: nameOf(agents.get(current)), ext: type[1], parts: [], peak: 0 };
  $('tape-send').disabled = false; $('tape-send').textContent = 'Send'; $('tape-level').style.transform = 'scaleX(0)';
  tapeSay('Opening the microphone…'); renderTape();
  try {
    k.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (tape !== k) { closeTape(k); return; }
    k.mr = new MediaRecorder(k.stream, { mimeType: type[0], audioBitsPerSecond: 48000 });
    k.mr.ondataavailable = (e) => { if (e.data.size) k.parts.push(e.data); };
    k.over = new Promise((ok) => { k.mr.onstop = ok; });
    k.stream.getAudioTracks()[0].onended = () => holdTape(k, 'The microphone was cut.'); // unplugged
    k.mr.start(1000);
    k.t0 = Date.now();
    k.ctx = new AudioContext(); k.an = k.ctx.createAnalyser();
    k.src = k.ctx.createMediaStreamSource(k.stream); k.src.connect(k.an);
    k.timer = setInterval(() => tapeTick(k), 100); tapeTick(k);
    if (k.sendAsked) sendTape();
  } catch (err) {
    closeTape(k); if (tape !== k) return;
    tape = null; renderTape();
    flash({ NotAllowedError: 'Microphone refused: allow it for this site (icon to the left of the address), then try again.',
      NotFoundError: 'No microphone found on this device.', NotReadableError: 'The microphone is already in use by another application.' }[err.name] || 'The microphone does not open: ' + err.message, 9e3);
  }
}
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function tapeTick(k) {
  const x = new Float32Array(k.an.fftSize); k.an.getFloatTimeDomainData(x);
  let e = 0; for (const v of x) e += v * v;
  const level = Math.sqrt(e / x.length); k.peak = Math.max(k.peak, level);
  $('tape-level').style.transform = `scaleX(${Math.min(1, level * 9)})`;
  const s = Math.floor((Date.now() - k.t0) / 1e3); k.len = s;
  if (s >= TAPE_MAX) holdTape(k, `${TAPE_MAX / 60} minutes at most.`);
  else if (s >= 4 && k.peak < 0.002 && k.ctx.state === 'running') tapeSay(`${clock(s)} · No sound received: check which microphone the browser uses`, true);
  else tapeSay(`${clock(s)} · Recording your voice for ${k.name}`);
}
function closeTape(k) { clearInterval(k.timer); if (k.mr && k.mr.state !== 'inactive') k.mr.stop(); k.stream?.getTracks().forEach((t) => t.stop()); if (k.ctx && k.ctx.state !== 'closed') k.ctx.close().catch(() => {}); }
async function finishTape(k) {
  if (k.blob) return;
  closeTape(k); await k.over;
  k.blob ||= new Blob(k.parts, { type: k.mr.mimeType });
  $('tape-level').style.transform = 'scaleX(0)';
}
// Stopped, but not by whoever speaks: kept until they send it or drop it.
async function holdTape(k, why) {
  if (tape !== k || k.blob || k.sending) return;
  await finishTape(k); if (tape !== k || k.sending) return;
  tapeSay(`${why} ${clock(k.len)} recorded, not sent yet.`, true); renderTape();
}
async function sendTape() {
  const k = tape; if (!k || k.sending) return;
  if (!k.mr) { k.sendAsked = true; return; } // still opening
  k.sending = true; $('tape-send').disabled = true;
  await finishTape(k); if (tape !== k) return;
  renderTape(); tapeSay('Sending your voice…');
  try {
    if (!k.blob.size) throw new Error('nothing was recorded');
    if (!k.path) {
      const r = await fetch(`../mesh/talk/${path(k.key)}/upload?name=voice.${k.ext}`, { method: 'POST', headers: { 'X-Clawd-Token': token(), 'Content-Type': 'application/octet-stream' }, body: k.blob, signal: AbortSignal.timeout(120e3) });
      if (!r.ok) throw new Error((await r.text()).trim());
      k.path = (await r.json()).path;
    }
    while (uploading && tape === k) await new Promise((ok) => setTimeout(ok, 200)); // a file goes with it
    if (tape !== k) return;
    const text = k.key === current ? $('input').value : drafts[k.key] || '';
    tape = null; renderTape();
    // The recording is the last line: that is where the daemon looks for it.
    submit(k.key, [withFiles(k.key, text).trimEnd(), k.path].filter(Boolean).join('\n'), true);
  } catch (err) {
    if (tape !== k) return;
    k.sending = false; $('tape-send').disabled = false; $('tape-send').textContent = 'Try again';
    tapeSay(`Not sent: ${err.name === 'TypeError' ? 'the server is not answering' : err.name === 'TimeoutError' ? 'it took too long' : err.message}. Your recording is still here.`, true);
  }
}
function dropTape() { const k = tape; if (!k) return; tape = null; closeTape(k); renderTape(); }

// Click to start and again to send, or hold while speaking.
{
  const b = $('tape'); let down = 0, began = false;
  b.addEventListener('pointerdown', (e) => { if (e.button) return; down = Date.now(); began = !tape; if (began) { b.setPointerCapture?.(e.pointerId); startTape(); } });
  b.addEventListener('pointerup', () => { if (!down) return; if (tape && (!began || Date.now() - down > 600)) sendTape(); down = 0; });
  b.addEventListener('pointercancel', () => { down = 0; });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  b.addEventListener('click', (e) => { if (e.detail === 0) { if (tape) sendTape(); else startTape(); } }); // keyboard
}
$('tape-send').addEventListener('click', sendTape);
$('tape-cancel').addEventListener('click', dropTape);
addEventListener('beforeunload', (e) => { if (tape?.blob) e.preventDefault(); });
addEventListener('pagehide', (e) => { if (!e.persisted) dropTape(); });
renderTape();
