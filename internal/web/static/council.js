'use strict';
// The council: a launched swarm around its oval table, live or played again
// from its start. The office shows it in its back room; the dialogue page
// (#village:NAME) adds the map of all that was thought and said. The server
// sends what happened (internal/office/live.go); each event is applied to a
// state (vgApply), then acted on stage (vgAct), one after the other.
const MOODS = { calme: '😌', content: '😊', curieux: '🧐', inquiet: '😟', agace: '😠', fier: '😎', perplexe: '🤔', enthousiaste: '🤩' };
const MOOD_NAMES = { calme: 'calm', content: 'pleased', curieux: 'curious', inquiet: 'worried', agace: 'annoyed', fier: 'proud', perplexe: 'puzzled', enthousiaste: 'excited' };
const TONES = { accord: ['Agrees', '#a3be8c'], objection: ['Objection', '#e06c75'], question: ['Question', '#88c0d0'], idee: ['Idea', '#ebcb8b'], info: ['', '#c9c6d6'] };
const vgCalm = matchMedia('(prefers-reduced-motion: reduce)');
const vg = { name: '', office: false, set: null, stream: null, etat: null, events: [], ids: new Set(), at: 0, S: null, bots: new Map(), bits: [], bubbles: new Map(), play: true, live: true, speed: 1, until: 0, pick: '', dirty: true, raf: 0 };

// ─── what is known at a moment of the story ─────────────────────────────
const vgFresh = () => ({ who: new Map(), props: new Map(), tasks: new Map(), count: 0, rel: new Map(), log: [], closed: null, t: 0 });
function vgWho(S, name) {
  if (!S.who.has(name)) S.who.set(name, { name, mood: '', awake: false, brain: 0, thoughts: [], act: null, acts: [], notes: [], votes: [], turns: 0 });
  return S.who.get(name);
}
const vgPair = (a, b) => [a, b].sort().join('|');
function vgRel(S, a, b, good) {
  if (!a || !b || a === b) return;
  const k = vgPair(a, b), r = S.rel.get(k) || { plus: 0, minus: 0 };
  if (good) r.plus++; else r.minus++;
  S.rel.set(k, r);
}
const vgKnown = (name) => vg.etat?.membres.find((m) => m.nom.toLowerCase() === String(name || '').trim().toLowerCase())?.nom || '';
function vgApply(S, e) {
  S.t = e.t;
  const m = e.q ? vgWho(S, e.q) : null;
  const log = (icon, text, tone) => { S.log.push({ t: e.t, who: e.q, icon, text, tone }); };
  if (m) m.awake = true;
  switch (e.k) {
    case 'reveil': m.turns++; m.act = null; break;
    case 'reflechit': m.brain = e.t; if (e.x) { m.thoughts.push({ t: e.t, text: e.x, deep: true }); log('🧠', e.x); } break;
    case 'pense': m.thoughts.push({ t: e.t, text: e.x, mood: e.ton }); if (e.ton) m.mood = e.ton; log('💭', e.x); break;
    case 'note': m.notes.push({ t: e.t, text: e.x }); log('📝', e.x); m.act = null; m.awake = false; break;
    case 'outil': m.act = { kind: e.ton, text: e.x, t: e.t }; m.acts.push(m.act); break;
    case 'dit': {
      const to = vgKnown(e.a || e.envers);
      if (m) { m.act = null; if (e.ton === 'objection') vgRel(S, e.q, to, false); if (e.ton === 'accord') vgRel(S, e.q, to, true); }
      log(e.ton === 'objection' ? '⚡' : m ? '💬' : '📣', (to ? '→ ' + to + ' : ' : '') + e.x, e.ton); break;
    }
    case 'propose': m.act = null; S.props.set(e.n, { n: e.n, by: e.q, text: e.x, end: e.fin, tasks: e.taches || [], votes: new Map([[e.q, { yes: true }]]), status: '' }); log('📜', (e.fin ? 'proposes to finish: ' : 'proposes a plan: ') + e.x); break;
    case 'vote': {
      const p = S.props.get(e.n); m.act = null; if (!p) break;
      p.votes.set(e.q, { yes: !!e.o, why: e.x }); vgRel(S, e.q, p.by, !!e.o);
      m.votes.push({ n: e.n, yes: !!e.o, why: e.x }); log(e.o ? '✅' : '❌', `votes ${e.o ? 'for' : 'against'} proposal ${e.n}${e.x ? ': ' + e.x : ''}`, e.o ? '' : 'objection'); break;
    }
    case 'issue': { const p = S.props.get(e.n); if (!p) break; p.status = e.x; if (e.o && !p.end) S.count += p.tasks.length; S.log.push({ t: e.t, who: '', icon: '⚖️', text: `Proposal ${e.n} ${STATUS[e.x] || e.x}` }); break; }
    case 'prend': m.act = null; S.tasks.set(e.n, { by: e.q, text: e.x }); log('🔨', 'takes task ' + e.n + ': ' + e.x); break;
    case 'finit': m.act = null; S.tasks.set(e.n, { ...S.tasks.get(e.n), by: e.q, done: true, result: e.x }); log('🎉', 'finishes task ' + e.n + (e.x ? ': ' + e.x : '')); break;
    case 'ferme': S.closed = { ok: !!e.o }; S.log.push({ t: e.t, who: '', icon: '🏁', text: e.o ? 'Finished, everyone agrees' : 'Stopped by you' }); break;
  }
}
const vgOpen = (S) => [...S.props.values()].find((p) => !p.status);
const vgLoop = (S) => 1 + [...S.props.values()].filter((p) => p.status === 'rejetée').length; // every refusal starts it again
const vgDone = (S) => [...S.tasks.values()].filter((t) => t.done).length;
function vgPhase(S) {
  if (S.closed) return 4;
  const p = vgOpen(S);
  if (p) return p.end ? 3 : 1;
  return !S.count ? 0 : vgDone(S) < S.count ? 2 : 3;
}

// ─── opening, the stream, the time ──────────────────────────────────────
function showCouncil(name) {
  if (!vg.office) $('village').hidden = !name;
  if (name === vg.name) return;
  document.querySelector('.vg-main').classList.remove('picked');
  vg.stream?.close(); cancelAnimationFrame(vg.raf); clearTimeout(vg.wait);
  Object.assign(vg, { name, stream: null, etat: null, events: [], ids: new Set(), at: 0, S: vgFresh(), bots: new Map(), bits: [], play: true, live: true, until: 0, pick: '', dirty: true, votes: 0, speaker: '', duel: null, first: true, started: false, stamp: null });
  vgWipe(); vgClear(); $('vg-side').innerHTML = ''; $('vg-side').dataset.html = ''; $('vg-again').hidden = true;
  if (!name) return;
  $('vg-name').textContent = name; $('vg-state').textContent = 'Connecting…'; if ($('vg-text')) $('vg-text').value = '';
  vg.stream = new Stream(`${vg.office ? '' : '../'}office/essaims/${encodeURIComponent(name)}/direct`, vgHear, (ok) => {
    vg.down = !ok; vg.dirty = true;
    if (!ok && !vg.etat) $('vg-state').textContent = 'No answer: ' + (vg.stream?.err?.message || 'the server is unreachable');
  });
  vg.last = 0; vg.raf = requestAnimationFrame(vgFrame);
}
function vgHear(ev, d) {
  vg.dirty = true;
  if (ev === 'etat') { vg.etat = d; vgPeople(); return; }
  if (ev !== 'suite') return;
  const more = d.filter((e) => !vg.ids.has(e.id)); // all comes again after a cut
  for (const e of more) vg.ids.add(e.id);
  vg.events = [...vg.events.slice(0, vg.at), ...[...vg.events.slice(vg.at), ...more].sort((a, b) => a.t - b.t)];
  if (vg.first) { vg.first = false; vgSeek(vg.events.length); vg.play = !vg.etat?.fini; }
}
function vgSeek(i) {
  vg.at = Math.max(0, Math.min(vg.events.length, i)); vg.S = vgFresh();
  for (const e of vg.events.slice(0, vg.at)) vgApply(vg.S, e);
  vg.live = vg.at === vg.events.length; vg.until = 0; vg.speaker = ''; vg.duel = null; vg.stamp = null; vg.bits = []; vg.dirty = true;
  vgClear(); vgWipe();
  for (const b of vg.bots.values()) { b.sign = null; b.mad = b.joy = 0; b.x = b.seat[0]; b.y = b.seat[1]; }
}
function vgClear() { for (const b of vg.bubbles.values()) b.el.remove(); vg.bubbles.clear(); $('vg-cut').hidden = true; $('vg-cut').innerHTML = ''; }
function vgStep(now) {
  if (!vg.play) return;
  while (vg.at < vg.events.length && now >= vg.until) {
    const e = vg.events[vg.at++]; vgApply(vg.S, e); vg.dirty = true;
    const late = vg.live ? Math.max(1, (vg.events.length - vg.at) / 6) : 1; // live: never far behind
    vg.pace = vg.speed * late;
    vg.until = now + vgAct(e) / vg.pace;
  }
  if (vg.at === vg.events.length) { if (vg.S.closed) { if (now >= vg.until) vg.play = false; } vg.live = true; }
}

// ─── the actors ─────────────────────────────────────────────────────────
const vgHue = (i) => { // far apart, so that neighbours differ
  const h = ((i * 7) % 20) * 18 + 8, f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (0.56 - 0.3 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
};
// The room, as wide as its host wants: a table that seats everybody.
function vgRoom(w, h) {
  if (vg.set?.w === w && vg.set.h === h) return;
  vg.set = { w, h, x: w / 2, y: h * 0.6, rx: Math.min(w / 2 - 38, h * 1.15), ry: h * 0.2 }; vg.bg = null;
  for (const b of vg.bots.values()) { b.seat = vgSeat(b.i, vg.bots.size); b.x = b.seat[0]; b.y = b.seat[1]; }
}
function vgSeat(i, n) { // evenly along the edge, not by angle: an oval would crowd its ends
  const { x, y, rx, ry } = vg.set, X = rx + 13, Y = ry + 13, at = (a) => [Math.cos(a) * X, Math.sin(a) * Y], len = [0];
  for (let k = 1; k <= 360; k++) { const p = at((k - 1) * Math.PI / 180), q = at(k * Math.PI / 180); len.push(len[k - 1] + Math.hypot(p[0] - q[0], p[1] - q[1])); }
  const goal = len[360] * ((i / n + 0.75 + (n % 2 ? 0 : 0.5 / n)) % 1); let k = 0; while (len[k + 1] < goal) k++;
  const p = at(k * Math.PI / 180); return [x + p[0], y + p[1] + 5];
}
function vgPeople() {
  const l = vg.etat.membres;
  l.forEach((m, i) => {
    if (vg.bots.has(m.nom)) return;
    const seat = vgSeat(i, l.length); vgWho(vg.S, m.nom);
    vg.bots.set(m.nom, { name: m.nom, i, color: vgHue(i), seat, x: seat[0], y: seat[1], mad: 0, joy: 0, sign: null });
  });
}
// At the end of the story the server knows better who is in a turn.
const vgAwake = (m) => (vg.live && vg.at === vg.events.length ? !!vg.etat?.membres.find((x) => x.nom === m.name)?.eveille : m.awake);

// ─── one event on stage; returns how long it holds the others (ms) ──────
const vgRead = (s, min = 1500) => Math.max(min, Math.min(7000, 900 + String(s || '').length * 26));
function vgAct(e) {
  const b = vg.bots.get(e.q), quick = 1 / vg.pace;
  if (['vote', 'issue', 'prend', 'finit', 'ferme'].includes(e.k)) { vg.speaker = ''; vg.duel = null; }
  switch (e.k) {
    case 'reflechit': if (!e.x) return 120; vgBubble(b, 'think', '🧠 ' + e.x, vgRead(e.x, 2600) * quick * 1.3); return 900;
    case 'outil': return e.ton === 'ecoute' ? 60 : 350;
    case 'pense': if (e.ton === 'agace') b.mad = 3; if (['content', 'fier', 'enthousiaste'].includes(e.ton)) b.joy = 2; vgBubble(b, 'think', (MOODS[e.ton] || '💭') + ' ' + e.x, vgRead(e.x, 2600) * quick * 1.3); return 1300;
    case 'dit': {
      const ms = vgRead(e.x);
      if (!b) { vgBubble(null, 'you', 'You: ' + e.x, ms * quick); return ms * 0.8; }
      const to = vg.bots.get(vgKnown(e.a || e.envers));
      if (e.ton === 'objection') { vgClash(b, to, e.x, ms + 2100, 'OBJECTION!'); return ms + 2100; }
      vgSpeak(b, e.x, e.ton, ms); if (to && e.ton === 'accord') { to.joy = 1.5; vgHearts(to); }
      return ms;
    }
    case 'propose': { const ms = vgRead(e.x, 2600); vgSpeak(b, (e.fin ? '🏁 I propose we finish. ' : '📜 I propose a plan. ') + e.x, 'idee', ms); b.scroll = performance.now() + ms * quick; return ms; }
    case 'vote': {
      b.sign = { yes: !!e.o, until: performance.now() + 3800 * quick };
      vg.bits.push({ kind: 'ballot', x: b.x, y: b.y - 10, x1: vg.set.x, y1: vg.set.y - 4, t: 0, d: 0.7, c: e.o ? '#a3be8c' : '#e06c75' });
      if (e.o || !e.x) return 650;
      const by = vg.S.props.get(e.n)?.by, ms = vgRead(e.x); vgClash(b, vg.bots.get(by), e.x, ms + 2100, 'I VOTE AGAINST!'); return ms + 2100;
    }
    case 'issue': {
      const p = vg.S.props.get(e.n); vg.stamp = { n: e.n, until: performance.now() + 3400 * quick };
      if (e.o) { for (const x of vg.bots.values()) if (p?.votes.get(x.name)?.yes) x.joy = 2.2; vgConfetti(vg.set.x, vg.set.y - 30, 70); }
      return e.x === 'remplacée' ? 1200 : 3000;
    }
    case 'prend': vgBubble(b, 'small', '🔨 I\'m taking task ' + e.n, 2200 * quick); return 700;
    case 'finit': b.joy = 2; vgConfetti(vg.set.x, vg.set.y - 25, 40); vgBubble(b, 'small', '✅ Task ' + e.n + ' done!', 2600 * quick); return 1500;
    case 'ferme': if (e.o) { for (const x of vg.bots.values()) x.joy = 9; for (let i = 0; i < 7; i++) vg.bits.push({ kind: 'rocket', x: rnd(vg.set.w * 0.2, vg.set.w * 0.8), y: vg.set.y, y1: rnd(8, 40), t: -i * 0.55, d: 0.8, c: vgHue(i * 3) }); } return 6000;
  }
  return 0;
}
function vgSpeak(b, text, tone, ms) {
  vg.speaker = b.name; vg.duel = null;
  vgBubble(b, 'say', text, ms / vg.pace, tone);
}
function vgClash(a, b, text, ms, word) {
  vg.speaker = ''; vg.duel = { a: a.name, b: b?.name || '' }; a.mad = 4;
  const cut = $('vg-cut'), hold = 2000 / vg.pace;
  if (hold > 500) { // too fast to be seen otherwise
    cut.innerHTML = '<div class="vg-rays"></div><div class="vg-side-a"></div><div class="vg-side-b"></div><div class="vg-burst"><span></span></div><p></p>';
    cut.querySelector('.vg-burst span').textContent = word;
    cut.querySelector('.vg-side-a').append(vgFace(a, { panic: true, face: 1, tint: '#d9583f', t: 0.1 }));
    if (b) cut.querySelector('.vg-side-b').append(vgFace(b, { face: -1, eyes: 'x' }));
    cut.querySelector('p').textContent = b ? `${a.name} contre ${b.name}` : a.name;
    cut.style.setProperty('--ms', hold + 'ms'); cut.hidden = false;
    clearTimeout(vg.wait); vg.wait = setTimeout(() => { cut.hidden = true; }, hold);
    $('vg-stage').animate?.(vgCalm.matches ? [] : [{ transform: 'none' }, { transform: 'translate(-6px,4px)' }, { transform: 'translate(6px,-4px)' }, { transform: 'translate(-3px,-3px)' }, { transform: 'none' }], { duration: 320 });
  }
  vgBubble(a, 'say', text, ms / vg.pace, 'objection', hold > 500 ? hold : 0);
}
function vgFace(b, o) {
  const c = document.createElement('canvas'); c.width = 40; c.height = 30;
  const g = c.getContext('2d'); g.scale(2, 2); drawClawd(g, 10, 13, { noShadow: true, boss: false, tie: b.color, t: 1, ...o });
  return c;
}
function vgHearts(b) { for (let i = 0; i < 4; i++) vg.bits.push({ kind: 'heart', x: b.x + rnd(-6, 6), y: b.y - 12, t: -i * 0.15, d: 1.2 }); }
function vgConfetti(x, y, n) { if (!vgCalm.matches) for (let i = 0; i < n; i++) vg.bits.push({ kind: 'conf', x, y, vx: rnd(-55, 55), vy: rnd(-75, -20), t: 0, d: rnd(1.2, 2.4), c: vgHue(i) }); }

// ─── bubbles: real text over the drawing ────────────────────────────────
function vgBubble(b, kind, text, ms, tone, wait = 0) {
  const key = kind === 'say' || kind === 'you' ? 'say' : b.name; vg.bubbles.get(key)?.el.remove();
  const el = document.createElement('div'), now = performance.now(); el.className = 'vg-b ' + kind;
  if (tone) el.style.setProperty('--tone', TONES[tone]?.[1] || TONES.info[1]);
  if (kind === 'say') { const h = document.createElement('b'); h.textContent = b.name + (TONES[tone]?.[0] ? ' · ' + TONES[tone][0] : ''); h.style.color = 'var(--tone, #26283a)'; el.append(h); }
  const p = document.createElement('span'), cut = kind === 'think' ? 150 : 260, full = text.length > cut ? text.slice(0, cut).replace(/\s+\S*$/, '') + '…' : text;
  p.textContent = full; el.append(p); $('vg-over').append(el);
  vg.bubbles.set(key, { el, p, full, bot: b, from: now + wait, until: now + ms, typed: kind === 'say' && !vgCalm.matches, say: kind === 'say', w: el.offsetWidth, h: el.offsetHeight });
  el.style.visibility = 'hidden';
}
function vgBubbles(now, W, H, at) {
  for (const [k, b] of vg.bubbles) {
    if (now > b.until && vg.play) { b.el.remove(); vg.bubbles.delete(k); if (b.say) { vg.speaker = ''; vg.duel = null; } continue; }
    if (now < b.from) continue;
    b.el.style.visibility = '';
    if (b.typed) { const n = Math.floor((now - b.from) / 1000 * 95 * vg.pace); if (n < b.full.length) b.p.textContent = b.full.slice(0, n) + '\u00a0'; else { b.p.textContent = b.full; b.typed = false; } }
    const [x, y] = b.bot ? at(b.bot.x, b.bot.y - 15) : [W / 2, b.h + 18 + ($('vg-vote').hidden ? 0 : $('vg-vote').offsetHeight + 8)];
    const left = Math.max(6, Math.min(W - b.w - 6, x - b.w / 2)), top = Math.max(6, Math.min(H - b.h - 6, y - b.h - 8));
    b.el.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`; b.el.style.setProperty('--tip', Math.max(12, Math.min(b.w - 12, x - left)) + 'px');
  }
}

// ─── the back room ──────────────────────────────────────────────────────
function vgOval(g, x, y, rx, ry, c) { g.fillStyle = c; for (let j = -Math.ceil(ry); j < ry; j++) { const w = rx * Math.sqrt(Math.max(0, 1 - ((j + 0.5) / ry) ** 2)); g.fillRect(Math.round(x - w), Math.round(y + j), Math.round(2 * w), 1); } }
function vgBackdrop() {
  const { w, h, x, y, rx, ry } = vg.set, c = document.createElement('canvas'), wall = Math.round(h * 0.3); c.width = w * RES; c.height = h * RES;
  const g = c.getContext('2d'); g.scale(RES, RES);
  rect(g, 0, 0, w, wall, '#3a3552'); for (let i = 0; i < w; i += 16) rect(g, i, 0, 1, wall, '#332e49'); rect(g, 0, wall - 9, w, 9, '#6e4c33'); rect(g, 0, wall - 9, w, 1, '#8d6544'); rect(g, 0, wall - 1, w, 1, '#3c2919');
  for (let j = wall, r = 0; j < h; j += 7, r++) { rect(g, 0, j, w, 7, r % 2 ? '#7a5a42' : '#80604a'); rect(g, 0, j, w, 1, '#684b36'); for (let i = (r * 37) % 60; i < w; i += 60) rect(g, i, j, 1, 7, '#684b36'); }
  vgOval(g, x, y + 5, rx + 30, ry + 25, '#4a2130'); vgOval(g, x, y + 4, rx + 28, ry + 23, '#c9a227'); vgOval(g, x, y + 4, rx + 26, ry + 21, '#7a2c3d'); vgOval(g, x, y + 4, rx + 20, ry + 16, '#8a3547');
  for (const px0 of [10, w - 24]) { rect(g, px0 + 2, wall - 2, 10, 10, '#c46f4a'); rect(g, px0 + 2, wall - 2, 10, 2, '#db8a62'); for (const [a, b] of [[0, -13], [5, -19], [10, -13], [2, -8], [8, -8], [5, -12]]) { rect(g, px0 + a, wall + b, 5, 6, '#3f8a4c'); rect(g, px0 + a + 1, wall + b, 2, 3, '#5fb06c'); } }
  return c;
}
function vgWindow(g, x, y, day, t) {
  rect(g, x - 1, y - 1, 32, 23, '#8d6544'); rect(g, x, y, 30, 21, day.sky[0]); rect(g, x, y + 11, 30, 10, day.sky[1]);
  if (day.phase === 'night') for (let i = 0; i < 7; i++) { const h = hash('v' + i); if ((Math.floor(t * 2) + i) % 7) rect(g, x + h % 29, y + (h >> 8) % 12, 1, 1, '#fff'); }
  rect(g, x + 14, y, 2, 21, '#8d6544'); rect(g, x, y + 10, 30, 1, '#8d6544');
}
// The big screen on the wall: where they are.
function vgScreen(g, t) {
  const S = vg.S, w = 118, x = Math.round(vg.set.x - w / 2), p = vgOpen(S), n = vg.bots.size; rect(g, x - 2, 2, w + 4, 30, '#1b1d29'); rect(g, x, 4, w, 26, '#10202b');
  const line = (s, y, c) => text(g, s, vg.set.x - textW(s) / 2, y, c);
  if (!vg.etat) { line(vg.name ? 'connecting' : 'council room', 9, '#59ffda'); if (!vg.name) line('launch a swarm', 19, '#7f9fb0'); return; }
  const ph = ['they debate', p?.end ? "is it perfect?" : 'voting', 'at work', p ? "is it perfect?" : 'review', S.closed?.ok ? "all agree" : 'stopped'][vgPhase(S)];
  line(trunc(vg.etat.nom, 16) + ' - loop ' + vgLoop(S), 7, '#7f9fb0'); line(ph, 14, '#59ffda');
  const all = p ? [...vg.bots.keys()].map((k) => p.votes.get(k)) : Array.from({ length: S.count }, (_, i) => S.tasks.get(i + 1));
  const cw = Math.min(8, Math.floor((w - 8) / Math.max(1, all.length))); let cx = vg.set.x - all.length * cw / 2;
  for (const v of all) { rect(g, cx, 22, cw - 1, 5, !v ? '#2c4250' : p ? (v.yes ? '#7bc47f' : '#e0525c') : v.done ? '#7bc47f' : Math.floor(t * 2) % 2 ? '#ebcb8b' : '#a68a4d'); cx += cw; }
  if (!all.length && n) for (let i = 0; i < 3; i++) rect(g, vg.set.x - 7 + i * 6, 23 - (Math.floor(t * 3) % 3 === i ? 1 : 0), 2, 2, '#59ffda');
}
function vgTable(g, t) {
  const { x, y, rx, ry } = vg.set; g.globalAlpha = 0.3; vgOval(g, x, y + 11, rx + 2, ry + 2, '#000'); g.globalAlpha = 1;
  vgOval(g, x, y + 6, rx, ry, '#4b2f1c'); vgOval(g, x, y + 3, rx, ry, '#6b4526'); vgOval(g, x, y, rx, ry, '#a8713f'); vgOval(g, x, y, rx - 2, ry - 1.5, '#bb8150'); vgOval(g, x, y, rx - 9, ry - 6, '#b0764a'); vgOval(g, x, y, rx - 10, ry - 7, '#c48c5a');
  g.globalAlpha = 0.16; for (let i = 0; i < 4; i++) rect(g, x - rx * 0.6 + i * 9, y - ry * 0.5 + i * 3, rx * 0.5, 1, '#fff'); g.globalAlpha = 1;
  for (const b of vg.bots.values()) { // at each place: what its owner is doing
    const m = vgWho(vg.S, b.name), px0 = x + (b.seat[0] - x) * 0.83, py = y + (b.seat[1] - 5 - y) * 0.66, k = vgAwake(m) ? m.act?.kind : '';
    if (k === 'ecrit' || k === 'commande') { rect(g, px0 - 4, py - 5, 9, 5, '#2b2e3f'); rect(g, px0 - 3, py - 4, 7, 3, Math.floor(t * 6 + b.i) % 2 ? '#59ffda' : '#8ff5e2'); rect(g, px0 - 5, py, 11, 2, '#9aa0b4'); }
    else if (k === 'web') { vgOval(g, px0, py - 2, 4, 4, '#4f7bd9'); rect(g, px0 - 2 + Math.floor(t * 3) % 4, py - 4, 2, 3, '#5fb06c'); }
    else { rect(g, px0 - 3, py - 1, 6, 3, '#f7f2df'); rect(g, px0 - 2, py, 4, 0.5, '#9aa0b4'); if (k === 'lit' || k === 'cherche') { rect(g, px0 - 5, py - 2, 5, 4, '#fff'); rect(g, px0 + 1, py - 2, 5, 4, '#fff'); } }
  }
  g.save(); g.translate(x, y + 7); g.scale(0.62, 0.62); vgModel(g, vg.S, t); g.restore(); // the model of what they make
}
// What they build together: it grows with the finished tasks.
function vgModel(g, S, t) {
  const x = 0, y = 0, p = S.count ? vgDone(S) / S.count : 0, lv = S.closed?.ok ? 6 : Math.floor(p * 5.99), busy = [...S.tasks.values()].some((k) => !k.done);
  g.globalAlpha = 0.18; vgOval(g, x, y + 1, 38, 6, '#000'); g.globalAlpha = 1;
  rect(g, x - 34, y - 3, 68, 5, S.count ? '#b9b2a6' : '#a98a5c'); rect(g, x - 34, y + 1, 68, 1, '#8b8478');
  if (!S.count) { for (const k of [-30, 28]) rect(g, x + k, y - 9, 2, 8, '#7d5433'); rect(g, x - 9, y - 15, 18, 9, '#f1e6cf'); rect(g, x - 1, y - 6, 2, 5, '#7d5433'); text(g, '?', x - 1, y - 13, '#7d5433'); return; }
  const glass = (X, Y, w, h) => { rect(g, X, Y, w, h, '#8fd3e8'); rect(g, X, Y, w, 1, '#d5f3fb'); for (let k = 0; k < w; k += 6) rect(g, X + k, Y, 1, h, '#f7f3ea'); };
  if (lv >= 1) { rect(g, x - 28, y - 17, 44, 14, '#f7f3ea'); rect(g, x - 28, y - 17, 6, 14, '#d9cfbb'); glass(x - 19, y - 14, 25, 10); rect(g, x + 9, y - 12, 5, 9, '#7d5433'); }
  if (lv >= 2) { rect(g, x - 31, y - 20, 50, 3, '#ffffff'); rect(g, x - 31, y - 18, 50, 1, '#c9bfab'); }
  if (lv >= 3) { rect(g, x - 16, y - 32, 32, 12, '#efe7d6'); glass(x - 12, y - 30, 22, 8); }
  if (lv >= 4) { rect(g, x - 20, y - 35, 40, 3, '#ffffff'); rect(g, x - 20, y - 33, 40, 1, '#c9bfab'); rect(g, x + 11, y - 40, 7, 5, '#dfe4ea'); const f = Math.floor(t * 8) % 2; rect(g, x + 13 + f, y - 38, 2, 2, '#7b8794'); }
  if (lv >= 5) { rect(g, x + 18, y - 3, 18, 5, '#4cc3dc'); rect(g, x + 20 + Math.floor(t * 3) % 10, y - 1, 5, 1, '#c5f4fb'); rect(g, x - 26, y - 23, 7, 3, '#57ad63'); rect(g, x - 20, y - 38, 8, 3, '#2a3f73'); }
  if (lv >= 6) { rect(g, x - 1, y - 50, 1, 15, '#8d6238'); const w = Math.floor(t * 4) % 2; rect(g, x, y - 50 + w, 9, 5, BODY); rect(g, x + 2, y - 49 + w, 1, 2, EYE); rect(g, x + 6, y - 49 + w, 1, 2, EYE); }
  if (busy && lv < 6) { const h = 14 + lv * 7; for (const k of [-33, -12, 10, 31]) rect(g, x + k, y - h, 1, h, '#c98f3d'); for (let k = 8; k <= h; k += 9) rect(g, x - 33, y - k, 65, 1, '#dba552'); }
}
function vgBot(g, b, t, now) {
  const S = vg.S, m = vgWho(S, b.name), awake = vgAwake(m), foe = vg.duel && (vg.duel.a === b.name || vg.duel.b === b.name), x = Math.round(b.x), says = [...vg.bubbles.values()];
  const talk = says.some((k) => k.typed && k.bot === b && now > k.from), won = S.closed?.ok && vg.play, mad = b.mad > 0;
  const star = vg.duel ? { x: vg.bots.get(vg.duel.a === b.name ? vg.duel.b : vg.duel.a)?.x } : vg.bots.get(vg.speaker), stand = vg.speaker === b.name || foe;
  const pose = b.joy > 0 || won ? 'hop' : foe && vg.duel.b === b.name ? 'shake' : talk ? 'wave' : awake && ['ecrit', 'commande'].includes(m.act?.kind) ? 'type' : stand ? 'stand' : 'sit';
  const up = stand ? 4 : 0, front = b.seat[1] > vg.set.y;
  rect(g, x - 7, b.y - 13, 15, 13, '#2b2136'); rect(g, x - 6, b.y - 12, 13, 11, shade(b.color, -0.35)); // the chair
  if (stand) { g.globalAlpha = 0.25; vgOval(g, x, b.y, 14, 5, '#fff3c4'); g.globalAlpha = 1; }
  const bb = drawClawd(g, b.x, b.y - up, { pose, t: t + b.i, seed: b.i * 0.7, face: star?.x != null ? Math.sign(star.x - b.x) : Math.sign(Math.round((vg.set.x - b.x) / 40)), boss: false, tie: b.color, tint: mad ? '#cf4f38' : undefined, panic: mad, eyes: says.some((k) => !k.bot) ? 'up' : front && !stand && !awake ? 'closed' : undefined });
  if (stand) { rect(g, x - 5, b.y - 5, 11, 5, shade(b.color, -0.5)); }
  const top = bb.y;
  if (b.sign && now < b.sign.until) { // a placard
    rect(g, x + 7, top - 3, 1, 7, '#8d6238'); rect(g, x + 1, top - 13, 13, 11, '#1b1d29'); rect(g, x + 2, top - 12, 11, 9, b.sign.yes ? '#4f9e5b' : '#cf4b52');
    for (const [i, j] of b.sign.yes ? [[2, 4], [3, 5], [4, 6], [5, 5], [6, 4], [7, 3], [8, 2]] : [[3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [7, 2], [6, 3], [4, 5], [3, 6]]) rect(g, x + 2 + i, top - 12 + j, 1, 1, '#fff');
  } else if (mad) for (let k = 0; k < 4; k++) { const s = (t * 14 + k * 3) % 11; g.globalAlpha = 1 - s / 11; rect(g, x + (k % 2 ? 6 + s * 0.4 : -7 - s * 0.4), top - s * 0.7, 2, 2, '#fff'); g.globalAlpha = 1; }
  else if (awake && !stand && !m.act && !S.closed) for (let i = 0; i < 3; i++) rect(g, x - 5 + i * 4, top - 4 - (Math.floor(t * 3) % 3 === i ? 1 : 0), 2, 2, '#c79bd8');
  const l = vg.pick === b.name || vg.hover === b.name || stand; g.globalAlpha = l ? 1 : 0.85; nameTag(g, b.x, Math.round(b.y) + (front ? 2 : -22 - up), b.name, b.color); g.globalAlpha = 1;
  if (vg.pick === b.name) { rect(g, x - 9, b.y - 14, 1, 15, '#fff'); rect(g, x + 9, b.y - 14, 1, 15, '#fff'); }
}
function vgBolt(g, t) { // between two who disagree
  const a = vg.bots.get(vg.duel?.a), b = vg.bots.get(vg.duel?.b); if (!a || !b || vgCalm.matches) return;
  let px0 = a.x, py = a.y - 9; for (let i = 1; i <= 12; i++) { const u = i / 12, j = i < 12 ? ((hash(Math.floor(t * 14) + 'z' + i) % 11) - 5) : 0, qx = a.x + (b.x - a.x) * u, qy = a.y - 9 + (b.y - a.y) * u + j, n = Math.ceil(Math.max(Math.abs(qx - px0), Math.abs(qy - py))); for (let k = 0; k < n; k++) rect(g, px0 + (qx - px0) * k / n, py + (qy - py) * k / n, 2, 1, k % 3 ? '#ffd24a' : '#fff'); px0 = qx; py = qy; }
}
function vgBits(g, dt) {
  const add = [];
  vg.bits = vg.bits.filter((p) => {
    p.t += dt * Math.min(3, vg.pace || 1); if (p.t < 0) return true; const u = p.t / p.d; if (u >= 1) { if (p.kind === 'rocket') for (let i = 0; i < 34; i++) { const a = i / 34 * 6.283, v = rnd(16, 34); add.push({ kind: 'conf', x: p.x, y: p.y1, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 12, t: 0, d: rnd(0.8, 1.5), c: p.c }); } return false; }
    g.globalAlpha = 1;
    if (p.kind === 'ballot') { const x = p.x + (p.x1 - p.x) * u, y = p.y + (p.y1 - p.y) * u - Math.sin(u * 3.14) * 26; rect(g, x - 2, y - 2, 5, 4, '#f4f1ea'); rect(g, x - 1, y - 1, 3, 2, p.c); }
    if (p.kind === 'heart') { g.globalAlpha = 1 - u; const x = p.x + Math.sin(u * 7) * 2, y = p.y - u * 14; for (const [i, j] of [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1], [1, 2]]) rect(g, x + i, y + j, 1, 1, '#e8506a'); }
    if (p.kind === 'conf') { g.globalAlpha = 1 - u * u; rect(g, p.x + p.vx * p.t, p.y + p.vy * p.t + 38 * p.t * p.t, 2, 1 + Math.floor(p.t * 6) % 2, p.c); }
    if (p.kind === 'rocket') { const y = p.y + (p.y1 - p.y) * u; rect(g, p.x, y, 1, 4, '#fff3c4'); rect(g, p.x, y + 4, 1, 3, '#e8743b'); }
    return true;
  });
  g.globalAlpha = 1; vg.bits.push(...add);
}

function vgFrame(now) {
  vg.raf = requestAnimationFrame(vgFrame);
  if (document.hidden || now - (vg.last || 0) < 30) return;
  const dt = Math.min(0.1, (now - (vg.last || now)) / 1000), t = now / 1000; vg.last = now;
  if (vg.etat) vgStep(now);
  for (const b of vg.bots.values()) { b.mad = Math.max(0, b.mad - dt); b.joy = Math.max(0, b.joy - dt); }
  const stage = $('vg-stage'), W = stage.clientWidth, H = stage.clientHeight, cv = $('vg-canvas');
  if (W && H && vg.set) {
    const s = Math.min(W / vg.set.w, H / vg.set.h), k = RES * Math.max(1, Math.ceil(s * (window.devicePixelRatio || 1) / RES)); // whole pixels
    if (cv.width !== vg.set.w * k || cv.height !== vg.set.h * k) { cv.width = vg.set.w * k; cv.height = vg.set.h * k; }
    cv.style.width = vg.set.w * s + 'px'; cv.style.height = vg.set.h * s + 'px'; const ox = (W - vg.set.w * s) / 2, oy = (H - vg.set.h * s) / 2; cv.style.left = ox + 'px'; cv.style.top = oy + 'px';
    const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.imageSmoothingEnabled = false;
    const day = daylight(new Date(vg.etat && vg.S.t || Date.now())); vg.bg ||= vgBackdrop(); g.drawImage(vg.bg, 0, 0, vg.set.w, vg.set.h);
    for (let x = 34; x + 30 < vg.set.x - 66; x += 42) { vgWindow(g, x, 6, day, t); vgWindow(g, vg.set.w - x - 30, 6, day, t); }
    vgScreen(g, t);
    const l = [...vg.bots.values()].sort((a, b) => a.y - b.y), back = l.filter((b) => b.seat[1] <= vg.set.y + 5);
    for (const b of back) vgBot(g, b, t, now); vgTable(g, t); for (const b of l) if (!back.includes(b)) vgBot(g, b, t, now);
    vgBolt(g, t); vgBits(g, dt);
    vg.view = { ox: 0, oy: 0, k: s }; vgBubbles(now, W, H, (x, y) => [ox + x * s, oy + y * s]);
  }
  if (vg.stamp && now > vg.stamp.until) { vg.stamp = null; vg.dirty = true; }
  if (vg.etat && vg.dirty && now - (vg.drawn || 0) > 200) { vg.dirty = false; vg.drawn = now; vgPanels(); }
}

// ─── the panels ─────────────────────────────────────────────────────────
const vgHour = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const vgDot = (name) => `<i class="vg-dot" style="background:${vg.bots.get(name)?.color || '#d77757'}"></i>`;
const vgName = (name) => `<button type="button" class="vg-who" data-who="${esc(name)}">${vgDot(name)}${esc(name)}</button>`;
function vgPanels() {
  const e = vg.etat, S = vg.S, head = vg.at < vg.events.length && !vg.live;
  const st = vg.down ? 'Connection lost, retrying…' : e.fini ? 'Finished' : e.pause ? 'Paused' : e.perdu ? 'Engine stopped' : `${e.membres.filter((m) => m.eveille).length} awake of ${e.membres.length}`;
  $('vg-state').textContent = `${st} · ${e.tours}/${e.max} turns · ≈ ${e.cout.toFixed(2)} $ at API prices · ${e.modele}${e.attente && !e.fini ? ' · ' + e.attente : ''}`;
  $('vg-pause').hidden = $('vg-stop').hidden = e.fini; $('vg-pause').textContent = e.pause || e.perdu ? 'Resume' : 'Pause'; if ($('vg-form')) $('vg-form').hidden = e.fini;
  $('vg-play').textContent = vg.play && !(S.closed && vg.at === vg.events.length) ? '⏸' : '▶'; $('vg-play').setAttribute('aria-label', vg.play ? 'Pause playback' : 'Play');
  $('vg-seek').max = vg.events.length; $('vg-seek').value = vg.at; $('vg-clock').textContent = S.t ? vgHour(S.t) : '';
  $('vg-live').classList.toggle('on', !e.fini && !head && vg.play); $('vg-live').textContent = e.fini ? '⏭ End' : '● Live';
  $('vg-again').hidden = !(e.fini && vg.at === vg.events.length && !vg.play && vg.events.length);
  vgBallot(); vgDraw(); const html = vg.pick && S.who.has(vg.pick) ? vgSkull(S, S.who.get(vg.pick)) : vgWorld(S), side = $('vg-side');
  if (side.dataset.html !== html) { const y = side.dataset.of === vg.pick ? side.scrollTop : 0; side.innerHTML = html; side.dataset.html = html; side.dataset.of = vg.pick; side.scrollTop = y; }
}
function vgBallot() {
  const S = vg.S, p = (vg.stamp && S.props.get(vg.stamp.n)) || vgOpen(S), box = $('vg-vote'); box.hidden = !p; if (!p) { box.innerHTML = box.dataset.html = ''; return; }
  const all = [...vg.bots.keys()], v = [...p.votes.values()], yes = v.filter((x) => x.yes).length, no = v.length - yes, n = all.length, seen = new Map();
  const html = `<b>${vgLoop(S) > 1 ? 'Loop ' + vgLoop(S) + ' · ' : ''}${p.end ? '🏁 Is it perfect?' : '🗳️ Plan by ' + esc(p.by)}</b> <span>${yes} for · ${no} against · needs all ${n}</span>
    <div class="vg-bar"><i style="width:${yes / n * 100}%"></i><u style="width:${no / n * 100}%"></u></div>
    <div class="vg-chips">${all.map((k) => { const x = p.votes.get(k); const was = vg.chips?.get(k), c = x ? (x.yes ? 'yes' : 'no') : ''; seen.set(k, p.n + c); return `<span class="${c}${c && was !== p.n + c ? ' new' : ''}">${x ? (x.yes ? '✓ ' : '✗ ') : ''}${esc(k)}</span>`; }).join('')}</div>${p.status ? `<em class="${p.status === 'adoptée' ? 'yes' : 'no'}">${STATUS[p.status] || esc(p.status)}</em>` : ''}`;
  const same = html.replaceAll(' new"', '"');
  if (box.dataset.html !== same) { box.innerHTML = html; box.dataset.html = same; vg.chips = seen; }
}
const vgRels = (S, name) => [...S.rel].filter(([k]) => k.split('|').includes(name)).map(([k, r]) => ({ to: k.split('|').find((x) => x !== name), ...r })).sort((a, b) => (b.plus - b.minus) - (a.plus - a.minus));
function vgGraph(S) {
  const l = [...vg.bots.values()], at = (i) => { const a = i / l.length * 6.283 - 1.571; return [150 + Math.cos(a) * 118, 100 + Math.sin(a) * 78]; };
  return `<svg viewBox="0 0 300 200" role="img" aria-label="Who agrees with whom">${[...S.rel].map(([k, r]) => { const [a, b] = k.split('|').map((x) => at(vg.bots.get(x)?.i || 0)), d = r.plus - r.minus; return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${d > 0 ? '#a3be8c' : d < 0 ? '#e06c75' : '#ebcb8b'}" stroke-width="${Math.min(6, 1 + Math.abs(d))}" stroke-opacity=".7"/>`; }).join('')}
    ${l.map((b) => { const [x, y] = at(b.i); return `<g data-who="${esc(b.name)}"><circle cx="${x}" cy="${y}" r="11" fill="${b.color}"/><text x="${150 + (x - 150) * 1.17}" y="${100 + (y - 100) * 1.24 + 3.5}">${esc(b.name)}</text></g>`; }).join('')}</svg>`;
}
function vgWorld(S) {
  const ph = vgPhase(S), texts = new Map((vg.etat.taches || []).map((x) => [x.n, x.texte])), tasks = Array.from({ length: S.count }, (_, i) => [i + 1, S.tasks.get(i + 1)]);
  const end = S.closed?.ok && [...S.props.values()].find((p) => p.end && p.status === 'adoptée');
  return `<p class="vg-goal">${esc(vg.etat.but)}</p><ol class="vg-steps">${['Debate', 'Vote', 'Work', 'Review', 'Done'].map((x, i) => `<li class="${i < ph ? 'past' : i === ph ? 'now' : ''}">${x}</li>`).join('')}</ol>
    <p class="t-dim">${S.closed ? '' : `Loop ${vgLoop(S)} : we start again until everyone agrees.`}</p>
    ${end ? `<p class="t-end">${esc(end.text)}</p>` : ''}${vg.etat.dossier ? `<p class="t-dim">Folder: <code>${esc(vg.etat.dossier)}</code></p>` : ''}
    ${tasks.length ? `<h3>Tasks ${vgDone(S)}/${S.count}</h3><ul class="vg-tasks">${tasks.map(([n, k]) => `<li class="${k?.done ? 'done' : k ? 'now' : ''}" title="${esc(texts.get(n) || '')}"><span>${k?.done ? '✓' : k ? '🔨' : '·'}</span><p>${esc(k?.text || texts.get(n) || '')}</p>${k ? vgName(k.by) : ''}</li>`).join('')}</ul>` : ''}
    <h3>Agreements and tensions</h3>${S.rel.size ? vgGraph(S) + '<p class="t-dim">Green: mostly agree. Red: mostly in conflict. Based on their votes and messages.</p>' : '<p class="t-dim">Nothing yet.</p>'}
    <h3>Right now</h3><div class="vg-now">${[...S.who.values()].map((m) => `<div>${vgName(m.name)}<span>${esc(vgDoing(m))}</span></div>`).join('')}</div>
    <h3>The feed</h3>${S.log.slice(-70).reverse().map((l) => `<div class="vg-l ${l.tone || ''}"><time>${vgHour(l.t).slice(0, 5)}</time> ${l.icon} ${l.who ? vgName(l.who) : l.icon === '📣' ? '<b>You</b>' : ''} ${esc(l.text)}</div>`).join('') || '<p class="t-dim">Nobody has spoken yet.</p>'}`;
}
function vgDoing(m) {
  if (vg.S.closed) return 'finished';
  if (!vgAwake(m)) return 'waiting for its turn';
  if (vg.speaker === m.name) return 'speaking to everyone';
  return m.act ? m.act.text : 'thinking';
}
// Inside the head of one of them.
function vgSkull(S, m) {
  const b = vg.bots.get(m.name), p = vg.etat.membres.find((x) => x.nom === m.name), rel = vgRels(S, m.name), key = `${vg.etat.machine}/${p?.sid}`, said = S.log.filter((l) => l.who === m.name && ['💬', '⚡', '📜'].includes(l.icon)), mine = [...S.tasks].filter(([, k]) => k.by === m.name);
  return `<button type="button" class="vg-all" data-who="">‹ Whole swarm</button>
    <div class="vg-id" style="--c:${b?.color}"><b>${esc(m.name)}</b><span>${MOODS[m.mood] ? MOODS[m.mood] + ' ' + esc(m.mood) : ''}</span><p>Watches over ${esc(p?.angle || '')}</p></div>
    <p><b>Now:</b> ${esc(vgDoing(m))}</p>
    <h3>Inside its head</h3>${m.thoughts.slice().reverse().map((x) => `<div class="vg-th"><time>${vgHour(x.t).slice(0, 5)}</time> ${x.deep ? '🧠' : MOODS[x.mood] || '💭'} ${esc(x.text)}</div>`).join('') || '<p class="t-dim">Has not shared any thoughts yet.</p>'}
    ${m.notes.length ? `<h3>Work notes</h3>${m.notes.slice().reverse().map((x) => `<div class="vg-l"><time>${vgHour(x.t).slice(0, 5)}</time> ${esc(x.text)}</div>`).join('')}` : ''}
    <h3>Relations</h3>${rel.map((r) => `<div class="vg-rel">${vgName(r.to)}<span class="vg-bar"><i style="width:${r.plus / (r.plus + r.minus) * 100}%"></i><u style="width:${r.minus / (r.plus + r.minus) * 100}%"></u></span><span class="t-dim">${r.plus} 👍 ${r.minus} ⚡</span></div>`).join('') || '<p class="t-dim">No ally or opponent yet.</p>'}
    ${mine.length ? `<h3>Tasks</h3>${mine.map(([n, k]) => `<p>${k.done ? '✓' : '🔨'} ${n}. ${esc(k.text)}</p>`).join('')}` : ''}
    <h3>Votes</h3>${m.votes.map((v) => `<p>${v.yes ? '✅' : '❌'} Proposal ${v.n}${v.why ? ': ' + esc(v.why) : ''}</p>`).reverse().join('') || '<p class="t-dim">None.</p>'}
    <h3>Latest actions</h3>${m.acts.slice(-14).reverse().map((a) => `<div class="vg-l"><time>${vgHour(a.t).slice(0, 5)}</time> ${esc(a.text)}</div>`).join('') || '<p class="t-dim">Nothing yet.</p>'}
    <h3>What it said</h3>${said.slice().reverse().map((l) => `<div class="vg-l ${l.tone || ''}"><time>${vgHour(l.t).slice(0, 5)}</time> ${esc(l.text)}</div>`).join('') || '<p class="t-dim">Nothing yet.</p>'}
    ${typeof agents !== 'undefined' && agents.has(key) ? `<p><a href="#${esc(key)}">Open the full session</a></p>` : ''}`;
}

// ─── the map: one line per agent, time to the right, arrows for who answers whom ───
const MAP_W = 230, MAP_H = 132, MAP_X = 120;
const MAP_KINDS = { reflechit: ['🧠', 'Reasoning'], pense: ['💭', 'Thoughts'], dit: ['💬', 'Speech'], vote: ['🗳️', 'Votes'], prend: ['🔨', 'Tasks'], note: ['📝', 'Notes'], outil: ['⚙️', 'Actions'] };
const vgHide = new Set(['outil']);
function vgWipe() { const m = $('vg-map'); if (!m) return; vg.map = null; m.querySelector('.vg-cards').innerHTML = ''; m.querySelector('svg').innerHTML = ''; m.querySelector('.vg-lanes').innerHTML = ''; }
function vgDraw() {
  const box = $('vg-map'); if (!box || box.hidden || !vg.bots.size) return;
  const names = ['', ...vg.bots.keys()], cards = box.querySelector('.vg-cards'), svg = box.querySelector('svg'), lanes = box.querySelector('.vg-lanes');
  if (vg.map && vg.map.at > vg.at) vgWipe();
  if (!vg.map) {
    vg.map = { at: 0, col: 0, last: new Map(), said: new Map(), props: new Map(), tasks: new Map(), loop: 1 };
    lanes.innerHTML = names.map((n) => (n ? `<button type="button" data-who="${esc(n)}" style="--c:${vg.bots.get(n).color}"></button>` : '<div><b>The table</b><small>proposals, decisions and you</small></div>')).join('');
    for (const b of lanes.querySelectorAll('button')) { b.append(vgFace(vg.bots.get(b.dataset.who), {})); const l = document.createElement('b'), s = document.createElement('small'); l.textContent = b.dataset.who; b.append(l, s); }
  }
  const M = vg.map, near = box.scrollWidth - box.scrollLeft - box.clientWidth < 260, html = [], lines = [];
  // The next free place on this line, never before what it answers nor what came before.
  const put = (e, lane, cls, icon, title, body, from, color) => {
    const col = Math.max(M.col, (M.last.get(lane) ?? -1) + 1, from ? from.col + 1 : 0); M.col = Math.max(M.col, col); M.last.set(lane, col);
    const at = { col, lane, x: MAP_X + col * MAP_W, y: lane * MAP_H };
    html.push(`<button type="button" class="vg-card ${cls}" data-id="${esc(e.id)}" data-who="${esc(e.q || '')}" style="left:${at.x}px;top:${at.y + 10}px;--c:${vg.bots.get(e.q)?.color || '#d77757'}"><b>${icon} ${esc(title)}</b><span>${body}</span></button>`);
    if (from) { const x0 = from.x + 206, y0 = from.y + 66, x1 = at.x - 2, y1 = at.y + 66, k = Math.max(26, (x1 - x0) / 2); lines.push(`<path d="M${x0} ${y0}C${x0 + k} ${y0} ${x1 - k} ${y1} ${x1} ${y1}" stroke="${color || '#6c7488'}"/>`); }
    return at;
  };
  for (const e of vg.events.slice(M.at, vg.at)) {
    const lane = Math.max(0, names.indexOf(e.q || '')), show = !vgHide.has(e.k), x = esc(e.x || '');
    if (e.k === 'reflechit') { if (show && x) put(e, lane, 'think deep', '🧠', 'Reasoning', x); }
    else if (e.k === 'pense') { if (show) put(e, lane, 'think', MOODS[e.ton] || '💭', MOOD_NAMES[e.ton] || 'Thought', x); }
    else if (e.k === 'note') { if (show) put(e, lane, 'note', '📝', 'Work note', x); }
    else if (e.k === 'dit') {
      const to = vgKnown(e.a || e.envers); if (!show && lane) continue;
      const n = put(e, lane, 'say ' + (e.ton || ''), lane ? '💬' : '📣', (lane ? TONES[e.ton]?.[0] || 'Says' : 'You') + (to ? ' → ' + to : ''), x, to ? M.said.get(to) : null, TONES[e.ton]?.[1]); M.said.set(e.q || '', n);
    } else if (e.k === 'propose') {
      const n = put(e, 0, 'prop', e.fin ? '🏁' : '📜', `${e.fin ? 'End' : 'Plan'} ${e.n}, by ${e.q}`, x + (e.taches || []).map((k, i) => `<i>${i + 1}. ${esc(k.texte)}</i>`).join(''), M.said.get(e.q), '#ebcb8b'); M.props.set(e.n, n);
    } else if (e.k === 'vote') { if (show) put(e, lane, e.o ? 'yes' : 'no', e.o ? '✅' : '❌', `${e.o ? 'For' : 'Against'} proposal ${e.n}`, x, M.props.get(e.n), e.o ? '#a3be8c' : '#e06c75'); } else if (e.k === 'issue') {
      const again = e.x === 'rejetée'; if (again) M.loop++;
      M.props.set(e.n, put(e, 0, e.o ? 'yes' : 'no', '⚖️', `Proposal ${e.n} ${STATUS[e.x] || e.x}`, e.o ? (e.fin ? 'Everyone agrees: it is finished.' : 'Everyone agrees: to work.') : again ? `Not everyone agrees: loop ${M.loop}, we start again.` : '', M.props.get(e.n), e.o ? '#a3be8c' : '#e06c75'));
      if (e.o) M.go = M.props.get(e.n);
    } else if (e.k === 'prend') { const n = show && put(e, lane, 'task', '🔨', 'Takes task ' + e.n, x, M.go, '#f0a35e'); M.tasks.set(e.n, n || null); } else if (e.k === 'finit') { if (!vgHide.has('prend')) put(e, lane, 'task yes', '🎉', 'Finishes task ' + e.n, x, M.tasks.get(e.n), '#a3be8c'); } else if (e.k === 'outil' && show && e.ton !== 'ecoute') put(e, lane, 'tool', '⚙️', 'Action', x);
  }
  M.at = vg.at;
  const w = MAP_X + (M.col + 1) * MAP_W + 40, h = names.length * MAP_H; for (const el of [cards, svg]) { el.style.width = w + 'px'; el.style.height = h + 'px'; }
  if (html.length) { cards.insertAdjacentHTML('beforeend', html.join('')); svg.insertAdjacentHTML('beforeend', lines.join('')); if (near || M.fresh !== false) box.scrollLeft = 1e7; M.fresh = false; }
  for (const b of lanes.querySelectorAll('button')) { const m = vgWho(vg.S, b.dataset.who), s = b.querySelector('small'), d = vgDoing(m); b.classList.toggle('on', vgAwake(m) && !vg.S.closed); b.classList.toggle('pick', vg.pick === m.name); if (s.textContent !== d) s.textContent = d; }
}

// ─── what the user does ─────────────────────────────────────────────────
function vgChoose(name) { vg.pick = name; if (vg.office) document.querySelector('.vg-main').classList.toggle('picked', !!name); vg.dirty = true; vg.drawn = 0; }
function vgUnder(e) {
  if (!vg.view) return ''; const r = $('vg-canvas').getBoundingClientRect(), x = (e.clientX - r.left) / vg.view.k + vg.view.ox, y = (e.clientY - r.top) / vg.view.k + vg.view.oy;
  let best = '', d = 13; for (const b of vg.bots.values()) for (const [bx, by] of [[b.x, b.y - 5]]) { const k = Math.hypot(bx - x, by - y); if (k < d) { d = k; best = b.name; } } return best;
}
function vgAgain() { vgSeek(0); vg.live = false; vg.play = true; vg.bits = []; }
async function vgDo(what) {
  try { const r = await api(`${vg.office ? '' : '../'}office/essaims/${encodeURIComponent(vg.name)}/${what}`, 'POST'); if (!r.ok) flash((await r.text()).trim(), 9e3); } catch (_) { flash('The server is not answering.', 9e3); }
}
// ─── what is on the page ────────────────────────────────────────────────
function vgMount(host, office) {
  vg.office = office;
  const mic = '<button type="button" class="mic" data-for="vg-text" hidden aria-pressed="false" aria-label="Speak" title="Speak (click to start and stop, or hold)"></button>';
  const head = office ? `<div class="vg-top"><b>🪑 Council room</b> <span id="vg-name"></span> <span id="vg-state"></span><a id="vg-full" class="chip" href="dialogue/#equipe">Launch a swarm</a><button id="vg-pause" type="button" class="chip" hidden></button><button id="vg-stop" type="button" class="chip" hidden>Stop</button></div>`
    : `<header class="head"><button id="vg-back" class="back" aria-label="Back to the team">‹</button><div class="who"><b id="vg-name"></b><span id="vg-state"></span></div>
      <div class="vg-tabs" role="tablist"><button type="button" role="tab" data-view="map" aria-selected="true">Map</button><button type="button" role="tab" data-view="table" aria-selected="false">Table</button></div><button id="vg-pause" type="button" hidden></button><button id="vg-stop" type="button" class="stop" hidden>Stop</button></header>`;
  host.innerHTML = `${head}<div class="vg-main${office ? ' office' : ''}">
    <div id="vg-stage" class="vg-stage"><canvas id="vg-canvas" aria-label="The agents around the table"></canvas><div id="vg-over" class="vg-over" aria-live="polite"></div><div id="vg-vote" class="vg-vote" hidden></div><div id="vg-cut" class="vg-cut" aria-hidden="true" hidden></div><button id="vg-again" type="button" class="vg-again" hidden>▶ Replay from the start</button></div>
    ${office ? '' : `<div id="vg-map" class="vg-map" tabindex="0" aria-label="Map of their thoughts"><div class="vg-lanes"></div><svg aria-hidden="true"></svg><div class="vg-cards"></div></div>
    <div id="vg-kinds" class="vg-kinds">${Object.entries(MAP_KINDS).map(([k, [i, l]]) => `<button type="button" data-kind="${k}" aria-pressed="${!vgHide.has(k)}">${i} ${l}</button>`).join('')}</div>`}
    <aside id="vg-side" class="vg-side" tabindex="0" aria-label="What is happening"></aside>
    <div class="vg-time"><button id="vg-play" type="button" aria-label="Play"></button><input id="vg-seek" type="range" min="0" value="0" aria-label="Point in the swarm's timeline"><span id="vg-clock"></span><button id="vg-speed" type="button" title="Speed">×1</button><button id="vg-live" type="button">● Live</button></div>
    ${office ? '' : `<div class="vg-say"><form id="vg-form" class="composer"><textarea id="vg-text" rows="1" aria-label="Message to the swarm" placeholder="Talk to the whole swarm" data-voice="the whole swarm"></textarea>${mic}<button type="submit">Send</button></form></div>`}</div>`;
  $('vg-canvas').addEventListener('click', (e) => { const who = vgUnder(e); if (office && !who) location.href = $('vg-full').href; else vgChoose(who); }); // the table itself opens the map
  if (office) $('vg-canvas').title = 'Click an agent for its card, or the table for all their thoughts';
  $('vg-canvas').addEventListener('pointermove', (e) => { vg.hover = vgUnder(e); $('vg-canvas').style.cursor = vg.hover || office ? 'pointer' : ''; });
  $('vg-side').addEventListener('click', (e) => { const b = e.target.closest('[data-who]'); if (b) vgChoose(b.dataset.who); });
  $('vg-back')?.addEventListener('click', () => { location.hash = 'equipe'; });
  $('vg-again').addEventListener('click', vgAgain);
  $('vg-play').addEventListener('click', () => { if (vg.at === vg.events.length && vg.S.closed) vgAgain(); else { vg.play = !vg.play; vg.until = 0; if (!vg.play) vg.live = false; } vg.dirty = true; });
  $('vg-seek').addEventListener('input', () => { vg.play = false; vgSeek(+$('vg-seek').value); vg.live = false; });
  $('vg-seek').addEventListener('change', () => { vg.play = vg.at < vg.events.length || !vg.etat?.fini; if (vg.at === vg.events.length) vg.live = true; vg.dirty = true; });
  $('vg-live').addEventListener('click', () => { vgSeek(vg.events.length); vg.play = !vg.etat?.fini; });
  $('vg-speed').addEventListener('click', () => { vg.speed = { 1: 2, 2: 4, 4: 8, 8: 1 }[vg.speed]; $('vg-speed').textContent = '×' + vg.speed; });
  $('vg-pause').addEventListener('click', () => vgDo(vg.etat?.pause || vg.etat?.perdu ? 'reprendre' : 'pause'));
  $('vg-stop').addEventListener('click', () => { if (confirm(`Stop the swarm “ ${vg.name} ” for good? The files already made stay.`)) vgDo('arreter'); });
  if ($('vg-form')) {
    $('vg-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) { e.preventDefault(); $('vg-form').requestSubmit(); } });
    $('vg-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const text = $('vg-text').value.trim(), btn = e.target.querySelector('[type=submit]'); if (!text || btn.disabled) return;
    btn.disabled = true;
    try { const r = await api('../office/message', 'POST', { a: 'essaim:' + vg.name, texte: text }); if (r.ok) $('vg-text').value = ''; else flash('Not sent: ' + (await r.text()).trim(), 9e3); } catch (_) { flash('Not sent: the server is not answering.', 9e3); } finally { btn.disabled = false; }
  });
  }
  if (office) return;
  vgRoom(360, 170);
  const map = $('vg-map'), show = (v) => { map.hidden = $('vg-kinds').hidden = v !== 'map'; host.classList.toggle('table', v === 'table'); for (const b of host.querySelectorAll('[data-view]')) b.setAttribute('aria-selected', b.dataset.view === v); vg.dirty = true; };
  host.querySelector('.vg-tabs').addEventListener('click', (e) => { const v = e.target.dataset.view; if (v) show(v); }); show('map');
  $('vg-kinds').addEventListener('click', (e) => { const b = e.target.closest('[data-kind]'); if (!b) return; const k = b.dataset.kind; if (!vgHide.delete(k)) vgHide.add(k); b.setAttribute('aria-pressed', !vgHide.has(k)); const u = map.scrollLeft / map.scrollWidth, y = map.scrollTop; vgWipe(); vgDraw(); map.scrollLeft = u * map.scrollWidth; map.scrollTop = y; });
  map.addEventListener('click', (e) => { const c = e.target.closest('[data-who]'); if (!c) return; if (c.dataset.id) { const open = c.classList.toggle('open'); if (open) return; } vgChoose(c.dataset.who); });
}
if (document.getElementById('village')) vgMount(document.getElementById('village'), false); // the dialogue page; the office mounts its own
