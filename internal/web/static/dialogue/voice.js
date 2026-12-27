'use strict';
// Speaking to an agent. The microphone is the one of the device showing this
// page; the text goes to the agent that was open when recording started,
// wherever it runs. Speech is cut at silences and recognised while you talk.
const RATE = 16000;
let rec = null; // the recording in progress, or being finished
let voiceInfo = null;
fetch('../voice', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((v) => { voiceInfo = v; $('mic').hidden = !v; }).catch(() => {});

function voiceSay(msg, bad) { $('v-msg').textContent = msg; $('v-msg').classList.toggle('bad', !!bad); }
function voiceBar(on) { $('voice').hidden = !on; }
$('v-auto').checked = store.get('dialogue-voice-auto', false);
$('v-auto').addEventListener('change', () => store.set('dialogue-voice-auto', $('v-auto').checked));

async function startVoice() {
  if (rec || !current) return;
  if (!voiceInfo?.ready) { flash('La reconnaissance vocale n\'est pas installée sur le serveur.'); return; }
  if (!window.isSecureContext || !navigator.mediaDevices) { offerHttps(); return; }
  const a = agents.get(current);
  const r = rec = { key: current, name: a ? nameOf(a) : 'cet agent', pcm: [], n: 0, loud: 0, quiet: 0, peak: 0, t0: Date.now(), jobs: Promise.resolve(), left: 0, texts: 0, stopped: false };
  voiceBar(true); $('mic').classList.add('on'); $('mic').setAttribute('aria-pressed', 'true');
  $('v-stop').hidden = false; voiceSay('Ouverture du micro…');
  try {
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (rec !== r) { r.stream.getTracks().forEach((t) => t.stop()); return; }
    r.ctx = new AudioContext();
    await r.ctx.audioWorklet.addModule('recorder.js');
    if (r.ctx.state === 'suspended') await r.ctx.resume();
    if (rec !== r) { closeMic(r); return; }
    r.node = new AudioWorkletNode(r.ctx, 'recorder', { numberOfOutputs: 0 });
    r.node.port.onmessage = (e) => hear(r, e.data);
    r.src = r.ctx.createMediaStreamSource(r.stream); r.src.connect(r.node); // kept: some browsers collect it otherwise
    r.stream.getAudioTracks()[0].onended = () => { if (rec === r && !r.stopped) stopVoice(); }; // unplugged
    r.t0 = Date.now(); r.timer = setInterval(() => tick(r), 250); tick(r);
    fetch('../voice/warm', { method: 'POST', headers: { 'X-Clawd-Token': token() } }).catch(() => {});
    if (r.stopAsked) stopVoice();
  } catch (err) {
    if (rec !== r) return;
    closeMic(r); endVoice(r);
    flash({ NotAllowedError: 'Micro refusé : autorise-le pour ce site (icône à gauche de l\'adresse), puis réessaie.',
      NotFoundError: 'Aucun micro trouvé sur cet appareil.', NotReadableError: 'Le micro est déjà pris par une autre application.' }[err.name] || 'Le micro ne s\'ouvre pas : ' + err.message, 9e3);
  }
}
function tick(r) {
  if (rec !== r || r.stopped) return;
  const s = Math.floor((Date.now() - r.t0) / 1e3), t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  // A dead input gives exact or near silence, not background noise.
  if (s >= 4 && r.peak < 0.002) voiceSay(`${t} · Aucun son reçu : vérifie le micro choisi dans le navigateur`, true);
  else voiceSay(`${t} · Je t'écoute, pour ${r.name}`);
}
// A segment ends at a pause once it is long enough, or at 20 s anyway.
function hear(r, x) {
  if (r.stopped) return;
  let e = 0; for (const v of x) e += v * v;
  const level = Math.sqrt(e / x.length), sec = x.length / r.ctx.sampleRate;
  r.peak = Math.max(r.peak, level);
  // Speech stands out from the room: threshold just above the recent floor.
  r.floor = r.floor === undefined ? Math.min(level, 0.01) : level < r.floor ? level : r.floor + (level - r.floor) * 0.01;
  const speech = level > Math.max(0.006, r.floor * 2.5);
  r.pcm.push(x); r.n += sec;
  if (speech) { r.loud += sec; r.quiet = 0; } else r.quiet += sec;
  $('v-level').style.transform = `scaleX(${Math.min(1, level * 9)})`;
  if (!r.loud && r.n > 1) { const d = r.pcm.shift(); r.n -= d.length / r.ctx.sampleRate; } // keep a short lead-in
  if (r.loud && ((r.n > 4 && r.quiet > 0.6) || r.n > 20)) cut(r);
}
function cut(r) {
  const pcm = r.pcm, spoken = r.loud > 0.15;
  r.pcm = []; r.n = 0; r.loud = 0; r.quiet = 0;
  if (!spoken) return;
  r.left++;
  const from = r.ctx.sampleRate;
  r.jobs = r.jobs.then(async () => {
    if (r.cancelled) return;
    const text = await recognise(await toWav(pcm, from));
    if (text && !r.cancelled) { r.texts++;
      if (termLive(r.key)) { termPaste((r.inTerm ? ' ' : '') + text); r.inTerm = true; } else addText(r.key, text); }
  }).catch((err) => { r.error = err.message; }).finally(() => { r.left--; });
}
async function recognise(wav) {
  let res;
  for (let i = 0; ; i++) { // asking twice is harmless
    try { res = await fetch('../voice', { method: 'POST', headers: { 'X-Clawd-Token': token(), 'Content-Type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout(90e3) }); break; } catch (err) {
      if (i === 2) throw new Error('le serveur ne répond pas');
      await new Promise((ok) => setTimeout(ok, 1000 * (i + 1)));
    }
  }
  if (!res.ok) throw new Error((await res.text()).trim());
  return (await res.json()).text;
}
async function toWav(chunks, from) {
  const len = chunks.reduce((n, c) => n + c.length, 0);
  const off = new OfflineAudioContext(1, Math.ceil(len * RATE / from), RATE), buf = off.createBuffer(1, len, from);
  let o = 0; for (const c of chunks) { buf.copyToChannel(c, 0, o); o += c.length; }
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const x = (await off.startRendering()).getChannelData(0), v = new DataView(new ArrayBuffer(44 + x.length * 2));
  const str = (p, s) => [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
  return new Blob([v], { type: 'audio/wav' });
}
// The text joins what is already written for that agent, open or not.
function addText(key, text) {
  const join = (s) => (s && !/\s$/.test(s) ? s + ' ' : s) + text;
  if (key === current) { $('input').value = join($('input').value); $('input').dispatchEvent(new Event('input')); } else { drafts[key] = join(drafts[key] || ''); store.set('dialogue-drafts', drafts); }
}
function closeMic(r) { clearInterval(r.timer); r.stream?.getTracks().forEach((t) => t.stop()); if (r.ctx && r.ctx.state !== 'closed') r.ctx.close().catch(() => {}); }
function endVoice(r) { if (rec === r) { rec = null; voiceBar(false); } $('mic').classList.remove('on'); $('mic').setAttribute('aria-pressed', 'false'); $('v-level').style.transform = 'scaleX(0)'; }
async function stopVoice() {
  const r = rec; if (!r || r.stopped) return;
  if (!r.node) { r.stopAsked = true; return; } // still opening
  r.stopped = true; $('v-stop').hidden = true; $('v-level').style.transform = 'scaleX(0)';
  const auto = $('v-auto').checked;
  cut(r); closeMic(r);
  $('mic').classList.remove('on'); $('mic').setAttribute('aria-pressed', 'false');
  voiceSay('Transcription…');
  await r.jobs;
  if (rec !== r) return; // cancelled meanwhile
  endVoice(r);
  if (r.error) flash('Une partie n\'a pas été transcrite : ' + r.error, 9e3);
  else if (!r.texts) flash('Je n\'ai rien entendu.', 5e3);
  // What was recognised is in the message box; send it as if Enter was hit.
  if (auto && r.texts && !r.error) {
    if (r.inTerm && termLive(r.key)) { setTimeout(() => { if (termLive(r.key)) termType('\r'); }, 300); return; }
    const text = r.key === current ? $('input').value : drafts[r.key] || '';
    if (text.trim()) submit(r.key, text);
  } else if (r.key === current && !coarse) { if (termLive(r.key)) term.focus(); else $('input').focus(); }
}
function cancelVoice() { const r = rec; if (!r) return; r.cancelled = true; r.stopped = true; closeMic(r); endVoice(r); }

// Click to start and again to finish, or hold while speaking.
let downAt = 0, startedNow = false;
$('mic').addEventListener('pointerdown', (e) => { if (e.button) return; downAt = Date.now(); startedNow = !rec; if (startedNow) { $('mic').setPointerCapture?.(e.pointerId); startVoice(); } });
$('mic').addEventListener('pointerup', () => { if (!downAt) return; if (!startedNow || Date.now() - downAt > 600) stopVoice(); downAt = 0; });
$('mic').addEventListener('pointercancel', () => { downAt = 0; });
$('mic').addEventListener('contextmenu', (e) => e.preventDefault());
$('mic').addEventListener('click', (e) => { if (e.detail === 0) { if (rec) stopVoice(); else startVoice(); } }); // keyboard
$('v-stop').addEventListener('click', stopVoice);
$('v-cancel').addEventListener('click', cancelVoice);
addEventListener('pagehide', cancelVoice);

function offerHttps() {
  if (!voiceInfo.https) { flash('Le navigateur n\'ouvre le micro que sur une page https : lance le serveur avec --https-port.', 9e3); return; }
  $('https').hidden = false;
  $('https-go').href = `https://${location.hostname}:${voiceInfo.https}${location.pathname}${location.hash}`;
  $('https-go').focus();
}
$('https-no').addEventListener('click', () => { $('https').hidden = true; });
