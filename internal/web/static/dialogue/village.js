'use strict';
// The village: a launched swarm, live or played again from its start. The
// server sends what happened (internal/office/live.go); each event is applied
// to a state (vgApply), then acted on stage (vgAct), one after the other.
const VW = 400, VH = 225; // what the camera always shows, in pixels of the drawing
const BGW = 1000, BGH = 620, BGX = 300, BGY = 160; // the backdrop goes beyond
const PLAZA = { x: 200, y: 134, rx: 78, ry: 35 };
const VSPOT = { site: [104, 190], books: [292, 194], dish: [342, 174], urn: [230, 128] };
const MOODS = { calme: '😌', content: '😊', curieux: '🧐', inquiet: '😟', agace: '😠', fier: '😎', perplexe: '🤔', enthousiaste: '🤩' };
const TONES = { accord: ['D\'accord', '#a3be8c'], objection: ['Objection', '#e06c75'], question: ['Question', '#88c0d0'], idee: ['Idée', '#ebcb8b'], info: ['', '#c9c6d6'] };
const vgCalm = matchMedia('(prefers-reduced-motion: reduce)');
const vg = { name: '', stream: null, etat: null, events: [], ids: new Set(), at: 0, S: null, bots: new Map(), bits: [], bubbles: new Map(), play: true, live: true, speed: 1, until: 0, pick: '', follow: true, cam: { x: VW / 2, y: VH / 2, z: 1 }, dirty: true, raf: 0, bg: null, votes: 0 };

// ─── what is known at a moment of the story ─────────────────────────────
const vgFresh = () => ({ who: new Map(), props: new Map(), tasks: new Map(), count: 0, rel: new Map(), log: [], closed: null, t: 0 });
function vgWho(S, name) {
  if (!S.who.has(name)) S.who.set(name, { name, mood: '', awake: false, brain: 0, thoughts: [], act: null, acts: [], said: null, votes: [], turns: 0 });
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
    case 'reflechit': m.brain = e.t; break;
    case 'pense': m.thoughts.push({ t: e.t, text: e.x, mood: e.ton }); if (e.ton) m.mood = e.ton; log('💭', e.x); break;
    case 'note': m.said = { t: e.t, text: e.x }; m.act = null; m.awake = false; break;
    case 'outil': m.act = { kind: e.ton, text: e.x, t: e.t }; m.acts.push(m.act); break;
    case 'dit': {
      const to = vgKnown(e.a || e.envers);
      if (m) { m.act = null; if (e.ton === 'objection') vgRel(S, e.q, to, false); if (e.ton === 'accord') vgRel(S, e.q, to, true); }
      log(e.ton === 'objection' ? '⚡' : m ? '💬' : '📣', (to ? '→ ' + to + ' : ' : '') + e.x, e.ton); break;
    }
    case 'propose': m.act = null; S.props.set(e.n, { n: e.n, by: e.q, text: e.x, end: e.fin, tasks: e.taches || [], votes: new Map([[e.q, { yes: true }]]), status: '' }); log('📜', (e.fin ? 'propose de finir : ' : 'propose un plan : ') + e.x); break;
    case 'vote': {
      const p = S.props.get(e.n); m.act = null; if (!p) break;
      p.votes.set(e.q, { yes: !!e.o, why: e.x }); vgRel(S, e.q, p.by, !!e.o);
      m.votes.push({ n: e.n, yes: !!e.o, why: e.x }); log(e.o ? '✅' : '❌', `vote ${e.o ? 'pour' : 'contre'} la proposition ${e.n}${e.x ? ' : ' + e.x : ''}`, e.o ? '' : 'objection'); break;
    }
    case 'issue': { const p = S.props.get(e.n); if (!p) break; p.status = e.x; if (e.o && !p.end) S.count += p.tasks.length; S.log.push({ t: e.t, who: '', icon: '⚖️', text: `Proposition ${e.n} ${e.x}` }); break; }
    case 'prend': m.act = null; S.tasks.set(e.n, { by: e.q, text: e.x }); log('🔨', 'prend la tâche ' + e.n + ' : ' + e.x); break;
    case 'finit': m.act = null; S.tasks.set(e.n, { ...S.tasks.get(e.n), by: e.q, done: true, result: e.x }); log('🎉', 'finit la tâche ' + e.n + (e.x ? ' : ' + e.x : '')); break;
    case 'ferme': S.closed = { ok: !!e.o }; S.log.push({ t: e.t, who: '', icon: '🏁', text: e.o ? 'Terminé, à la majorité' : 'Arrêté par toi' }); break;
  }
}
const vgOpen = (S) => [...S.props.values()].find((p) => !p.status);
const vgDone = (S) => [...S.tasks.values()].filter((t) => t.done).length;
function vgPhase(S) {
  if (S.closed) return 4;
  const p = vgOpen(S);
  if (p) return p.end ? 3 : 1;
  return !S.count ? 0 : vgDone(S) < S.count ? 2 : 3;
}

// ─── opening, the stream, the time ──────────────────────────────────────
function showVillage(name) {
  $('village').hidden = !name;
  if (name === vg.name) return;
  vg.stream?.close(); cancelAnimationFrame(vg.raf); clearTimeout(vg.wait);
  Object.assign(vg, { name, stream: null, etat: null, events: [], ids: new Set(), at: 0, S: vgFresh(), bots: new Map(), bits: [], play: true, live: true, until: 0, pick: '', dirty: true, votes: 0, speaker: '', duel: null, first: true, started: false, stamp: null });
  vgClear(); $('vg-side').innerHTML = ''; $('vg-side').dataset.html = ''; $('vg-again').hidden = true;
  if (!name) return;
  $('vg-name').textContent = name; $('vg-state').textContent = 'Connexion…'; $('vg-text').value = '';
  vg.stream = new Stream(`../office/essaims/${encodeURIComponent(name)}/direct`, vgHear, (ok) => {
    vg.down = !ok; vg.dirty = true;
    if (!ok && !vg.etat) $('vg-state').textContent = 'Pas de réponse : ' + (vg.stream?.err?.message || 'le serveur est injoignable');
  });
  vg.last = performance.now(); vg.raf = requestAnimationFrame(vgFrame);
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
  vgClear();
  for (const b of vg.bots.values()) { b.sign = null; b.mad = 0; const [x, y] = vgPlace(b); b.x = x; b.y = y; }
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
function vgPeople() {
  const l = vg.etat.membres, n = l.length, far = n > 10;
  l.forEach((m, i) => {
    if (vg.bots.has(m.nom)) return;
    const u = n > 1 ? i / (n - 1) : 0.5, a = Math.PI * (0.97 + u * 1.06), out = far && i % 2;
    const home = [200 + Math.cos(a) * (out ? 160 : 122), 134 + Math.sin(a) * (out ? 78 : 54)];
    const s = Math.PI * (0.5 + 2 * i / n), seat = [PLAZA.x + Math.cos(s) * 62, PLAZA.y + 3 + Math.sin(s) * 27];
    const b = { name: m.nom, i, color: vgHue(i), home, seat, x: home[0], y: home[1] + 7, face: 0, mad: 0, joy: 0, sign: null };
    vg.bots.set(m.nom, b); vgWho(vg.S, m.nom);
  });
}
// Where someone belongs now.
function vgPlace(b) {
  const S = vg.S, m = vgWho(S, b.name), slot = (p, n = 5) => [p[0] - 14 + (b.i % n) * 8, p[1] + 8 + (b.i % 3) * 3];
  if (vg.duel) { if (vg.duel.a === b.name) return [PLAZA.x - 20, PLAZA.y + 8]; if (vg.duel.b === b.name) return [PLAZA.x + 20, PLAZA.y + 8]; }
  if (vg.speaker === b.name) return [PLAZA.x, PLAZA.y + 9];
  if (S.closed) return b.seat;
  const awake = vgAwake(m);
  if (awake && m.act) {
    if (m.act.kind === 'ecrit' || m.act.kind === 'commande') return slot([VSPOT.site[0], VSPOT.site[1] + 1]);
    if (m.act.kind === 'lit' || m.act.kind === 'cherche') return slot(VSPOT.books);
    if (m.act.kind === 'web') return slot([VSPOT.dish[0], VSPOT.dish[1] + 2], 3);
  }
  if (awake || !S.count || vgOpen(S)) return b.seat;
  return [b.home[0], b.home[1] + 7];
}
// At the end of the story the server knows better who is in a turn.
const vgAwake = (m) => (vg.live && vg.at === vg.events.length ? !!vg.etat?.membres.find((x) => x.nom === m.name)?.eveille : m.awake);

// ─── one event on stage; returns how long it holds the others (ms) ──────
const vgRead = (s, min = 1500) => Math.max(min, Math.min(7000, 900 + String(s || '').length * 26));
function vgAct(e) {
  const b = vg.bots.get(e.q), quick = 1 / vg.pace;
  if (['vote', 'issue', 'prend', 'finit', 'ferme'].includes(e.k)) { vg.speaker = ''; vg.duel = null; }
  switch (e.k) {
    case 'reflechit': return 120;
    case 'outil': return e.ton === 'ecoute' ? 60 : 350;
    case 'pense': if (e.ton === 'agace') b.mad = 3; if (['content', 'fier', 'enthousiaste'].includes(e.ton)) b.joy = 2; vgBubble(b, 'think', (MOODS[e.ton] || '💭') + ' ' + e.x, vgRead(e.x, 2600) * quick * 1.3); return 1300;
    case 'dit': {
      const ms = vgRead(e.x);
      if (!b) { vgBubble(null, 'you', 'Toi : ' + e.x, ms * quick); return ms * 0.8; }
      const to = vg.bots.get(vgKnown(e.a || e.envers));
      if (e.ton === 'objection') { vgClash(b, to, e.x, ms + 2100, 'OBJECTION !'); return ms + 2100; }
      vgSpeak(b, e.x, e.ton, ms); if (to && e.ton === 'accord') { to.joy = 1.5; vgHearts(to); }
      return ms;
    }
    case 'propose': { const ms = vgRead(e.x, 2600); vgSpeak(b, (e.fin ? '🏁 Je propose de finir. ' : '📜 Je propose un plan. ') + e.x, 'idee', ms); b.scroll = performance.now() + ms * quick; return ms; }
    case 'vote': {
      b.sign = { yes: !!e.o, until: performance.now() + 3800 * quick };
      vg.bits.push({ kind: 'ballot', x: b.x, y: b.y - 10, x1: VSPOT.urn[0] + 5, y1: VSPOT.urn[1] - 9, t: 0, d: 0.7, c: e.o ? '#a3be8c' : '#e06c75' });
      if (e.o || !e.x) return 650;
      const by = vg.S.props.get(e.n)?.by, ms = vgRead(e.x); vgClash(b, vg.bots.get(by), e.x, ms + 2100, 'JE VOTE CONTRE !'); return ms + 2100;
    }
    case 'issue': {
      const p = vg.S.props.get(e.n); vg.stamp = { n: e.n, until: performance.now() + 3400 * quick };
      if (e.o) { for (const x of vg.bots.values()) if (p?.votes.get(x.name)?.yes) x.joy = 2.2; vgConfetti(PLAZA.x, PLAZA.y - 20, 70); }
      return e.x === 'remplacée' ? 1200 : 3000;
    }
    case 'prend': vgBubble(b, 'small', '🔨 Je prends la tâche ' + e.n, 2200 * quick); return 700;
    case 'finit': b.joy = 2; vgConfetti(VSPOT.site[0], VSPOT.site[1] - 30, 40); vgBubble(b, 'small', '✅ Tâche ' + e.n + ' finie !', 2600 * quick); return 1500;
    case 'ferme': if (e.o) { for (const x of vg.bots.values()) x.joy = 9; for (let i = 0; i < 7; i++) vg.bits.push({ kind: 'rocket', x: rnd(90, 310), y: 120, y1: rnd(8, 45), t: -i * 0.55, d: 0.8, c: vgHue(i * 3) }); } return 6000;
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

// ─── the island ─────────────────────────────────────────────────────────
function vgOval(g, x, y, rx, ry, c) { g.fillStyle = c; for (let j = -Math.ceil(ry); j < ry; j++) { const w = rx * Math.sqrt(Math.max(0, 1 - ((j + 0.5) / ry) ** 2)); g.fillRect(Math.round(x - w), Math.round(y + j), Math.round(2 * w), 1); } }
function vgBackdrop() {
  const c = document.createElement('canvas'); c.width = BGW * RES; c.height = BGH * RES;
  const g = c.getContext('2d'); g.scale(RES, RES); g.translate(BGX, BGY);
  const R = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
  // sea: bands that get deeper away from the shore
  rect(g, -BGX, 34, BGW, BGH, '#2f7fa8');
  for (const [k, col] of [[1.32, '#3890b6'], [1.2, '#45a5c4'], [1.1, '#67c1d0']]) vgOval(g, 200, 134, 188 * k, 86 * k, col);
  rect(g, -BGX, 34, BGW, 1, '#8fd0dd');
  for (let i = 0; i < 260; i++) { const x = R() * BGW - BGX, y = 40 + R() * 420; if (((x - 200) / 230) ** 2 + ((y - 134) / 108) ** 2 > 1) rect(g, x, y, 3 + R() * 6, 1, '#5fb3cc'); }
  vgOval(g, 200, 138, 188, 86, '#c9a56a'); vgOval(g, 200, 134, 188, 86, '#efd9a0'); vgOval(g, 200, 133, 176, 78, '#77b255'); vgOval(g, 200, 131, 173, 75, '#86c25f');
  for (let i = 0; i < 520; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * 0.97, x = 200 + Math.cos(a) * 172 * r, y = 131 + Math.sin(a) * 74 * r; if (i % 9) { fine(g, x, y, 0.5, 1.5, i % 2 ? '#6da94c' : '#9bd274'); } else { rect(g, x, y, 1, 1, ['#f7e27a', '#f2a0b5', '#ffffff'][i % 3]); } }
  // paths, then the square
  const path = (x0, y0, x1, y1) => { for (let i = 0; i <= 40; i++) { const u = i / 40; vgOval(g, x0 + (x1 - x0) * u + Math.sin(u * 5) * 2, y0 + (y1 - y0) * u, 5, 2.6, '#dcc48c'); } };
  path(200, 134, VSPOT.site[0] + 6, VSPOT.site[1] + 6); path(200, 134, VSPOT.books[0], VSPOT.books[1] + 6); path(290, 185, VSPOT.dish[0], VSPOT.dish[1] + 6); 
  const { x, y, rx, ry } = PLAZA; vgOval(g, x, y + 2, rx, ry, '#8f8672'); vgOval(g, x, y, rx, ry, '#cfc5ac');
  for (const k of [0.94, 0.66, 0.36]) { vgOval(g, x, y, rx * k, ry * k, '#b8ad92'); vgOval(g, x, y, rx * k - 1.5, ry * k - 1, '#d8cfb8'); }
  for (let i = 0; i < 150; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * 0.9; rect(g, x + Math.cos(a) * rx * r, y + Math.sin(a) * ry * r, 2 + R() * 2, 1, '#c5bba1'); }
  return c;
}
function vgPalm(g, x, y, t, k = 0) {
  const s = Math.sin(t * 0.8 + k) * 1.5;
  g.globalAlpha = 0.2; vgOval(g, x + 5, y, 9, 2.5, '#000'); g.globalAlpha = 1;
  for (let i = 0; i < 24; i++) rect(g, x + (i / 24) ** 2 * (4 + s), y - i, 2, 1, i % 4 ? '#8d6238' : '#754f2c');
  const cx = x + 5 + s, cy = y - 24;
  for (const [dx, dy] of [[-13, 3], [-10, -4], [-2, -7], [8, -5], [13, 2], [6, 6], [-6, 7]]) for (let i = 0; i < 9; i++) { const u = i / 8, bx = cx + dx * u, by = cy + dy * u - Math.sin(u * 3.1) * 3; rect(g, bx, by, 2, 2, i % 3 ? '#3f9152' : '#57ad63'); }
  rect(g, cx - 1, cy + 1, 2, 2, '#6b4526'); rect(g, cx + 2, cy + 1, 2, 2, '#6b4526');
}
function vgHouse(g, b, lit, t) {
  const [x, y] = b.home.map(Math.round), c = b.color;
  g.globalAlpha = 0.2; vgOval(g, x, y + 1, 13, 3, '#000'); g.globalAlpha = 1;
  rect(g, x - 9, y - 11, 18, 12, '#f1e6cf'); rect(g, x + 5, y - 11, 4, 12, '#dccdb0'); rect(g, x - 9, y, 18, 1, '#b8a88a');
  fillPoly(g, [[x - 12, y - 10], [x, y - 20], [x + 12, y - 10]], c); fillPoly(g, [[x, y - 20], [x + 12, y - 10], [x + 6, y - 10]], shade(c, -0.22)); rect(g, x - 12, y - 11, 24, 1, shade(c, -0.35));
  rect(g, x - 2, y - 7, 4, 7, '#7d5433'); px(g, x + 1, y - 4, '#f2c14e');
  for (const wx of [x - 7, x + 4]) { rect(g, wx, y - 8, 3, 3, lit ? '#ffe28a' : '#5e7c94'); }
  rect(g, x + 5, y - 20, 2, 5, '#a8755c');
  if (!lit) for (let k = 0; k < 2; k++) { const s = (t * 4 + k * 5) % 10; g.globalAlpha = 0.5 * (1 - s / 10); rect(g, x + 5 + Math.sin(s) * 1.5, y - 22 - s, 2, 2, '#fff'); g.globalAlpha = 1; }
}
// What they build together: it grows with the finished tasks.
function vgSite(g, S, t) {
  const [x, y] = VSPOT.site, p = S.count ? vgDone(S) / S.count : 0, lv = S.closed?.ok ? 6 : Math.floor(p * 5.99), busy = [...S.tasks.values()].some((k) => !k.done);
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
function vgBooks(g) {
  const [x, y] = VSPOT.books; g.globalAlpha = 0.2; vgOval(g, x, y + 1, 18, 3, '#000'); g.globalAlpha = 1;
  rect(g, x - 15, y - 20, 30, 21, '#8d6238'); rect(g, x - 17, y - 23, 34, 4, '#b5503f'); rect(g, x - 17, y - 20, 34, 1, '#8c3a2d');
  for (let r = 0; r < 3; r++) { rect(g, x - 13, y - 18 + r * 6, 26, 5, '#5b3d22'); for (let k = 0; k < 12; k++) rect(g, x - 13 + k * 2 + (k % 5 ? 0 : 1), y - 17 + r * 6 + (k * 7 + r) % 2, 1, 4 - (k * 7 + r) % 2, ['#e06c75', '#88c0d0', '#ebcb8b', '#a3be8c', '#c79bd8'][(k + r * 2) % 5]); }
}
function vgDish(g, t) {
  const [x, y] = VSPOT.dish; g.globalAlpha = 0.2; vgOval(g, x, y + 1, 9, 2.5, '#000'); g.globalAlpha = 1;
  rect(g, x - 1, y - 12, 2, 12, '#7b8794'); rect(g, x - 5, y - 1, 10, 2, '#5d6673');
  vgOval(g, x - 2, y - 17, 8, 7, '#c3ccd6'); vgOval(g, x - 3, y - 18, 6.5, 5.5, '#eef2f6'); rect(g, x - 8, y - 20, 6, 1, '#7b8794'); rect(g, x - 9, y - 21, 2, 2, Math.floor(t * 2) % 2 ? '#e06c75' : '#7a2b31');
  if ([...vg.S.who.values()].some((m) => m.act?.kind === 'web' && vgAwake(m))) for (let k = 0; k < 3; k++) { const r = (t * 12 + k * 6) % 18; g.globalAlpha = 1 - r / 18; for (const a of [-0.5, -0.25, 0, 0.25, 0.5]) rect(g, x - 9 - Math.cos(a) * r, y - 21 - r * 0.4 + Math.sin(a) * r, 1, 1, '#c79bd8'); g.globalAlpha = 1; }
}
function vgUrn(g) {
  const [x, y] = VSPOT.urn, p = vgOpen(vg.S); rect(g, x, y - 9, 11, 10, '#5d79b8'); rect(g, x, y - 10, 11, 2, '#7f9ad6'); rect(g, x + 3, y - 10, 5, 1, '#1b1d29'); rect(g, x + 9, y - 8, 2, 9, '#46609a');
  if (p) { rect(g, x + 2, y - 5, 6, 3, '#f4f1ea'); }
}
function vgFire(g, t) {
  const x = PLAZA.x, y = PLAZA.y - 8; rect(g, x - 7, y, 14, 2, '#6b4526'); rect(g, x - 5, y - 1, 10, 1, '#8d6238');
  for (let i = -4; i <= 4; i++) { const h = Math.max(1, (5 - Math.abs(i)) * 1.9 + Math.sin(t * 11 + i * 2.1) * 2.2); rect(g, x + i, y - h, 1, h, '#e8743b'); if (h > 3) rect(g, x + i, y - h * 0.6, 1, h * 0.6, '#ffc94a'); if (h > 6) rect(g, x + i, y - h * 0.3, 1, h * 0.3, '#fff3c4'); }
}
function vgProps(g, b, bb, m, t, now) {
  const x = Math.round(b.x), top = Math.round(bb.y);
  if (b.sign && now < b.sign.until) { // a placard, high enough to be seen from everywhere
    const c = b.sign.yes ? '#4f9e5b' : '#cf4b52'; rect(g, x + 7, top - 5, 1, 9, '#8d6238'); rect(g, x + 1, top - 15, 13, 11, '#1b1d29'); rect(g, x + 2, top - 14, 11, 9, c);
    for (const [i, j] of b.sign.yes ? [[2, 4], [3, 5], [4, 6], [5, 5], [6, 4], [7, 3], [8, 2]] : [[3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [7, 2], [6, 3], [4, 5], [3, 6]]) rect(g, x + 2 + i, top - 14 + j, 1, 1, '#fff');
    return;
  }
  if (now < (b.scroll || 0)) { rect(g, x - 6, top + 6, 13, 6, '#f7f2df'); rect(g, x - 7, top + 5, 2, 8, '#d8c48c'); rect(g, x + 6, top + 5, 2, 8, '#d8c48c'); for (let k = 0; k < 2; k++) rect(g, x - 3, top + 7 + k * 2, 7, 1, '#9aa0b4'); }
  if (b.mad > 0) { for (let k = 0; k < 4; k++) { const s = (t * 14 + k * 3) % 11; g.globalAlpha = 1 - s / 11; rect(g, x + (k % 2 ? 6 + s * 0.4 : -7 - s * 0.4), top - s * 0.7, 2, 2, '#fff'); g.globalAlpha = 1; } rect(g, x + 4, top + 1, 2, 1, '#8c1f1f'); rect(g, x + 5, top, 1, 3, '#8c1f1f'); return; }
  if (b.moving) return;
  if (vgAwake(m)) {
    const k = m.act?.kind;
    if (k === 'ecrit' || k === 'commande') { const h = Math.floor(t * 5) % 2; rect(g, x - 5, top, 11, 2, '#f2c14e'); rect(g, x - 3, top - 2, 7, 2, '#f2c14e'); rect(g, x + 8, top + (h ? 5 : 0), 1, 6, '#8d6238'); rect(g, x + 7, top + (h ? 9 : -1), 4, 2, '#7b8794'); if (h) for (const d of [-2, 5]) rect(g, x + 8 + d, top + 8, 1, 1, '#ffc94a'); }
    if (k === 'lit' || k === 'cherche') { rect(g, x - 6, top + 6, 13, 6, '#4f7bd9'); rect(g, x - 5, top + 5, 11, 6, '#f7f2df'); rect(g, x, top + 5, 1, 6, '#d8d0b4'); }
    else if (!m.act && m.brain && vg.S.t - m.brain < 60e3 && vg.speaker !== b.name) for (let i = 0; i < 3; i++) { const up = Math.floor(t * 3) % 3 === i ? 1 : 0; rect(g, x - 5 + i * 4, top - 4 - up, 2, 2, '#c79bd8'); }
  }
}
function vgBot(g, b, t, now) {
  const m = vgWho(vg.S, b.name), awake = vgAwake(m), home = !b.moving && Math.hypot(b.x - b.home[0], b.y - b.home[1] - 7) < 2, foe = vg.duel && (vg.duel.a === b.name || vg.duel.b === b.name);
  const talk = [...vg.bubbles.values()].some((x) => x.typed && x.bot === b && now > x.from), closed = !!vg.S.closed;
  let pose = b.moving ? 'walk' : b.joy > 0 || (closed && vg.S.closed.ok && vg.play) ? 'hop' : talk ? 'wave' : home && !awake && !closed ? 'sleep' : !awake && !closed ? 'sit' : 'stand';
  if (!b.moving && awake && m.act?.kind === 'ecrit') pose = 'swing';
  if (foe && vg.duel.b === b.name && !b.moving) pose = 'shake';
  const look = b.moving ? b.face : foe ? (vg.duel.a === b.name ? 1 : -1) : vg.speaker && vg.speaker !== b.name ? Math.sign(PLAZA.x - b.x) : 0;
  const you = [...vg.bubbles.values()].some((x) => !x.bot);
  const bb = drawClawd(g, b.x, b.y, { pose, t: t + b.i, seed: b.i * 0.7, face: look, boss: false, tie: b.color, tint: b.mad > 0 ? '#cf4f38' : undefined, panic: b.mad > 0 && !b.moving, eyes: you ? 'up' : undefined });
  if (pose === 'sleep') { const s = (t + b.i) % 2; g.globalAlpha = 1 - s / 2; text(g, 'z', b.x + 7 + s * 2, b.y - 14 - s * 4, '#fff'); g.globalAlpha = 1; }
  vgProps(g, b, bb, m, t, now);
  if (vg.pick === b.name || vg.hover === b.name || vg.speaker === b.name || foe || vg.bots.size <= 8) nameTag(g, b.x, Math.round(b.y) + 2, b.name, b.color);
  if (vg.pick === b.name) { const k = Math.floor(t * 3) % 2; fillPoly(g, [[b.x - 4, bb.y - 8 + k], [b.x + 4, bb.y - 8 + k], [b.x, bb.y - 3 + k]], '#fff'); }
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

// ─── one image ──────────────────────────────────────────────────────────
const vgPalms = [[36, 150, 0], [365, 146, 2], [60, 104, 4], [344, 100, 1], [170, 204, 3], [246, 207, 5]];
function vgFrame(now) {
  vg.raf = requestAnimationFrame(vgFrame);
  if (document.hidden || now - vg.last < 30 || !vg.etat) return;
  const dt = Math.min(0.1, (now - vg.last) / 1000), t = now / 1000; vg.last = now;
  vgStep(now); const S = vg.S;
  // actors move
  for (const b of vg.bots.values()) {
    const [tx, ty] = vgPlace(b), dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy), v = (vg.duel?.a === b.name ? 130 : 62) * Math.min(4, vg.pace || 1) * dt;
    if (d > 0.5) { const k = Math.min(1, v / d); b.x += dx * k; b.y += dy * k; b.face = Math.abs(dx) > 1 ? Math.sign(dx) : 0; }
    b.moving = d > 1.5; b.mad = Math.max(0, b.mad - dt); b.joy = Math.max(0, b.joy - dt);
  }
  // camera
  const stage = $('vg-stage'), W = stage.clientWidth, H = stage.clientHeight, cv = $('vg-canvas'); if (!W || !H) return;
  const s0 = Math.min(W / VW, H / VH), cw = Math.round(W / s0 * RES), ch = Math.round(H / s0 * RES);
  if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
  const star = vg.bots.get(vg.speaker || vg.duel?.a) || vg.bots.get(vg.pick), c = vg.cam, goal = vg.follow && star ? { x: star.x, y: star.y - 22, z: vg.speaker || vg.duel ? 1.55 : 1.9 } : { x: VW / 2, y: VH / 2, z: 1 };
  const k = vgCalm.matches ? 1 : 1 - Math.exp(-dt * 3.2); for (const a of ['x', 'y', 'z']) c[a] += (goal[a] - c[a]) * k;
  const lw = cw / RES / c.z, lh = ch / RES / c.z, cx = Math.max(-BGX + lw / 2, Math.min(BGW - BGX - lw / 2, c.x)), cy = Math.max(-BGY + lh / 2, Math.min(BGH - BGY - lh / 2, c.y)), ox = cx - lw / 2, oy = cy - lh / 2;
  const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false;
  const day = daylight(new Date(S.t || Date.now())), z = RES * c.z; g.setTransform(z, 0, 0, z, -ox * z, -oy * z);
  // sky
  const sky = g.createLinearGradient(0, -40, 0, 34); sky.addColorStop(0, day.sky[0]); sky.addColorStop(1, day.sky[1]); g.fillStyle = sky; g.fillRect(-BGX, -BGY, BGW, BGY + 34);
  if (day.phase === 'night') { for (let i = 0; i < 70; i++) { const h = hash('s' + i); if ((Math.floor(t * 2) + i) % 9) rect(g, h % BGW - BGX, (h >> 9) % 190 - 158, 1, 1, '#dfe6ff'); } vgOval(g, 318, 8, 8, 8, '#f4efd2'); vgOval(g, 321, 6, 7, 7, day.sky[0]); } else vgOval(g, 318, day.phase === 'day' ? 6 : 26, 9, 9, '#ffe9a3');
  for (let i = 0; i < 6; i++) { const x = (i * 170 + t * (2 + i % 3)) % (BGW + 80) - BGX - 40, y = -8 + (i * 37) % 30 - (i % 2) * 40; g.globalAlpha = 0.75; for (const [a, b, w] of [[0, 3, 26], [5, 0, 14], [3, 5, 30]]) rect(g, x + a, y + b, w, 3, '#fff'); g.globalAlpha = 1; }
  vg.bg ||= vgBackdrop(); g.drawImage(vg.bg, 0, (BGY + 34) * RES, BGW * RES, (BGH - BGY - 34) * RES, -BGX, 34, BGW, BGH - BGY - 34);
  for (let i = 0; i < 40; i++) { const h = hash('w' + i), x = h % 700 - 150, y = 42 + (h >> 10) % 230; if (((x - 200) / 205) ** 2 + ((y - 134) / 98) ** 2 > 1 && (t + i) % 3 < 1.4) rect(g, x + Math.sin(t + i) * 2, y, 5, 1, '#d5f3fb'); }
  { const x = (t * 5) % 900 - 260, y = 47 + Math.sin(t * 1.5) * 0.8; rect(g, x, y, 15, 3, '#8d4a35'); rect(g, x + 2, y + 3, 11, 1, '#6b3626'); rect(g, x + 7, y - 14, 1, 14, '#6b4526'); fillPoly(g, [[x + 9, y - 13], [x + 16, y - 2], [x + 9, y - 2]], '#f4f1ea'); fillPoly(g, [[x + 6, y - 11], [x + 6, y - 2], [x, y - 2]], '#e8dcc0'); }
  // from back to front
  const list = [...vgPalms.map((p) => [p[1], () => vgPalm(g, p[0], p[1], t, p[2])]), [VSPOT.site[1], () => vgSite(g, S, t)], [VSPOT.books[1], () => vgBooks(g)], [VSPOT.dish[1], () => vgDish(g, t)], [VSPOT.urn[1], () => vgUrn(g)], [PLAZA.y - 8, () => vgFire(g, t)]];
  for (const b of vg.bots.values()) { list.push([b.home[1], () => vgHouse(g, b, vgAwake(vgWho(S, b.name)), t)], [b.y, () => vgBot(g, b, t, now)]); }
  list.sort((a, b) => a[0] - b[0]); for (const x of list) x[1]();
  if (day.night) { // lights in the night
    g.fillStyle = `rgba(12,16,56,${Math.min(0.42, day.night)})`; g.fillRect(ox, oy, lw, lh); g.globalCompositeOperation = 'lighter';
    const glow = (x, y, r, col) => { const l = g.createRadialGradient(x, y, 0, x, y, r); l.addColorStop(0, col); l.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = l; g.fillRect(x - r, y - r, 2 * r, 2 * r); };
    glow(PLAZA.x, PLAZA.y - 10, 85 + Math.sin(t * 9) * 3, 'rgba(255,150,60,.3)'); if (S.count) glow(VSPOT.site[0], VSPOT.site[1] - 15, 40, 'rgba(255,220,140,.25)');
    for (const b of vg.bots.values()) if (vgAwake(vgWho(S, b.name))) glow(b.home[0], b.home[1] - 6, 15, 'rgba(255,215,120,.4)');
    g.globalCompositeOperation = 'source-over';
  }
  vgBits(g, dt);
  const px1 = s0 * c.z; vg.view = { ox, oy, k: px1 };
  vgBubbles(now, W, H, (x, y) => [(x - ox) * px1, (y - oy) * px1]);
  if (vg.stamp && now > vg.stamp.until) { vg.stamp = null; vg.dirty = true; }
  if (vg.dirty && now - (vg.drawn || 0) > 200) { vg.dirty = false; vg.drawn = now; vgPanels(); }
}

// ─── the panels ─────────────────────────────────────────────────────────
const vgHour = (t) => new Date(t).toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const vgDot = (name) => `<i class="vg-dot" style="background:${vg.bots.get(name)?.color || '#d77757'}"></i>`;
const vgName = (name) => `<button type="button" class="vg-who" data-who="${esc(name)}">${vgDot(name)}${esc(name)}</button>`;
function vgPanels() {
  const e = vg.etat, S = vg.S, head = vg.at < vg.events.length && !vg.live;
  const st = vg.down ? 'Connexion perdue, je réessaie…' : e.fini ? 'Terminé' : e.pause ? 'En pause' : e.perdu ? 'Moteur arrêté' : `${e.membres.filter((m) => m.eveille).length} éveillés sur ${e.membres.length}`;
  $('vg-state').textContent = `${st} · ${e.tours}/${e.max} tours · ≈ ${e.cout.toFixed(2)} $ au tarif API · ${e.modele}${e.attente && !e.fini ? ' · ' + e.attente : ''}`;
  $('vg-pause').hidden = $('vg-stop').hidden = e.fini; $('vg-pause').textContent = e.pause || e.perdu ? 'Reprendre' : 'Pause'; $('vg-form').hidden = e.fini;
  $('vg-play').textContent = vg.play && !(S.closed && vg.at === vg.events.length) ? '⏸' : '▶'; $('vg-play').setAttribute('aria-label', vg.play ? 'Pause de la lecture' : 'Lecture');
  $('vg-seek').max = vg.events.length; $('vg-seek').value = vg.at; $('vg-clock').textContent = S.t ? vgHour(S.t) : '';
  $('vg-live').classList.toggle('on', !e.fini && !head && vg.play); $('vg-live').textContent = e.fini ? '⏭ Fin' : '● Direct';
  $('vg-again').hidden = !(e.fini && vg.at === vg.events.length && !vg.play && vg.events.length);
  vgBallot(); const html = vg.pick && S.who.has(vg.pick) ? vgSkull(S, S.who.get(vg.pick)) : vgWorld(S), side = $('vg-side');
  if (side.dataset.html !== html) { const y = side.dataset.of === vg.pick ? side.scrollTop : 0; side.innerHTML = html; side.dataset.html = html; side.dataset.of = vg.pick; side.scrollTop = y; }
}
function vgBallot() {
  const S = vg.S, p = (vg.stamp && S.props.get(vg.stamp.n)) || vgOpen(S), box = $('vg-vote'); box.hidden = !p; if (!p) { box.innerHTML = box.dataset.html = ''; return; }
  const all = [...vg.bots.keys()], v = [...p.votes.values()], yes = v.filter((x) => x.yes).length, no = v.length - yes, n = all.length, seen = new Map();
  const html = `<b>${p.end ? '🏁 On arrête là ?' : '🗳️ Plan de ' + esc(p.by)}</b> <span>${yes} pour · ${no} contre · majorité à ${Math.floor(n / 2) + 1}</span>
    <div class="vg-bar"><i style="width:${yes / n * 100}%"></i><u style="width:${no / n * 100}%"></u><s style="left:${(Math.floor(n / 2) + 1) / n * 100}%"></s></div>
    <div class="vg-chips">${all.map((k) => { const x = p.votes.get(k); const was = vg.chips?.get(k), c = x ? (x.yes ? 'yes' : 'no') : ''; seen.set(k, p.n + c); return `<span class="${c}${c && was !== p.n + c ? ' new' : ''}">${x ? (x.yes ? '✓ ' : '✗ ') : ''}${esc(k)}</span>`; }).join('')}</div>${p.status ? `<em class="${p.status === 'adoptée' ? 'yes' : 'no'}">${esc(p.status)}</em>` : ''}`;
  const same = html.replaceAll(' new"', '"');
  if (box.dataset.html !== same) { box.innerHTML = html; box.dataset.html = same; vg.chips = seen; }
}
const vgRels = (S, name) => [...S.rel].filter(([k]) => k.split('|').includes(name)).map(([k, r]) => ({ to: k.split('|').find((x) => x !== name), ...r })).sort((a, b) => (b.plus - b.minus) - (a.plus - a.minus));
function vgGraph(S) {
  const l = [...vg.bots.values()], at = (i) => { const a = i / l.length * 6.283 - 1.571; return [150 + Math.cos(a) * 118, 100 + Math.sin(a) * 78]; };
  return `<svg viewBox="0 0 300 200" role="img" aria-label="Qui est d'accord avec qui">${[...S.rel].map(([k, r]) => { const [a, b] = k.split('|').map((x) => at(vg.bots.get(x)?.i || 0)), d = r.plus - r.minus; return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${d > 0 ? '#a3be8c' : d < 0 ? '#e06c75' : '#ebcb8b'}" stroke-width="${Math.min(6, 1 + Math.abs(d))}" stroke-opacity=".7"/>`; }).join('')}
    ${l.map((b) => { const [x, y] = at(b.i); return `<g data-who="${esc(b.name)}"><circle cx="${x}" cy="${y}" r="11" fill="${b.color}"/><text x="${150 + (x - 150) * 1.17}" y="${100 + (y - 100) * 1.24 + 3.5}">${esc(b.name)}</text></g>`; }).join('')}</svg>`;
}
function vgWorld(S) {
  const ph = vgPhase(S), texts = new Map((vg.etat.taches || []).map((x) => [x.n, x.texte])), tasks = Array.from({ length: S.count }, (_, i) => [i + 1, S.tasks.get(i + 1)]);
  const end = S.closed?.ok && [...S.props.values()].find((p) => p.end && p.status === 'adoptée');
  return `<p class="vg-goal">${esc(vg.etat.but)}</p><ol class="vg-steps">${['Débat', 'Vote', 'Travail', 'Relecture', 'Fini'].map((x, i) => `<li class="${i < ph ? 'past' : i === ph ? 'now' : ''}">${x}</li>`).join('')}</ol>
    ${end ? `<p class="t-end">${esc(end.text)}</p>` : ''}${vg.etat.dossier ? `<p class="t-dim">Dossier : <code>${esc(vg.etat.dossier)}</code></p>` : ''}
    ${tasks.length ? `<h3>Tâches ${vgDone(S)}/${S.count}</h3><ul class="vg-tasks">${tasks.map(([n, k]) => `<li class="${k?.done ? 'done' : k ? 'now' : ''}" title="${esc(texts.get(n) || '')}"><span>${k?.done ? '✓' : k ? '🔨' : '·'}</span><p>${esc(k?.text || texts.get(n) || '')}</p>${k ? vgName(k.by) : ''}</li>`).join('')}</ul>` : ''}
    <h3>Accords et tensions</h3>${S.rel.size ? vgGraph(S) + '<p class="t-dim">Vert : plutôt d\'accord. Rouge : plutôt en conflit. D\'après leurs votes et leurs messages.</p>' : '<p class="t-dim">Rien encore.</p>'}
    <h3>En ce moment</h3><div class="vg-now">${[...S.who.values()].map((m) => `<div>${vgName(m.name)}<span>${esc(vgDoing(m))}</span></div>`).join('')}</div>
    <h3>Le fil</h3>${S.log.slice(-70).reverse().map((l) => `<div class="vg-l ${l.tone || ''}"><time>${vgHour(l.t).slice(0, 5)}</time> ${l.icon} ${l.who ? vgName(l.who) : l.icon === '📣' ? '<b>Toi</b>' : ''} ${esc(l.text)}</div>`).join('') || '<p class="t-dim">Personne n\'a encore parlé.</p>'}`;
}
function vgDoing(m) {
  if (vg.S.closed) return 'a fini';
  if (!vgAwake(m)) return 'attend son tour';
  if (vg.speaker === m.name) return 'parle à tous';
  return m.act ? m.act.text : 'réfléchit';
}
// Inside the head of one of them.
function vgSkull(S, m) {
  const b = vg.bots.get(m.name), p = vg.etat.membres.find((x) => x.nom === m.name), rel = vgRels(S, m.name), key = `${vg.etat.machine}/${p?.sid}`, said = S.log.filter((l) => l.who === m.name && ['💬', '⚡', '📜'].includes(l.icon)), mine = [...S.tasks].filter(([, k]) => k.by === m.name);
  return `<button type="button" class="vg-all" data-who="">‹ Tout le village</button>
    <div class="vg-id" style="--c:${b?.color}"><b>${esc(m.name)}</b><span>${MOODS[m.mood] ? MOODS[m.mood] + ' ' + esc(m.mood) : ''}</span><p>Surveille ${esc(p?.angle || '')}</p></div>
    <p><b>Maintenant :</b> ${esc(vgDoing(m))}</p>
    <h3>Dans sa tête</h3>${m.thoughts.slice(-12).reverse().map((x) => `<div class="vg-th"><time>${vgHour(x.t).slice(0, 5)}</time> ${MOODS[x.mood] || '💭'} ${esc(x.text)}</div>`).join('') || '<p class="t-dim">N\'a pas encore dit ce qu\'il pense.</p>'}
    ${m.said ? `<details><summary>Son bilan de tour</summary><p>${esc(m.said.text)}</p></details>` : ''}
    <h3>Relations</h3>${rel.map((r) => `<div class="vg-rel">${vgName(r.to)}<span class="vg-bar"><i style="width:${r.plus / (r.plus + r.minus) * 100}%"></i><u style="width:${r.minus / (r.plus + r.minus) * 100}%"></u></span><span class="t-dim">${r.plus} 👍 ${r.minus} ⚡</span></div>`).join('') || '<p class="t-dim">Ni allié ni adversaire pour l\'instant.</p>'}
    ${mine.length ? `<h3>Ses tâches</h3>${mine.map(([n, k]) => `<p>${k.done ? '✓' : '🔨'} ${n}. ${esc(k.text)}</p>`).join('')}` : ''}
    <h3>Ses votes</h3>${m.votes.map((v) => `<p>${v.yes ? '✅' : '❌'} Proposition ${v.n}${v.why ? ' : ' + esc(v.why) : ''}</p>`).reverse().join('') || '<p class="t-dim">Aucun.</p>'}
    <h3>Ses derniers gestes</h3>${m.acts.slice(-14).reverse().map((a) => `<div class="vg-l"><time>${vgHour(a.t).slice(0, 5)}</time> ${esc(a.text)}</div>`).join('') || '<p class="t-dim">Rien encore.</p>'}
    <h3>Ce qu'il a dit</h3>${said.slice(-12).reverse().map((l) => `<div class="vg-l ${l.tone || ''}"><time>${vgHour(l.t).slice(0, 5)}</time> ${esc(l.text)}</div>`).join('') || '<p class="t-dim">Rien encore.</p>'}
    ${agents.has(key) ? `<p><a href="#${esc(key)}">Ouvrir sa session complète</a></p>` : ''}`;
}

// ─── what the user does ─────────────────────────────────────────────────
function vgChoose(name) { vg.pick = name; vg.dirty = true; vg.drawn = 0; }
function vgUnder(e) {
  if (!vg.view) return ''; const r = $('vg-canvas').getBoundingClientRect(), x = (e.clientX - r.left) / vg.view.k + vg.view.ox, y = (e.clientY - r.top) / vg.view.k + vg.view.oy;
  let best = '', d = 13; for (const b of vg.bots.values()) for (const [bx, by] of [[b.x, b.y - 5], [b.home[0], b.home[1] - 8]]) { const k = Math.hypot(bx - x, by - y); if (k < d) { d = k; best = b.name; } } return best;
}
$('vg-canvas').addEventListener('click', (e) => vgChoose(vgUnder(e)));
$('vg-canvas').addEventListener('pointermove', (e) => { vg.hover = vgUnder(e); $('vg-canvas').style.cursor = vg.hover ? 'pointer' : ''; });
$('vg-side').addEventListener('click', (e) => { const b = e.target.closest('[data-who]'); if (b) vgChoose(b.dataset.who); });
$('vg-back').addEventListener('click', () => { location.hash = 'equipe'; });
$('vg-cam').addEventListener('click', () => { vg.follow = !vg.follow; $('vg-cam').setAttribute('aria-pressed', vg.follow); });
function vgAgain() { vgSeek(0); vg.live = false; vg.play = true; vg.bits = []; }
$('vg-again').addEventListener('click', vgAgain);
$('vg-play').addEventListener('click', () => { if (vg.at === vg.events.length && vg.S.closed) vgAgain(); else { vg.play = !vg.play; vg.until = 0; if (!vg.play) vg.live = false; } vg.dirty = true; });
$('vg-seek').addEventListener('input', () => { vg.play = false; vgSeek(+$('vg-seek').value); vg.live = false; });
$('vg-seek').addEventListener('change', () => { vg.play = vg.at < vg.events.length || !vg.etat?.fini; if (vg.at === vg.events.length) vg.live = true; vg.dirty = true; });
$('vg-live').addEventListener('click', () => { vgSeek(vg.events.length); vg.play = !vg.etat?.fini; });
$('vg-speed').addEventListener('click', () => { vg.speed = { 1: 2, 2: 4, 4: 8, 8: 1 }[vg.speed]; $('vg-speed').textContent = '×' + vg.speed; });
async function vgDo(what) {
  try { const r = await api(`../office/essaims/${encodeURIComponent(vg.name)}/${what}`, 'POST'); if (!r.ok) flash((await r.text()).trim(), 9e3); } catch (_) { flash('Le serveur ne répond pas.', 9e3); }
}
$('vg-pause').addEventListener('click', () => vgDo(vg.etat?.pause || vg.etat?.perdu ? 'reprendre' : 'pause'));
$('vg-stop').addEventListener('click', () => { if (confirm(`Arrêter l'essaim « ${vg.name} » pour de bon ? Les fichiers déjà faits restent.`)) vgDo('arreter'); });
$('vg-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) { e.preventDefault(); $('vg-form').requestSubmit(); } });
$('vg-form').addEventListener('submit', async (e) => {
  e.preventDefault(); const text = $('vg-text').value.trim(), btn = e.target.querySelector('[type=submit]'); if (!text || btn.disabled) return;
  btn.disabled = true;
  try { const r = await api('../office/message', 'POST', { a: 'essaim:' + vg.name, texte: text }); if (r.ok) $('vg-text').value = ''; else flash('Pas envoyé : ' + (await r.text()).trim(), 9e3); } catch (_) { flash('Pas envoyé : le serveur ne répond pas.', 9e3); } finally { btn.disabled = false; }
});
