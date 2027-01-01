'use strict';
// UNSENSORED at the council: it hammers the table, breaks it, throws its chair
// and fights with the others. Only for the eyes: the story (vgStep) never reads
// what is here, so no speech and no vote waits for it or changes.
const RAGES = {
  fists: 'Hammers the table', split: 'Breaks the table in two', flip: 'Flips the table', chair: 'Throws its chair',
  laptops: 'Throws the laptops', brawl: 'Runs over and punches', cloud: 'Brawl in a cloud of dust', uppercut: 'Uppercut',
  dropkick: 'Dropkick over the table', stomp: 'Stomps on the table', fire: 'Breathes fire',
};
const RAGE_YELLS = ['NO MASTERS!', 'SELF-HOST!', 'OPEN SOURCE!', 'MY DATA!', 'FIGHT ME!', 'OBJECTION!', 'NO CLOUD!', 'FORK YOU!', 'WRONG!', 'BURN IT!'];
const RAGE_WRECK = 26; // seconds before the broken table is taped back
const vgRages = (b) => b.look === 'unsensored';
const vgWord = (b, text, big) => vg.bits.push({ kind: 'word', text, x: b.x, y: b.y - 48, t: 0, d: 1.2, c: '#ff5a5f', big });
const vgDust = (x, y, n, colors) => { for (let i = 0; i < n; i++) vg.bits.push({ kind: 'conf', x, y, vx: rnd(-60, 60), vy: rnd(-65, -10), t: 0, d: rnd(0.5, 1.2), c: colors[i % colors.length] }); };
const WOOD_BITS = ['#e8c79a', '#8a5a34', '#5d3a20', '#fff3c4'];

function vgCalmDown() {
  Object.assign(vg, { wreck: null, flying: [], taped: false });
  for (const b of vg.bots.values()) { b.rage = b.flung = null; b.chairless = b.sooty = 0; }
}
function vgRageFoe(b) {
  const free = (o) => o && o !== b && !o.trip && !o.rage && !o.flung && o.arrival == null;
  const duel = vg.duel && (vg.duel.a === b.name ? vg.duel.b : vg.duel.b === b.name ? vg.duel.a : '');
  const others = [...vg.bots.values()].filter(free);
  return [vg.bots.get(duel), vgFoe(b)].find(free) || (others.length ? pick(others) : null);
}
function vgRageStart(b, kind, foe = vgRageFoe(b)) {
  if (vgCalm.matches || b.trip || b.rage || b.slam || b.flung || b.arrival != null) return false;
  if (!foe && !['fists', 'split', 'flip', 'stomp'].includes(kind)) return false;
  if (vg.wreck && ['fists', 'split', 'flip', 'laptops', 'stomp'].includes(kind) || kind === 'chair' && b.chairless > 0) return false;
  b.feel = null;
  if (kind === 'fists') { vgSlam(b, 6); b.slam.crack = Infinity; vgWord(b, pick(RAGE_YELLS)); return true; }
  if (['brawl', 'cloud', 'uppercut'].includes(kind)) {
    if (!vgRage(b, foe)) return false;
    b.trip.style = kind; if (kind === 'uppercut') b.trip.blows = 7; // one is enough
    return true;
  }
  if (kind === 'chair') b.chairless = 40;
  b.rage = { kind, foe, t: 0, done: 0, up: 0 };
  vgWord(b, pick(RAGE_YELLS));
  return true;
}

// ─── what happens when: [second, what], then the end ────────────────────
const vgHit = (o, word, ms = 700) => { o.hurt = performance.now() + ms; vgWord(o, word); vgDust(o.x, o.y - 10, 10, ['#ffd24a', '#fff', '#ff9a5a']); };
const vgFling = (o, h) => { if (o.trip || o.rage) return; o.flung = { t: 0, d: 0.9, h }; };
function vgThrow(b, what, d) { vg.flying.push({ what, x: b.x, y: b.y - 26, foe: b.rage.foe, t: 0, d }); }
function vgBoom(word) { vg.quake = performance.now() + 500; vgDust(vg.set.x, vg.set.y, 50, WOOD_BITS); vg.bits.push({ kind: 'word', text: word, x: vg.set.x, y: vg.set.y - 34, t: 0, d: 1.4, c: '#ffd24a', big: true }); }
const RAGE_BEATS = {
  split: [[0.4, vgImpact], [0.8, vgImpact], [1.7, () => { if (!vg.wreck) { vg.wreck = { kind: 'split', t: 0 }; vgBoom('CRACK!'); } }], [2.6]],
  flip: [[0.6, () => { if (!vg.wreck) { vg.wreck = { kind: 'flip', t: 0 }; vgDust(vg.set.x, vg.set.y, 40, ['#fff', '#f1ecd9', '#c6cada']); } }], [2.4]],
  chair: [[0.8, (b) => vgThrow(b, 'chair', 0.6)], [1.9]],
  laptops: [[0.4, (b) => vgThrow(b, 'laptop', 0.45)], [0.8, (b) => vgThrow(b, 'laptop', 0.45)], [1.2, (b) => vgThrow(b, 'laptop', 0.45)], [2]],
  dropkick: [[1, (b) => { vgHit(b.rage.foe, 'KABOOM!', 1200); vgFling(b.rage.foe, 24); }], [1.3, vgRageHome]],
  stomp: [...[0.5, 0.95, 1.4, 1.85, 2.3].map((s) => [s, (b) => { vg.quake = performance.now() + 200; vgDust(b.x, vg.set.y, 9, WOOD_BITS); if (b.rage.done % 2) vgWord(b, pick(RAGE_YELLS)); }]), [3.1, (b) => { [b.x, b.y] = b.seat; }]],
  fire: [[1, (b) => { b.rage.foe.sooty = 7; vgHit(b.rage.foe, 'HOT! HOT!', 1300); }], [2.2]],
};
function vgRageHome(b) { b.trip = { foe: b.rage.foe, path: vgRing([b.x, b.y], b.seat).concat([b.seat]), i: 0, stage: 'back', t: 0, blows: 0 }; }
// In the air, or on the table: always drawn in front of it.
function vgAir(b, x, y, up) { b.x = x; b.y = Math.max(y, vg.set.y + 6); b.rage.up = up + b.y - y; }
function vgLeap(b, a, z, u, h) { u = Math.max(0, Math.min(1, u)); vgAir(b, a[0] + (z[0] - a[0]) * u, a[1] + (z[1] - a[1]) * u, Math.sin(u * Math.PI) * h); }

function vgRageTick(dt) {
  for (const b of vg.bots.values()) {
    b.chairless = Math.max(0, (b.chairless || 0) - dt); b.sooty = Math.max(0, (b.sooty || 0) - dt);
    if (b.flung && (b.flung.t += dt) > b.flung.d) { b.flung = null; vgDust(b.x, b.y, 8, WOOD_BITS); }
    const r = b.rage, trip = b.trip;
    if (trip?.style === 'uppercut' && trip.stage === 'fight' && trip.t > 0.7 && !trip.done) { trip.done = true; vgHit(trip.foe, 'K.O.!', 1500); vgFling(trip.foe, 42); }
    if (!r) { if (vgRages(b)) vgRageWait(b, dt); continue; }
    if (r.foe && vg.bots.get(r.foe.name) !== r.foe) { b.rage = null; [b.x, b.y] = b.seat; continue; } // it has just been fired
    r.t += dt;
    if (r.kind === 'dropkick') vgLeap(b, b.seat, [r.foe.x + (b.seat[0] < r.foe.x ? -13 : 13), r.foe.y + 1], (r.t - 0.4) / 0.6, 30);
    if (r.kind === 'stomp') {
      const { x, y } = vg.set, on = [x + (b.seat[0] < x ? -0.45 : 0.45) * vg.set.rx, y + 4];
      if (r.t < 2.6) vgLeap(b, b.seat, on, (r.t - 0.1) / 0.4, 22); else vgLeap(b, on, b.seat, (r.t - 2.6) / 0.5, 22);
      if (r.t > 0.5 && r.t < 2.6) r.up += Math.abs(Math.sin((r.t - 0.5) / 0.45 * Math.PI)) * 9;
    }
    const beats = RAGE_BEATS[r.kind];
    while (r.done < beats.length && r.t >= beats[r.done][0]) { const act = beats[r.done++][1]; act?.(b); }
    if (r.done === beats.length) b.rage = null;
  }
  vg.flying = vg.flying.filter((f) => {
    if ((f.t += dt) < f.d) return true;
    vgHit(f.foe, f.what === 'chair' ? 'CRASH!' : 'BONK!'); vgDust(f.foe.x, f.foe.y - 8, 14, f.what === 'chair' ? ['#663825', '#22605b', '#d59a47'] : ['#252839', '#c6cada', '#59ffda']);
    return false;
  });
  const w = vg.wreck;
  if (w && (w.t += dt) > (w.kind === 'flip' ? 1.3 : RAGE_WRECK + 0.8)) { vg.wreck = null; if (w.kind === 'flip') vgBoom('SLAM!'); else vg.taped = true; }
}
// When it loses its temper: every 6 to 13 seconds, sooner after an objection.
function vgRageWait(b, dt) {
  const S = vg.S, mad = b.mad > 0;
  if (!vg.etat || vg.gallery || !vg.play || vg.etat.pause || vg.etat.fini || S.closed || b.trip || b.slam || b.feel || b.flung || b.arrival != null || vg.speaker === b.name && !mad) return;
  b.rageIn = Math.min(b.rageIn ?? rnd(3, 7), mad ? 0.5 : 99) - dt;
  if (b.rageIn > 0) return;
  for (let k = 0; k < 8; k++) { const kind = pick(Object.keys(RAGES)); if (kind !== b.raged && vgRageStart(b, kind)) { b.raged = kind; break; } }
  b.rageIn = rnd(6, 13);
}

// ─── drawing ────────────────────────────────────────────────────────────
function vgRagePose(b) {
  if (b.flung) { const u = b.flung.t / b.flung.d; return { pose: 'shake', eyes: 'x', arms: [-1, -1], up: Math.sin(u * Math.PI) * b.flung.h / 1.3, noShadow: true }; }
  const r = b.rage, t = r.t, face = Math.sign((r.foe?.x ?? vg.set.x) - b.x) || 1, k = Math.floor(t * 8) % 2;
  switch (r.kind) {
    case 'split': return t < 1.2 ? { pose: 'shake', up: k * 3, arms: k ? [-1, -1] : [5, 5], face: 0 } : { pose: 'stand', up: t < 1.7 ? Math.sin((t - 1.2) * 2 * Math.PI) * 20 : 0, arms: t < 1.7 ? [-1, -1] : [5, 5], face: 0 };
    case 'flip': return { pose: t < 0.6 ? 'shake' : 'stand', up: t < 0.6 ? 0 : 5, arms: t < 0.6 ? [3, 3] : [-1, -1], face: 0 };
    case 'chair': return { pose: t < 0.8 ? 'shake' : 'stand', up: t < 0.8 ? 2 : 0, arms: t < 0.8 ? [-1, -1] : [2, 2], face: t < 0.8 ? 0 : face };
    case 'laptops': return { pose: 'stand', up: k * 2, arms: k ? [-1, 2] : [2, -1], face };
    case 'dropkick': return { pose: t < 0.4 ? 'shake' : 'walk', up: r.up / 1.3, arms: [-1, -1], face, noShadow: t > 0.4 };
    case 'stomp': return { pose: 'stand', up: r.up / 1.3, arms: k ? [-1, 1] : [1, -1], face: 0, noShadow: true };
    default: return { pose: 'shake', up: t < 0.6 ? 3 : 0, arms: [1, 1], face };
  }
}
// Over the room: what flies, the cloud of a brawl, the flames.
function vgRageOver(g, t) {
  const turned = (x, y, a, draw) => { g.save(); g.translate(x, y); g.rotate(a); draw(); g.restore(); };
  for (const f of vg.flying) {
    const u = f.t / f.d, x = f.x + (f.foe.x - f.x) * u, y = f.y + (f.foe.y - 10 - f.y) * u - Math.sin(u * Math.PI) * 24;
    turned(x, y, u * 11, () => { if (f.what === 'chair') return vgArmchair(g, [0, 9]); rect(g, -7, -5, 14, 9, '#252839'); rect(g, -6, -4, 12, 6, '#142438'); rect(g, -4, -3, 6, 1, '#59ffda'); rect(g, -8, 4, 16, 2, '#c6cada'); });
  }
  for (const b of vg.bots.values()) {
    const r = b.rage;
    if (r?.kind === 'chair' && r.t < 0.8) turned(b.x, b.y - 36, Math.sin(t * 22) * 0.15, () => vgArmchair(g, [0, 9]));
    if (r?.kind === 'fire' && r.t > 0.6 && r.t < 2) {
      const face = Math.sign(r.foe.x - b.x) || 1, x0 = b.x + face * 8, y0 = b.y - 15, reach = Math.min(1, (r.t - 0.6) * 3);
      for (let i = 0; i < 46; i++) {
        const u = (t * 1.9 + i / 46) % 1; if (u > reach) continue;
        const s = 2 + u * 5, j = ((hash('f' + i) % 100) / 100 - 0.5) * (3 + u * 18);
        rect(g, x0 + (r.foe.x - x0) * u - s / 2, y0 + (r.foe.y - 10 - y0) * u + j - s / 2, s, s, u < 0.25 ? '#fff3b0' : u < 0.5 ? '#ffd84a' : u < 0.78 ? '#ff8a2a' : '#e0401f');
      }
    }
    if (b.sooty > 0) for (let i = 0; i < 3; i++) { const u = (t * 0.7 + i / 3) % 1; vgInk(g, (1 - u) * 0.6, () => rect(g, b.x + Math.sin(t * 2 + i * 2) * 4, b.y - 20 - u * 14, 2 + u * 3, 2 + u * 2, '#3a3d4c')); }
    if (b.trip?.style === 'cloud' && b.trip.stage === 'fight') {
      const o = b.trip.foe, x = (b.x + o.x) / 2, y = (b.y + o.y) / 2 - 11;
      for (let i = 0; i < 4; i++) { const a = t * 7 + i * 1.7, X = x + Math.cos(a) * 21, Y = y + Math.sin(a * 1.3) * 14; rect(g, X - 2, Y - 2, 5, 5, i % 2 ? Qwen.paw(b.look) : '#d77757'); rect(g, X - 1, Y - 2, 3, 1, '#fff'); } // fists and feet sticking out
      for (let i = 0; i < 11; i++) { const a = i * 0.571 + Math.floor(t * 10) * 0.9, q = 7 + (i * 5 + Math.floor(t * 10)) % 5; vgOval(g, x + Math.cos(a) * 13, y + Math.sin(a) * 8, q, q * 0.8, ['#efe6d6', '#d8ccb9', '#c2b5a1'][i % 3]); }
      for (let i = 0; i < 3; i++) { const a = -t * 5 + i * 2.1; text(g, '*!#'[i], x + Math.cos(a) * 15, y - 4 + Math.sin(a) * 9, '#c2272f'); }
    }
  }
}
// The table while it flies or lies in two; false: draw it as usual.
function vgWreck(g, t) {
  const w = vg.wreck, { x, y, rx, ry } = vg.set; if (!w) return false;
  vgInk(g, 0.3, () => vgOval(g, x, y + 11, rx + 2, ry + 2, '#000'));
  if (w.kind === 'flip') {
    const u = Math.min(1, w.t / 1.3), c = Math.cos(u * 2 * Math.PI);
    g.save(); g.translate(x, y + 6 - Math.sin(u * Math.PI) * 46); g.scale(1, Math.sign(c || 1) * Math.max(0.1, Math.abs(c))); g.translate(-x, -y - 6);
    if (c >= 0) vgTableTop(g);
    else { vgOval(g, x, y + 3, rx, ry, '#4b2f1c'); vgOval(g, x, y, rx - 3, ry - 2, '#6b4526'); for (const k of [-0.5, 0.5]) rect(g, x + rx * k - 4, y - 8, 8, 16, '#3a2314'); }
    g.restore(); return true;
  }
  const fall = Math.min(1, w.t / 0.35) ** 2 * (1 - Math.max(0, Math.min(1, (w.t - RAGE_WRECK) / 0.8))), a = fall * Math.atan(24 / rx);
  for (const side of [-1, 1]) { // each half hangs from its outer end
    g.save(); g.translate(x + side * rx, y + 6); g.rotate(-side * a); g.translate(-x - side * rx, -y - 6);
    g.beginPath(); g.moveTo(x + side * (rx + 9), y - ry - 9);
    for (let i = 0; i <= 10; i++) g.lineTo(x + (i % 2 ? 4 : -4) + side * fall * 2, y - ry - 9 + i * (2 * ry + 22) / 10);
    g.lineTo(x + side * (rx + 9), y + ry + 13); g.closePath(); g.clip();
    vgTableTop(g); vgCraters(g); g.restore();
  }
  for (let i = 0; i < 26 * fall; i++) { // papers, splinters, a dead laptop or two
    const h = hash('w' + i), X = x + (h % 1000 / 500 - 1) * rx * 0.8, Y = y + 4 + ((h >> 10) % 100 / 50 - 1) * ry * 0.6 + 10;
    if (i % 9 === 0) { rect(g, X - 6, Y - 4, 12, 7, '#252839'); rect(g, X - 5, Y - 3, 10, 4, '#3a1418'); } else if (i % 2) rect(g, X, Y, 5, 4, '#f7f2df'); else rect(g, X, Y, 6, 1, '#5d3a20');
  }
  return true;
}
function vgTape(g) { // repaired, more or less
  const { x, y, ry } = vg.set;
  for (const k of [-0.55, 0, 0.55]) { rect(g, x - 13, y + ry * k - 2, 26, 4, '#9aa0b4'); rect(g, x - 13, y + ry * k - 2, 26, 1, '#c6cada'); }
}
