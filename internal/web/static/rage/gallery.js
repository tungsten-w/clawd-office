'use strict';
// Every rage of UNSENSORED, one by one, on the real council scene with a made-up team.
const kinds = Object.keys(RAGES), cv = $('scene'), g = cv.getContext('2d');
const team = [['Claude', ''], ['Qwen4', 'qwen4-35b-a3b'], ['Codex', 'codex'], ['UNSENSORED', 'unsensored'], ['DeepSeek', 'deepseek'], ['Gemini', 'gemini']];
let now = '', rest = 0, last = 0;
vg.gallery = true; // it acts when asked to, not by itself
vg.etat = { nom: 'rage', machine: 'demo', membres: team.map(([nom, look]) => ({ nom, look, sid: nom, modele: '', eveille: true })) };
vg.S = vgFresh(); vgRoom(430, 215); vgPeople();
cv.width = vg.set.w * RES * 2; cv.height = vg.set.h * RES * 2;

function play(kind) {
  const b = vg.bots.get('UNSENSORED');
  now = kind; rest = 0; vg.bits = []; vg.S = vgFresh(); vgCalmDown();
  for (const o of vg.bots.values()) { o.trip = o.slam = o.feel = null; o.hurt = 0; [o.x, o.y] = o.seat; }
  vgRageStart(b, kind);
  $('title').textContent = `${kinds.indexOf(kind) + 1}. ${RAGES[kind]}`;
  for (const el of $('list').children) el.setAttribute('aria-pressed', el.dataset.kind === kind);
  history.replaceState(null, '', '#' + kind);
}
const move = (d) => play(kinds[(kinds.indexOf(now) + d + kinds.length) % kinds.length]);
kinds.forEach((k, i) => {
  const el = document.createElement('button'); el.type = 'button'; el.dataset.kind = k; el.textContent = `${i + 1}. ${RAGES[k]}`;
  el.onclick = () => play(k); $('list').append(el);
});
$('prev').onclick = () => move(-1); $('next').onclick = () => move(1);
addEventListener('hashchange', () => { const k = location.hash.slice(1); if (RAGES[k] && k !== now) play(k); });
$('calm').hidden = !vgCalm.matches;

function frame(ms) {
  requestAnimationFrame(frame);
  if (document.hidden || ms - last < 30) return;
  const dt = Math.min(0.1, (ms - last) / 1000), t = ms / 1000, b = vg.bots.get('UNSENSORED'); last = ms;
  vgFeelTick(dt, ms, t);
  if (vg.wreck?.kind === 'split' && vg.wreck.t > 4) vg.wreck.t = Math.max(vg.wreck.t, RAGE_WRECK); // no need to wait for the tape
  g.setTransform(RES * 2, 0, 0, RES * 2, 0, 0); g.imageSmoothingEnabled = false;
  vgScene(g, t, ms, dt);
  if (b.rage || b.trip || b.slam || vg.wreck || vg.flying.length || vg.bits.length) rest = 0;
  else if ((rest += dt) > 1.2) { if ($('auto').checked) move(1); else play(now); }
}
play(RAGES[location.hash.slice(1)] ? location.hash.slice(1) : kinds[0]);
requestAnimationFrame(frame);
