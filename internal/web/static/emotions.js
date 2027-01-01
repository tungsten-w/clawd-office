'use strict';
// What the members of the council feel, acted at their place: one play for
// each mood, fists on the table (and the crater they leave), fights between
// two who disagree, and the way out of those who are fired, up to their
// family. council.js says when; the office (app.js) and the dialogue page
// draw it with the rest of the room.
const FEEL_MS = 6500;
const TEAR = '#8fd3ff', TEAR_LO = '#5aa9e6';
const vgInk = (g, a, draw) => { const was = g.globalAlpha; g.globalAlpha = was * Math.max(0, Math.min(1, a)); draw(); g.globalAlpha = was; };

// ─── moods ──────────────────────────────────────────────────────────────
function vgFeel(b, mood, foe) {
  if (!b || !MOODS[mood] || b.trip) return;
  const now = performance.now();
  b.feel = { mood, from: now, until: now + Math.max(2800, FEEL_MS / (vg.pace || 1)) };
  if (mood === 'agace') vgSlam(b, 2);
  if (mood === 'furieux' && !vgRage(b, foe || vgFoe(b))) vgSlam(b, 4);
}
// The one this member clashed with the most.
function vgFoe(b) {
  let best = null, most = 0;
  for (const [k, r] of vg.S.rel) {
    const two = k.split('|');
    if (!two.includes(b.name) || r.minus <= most) continue;
    const o = vg.bots.get(two.find((x) => x !== b.name));
    if (o) { best = o; most = r.minus; }
  }
  return best;
}
// Body, arms and eyes for a mood; null leaves the usual pose.
function vgFeelPose(b, t) {
  const s = b.slam;
  if (s) { // up, up… down
    const u = (performance.now() - s.from) % 620 / 620, up = u < 0.6;
    return { pose: 'stand', up: up ? 6 : 3, tint: '#cf4f38', arms: up ? [-1, -1] : [5, 5], face: 0 };
  }
  if (!b.feel) return null;
  const k = Math.floor(t * 3 + b.i);
  switch (b.feel.mood) {
    case 'calme': return { pose: 'sit', eyes: 'closed', arms: [4, 4], up: k % 6 < 3 ? 0 : 1 };
    case 'content': return { pose: 'stand', up: 3 + k % 2, arms: k % 2 ? [1, 2] : [2, 1], face: k % 2 ? 1 : -1 };
    case 'curieux': return { pose: 'stand', up: 5, arms: [3, 1], face: Math.sin(t * 1.6 + b.i) > 0 ? 1 : -1 };
    case 'inquiet': return { pose: 'shake', up: 0, arms: [2, 2], tint: '#c79a94' };
    case 'fier': return { pose: 'stand', up: 5, arms: [4, 4], face: 0 };
    case 'perplexe': return { pose: 'sit', arms: [3, k % 2 ? -1 : 0], eyes: 'up', face: Math.floor(t + b.i) % 2 ? 1 : -1 };
    case 'enthousiaste': return { pose: 'stand', up: 3 + Math.round(Math.abs(Math.sin(t * 7 + b.i)) * 9), arms: [-1, -1], face: 0 };
    case 'triste': return { pose: 'sit', eyes: 'closed', arms: [2, 2], up: k % 2 ? 0 : -1, tint: '#b98a86' };
    case 'agace': case 'furieux': return { pose: 'shake', up: 3, tint: '#cf4f38', arms: [1, 1] };
  }
  return null;
}
// What floats around the head. `soft`: the mood stays, but quietly.
function vgFeelSigns(g, b, mood, bb, t, soft) {
  const x = Math.round(b.x), top = bb.y, T = t + b.i * 0.37, n = soft ? 1 : 3;
  const rise = (i, speed, h) => ((T * speed + i / n) % 1) * h;
  switch (mood) {
    case 'calme': // a warm cup, and slow steam
      rect(g, x + 8, top + 7, 5, 4, '#f4f1ea'); rect(g, x + 8, top + 7, 5, 1, '#7a9e5f'); rect(g, x + 13, top + 8, 1, 2, '#f4f1ea');
      for (let i = 0; i < n; i++) { const s = rise(i, 0.4, 9); vgInk(g, 0.8 - s / 11, () => rect(g, x + 10 + Math.sin(T * 2 + i * 2), top + 5 - s, 1, 2, '#e8f3dc')); }
      break;
    case 'content':
      for (let i = 0; i < n; i++) { const s = rise(i, 0.5, 13), X = x + (i % 2 ? 8 : -11) + Math.sin(T * 3 + i) * 2; vgInk(g, 1.1 - s / 13, () => { rect(g, X + 2, top - s, 1, 5, '#a3be8c'); rect(g, X, top + 4 - s, 3, 2, '#a3be8c'); rect(g, X + 3, top - s, 2, 2, '#a3be8c'); }); }
      break;
    case 'curieux': { // looks closely, with a magnifying glass
      const X = x + Math.round(Math.sin(T * 1.6) * 8), Y = top + 4;
      if (!soft) { vgOval(g, X, Y, 5, 5, '#c9a227'); vgInk(g, 0.75, () => vgOval(g, X, Y, 3.6, 3.6, '#bfe8f7')); rect(g, X - 1, Y - 1, 2, 3, EYE); rect(g, X + 4, Y + 4, 2, 2, '#7d5433'); rect(g, X + 6, Y + 6, 2, 2, '#7d5433'); }
      else text(g, '?', x + 9, top - 3, '#88c0d0');
      break;
    }
    case 'inquiet':
      for (let i = 0; i < n; i++) { const s = rise(i, 1.1, 10); vgInk(g, 1 - s / 12, () => { const X = x + (i % 2 ? 9 : -10); rect(g, X, top + 1 + s, 2, 2, TEAR); rect(g, X, top + s, 1, 1, TEAR); }); }
      if (!soft) for (let i = 0; i < 4; i++) rect(g, x - 5 + i * 3, top - 4 + (Math.floor(T * 6 + i) % 2), 2, 1, '#9fb6d8');
      break;
    case 'agace': case 'furieux': { // steam out of the ears; flames when furious
      for (let i = 0; i < n + 1; i++) { const s = (T * 13 + i * 4) % 12; vgInk(g, 1 - s / 12, () => rect(g, x + (i % 2 ? 7 + s * 0.6 : -9 - s * 0.6), top + 1 - s * 0.5, 2, 2, '#fff')); }
      if (soft) break;
      if (mood === 'furieux') for (let i = -2; i <= 2; i++) { const h = 3 + (Math.floor(T * 11 + i * 2.7) % 4 + 4) % 4 - Math.abs(i); rect(g, x + i * 2, top - h, 2, h + 1, '#e8743b'); rect(g, x + i * 2, top - Math.max(1, h - 2), 2, 2, '#ffd24a'); }
      else for (const [i, j] of [[0, 0], [3, 0], [0, 3], [3, 3], [1, 1], [2, 1], [1, 2], [2, 2]]) if ((i + j) % 3 || i === j) rect(g, x + 7 + i, top - 6 + j, 1, 1, '#ff4040');
      break;
    }
    case 'fier': { // dark glasses and a glint
      if (!soft) { rect(g, x - 4, top + 2, 9, 1, '#14151d'); rect(g, x - 4, top + 2, 4, 3, '#14151d'); rect(g, x + 1, top + 2, 4, 3, '#14151d'); rect(g, x - 3 + Math.floor(T * 5) % 7, top + 2, 1, 1, '#fff'); }
      const s = Math.abs(Math.sin(T * 2.4)) * (soft ? 2 : 3); vgInk(g, 0.9, () => { rect(g, x + 8 - s, top - 2, s * 2 + 1, 1, '#ffe199'); rect(g, x + 8, top - 2 - s, 1, s * 2 + 1, '#ffe199'); });
      break;
    }
    case 'perplexe':
      for (let i = 0; i < n; i++) { const a = T * 1.8 + i * 6.283 / n; text(g, '?', x - 1 + Math.cos(a) * 11, top - 5 + Math.sin(a) * 3, i % 2 ? '#c79bd8' : '#ebcb8b'); }
      break;
    case 'enthousiaste':
      for (let i = 0; i < n + 1; i++) { const a = i * 1.57 + Math.floor(T * 4) * 0.5, r = 11 + (T * 9 + i * 3) % 5, X = x + Math.cos(a) * r, Y = top + 3 + Math.sin(a) * r * 0.7, c = ['#ffd24a', '#59ffda', '#ff9ecb', '#fff'][i % 4]; rect(g, X - 1, Y, 3, 1, c); rect(g, X, Y - 1, 1, 3, c); }
      break;
    case 'triste':
      vgTears(g, x, top + 1, T, soft ? 1 : 2);
      if (!soft) { vgInk(g, 0.55, () => vgOval(g, x, b.y + 2, 9, 2, TEAR_LO)); rect(g, x - 7, top - 8, 14, 4, '#7d8499'); rect(g, x - 4, top - 10, 8, 3, '#959cb0'); for (let i = 0; i < 4; i++) rect(g, x - 6 + i * 4, top - 3 + (T * 9 + i * 2) % 5, 1, 2, TEAR_LO); }
      break;
  }
}
// The same mood as a face in a balloon, to be read from afar.
const FACES = { // skin, then the pixels of the eyes and the mouth on 9 x 8
  calme: ['#a3d8a0', '1,3 2,3 6,3 7,3 3,5 4,5 5,5'], content: ['#ffd24a', '2,2 6,2 2,4 3,5 4,5 5,5 6,4'], curieux: ['#88c0d0', '2,1 2,2 6,2 6,3 4,5 5,5 7,1'],
  inquiet: ['#b7c4e0', '2,2 6,2 2,5 3,4 4,5 5,4 6,5'], agace: ['#f0855a', '1,1 2,2 6,2 7,1 3,5 4,5 5,5'], fier: ['#ffd24a', '1,2 2,2 3,2 4,2 5,2 6,2 7,2 2,3 6,3 4,5 5,5 6,4'],
  perplexe: ['#d5a9e0', '2,2 6,1 6,2 3,5 4,5 5,4 6,4'], enthousiaste: ['#ffb84a', '2,1 1,2 2,2 3,2 6,1 5,2 6,2 7,2 2,4 3,4 4,4 5,4 6,4 3,5 4,5 5,5'], triste: ['#8fbdf0', '2,2 6,2 2,6 3,5 4,5 5,5 6,6'], furieux: ['#e0413a', '1,1 2,2 3,2 5,2 6,2 7,1 2,5 3,5 4,5 5,5 6,5 2,6 4,6 6,6'],
};
function vgBadge(g, x, y, mood, t) {
  const [skin, ink] = FACES[mood], Y = y + Math.round(Math.sin(t * 4));
  rect(g, x - 7, Y - 5, 15, 12, '#1b1d29'); rect(g, x - 6, Y - 6, 13, 14, '#1b1d29'); rect(g, x - 6, Y - 5, 13, 12, '#f4f1ea'); rect(g, x - 8, Y + 7, 3, 2, '#f4f1ea');
  rect(g, x - 4, Y - 4, 9, 10, skin); rect(g, x - 5, Y - 3, 11, 8, skin);
  for (const p of ink.split(' ')) { const [i, j] = p.split(',').map(Number); rect(g, x - 4 + i, Y - 3 + j, 1, 1, '#1a1a1a'); }
  if (mood === 'triste') rect(g, x - 2, Y + 1 + Math.floor(t * 5) % 3, 1, 2, '#3b82f6');
}
// Two streams from the eyes, and sobs to the sides. `top`: row of the head.
function vgTears(g, x, top, t, much) {
  for (const side of [-1, 1]) {
    const X = x + (side < 0 ? -3 : 3);
    rect(g, X, top + 3, 1, 4, Math.floor(t * 6) % 2 ? TEAR : TEAR_LO);
    for (let i = 0; i < much * 2; i++) {
      const u = (t * 1.5 + i / (much * 2)) % 1;
      vgInk(g, 1.2 - u, () => rect(g, X + side * (2 + u * 9), top + 2 - Math.sin(u * 3.14) * 5 + u * 8, 2, 2, TEAR));
    }
  }
}

// ─── fists on the table ─────────────────────────────────────────────────
function vgSlam(b, times = 2) {
  if (vgCalm.matches || b.trip) return;
  b.slam = { from: performance.now(), times, hits: 0, crack: vg.S.dents.get(b.name) || 0 };
}
// Where the fists fall: next to the papers, on the visible side of the table.
function vgPlace(b) {
  const { x, y } = vg.set, back = b.seat[1] <= y + 5;
  return [x + (b.seat[0] - x) * 0.8 + (b.seat[0] > x ? -10 : 10) * vgCrowd(), y + (b.seat[1] - 5 - y) * (back ? 0.56 : 0.5)];
}
function vgImpact(b) {
  const [x, y] = vgPlace(b), dust = ['#e8c79a', '#8a5a34', '#5d3a20', '#fff3c4'];
  vg.quake = performance.now() + 260;
  for (let i = 0; i < 16; i++) vg.bits.push({ kind: 'conf', x, y, vx: rnd(-36, 36), vy: rnd(-46, -12), t: 0, d: rnd(0.5, 1), c: dust[i % 4] });
  vg.bits.push({ kind: 'word', text: 'BAM!', x, y: y - 9, t: 0, d: 0.7, c: '#ffd24a' });
}
// The craters stay as long as the story does: they come from the state.
function vgCraters(g) {
  for (const b of vg.bots.values()) {
    let n = Math.min(4, vg.S.dents.get(b.name) || 0);
    if (b.slam && !b.slam.hits) n = Math.min(n, b.slam.crack - 1); // not hit yet
    if (n < 1) continue;
    const [x, y] = vgPlace(b).map(Math.round), r = 3 + n * 1.2; vgShrink(g, x, y);
    for (let i = 0; i < 4 + n; i++) { // cracks
      const a = i * 6.283 / (4 + n) + hash(b.name) % 7, l = r + 2 + hash(b.name + i) % (2 + n * 2);
      for (let k = r - 1; k < l; k++) rect(g, x + Math.cos(a + (k % 3) * 0.08) * k, y + Math.sin(a + (k % 3) * 0.08) * k * 0.55, 1, 1, '#4b2f1c');
    }
    vgOval(g, x, y, r + 1, r * 0.55 + 1, '#dba878'); vgOval(g, x, y, r, r * 0.55, '#6b4526'); vgOval(g, x, y + 0.5, r - 1, r * 0.4, '#3a2314'); vgOval(g, x, y + 1, r - 2.4, r * 0.22, '#1f120a');
    for (let i = 0; i < 2 + n; i++) rect(g, x + (hash(b.name + 'd' + i) % 15) - 7, y + (hash(i + b.name) % 7) - 3, 1, 1, '#8a5a34');
    g.restore();
  }
}
// Over the table: the arms that come down on it.
function vgSlamArms(g) {
  for (const b of vg.bots.values()) {
    if (!b.slam || (performance.now() - b.slam.from) % 620 < 372) continue;
    const [x, y] = vgPlace(b), [arm, fist, glint] = vgRages(b) ? [Qwen.paw(b.look), '#363a4b', '#61677f'] : ['#b9432f', '#cf4f38', '#e8705a'];
    for (const side of [-1, 1]) {
      const x0 = b.x + side * 6, y0 = b.y - 9, x1 = x + side * 3, n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y - y0)));
      for (let k = 0; k < n; k++) rect(g, x0 + (x1 - x0) * k / n, y0 + (y - y0) * k / n, 2, 2, arm);
      rect(g, x1 - 2, y - 2, 4, 4, fist); rect(g, x1 - 2, y - 2, 4, 1, glint);
    }
  }
}

// ─── the fight ──────────────────────────────────────────────────────────
// Around the table, outside the chairs, the short way.
function vgRing(from, to) {
  const { x, y, rx, ry } = vg.set, at = (p) => Math.atan2((p[0] - x) / (rx + 13), (y + 5 - p[1]) / (ry + 13));
  const a = at(from), out = []; let d = at(to) - a; d -= Math.round(d / 6.2832) * 6.2832;
  const n = Math.max(1, Math.ceil(Math.abs(d) * 8));
  for (let i = 0; i <= n; i++) { const k = a + d * i / n; out.push([x + (rx + 20) * Math.sin(k), y + 5 - (ry + 21) * Math.cos(k)]); }
  return out;
}
function vgRage(b, foe) {
  if (!foe || foe === b || vgCalm.matches || b.trip || foe.trip || b.arrival != null || foe.arrival != null) return false;
  const path = vgRing(b.seat, foe.seat), last = path.at(-1), before = path.at(-2) || b.seat;
  last[0] = foe.seat[0] + (before[0] < foe.seat[0] ? -14 : 14); last[1] = foe.seat[1] + 1;
  b.slam = null; b.trip = { foe, path, i: 0, stage: 'go', t: 0, blows: 0 };
  vg.bits.push({ kind: 'word', text: 'ENOUGH!', x: b.x, y: b.y - 22, t: 0, d: 1.1, c: '#ff6a5a' });
  return true;
}
function vgTripTick(b, dt) {
  const r = b.trip; r.t += dt;
  if (r.stage === 'fight') {
    if (vg.bots.get(r.foe.name) !== r.foe) r.t = 9;
    b.face = Math.sign(r.foe.x - b.x) || 1;
    if (r.t > 0.25 + r.blows * 0.38 && r.blows < 7) {
      const hit = r.blows % 3 === 2 ? b : r.foe; r.blows++; // the other strikes back
      hit.hurt = performance.now() + 330;
      vg.bits.push({ kind: 'word', text: pick(['POW!', 'BAM!', 'BONK!', 'PAF!']), x: hit.x + rnd(-6, 6), y: hit.y - 18, t: 0, d: 0.55, c: pick(['#ffd24a', '#fff', '#ff9a5a']) });
      for (let i = 0; i < 5; i++) vg.bits.push({ kind: 'conf', x: hit.x, y: hit.y - 9, vx: rnd(-40, 40), vy: rnd(-40, -8), t: 0, d: 0.5, c: '#ffd24a' });
    }
    if (r.t > 3.1) { r.stage = 'back'; r.path = vgRing([b.x, b.y], b.seat).concat([b.seat]); r.i = 0; vgFeel(r.foe, 'triste'); }
    return;
  }
  const to = r.path[r.i], dx = to[0] - b.x, dy = to[1] - b.y, d = Math.hypot(dx, dy), step = dt * (r.stage === 'go' ? 130 : 60);
  if (Math.abs(dx) > 0.5) b.face = Math.sign(dx);
  if (d > step) { b.x += dx / d * step; b.y += dy / d * step; return; }
  [b.x, b.y] = to;
  if (++r.i < r.path.length) return;
  if (r.stage === 'go') { r.stage = 'fight'; r.t = 0; return; }
  b.trip = null; [b.x, b.y] = b.seat;
}
function vgTripPose(b, t) {
  const r = b.trip;
  if (r.stage === 'fight') { const jab = Math.floor(r.t * 6) % 2; return { pose: 'stand', up: jab, tint: '#cf4f38', face: b.face, arms: b.face > 0 ? [1, jab ? 2 : -1] : [jab ? 2 : -1, 1], dx: jab ? b.face * 3 : 0 }; }
  return r.stage === 'go' ? { pose: 'walk', up: 0, panic: true, tint: '#cf4f38', face: b.face } : { pose: 'walk', up: 0, face: b.face, arms: [4, 4] };
}

// ─── fired ──────────────────────────────────────────────────────────────
// Told at the table, a cry, the box, then the door. vg.wayOut is set by the
// office: its way out crosses the whole room.
function vgFire(b) {
  const L = { name: b.name, key: b.key, look: b.look, color: b.color, i: b.i, x: b.x, y: b.y, seat: b.seat, face: 0, t: 0, alpha: 1, step: 0 };
  vg.leavers.push(L);
  vg.bits.push({ kind: 'word', text: 'FIRED!', x: L.x, y: L.y - 38, t: 0, d: 1.7, c: '#ff5a4a', big: true });
  const friend = vgRels(vg.S, b.name).find((r) => r.plus > r.minus)?.to;
  if (friend && vg.bots.has(friend)) vgFeel(vg.bots.get(friend), 'triste');
  for (const o of vg.bots.values()) if (o !== b) o.bye = performance.now() + 4200;
  return L;
}
// Back to a desk: it walks up to the office, without tears nor box.
function vgToDesk(b) {
  const L = { name: b.name, key: b.key, look: b.look, color: b.color, i: b.i, x: b.x, y: b.y, seat: b.seat, face: 0, t: 0, alpha: 1, step: 0, home: true, wait: 1.65 };
  vg.leavers.push(L);
  for (const o of vg.bots.values()) if (o !== b) o.bye = performance.now() + 3000;
  return L;
}
// The swarm is over: everybody gets up, one after the other, and goes home
// by the front door. No tears and no box, unlike the fired.
function vgGoHome() {
  if (!vg.bots.size) return;
  const all = [...vg.bots.values()], gap = Math.min(0.48, 10 / all.length);
  vg.chairs = all.map((b) => b.seat);
  all.forEach((b, i) => vg.leavers.push({ name: b.name, key: b.key, look: b.look, color: b.color, i: b.i, x: b.x, y: b.y, seat: b.seat, face: 0, t: 0, alpha: 1, step: 0, home: true, wait: 0.3 + i * gap }));
  vg.speaker = ''; vg.duel = null;
  vgPeople();
}
function vgWayOut(L) {
  const side = L.x < vg.set.x ? -1 : 1, edge = [vg.set.x + side * (vg.set.rx + 13), vg.set.y + 5];
  return vgRing([L.x, L.y], edge).concat([[side < 0 ? -14 : vg.set.w + 14, vg.set.y + 12]]);
}
function vgLeaverTick(L, dt, t) {
  L.t += dt * Math.max(1, Math.min(3, vg.speed));
  if (vgCalm.matches) { L.alpha = 0; return; }
  if (L.t < (L.wait ?? 1.65)) return;
  L.path ||= (vg.wayOut || vgWayOut)(L);
  const to = L.path[0];
  if (!to) { if (!L.out) { L.out = true; vg.atDoor?.(t); } L.alpha -= dt * 1.6; return; }
  const dx = to[0] - L.x, dy = to[1] - L.y, d = Math.hypot(dx, dy / (vg.depth || 1)), step = dt * (L.home ? 48 : 34) * vg.speed;
  if (Math.abs(dx) > 0.5) L.face = Math.sign(dx);
  if (d <= step) { [L.x, L.y] = to; L.path.shift(); }
  else { L.x += dx / d * step; L.y += dy / d * step; }
  L.step += step;
  if (L.step > 9 && !L.home) { L.step = 0; vg.bits.push({ kind: 'puddle', x: L.x + rnd(-3, 3), y: L.y, t: 0, d: 7 }); }
  vg.onWay?.(L, t);
}
// Keep the marker above the scenery, even behind a desk on the way out.
function vgStaffMarkers(g, t) {
  function mark(b, label, color) {
    const w = textW(label) + 6, x = Math.round(Math.max(w / 2, Math.min(vg.set.w - w / 2, b.x)));
    const y = Math.round(b.y - 27 - (vgCalm.matches ? 0 : Math.sin(t * 5)));
    rect(g, x - w / 2, y - 9, w, 10, '#161724');
    rect(g, x - w / 2, y - 10, w, 1, color);
    text(g, label, x - textW(label) / 2, y - 7, color);
    for (let i = 0; i < 4; i++) rect(g, x - 3 + i, y + 1 + i, 7 - i * 2, 1, color);
  }
  for (const b of vg.bots.values()) if (b.joining || b.welcome > t) mark(b, 'HIRED', '#76ffbf');
  for (const L of vg.leavers) if (!L.home && L.path && !L.out) mark(L, 'EXIT', '#ffb379');
}
function vgDrawLeaver(g, L, t) {
  if (L.home) {
    vgInk(g, L.alpha, () => {
      drawClawd(g, L.x, L.y, { look: L.look, boss: false, noShadow: L.alpha < 1, pose: L.path && !L.out ? 'walk' : 'stand', t: t + L.i, face: L.face, tie: L.color });
      nameTag(g, L.x, Math.round(L.y) + 5, L.name, L.color);
    });
    return;
  }
  const sob = Math.floor(t * 5) % 2, walk = L.path && !L.out, shock = L.t < 0.9;
  vgInk(g, L.alpha, () => {
    g.save(); g.translate(Math.round(L.x), Math.round(L.y)); g.scale(1.4, 1.4); g.translate(-Math.round(L.x), -Math.round(L.y));
    const up = shock ? 5 : 0, bb = drawClawd(g, L.x, L.y - up + (walk || shock ? 0 : sob), { look: L.look, boss: false, noShadow: L.alpha < 1, pose: shock ? 'shake' : walk ? 'walk' : 'stand', t, face: L.face, tie: L.color, tint: shock ? undefined : '#c08a80', arms: shock ? [-1, -1] : walk ? [4, 4] : [1, 1], eyes: shock ? 'x' : 'closed' });
    const x = Math.round(L.x), top = Math.round(L.y) - 9 - up;
    if (shock) { text(g, '!!', x - 3, bb.y - 6, '#fff'); g.restore(); return; }
    vgTears(g, x, top, t, 3);
    if (walk) { // its things, in a box
      const X = x + (L.face < 0 ? -10 : 1), Y = top + 5;
      rect(g, X + 1, Y - 5, 2, 5, '#3f8a4c'); rect(g, X, Y - 6, 2, 3, '#5fb06c'); rect(g, X + 3, Y - 5, 2, 3, '#5fb06c'); rect(g, X + 6, Y - 3, 3, 3, '#f4f1ea');
      rect(g, X, Y, 10, 6, '#b98a55'); rect(g, X, Y, 10, 1, '#d8ab74'); rect(g, X + 4, Y + 1, 2, 5, '#a27542');
    } else vgInk(g, 0.6, () => vgOval(g, x, L.y + 2, 6 + Math.min(6, L.t * 2), 2, TEAR_LO));
    g.restore(); nameTag(g, L.x, Math.round(L.y) + 5, L.name, L.color);
    if (walk && Math.floor(t / 1.6) % 2) text(g, 'snif', x - 7, top - 13, TEAR);
  });
}

// ─── at home, out of work ───────────────────────────────────────────────
const HOME_W = 104, HOME_H = 60;
function drawHome(g, name, color, t) {
  const h = hash(name), wall = ['#3f4a63', '#54435f', '#3f5a55', '#5f4a43'][h % 4], T = t + h % 10, sob = Math.floor(T * 4) % 2;
  rect(g, 0, 0, HOME_W, 42, wall); for (let x = 3; x < HOME_W; x += 9) rect(g, x, 0, 1, 38, shade(wall, 0.08));
  rect(g, 0, 38, HOME_W, 4, '#6e4c33'); rect(g, 0, 42, HOME_W, 18, '#80604a'); for (let y = 46; y < HOME_H; y += 5) rect(g, 0, y, HOME_W, 1, '#6d503c');
  // rain at the window
  rect(g, 7, 6, 26, 20, '#8d6544'); rect(g, 9, 8, 22, 16, '#38465f'); for (let i = 0; i < 9; i++) rect(g, 9 + (i * 5 + h) % 22, 8 + (T * 26 + i * 7) % 14, 1, 2, '#7fb4d6'); rect(g, 19, 8, 2, 16, '#8d6544');
  // a family picture, a lamp
  rect(g, 44, 7, 16, 12, '#c9a227'); rect(g, 45, 8, 14, 10, '#d9e6ee'); for (const [x, y] of [[47, 13], [52, 12], [56, 14]]) rect(g, x, y, 3, 3, BODY);
  rect(g, 88, 12, 1, 27, '#2b2e3f'); rect(g, 83, 8, 11, 6, '#ffe199'); vgInk(g, 0.12, () => vgOval(g, 88, 26, 15, 18, '#ffe199'));
  // sofa and rug
  vgOval(g, 52, 53, 44, 5, '#7a2c3d'); rect(g, 22, 28, 58, 18, '#3d5a80'); rect(g, 22, 28, 58, 2, '#5b7da8'); rect(g, 18, 33, 6, 15, '#34507a'); rect(g, 78, 33, 6, 15, '#34507a'); rect(g, 24, 40, 54, 7, '#4a6b96');
  // the one who came back, held by its other half
  const lx = 46, ly = 46 + sob;
  drawClawd(g, 64, 46, { pose: 'sit', t: T, face: -1, eyes: sob ? 'closed' : undefined, arms: [2, 3], tint: '#cf8f7a', noShadow: true });
  rect(g, 61, 34, 3, 3, '#ff9ecb'); rect(g, 65, 34, 3, 3, '#ff9ecb'); rect(g, 64, 35, 1, 1, '#d1609a'); // a bow
  drawClawd(g, lx, ly, { pose: 'sit', t: T, face: 1, eyes: 'closed', arms: [1, 1], boss: false, tie: color, tint: '#c08a80', noShadow: true });
  rect(g, 53, 41 + sob, 7, 2, '#cf8f7a'); // an arm around its shoulders
  vgTears(g, lx, ly - 9, T, 3); vgTears(g, 64, 37, T + 0.4, 1);
  // the little ones
  for (const [x, k] of [[29, 0], [82, 1]]) { const y = 55 - (Math.floor(T * 3 + k) % 2); drawMiniClawd(g, x, y, T + k); rect(g, x - 2, y - 2, 1, 2, TEAR); rect(g, x + 2, y - 2, 1, 2, TEAR); rect(g, x - 4 - (T * 6 + k) % 4, y - 4 + (T * 6 + k) % 4, 1, 1, TEAR); }
  // bills and the jobs page
  rect(g, 42, 52, 21, 7, '#5d3a20'); rect(g, 42, 52, 21, 1, '#8a5a34'); rect(g, 42, 45, 21, 9, '#f1ecd9'); text(g, 'JOBS', 45, 47, '#26283a');
  vgInk(g, 0.55, () => vgOval(g, lx, 49, 10, 1.5, TEAR_LO));
}
// Those fired, as cards; the canvases are drawn by vgHomesTick.
function vgHomes(S) {
  const l = [...S.fired.keys()].filter((n) => !S.desk.has(n) && !vg.leavers.some((L) => L.name === n));
  return l.length ? `<h3>Unemployed: ${l.length}</h3><div class="vg-homes">${l.map((n) => `<figure><canvas data-home="${esc(n)}" width="${HOME_W * RES}" height="${HOME_H * RES}" role="img" aria-label="${esc(n)} at home, crying with the family"></canvas><figcaption>${vgDot(n)}<b>${esc(n)}</b> fired${S.fired.get(n) ? ' at ' + vgHour(S.fired.get(n)).slice(0, 5) : ''}</figcaption></figure>`).join('')}</div>` : '';
}
function vgHomesTick(now, t) {
  if (now - (vg.homed || 0) < 90) return; vg.homed = now;
  for (const c of document.querySelectorAll('canvas[data-home]')) {
    if (!c.offsetParent) continue;
    const g = c.getContext('2d'); g.setTransform(RES, 0, 0, RES, 0, 0); drawHome(g, c.dataset.home, vg.hues.get(c.dataset.home) || '#d77757', vgCalm.matches ? 1 : t);
  }
}
// Its family, seen for a moment over the room.
function vgHomecoming(L) {
  const box = $('vg-homecut'); if (!box) return;
  box.innerHTML = `<b>Meanwhile, at ${esc(L.name)}'s place…</b><canvas data-home="${esc(L.name)}" width="${HOME_W * RES}" height="${HOME_H * RES}"></canvas><span>${esc(L.name)} is unemployed</span>`;
  box.hidden = false; clearTimeout(vg.homing); vg.homing = setTimeout(() => { box.hidden = true; }, 7000);
}

// ─── every frame ────────────────────────────────────────────────────────
function vgFeelTick(dt, now, t) {
  for (const b of vg.bots.values()) {
    if (b.goal && b.goal !== b.seat) { // the chairs close up, or make room
      const u = Math.min(1, dt * 4), rest = b.arrival == null && !b.trip && !b.rage;
      const s = [b.seat[0] + (b.goal[0] - b.seat[0]) * u, b.seat[1] + (b.goal[1] - b.seat[1]) * u];
      b.seat = Math.hypot(b.goal[0] - s[0], b.goal[1] - s[1]) < 0.4 ? b.goal : s;
      if (rest) [b.x, b.y] = b.seat;
    }
    if (b.feel && now > b.feel.until) b.feel = null;
    if (b.trip) vgTripTick(b, dt);
    const s = b.slam; if (!s) continue;
    const hits = Math.min(s.times, Math.floor((now - s.from + 248) / 620));
    if (hits > s.hits) { s.hits = hits; vgImpact(b); }
    if (now - s.from > s.times * 620) b.slam = null;
  }
  vgRageTick(dt);
  for (const L of vg.leavers) vgLeaverTick(L, dt, t);
  const gone = vg.leavers.filter((L) => L.alpha <= 0);
  if (gone.length) { vg.leavers = vg.leavers.filter((L) => L.alpha > 0); const fired = gone.filter((L) => !L.home).at(-1); if (fired) vgHomecoming(fired); vg.dirty = true; }
  vgHomesTick(now, t);
}
