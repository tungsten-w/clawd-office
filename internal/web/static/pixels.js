'use strict';
// Pixel drawing shared by the office and the village: projection, colours,
// font, the Clawds, the bubbles and the light of the day.

// ─── geometry ───────────────────────────────────────────────────────────
// Room footprint (world units) and low-res buffer size (logical pixels).
// The single office grows with the number of Claudes and machines.
// Front view: the back wall faces us, the floor is seen from above at an
// angle (depth y is squashed by K), height z goes straight up.
const K = 0.62;
let RW = 240, RD = 164, LW = 260, LH = 200, OX = 10, OY = 82;
function setGeometry(rw, rd) {
  RW = rw; RD = rd; OX = 10; LW = RW + 20; LH = OY + Math.ceil(RD * K) + 12;
}
const WALL = 62;                   // wall height
const CELL = 4;                    // path-finding grid cell (world units)

const P = (x, y, z = 0) => [OX + x, OY + y * K - z];

const STATES = {
  working:    { label: 'working',    color: '#f0a35e' },
  thinking:   { label: 'thinking',    color: '#c79bd8' },
  delegating: { label: 'delegating',      color: '#88c0d0' },
  waiting:    { label: 'needs input', color: '#ebcb8b' },
  idle:       { label: 'idle',        color: '#a3be8c' },
  sleeping:   { label: 'asleep',      color: '#6c7488' },
  error:      { label: 'error',       color: '#e06c75' },
};
const DESK_STATES = new Set(['working', 'thinking', 'delegating', 'error', 'waiting']);

// ─── colour helpers ─────────────────────────────────────────────────────
function hex(c) { const v = parseInt(c.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
function shade(c, f) {
  const [r, g, b] = hex(c);
  const m = (v) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return '#' + [m(r), m(g), m(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
function rnd(a, b) { return a + Math.random() * (b - a); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

// ─── pixel primitives ───────────────────────────────────────────────────
function fillPoly(g, pts, color) {
  g.fillStyle = color;
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  minY = Math.floor(minY); maxY = Math.ceil(maxY);
  const xs = [];
  for (let y = minY; y < maxY; y++) {
    const yc = y + 0.5; xs.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) xs.push(a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.round(xs[k]), x1 = Math.round(xs[k + 1]);
      if (x1 > x0) g.fillRect(x0, y, x1 - x0, 1);
    }
  }
}
// Box with top/left(front, y+d)/right(front, x+w) faces.
function box(g, x, y, z, w, d, h, top, left, right) {
  left = left || shade(top, -0.25); right = right || shade(top, -0.4);
  fillPoly(g, [P(x, y + d, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x, y + d, z)], left);
  fillPoly(g, [P(x + w, y, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x + w, y, z)], right);
  fillPoly(g, [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)], top);
}
// Rectangles on the back wall (y = 0 plane).
function wallY(g, x0, x1, z0, z1, c) { fillPoly(g, [P(x0, 0, z1), P(x1, 0, z1), P(x1, 0, z0), P(x0, 0, z0)], c); }
function px(g, x, y, c) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), 1, 1); }
function rect(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); }
// The scene is rendered at RES× its logical size: everything snaps to whole
// logical pixels, except small decorations drawn with fine() on half pixels.
const RES = 2;
function fine(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(Math.round(x * RES) / RES, Math.round(y * RES) / RES, w, h); }

// ─── 3×5 pixel font ─────────────────────────────────────────────────────
const FONT = (() => {
  const src = {
    A: '.#.#.#####.##.#', B: '##.#.###.#.###.', C: '.###..#..#...##', D: '##.#.##.##.###.', E: '####..##.#..###',
    F: '####..##.#..#..', G: '.###..#.##.#.##', H: '#.##.#####.##.#', I: '###.#..#..#.###', J: '..#..#..##.#.#.',
    K: '#.##.###.#.##.#', L: '#..#..#..#..###', M: '#.#####.##.##.#', N: '##.#.##.##.##.#', O: '.#.#.##.##.#.#.',
    P: '##.#.###.#..#..', Q: '.#.#.##.###..##', R: '##.#.###.#.##.#', S: '.###...#...###.', T: '###.#..#..#..#.',
    U: '#.##.##.##.####', V: '#.##.##.##.#.#.', W: '#.##.##.#####.#', X: '#.##.#.#.#.##.#', Y: '#.##.#.#..#..#.',
    Z: '###..#.#.#..###', 0: '####.##.##.####', 1: '.#.##..#..#.###', 2: '##...#.#.#..###', 3: '##...#.#...###.',
    4: '#.##.####..#..#', 5: '####..##...###.', 6: '.###..####.####', 7: '###..#.#..#..#.', 8: '####.#####.####',
    9: '####.####..###.', '.': '.............#.', ',': '..........#.#..', ':': '....#.....#....', '-': '......###......',
    '_': '............###', '/': '..#..#.#.#..#..', '!': '.#..#..#.....#.', '?': '##...#.#.....#.', "'": '.#..#..........',
    '(': '.#.#..#..#...#.', ')': '.#...#..#..#.#.', '+': '....#.###.#....', '#': '#.#####.#####.#', '%': '#....#.#.#....#',
    '>': '#...#...#.#.#..', '<': '..#.#.#...#...#', '=': '...###...###...', '*': '...#.#.#.#.#...', '@': '####.####...###',
    '&': '.#.#.#.#.#.#.##', '~': '.......####....', '|': '.#..#..#..#..#.', ' ': '...............', '·': '.......#.......',
    '♪': '.##.#..#.##.##.', '✓': '.....##.#.#....', '♥': '.......#.###.#.', '…': '............#.#',
  };
  const out = {};
  for (const [k, v] of Object.entries(src)) out[k] = v.padEnd(15, '.');
  return out;
})();
function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(); }
function textW(s) { return norm(s).length * 4 - 1; }
function text(g, s, x, y, c) {
  g.fillStyle = c; x = Math.round(x); y = Math.round(y);
  for (const ch of norm(s)) {
    const gl = FONT[ch] || FONT['?'];
    for (let i = 0; i < 15; i++) if (gl[i] === '#') g.fillRect(x + (i % 3), y + Math.floor(i / 3), 1, 1);
    x += 4;
  }
}
function textBig(g, s, x, y, S, c) {
  g.fillStyle = c; x = Math.round(x); y = Math.round(y);
  for (const ch of norm(s)) {
    const gl = FONT[ch] || FONT['?'];
    for (let i = 0; i < 15; i++) if (gl[i] === '#') g.fillRect(x + (i % 3) * S, y + Math.floor(i / 3) * S, S, S);
    x += 4 * S;
  }
}
// Text painted on the right back wall (y=0 plane) or left one (x=0).
function textWallY(g, s, x0, z0, c) {
  g.fillStyle = c; let x = x0;
  for (const ch of norm(s)) {
    const gl = FONT[ch] || FONT['?'];
    for (let i = 0; i < 15; i++) if (gl[i] === '#') { const [sx, sy] = P(x + (i % 3), 0, z0 - Math.floor(i / 3)); g.fillRect(Math.round(sx), Math.round(sy), 1, 1); }
    x += 4;
  }
}
const FONT_LC = {a: '....###.##.#.##', b: '#..##.#.##.###.', c: '....###..#...##', d: '..#.###.##.#.##', e: '....#.####...##', f: '.###..##.#..#..', g: '....###.#.####.', h: '#..##.#.##.##.#', i: '.#.....#..#..#.', k: '#..#.###.##.#.#', l: '##..#..#..#.###', m: '...##.####.##.#', n: '...##.#.##.##.#', o: '....#.#.##.#.#.', p: '...##.#.###.#..', r: '...#.###.#..#..', s: '....####...###.', t: '.#.###.#..#...#', u: '...#.##.##.#.##', v: '...#.##.##.#.#.', y: '...#.##.#.#.#..'};
// Pixel text on the y=0 wall keeping lowercase letters (for symbols).
function symbolWallY(g, s, x0, z0, c) {
  g.fillStyle = c; let x = x0;
  for (const ch of s) {
    const gl = FONT_LC[ch] || FONT[ch.toUpperCase()] || FONT['?'];
    for (let i = 0; i < 15; i++) if (gl[i] === '#') { const [sx, sy] = P(x + (i % 3), 0, z0 - Math.floor(i / 3)); g.fillRect(Math.round(sx), Math.round(sy), 1, 1); }
    x += 4;
  }
}

// Screen-space pixel text keeping lowercase letters.
function textLC(g, s, x, y, c) {
  g.fillStyle = c; x = Math.round(x); y = Math.round(y);
  for (const ch of s) {
    const gl = FONT_LC[ch] || FONT[ch.toUpperCase()] || FONT['?'];
    for (let i = 0; i < 15; i++) if (gl[i] === '#') g.fillRect(x + (i % 3), y + Math.floor(i / 3), 1, 1);
    x += 4;
  }
}

function trunc(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// ─── Clawd ──────────────────────────────────────────────────────────────
const BODY = '#d77757', BODY_HI = '#e38a69', BODY_LO = '#b9603f', EYE = '#1a1a1a';
const SHELL = '#f4fbff', RIM = '#a4c7fc', BOOT = '#5284ec', VISOR = '#17274b', LED = '#59ffda';
// Same 15×9 footprint and attachment points for hands, props and desk.
function codexHead(g, x, y, shell, look, blink, eyes) {
  rect(g, x + 4, y, 7, 1, shell);
  rect(g, x + 3, y + 1, 9, 6, shell);
  rect(g, x + 2, y + 2, 11, 4, shell);
  rect(g, x + 3, y + 2, 9, 5, RIM);
  rect(g, x + 4, y + 2, 7, 4, VISOR);
  rect(g, x + 3, y + 3, 9, 2, VISOR);
  for (const i of [5, 9]) {
    const u = x + i + look;
    if (blink) rect(g, u - (i === 9 ? 0 : 1), y + 4, 2, 1, '#65b9c9');
    else rect(g, u, y + (eyes === 'up' ? 2 : 3), 1, 2, eyes === 'x' ? '#ff817d' : LED);
  }
  rect(g, x + 6, y + 6, 3, 1, LED);
}
// DeepSeek: the little blue whale maid, on the same footprint.
const HAIR = '#3f63cf', HAIR_HI = '#5b80e6', TIP = '#7dbcf8', FIN = '#2f4aa8', NAVY = '#27315f', FRILL = '#f7f8ff', LACE = '#cdd5f2', SKIN = '#ffe3d6', BOW = '#43b9f5', IRIS = '#1b3fae';
// Which character plays an agent: OpenCode has its own chibi; otherwise the
// model wins over the program running it.
function lookOf(a) { return a?.provider === 'opencode' ? 'opencode' : a?.brain === 'deepseek' ? 'deepseek' : a?.provider === 'codex' ? 'codex' : ''; }
function whoOf(a) { return { deepseek: 'DeepSeek', codex: 'Codex', opencode: 'OpenCode' }[lookOf(a)] || 'Claude'; }
// ─── haloHive harness chibis (Codex and OpenCode) ───────────────────────
// Pixel maps from luniiya/haloHive apps/web/src/office/chibis.ts. Each cell is
// drawn on half a logical pixel so the 16-wide map has the same footprint as
// Clawd (15×9 logical units).
const CODEX_PAL = { D: '#1f2f8f', b: '#6f8cff', B: '#4563e6', f: '#3148b8', K: '#151a3a', c: '#62e6f5', s: '#9fb3ff' };
const CODEX_MAP = [
  '....DDD..DDD....', '..DDbbbDDbbbDD..', '.DbbBBBbbBBBBbD.', 'DbBBBBBBBBBBBBBD',
  'DBBKKKKKKKKKKBBD', 'DBKKKKKKKKKKKKBD', 'DBKKcKKKKKKKKKBD', 'DBKKKcKKKKKKKKBD',
  'DBKKcKKKKcccKKBD', 'DBKKKKKKKKKKKKBD', 'DBBKKKKKKKKKKBBD', '.DBBBBBBBBBBBBD.',
  '..DDBBBBBBBBDD..', '.DBDBBBBBBBBDBD.', '.DBDBsBssBBBDBD.', '..DDBBBBBBBBDD..',
  '...DBBDDDDBBD...', '...DDD....DDD...',
];
const OPENCODE_PAL = { k: '#24262d', h: '#f1f4f5', s: '#c9d0d4', g: '#98a2a9', G: '#737d85', K: '#14161b', i: '#4b545d', w: '#ffffff', e: '#7df3c4', E: '#3fae88' };
const OPENCODE_BODY = [
  '..kkkkkkkkkkkk..', '.khhhhhhhhhhhsk.', '.khssssssssssgk.', '.khsKKKKKKKKsgk.',
  '.khsKwwKKwwKsgk.', '.khsKeeKKeeKsgk.', '.khsKeeKKeeKsgk.', '.khsKKKKKKKKsgk.',
  '.khsiiiiiiiisgk.', 'kkhsiiiiiiiisgkk', 'kshsiiiiiiiisggk', 'kkhssssssssssgkk',
  '.ksggggggggggGk.', '..kkkkkkkkkkkk..',
];
const OPENCODE_MAP = [...OPENCODE_BODY, '...ksgk..ksgk...', '...kkkk..kkkk...'];
function mapEdit(map, rows) { return map.map((row, i) => i in rows ? rows[i] : row); }
function mapMirror(map) { return map.map((row) => [...row].reverse().join('')); }
const codexFace = (rows) => ({ 6: rows[0], 7: rows[1], 8: rows[2] });
const CODEX_BACK = mapEdit(CODEX_MAP, {
  4: 'DBBBBBBBBBBBBBBD', 5: 'DBBBBBBBBBBBBBfD', 6: 'DbBBBBBBBBBBBBfD', 7: 'DbBBBBBBBBBBBBfD',
  8: 'DBBBBBBBBBBBBffD', 9: 'DBBBBBBBBBBBBffD', 10: 'DBBBBBBBBBBBfffD', 11: '.DBfffffffffffD.',
});
const CODEX_SIDE = mapEdit(CODEX_MAP, {
  4: 'DBBBBBKKKKKKKKBD', 5: 'DBBBBKKKKKKKKKKD', 6: 'DBBBBKKcKKKKKKKD', 7: 'DBBBBKKKcKKKKKKD',
  8: 'DBBBBKKcKKcccKKD', 9: 'DBBBBKKKKKKKKKKD', 10: 'DBBBBBKKKKKKKKBD',
});
const CODEX_ARM_DOWN = ['...DBBDbbDBBD...', '...DBBDbbDBBD...', '...DDBBDDBBDD...'];
const CODEX_FRONT_WALK = [
  { torso: ['DBBDBBBBBBBBDBD.', '.DDDBsBssBBBDBD.', '..DDBBBBBBBBDBD.'], legs: ['...DBBDDDDBBDD..', '...DDD....DD....'] },
  { torso: ['DBBDBBBBBBBBDBD.', '.DDDBsBssBBBDBD.', '..DDBBBBBBBBDBD.'], legs: ['...DBBDDDDBBDD..', '...DBBD...DD....', '....DD..........'] },
  { torso: ['.DBDBBBBBBBBDBBD', '.DBDBsBssBBBDDD.', '.DBDBBBBBBBBDD..'], legs: ['..DDBBDDDDBBD...', '....DD....DDD...'] },
  { torso: ['.DBDBBBBBBBBDBBD', '.DBDBsBssBBBDDD.', '.DBDBBBBBBBBDD..'], legs: ['..DDBBDDDDBBD...', '....DD...DBBD...', '..........DD....'] },
];
const CODEX_SIDE_WALK = [
  { torso: ['...DBDbbDBBBD...', '...DDbbDBBBBD...', '...DDDDBBBBDD...'], legs: ['...DffD..DBBD...', '....DD....DDD...'] },
  { torso: CODEX_ARM_DOWN, legs: ['....DffDBBD.....', '.....DDDBBD.....', '........DD......'] },
  { torso: ['...DBBBDbbDBD...', '...DBBBBDbbDD...', '...DDBBBBDDDD...'], legs: ['...DBBD..DffD...', '....DD....DDD...'] },
  { torso: CODEX_ARM_DOWN, legs: ['....DBBDffD.....', '.....DDDffD.....', '........DD......'] },
];
function codexWalk(step, facing) {
  const side = facing === 'left' || facing === 'right';
  const fr = (side ? CODEX_SIDE_WALK : CODEX_FRONT_WALK)[step % 4];
  const head = (side ? CODEX_SIDE : facing === 'up' ? CODEX_BACK : CODEX_MAP).slice(0, 13);
  const body = facing === 'up' ? fr.torso.map((row) => row.replaceAll('s', 'B')) : fr.torso;
  const frame = [...(fr.legs.length === 2 ? ['................'] : []), ...head, ...body, ...fr.legs];
  return facing === 'left' ? mapMirror(frame) : frame;
}
function fourStep(body, legs, step, facing) {
  const along = facing === 'left' || facing === 'right';
  const under = (along ? legs.side : legs.front)[step % 4];
  const upper = along ? body.side : facing === 'up' ? body.back : body.front;
  const frame = [...(under.length === 2 ? ['................'] : []), ...upper, ...under];
  return facing === 'left' ? mapMirror(frame) : frame;
}
const OPENCODE_SIDES = {
  front: OPENCODE_BODY,
  back: mapEdit(OPENCODE_BODY, {
    3: '.khssssssssssgk.', 4: '.khsskkkkkkssgk.', 5: '.khsskggggkssgk.', 6: '.khsskgkkgkssgk.',
    7: '.khsskgiigkssgk.', 8: '.khsskggggkssgk.', 9: 'kkhsskkkkkkssgkk', 10: 'kshssssssssssggk',
  }),
  side: mapEdit(OPENCODE_BODY, {
    3: '.kggssKKKKKKKKk.', 4: '.kggssKKwwKwwKk.', 5: '.kggssKKeeKeeKk.', 6: '.kggssKKeeKeeKk.',
    7: '.kggssKKKKKKKKk.', 8: '.kggssiiiiiiiik.', 9: '.kggsskkkiiiiik.', 10: '.kggsskhskiiiik.', 11: '.kggsskkksssssk.',
  }),
};
const OPENCODE_LEGS = {
  front: [
    ['...ksgk..ksgk...', '...kkkk...kk....'],
    ['...ksgk...kk....', '...ksgk.........', '....kk..........'],
    ['...ksgk..ksgk...', '....kk...kkkk...'],
    ['....kk...ksgk...', '.........ksgk...', '..........kk....'],
  ],
  side: [
    ['..kGGk....ksgk..', '...kk.....kkkk..'],
    ['....kGGkksgk....', '.....kkkksgk....', '.........kk.....'],
    ['..ksgk....kGGk..', '..kkkk.....kk...'],
    ['....ksgkkGGk....', '.....kkkkGGk....', '.........kk.....'],
  ],
};
function codexChibiFrame(pose, step, facing) {
  if (pose === 'sleep') return mapEdit(CODEX_MAP, codexFace(['DBKKKKKKKKKKKKBD', 'DBKKccKKKKccKKBD', 'DBKKKKKKKKKKKKBD']));
  if (pose === 'work') {
    const face = mapEdit(CODEX_MAP, codexFace(['DBKKKcKKKKcKKKBD', 'DBKKKcKKKKcKKKBD', 'DBKKKcKKKKcKKKBD']));
    return step % 2 ? mapEdit(face, { 13: '.DBDBBBBBBBBDBD.', 14: 'DBBDBsBssBBBDBBD' }) : face;
  }
  if (pose === 'walk') return codexWalk(step, facing);
  return CODEX_MAP;
}
function opencodeChibiFrame(pose, step, facing) {
  if (pose === 'walk') return fourStep(OPENCODE_SIDES, OPENCODE_LEGS, step, facing);
  if (pose === 'sleep') return mapEdit(OPENCODE_MAP, { 4: '.khsKKKKKKKKsgk.', 5: '.khsKKKKKKKKsgk.', 6: '.khsKEEKKEEKsgk.' });
  if (pose === 'work') {
    const code = ['.khsieiiiiiisgk.', '.khsieeeiiiisgk.', '.khsieeeeiiisgk.', '.khsieeeeeeisgk.'][step % 4];
    const typing = mapEdit(OPENCODE_MAP, { 9: code.replace(/^./, 'k').replace(/.$/, 'k') });
    return step % 2 ? mapEdit(typing, { 8: 'kkhsiiiiiiiisgkk', 9: code.replace(/^../, 'ks').replace(/..$/, 'gk'), 10: 'kkhsiiiiiiiisgkk', 11: '.khssssssssssgk.' }) : typing;
  }
  if (pose === 'idle' && step % 8 === 7) return mapEdit(OPENCODE_MAP, { 4: '.khsKKKKKKKKsgk.', 6: '.khsKKKKKKKKsgk.' });
  return OPENCODE_MAP;
}
// Codex next to the Clawds: the same drawing half as big again. The map is
// tripled with rounded steps (scale3x), then every second pixel is kept, so
// the result still sits on the half-pixel grid of the office.
const biggerMaps = new Map();
function bigger(map) {
  const key = map.join();
  let out = biggerMaps.get(key);
  if (out) return out;
  const H = map.length, W = map[0].length, at = (x, y) => map[y]?.[x] ?? '.';
  const w = Math.round(W * 1.5), h = Math.round(H * 1.5);
  out = Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => {
    const X = c < w / 2 ? c * 2 : c * 2 + 1, Y = r * 2; // same choice on both sides: the face stays symmetric
    const x = Math.floor(X / 3), y = Math.floor(Y / 3), i = X % 3, j = Y % 3, e = at(x, y);
    const u = at(x, y - 1), d = at(x, y + 1), l = at(x - 1, y), q = at(x + 1, y);
    if (i !== 1 && j !== 1) { const s = i ? q : l, v = j ? d : u; if (s === v && (i ? l : q) !== s && (j ? u : d) !== v) return s; }
    return e;
  }).join(''));
  biggerMaps.set(key, out);
  return out;
}
// Draws a haloHive chibi with its feet at sy, centred on sx. Returns nothing.
function drawHarnessChibi(g, look, pose, step, facing, sx, sy, lift) {
  const pal = look === 'codex' ? CODEX_PAL : OPENCODE_PAL;
  const map = look === 'codex' ? bigger(codexChibiFrame(pose, step, facing)) : opencodeChibiFrame(pose, step, facing);
  const x = Math.round(sx) - map[0].length / 4, y = Math.round(sy) - map.length * 0.5 - (lift || 0);
  for (let r = 0; r < map.length; r++) {
    const row = map[r];
    for (let c = 0; c < row.length; c++) {
      const col = pal[row[c]];
      if (col) fine(g, x + c * 0.5, y + r * 0.5, 0.5, 0.5, col);
    }
  }
}
function deepseekTail(g, x, y, side, t) {
  // Behind the body, the flukes swaying slowly.
  const at = (dx, dy, w, h, c) => fine(g, side > 0 ? x + 7.5 + dx : x + 7.5 - dx - w, y + dy, w, h, c);
  const s = Math.sin(t * 2.2) > 0 ? 0.5 : 0;
  at(4.5, 6, 2, 1.5, FIN); at(5.5, 6.5, 2, 1, FIN); at(5.5, 7.5, 1.5, 0.5, TIP); at(7, 5.5 - s, 1, 1.5 + s, FIN);
  at(6, 4.5 - s, 1.5, 1, FIN); at(7.5, 4.5 - s, 1.5, 1, FIN); at(6, 4 - s, 0.5, 0.5, FIN); at(8.5, 4 - s, 0.5, 0.5, FIN);
}
function deepseekHead(g, x, y, hair, look, blink, eyes) {
  const hi = hair === HAIR ? HAIR_HI : shade(hair, 0.15);
  // Cowlick, hair, frilled headband, bows and fin ears.
  fine(g, x + 7, y - 0.5, 0.5, 0.5, hair); fine(g, x + 7, y - 1, 2, 0.5, hair); fine(g, x + 9, y - 0.5, 0.5, 0.5, hair);
  rect(g, x + 2, y + 1, 11, 5, hair); rect(g, x + 4, y + 1, 5, 1, hi);
  rect(g, x + 3, y, 9, 1, FRILL);
  for (let k = 0; k < 4; k++) fine(g, x + 4 + k * 2, y + 0.5, 0.5, 0.5, LACE);
  for (const s of [-1, 1]) {
    const at = (dx, dy, w, h, c) => fine(g, s > 0 ? x + 7.5 + dx : x + 7.5 - dx - w, y + dy, w, h, c);
    at(5.5, 1.5, 1.5, 1, FIN); at(6.5, 2, 1, 1, FIN); at(5.5, 2.5, 1, 0.5, LACE);
    at(4.5, 1, 1, 1, BOW);
    at(4.5, 5, 1, 2, TIP); at(5.5, 6, 0.5, 1, TIP);
  }
  // Face under the fringe.
  rect(g, x + 3, y + 2, 9, 3, SKIN);
  for (const dx of [3, 6.5, 11.5]) fine(g, x + dx, y + 2, dx === 6.5 ? 1.5 : 0.5, 0.5, hair);
  for (const i of [4, 10]) {
    const u = x + i + look;
    if (blink) fine(g, u - 0.5, y + 3, 2, 0.5, IRIS);
    else {
      const v = y + (eyes === 'up' ? 1.5 : 2);
      rect(g, u, y + 2, 1, 2, IRIS);
      fine(g, u, v + (eyes === 'up' ? 0.5 : 0), 0.5, 0.5, '#ffffff'); fine(g, u, y + 3.5, 1, 0.5, eyes === 'x' ? '#ff817d' : BOW);
    }
  }
  fine(g, x + 3, y + 4, 1.5, 0.5, '#ff9fae'); fine(g, x + 10.5, y + 4, 1.5, 0.5, '#ff9fae');
  if (!blink) fine(g, x + 7 + look, y + 4, 1, 0.5, '#e8707c');
  // Dress, brooch and apron.
  rect(g, x + 3, y + 5, 9, 2, NAVY);
  fine(g, x + 5.5, y + 5, 4, 0.5, FRILL); fine(g, x + 7, y + 5, 1, 1, BOW);
  rect(g, x + 5, y + 6, 5, 1, FRILL);
}
// Draws a 15×9 Clawd whose feet centre is at (sx, sy).
function drawClawd(g, sx, sy, o) {
  const x0 = Math.round(sx) - 7, yb = Math.round(sy);
  const pose = o.pose || 'stand', t = o.t || 0;
  let lift = 0, dx = 0;
  if (pose === 'walk') lift = (Math.floor(t * 7) % 2) ? 1 : 0;
  if (pose === 'hop') lift = Math.max(0, Math.round(Math.sin(t * 9) * 3));
  if (pose === 'shake') dx = (Math.floor(t * 20) % 2) ? 1 : -1;
  const seated = pose === 'sit' || pose === 'type' || pose === 'think';
  const top = yb - 9 - lift - (seated ? 0 : 0);
  const X = x0 + dx;
  const body = o.tint || ({ codex: SHELL, deepseek: HAIR }[o.look] || BODY);
  if (!o.noShadow) { g.globalAlpha = 0.28; rect(g, x0 + 2, yb - 1, 11, 2, '#000'); g.globalAlpha = 1; }
  if (o.look === 'codex' || o.look === 'opencode') {
    const facing = o.face > 0 ? 'right' : o.face < 0 ? 'left' : 'down';
    let fpose = 'idle', fstep = Math.floor(t * 2) % 8;
    if (pose === 'sleep') { fpose = 'sleep'; fstep = 0; }
    else if (pose === 'walk') { fpose = 'walk'; fstep = Math.floor(t * 8) % 4; }
    else if (pose === 'type' || pose === 'play' || pose === 'draw') { fpose = 'work'; fstep = Math.floor(t * 4) % 4; }
    drawHarnessChibi(g, o.look, fpose, fstep, facing, Math.round(sx), yb, fpose === 'idle' ? lift : 0);
    const tall = o.look === 'codex' ? 14 : 9;
    if (fpose !== 'sleep' && (o.boss || o.tie)) drawBossKit(g, Math.round(sx) - 7, yb - tall + (o.look === 'codex' ? 3 : 0), 0, o.boss, o.tie);
    return { x: Math.round(sx) - 8, y: yb - tall - 1, w: 17, h: tall + 1 };
  }
  if (pose === 'sleep') {
    if (o.look) {
      if (o.look === 'deepseek') { deepseekTail(g, X, yb - 8, 1, t); deepseekHead(g, X, yb - 7, body, 0, true); }
      else codexHead(g, X, yb - 7, body, 0, true);
      rect(g, X + 7, yb - 8, 6, 1, BOOT);
      rect(g, X + 10, yb - 9, 3, 1, BOOT);
      rect(g, X + 13, yb - 9, 2, 2, SHELL);
      return { x: X, y: yb - 9, w: 15, h: 9 };
    }
    // Curled up: flatter body, closed eyes, nightcap.
    rect(g, X + 1, yb - 6, 13, 5, body); rect(g, X + 1, yb - 6, 13, 1, BODY_HI); rect(g, X + 1, yb - 2, 13, 1, BODY_LO);
    rect(g, X + 4, yb - 4, 2, 1, EYE); rect(g, X + 9, yb - 4, 2, 1, EYE);
    fillPoly(g, [[X + 3, yb - 6], [X + 11, yb - 6], [X + 14, yb - 10]], '#4f7bd9');
    rect(g, X + 14, yb - 11, 2, 2, '#ffffff');
    return { x: X, y: yb - 11, w: 16, h: 11 };
  }
  const blink = ((t + (o.seed || 0)) % 4.2) < 0.13 || o.eyes === 'closed';
  const ex = o.face > 0 ? 1 : o.face < 0 ? -1 : 0;
  if (o.look === 'deepseek') {
    deepseekTail(g, X, top, ex > 0 ? -1 : 1, t);
    deepseekHead(g, X, top, body, ex, blink, o.eyes);
    if (!seated) {
      rect(g, X + 3, top + 7, 9, 1, NAVY); rect(g, X + 5, top + 7, 5, 1, FRILL);
      for (const [dx, w] of [[3, 2], [10, 2]]) fine(g, X + dx, top + 7.5, w, 0.5, LACE);
      // The whale printed on the apron.
      fine(g, X + 6.5, top + 7, 1.5, 0.5, HAIR); fine(g, X + 8, top + 6.5, 0.5, 0.5, HAIR);
      for (const leg of [0, 1]) {
        const up = pose === 'walk' && Math.floor(t * 7) % 2 === leg ? 0.5 : 0;
        fine(g, X + 4 + leg * 5, top + 8 - up, 2, 0.5, FRILL);
        fine(g, X + 4 + leg * 5, top + 8.5 - up, 2, 0.5, FIN);
      }
    }
  } else if (o.look === 'codex') {
    codexHead(g, X, top, body, ex, blink, o.eyes);
    if (!seated) for (const leg of [0, 1]) {
      const up = pose === 'walk' && Math.floor(t * 7) % 2 === leg ? 1 : 0;
      rect(g, X + 4 + leg * 5, top + 7, 2, 1, RIM);
      rect(g, X + 3 + leg * 6, top + 8 - up, 3, 1, BOOT);
    }
  } else {
    // legs
    if (!seated) {
      const a = pose === 'walk' && Math.floor(t * 7) % 2 === 0;
      for (const [lx, up] of [[3, a], [5, !a], [9, a], [11, !a]]) rect(g, X + lx, yb - 2 - lift + (pose === 'walk' && up ? 0 : 0), 1, (pose === 'walk' && up) ? 1 : 2, BODY_LO);
    }
    // body
    rect(g, X + 2, top, 11, 7, body);
    rect(g, X + 2, top, 11, 1, o.tint ? shade(body, 0.15) : BODY_HI);
    rect(g, X + 2, top + 6, 11, 1, o.tint ? shade(body, -0.2) : BODY_LO);
  }
  // arms
  let la = 3, ra = 3;
  if (pose === 'type' || pose === 'play') { la = Math.floor(t * 8) % 2 ? 2 : 3; ra = Math.floor(t * 8 + 1) % 2 ? 2 : 3; }
  if (pose === 'stretch') { la = ra = Math.floor(t * 1.5) % 2 ? 0 : 1; }
  if (pose === 'swing') ra = Math.floor(t * 3) % 2 ? 1 : 3;
  if (pose === 'wave') ra = Math.floor(t * 4) % 2 ? 0 : 1;
  if (pose === 'hop') { la = 1; ra = 1; }
  if (pose === 'draw') ra = 1 + (Math.floor(t * 3) % 2);
  // Panic: both claws raised and flailing (row -1 still touches the body).
  if (o.panic) { const f = Math.floor(t * 12) % 2; la = f ? -1 : 0; ra = f ? 0 : -1; }
  else if (o.arms) [la, ra] = o.arms;
  if (o.look !== 'deepseek') { rect(g, X, top + la, 2, 2, body); rect(g, X + 13, top + ra, 2, 2, body); }
  if (o.look === 'deepseek') {
    // Navy sleeves, lace cuffs and small hands.
    for (const [hand, cuff, sleeve, y] of [[0, 0.5, 1, top + la], [14.5, 14, 13, top + ra]]) {
      fine(g, X + sleeve, y, 1, 2, NAVY); fine(g, X + cuff, y, 0.5, 2, FRILL); fine(g, X + hand, y + 0.5, 0.5, 1, SKIN);
    }
  } else if (o.look === 'codex') {
    rect(g, X, top + la + 1, 2, 1, RIM);
    rect(g, X + 13, top + ra + 1, 2, 1, RIM);
  } else {
    const ey = o.eyes === 'up' ? 0 : 1;
    if (blink) { rect(g, X + 5 + ex, top + 2, 1, 1, EYE); rect(g, X + 11 + ex - 2, top + 2, 1, 1, EYE); }
    else { rect(g, X + 4 + ex, top + ey, 1, 2, EYE); rect(g, X + 10 + ex, top + ey, 1, 2, EYE); }
    if (o.eyes === 'x') { rect(g, X + 4, top + 1, 1, 1, '#fff'); rect(g, X + 10, top + 1, 1, 1, '#fff'); }
  }
  if (o.boss || o.tie) drawBossKit(g, X, top + (o.look === 'deepseek' ? 1 : 0), ex, o.boss, o.tie);
  const up = o.panic ? 2 : 1; // raised claws reach one row higher
  return { x: X - 1, y: top - up, w: 17, h: yb - top + up };
}
// The boss wears round-ish glasses and a red tie, so you spot him at once.
// Anyone with `tie = "#rrggbb"` in agents.toml gets the tie (no glasses).
function shadeHex(hex, k) {
  const n = parseInt(hex.slice(1), 16), c = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((v) => c(v).toString(16).padStart(2, '0')).join('');
}
function drawBossKit(g, X, top, ex, boss = true, tie) {
  const F = '#1b1d29';
  const T = /^#[0-9a-fA-F]{6}$/.test(tie || '') ? tie : null;
  const main = T || '#d1303d', dark = T ? shadeHex(T, 0.75) : '#a8202c', stripe = T ? shadeHex(T, 1.35) : '#f2c14e';
  if (boss) for (const lx of [X + 3 + ex, X + 9 + ex]) {
    // Frame around each eye (half-pixel lines), a faint lens glint.
    fine(g, lx - 0.5, top + 0.5, 4, 0.5, F); fine(g, lx - 0.5, top + 3, 4, 0.5, F);
    fine(g, lx - 0.5, top + 0.5, 0.5, 3, F); fine(g, lx + 3, top + 0.5, 0.5, 3, F);
    g.globalAlpha *= 0.5; fine(g, lx, top + 1, 0.5, 0.5, '#ffffff'); g.globalAlpha /= 0.5;
  }
  if (boss) fine(g, X + 6.5 + ex, top + 1.5, 2.5, 0.5, F); // bridge
  // White collar points, knot, then the tie widening down the belly.
  fine(g, X + 6, top + 3.5, 1, 0.5, '#f4f1ea'); fine(g, X + 8, top + 3.5, 1, 0.5, '#f4f1ea');
  fine(g, X + 7, top + 3.5, 1, 1, dark);
  fine(g, X + 6.75, top + 4.5, 1.5, 0.5, stripe); // stripe (gold on the boss's red tie)
  fine(g, X + 6.5, top + 5, 2, 1, main); fine(g, X + 7, top + 6, 1, 0.5, dark);
}
// Arms, eyes and facing for each boss desk task (see Bot.bossTask).
function bossPose(task, t) {
  switch (task) {
    case 'phone': return { arms: [3, 0], face: Math.floor(t / 1.7) % 3 === 0 ? 1 : 0 };
    case 'coffee': { const sip = (t % 3) < 1; return { arms: [sip ? 0 : 3, 3], eyes: sip ? 'closed' : undefined, sip }; }
    case 'read': return { arms: [3, 3], face: 0 };
    case 'stamp': { const ph = (t * 1.6) % 1; return { arms: [3, ph < 0.6 ? -1 : 3], face: 1, hit: ph >= 0.6 && ph < 0.8 }; }
    case 'monitors': return { face: Math.floor(t / 1.5) % 2 ? 1 : -1, eyes: 'up' };
    default: return null;
  }
}
// Props in the boss's claws. (X, top): the Clawd's body origin.
function drawBossProps(g, task, X, top, t, bt, look) {
  const claw = { codex: SHELL, deepseek: SKIN }[look] || BODY;
  switch (task) {
    case 'phone': {
      // Old-school handset at the right claw, curly cord down to the desk.
      rect(g, X + 13, top - 2, 2, 5, '#2b2e3f'); rect(g, X + 12, top - 2, 1, 1, '#2b2e3f'); rect(g, X + 12, top + 2, 1, 1, '#2b2e3f');
      for (let k = 0; k < 6; k++) fine(g, X + 15 + (k % 2) * 0.5, top + 3 + k, 0.5, 0.5, '#2b2e3f');
      if (Math.floor(t * 4) % 2) fine(g, X + 16, top - 3, 1, 0.5, '#f2c14e');
      break;
    }
    case 'coffee': {
      const la = bt.arms[0], mx = X - 3, my = top + la - 1;
      rect(g, mx, my, 3, 3, '#f4f1ea'); rect(g, mx, my, 3, 1, '#c9a227'); rect(g, mx - 1, my + 1, 1, 1, '#f4f1ea');
      if (!bt.sip) for (let k = 0; k < 2; k++) { const s = (t * 5 + k * 2.5) % 5; g.globalAlpha *= 0.7; fine(g, mx + 1 + Math.sin(t * 3 + k) * 0.6, my - 1 - s, 0.5, 0.5, '#e8e6f0'); g.globalAlpha /= 0.7; }
      break;
    }
    case 'read': {
      // A report held up in both claws; the page turns now and then.
      const turn = (t % 4) < 0.4;
      rect(g, X + 1, top + 3, 13, 5, '#f7f2df'); rect(g, X + 7, top + 3, 1, 5, '#d8d0b4');
      for (let k = 0; k < 3; k++) { fine(g, X + 2, top + 4 + k * 1.2, 4, 0.5, '#9aa0b4'); fine(g, X + 9, top + 4 + k * 1.2, 4, 0.5, k === 1 ? '#e06c75' : '#9aa0b4'); }
      if (turn) rect(g, X + 8, top + 2, 4, 5, '#ffffff');
      rect(g, X, top + 3, 2, 2, claw); rect(g, X + 13, top + 3, 2, 2, claw);
      break;
    }
    case 'stamp': {
      const ra = bt.arms[1], sx = X + 13, sy = top + ra + 2;
      rect(g, sx + 0.5, sy - 3, 1, 1, '#6d4c31'); rect(g, sx, sy, 2, 1, '#d1303d');
      if (bt.hit) for (const [dx, dy] of [[-2, 1], [3, 1], [-1, -1], [2, -1]]) fine(g, sx + dx, sy + dy, 1, 0.5, '#e06c75');
      break;
    }
  }
}
function drawMiniClawd(g, sx, sy, t, look) {
  const x = Math.round(sx), y = Math.round(sy);
  const step = Math.floor(t * 10) % 2;
  g.globalAlpha = 0.25; rect(g, x - 3, y, 7, 1, '#000'); g.globalAlpha = 1;
  if (look === 'deepseek') {
    rect(g, x - 2, y - 4, 5, 3, HAIR); fine(g, x - 1.5, y - 4, 4, 0.5, FRILL);
    rect(g, x - 2, y - 3, 5, 1, SKIN); rect(g, x - 3, y - 3, 1, 1, FIN); rect(g, x + 3, y - 3, 1, 1, FIN);
    rect(g, x - 1, y - 2, 3, 1, NAVY); fine(g, x, y - 2, 1, 1, FRILL);
    fine(g, x + 3, y - 1.5, 1, 0.5, FIN); fine(g, x + 3.5, y - 2, 1, 0.5, FIN);
    for (const dx of [-1, 1]) { rect(g, x + dx, y - 3, 1, 1, IRIS); rect(g, x + dx + step - (dx > 0 ? 1 : 0), y - 1, 1, 1, FIN); }
    return;
  }
  if (look === 'codex') {
    // Small blue cloud with a dark screen face and cyan >_
    rect(g, x - 2, y - 4, 5, 2, CODEX_PAL.B); rect(g, x - 3, y - 3, 7, 1, CODEX_PAL.B);
    fine(g, x - 2, y - 4.5, 2, 0.5, CODEX_PAL.b); fine(g, x + 0.5, y - 4.5, 2, 0.5, CODEX_PAL.b);
    rect(g, x - 2, y - 3, 5, 2, CODEX_PAL.K);
    fine(g, x - 1, y - 2.5, 1, 0.5, CODEX_PAL.c); fine(g, x, y - 2, 1, 0.5, CODEX_PAL.c);
    fine(g, x, y - 1.5, 1, 0.5, CODEX_PAL.c);
    rect(g, x - 2 + step, y - 1, 2, 1, CODEX_PAL.B); rect(g, x + 1 - step, y - 1, 2, 1, CODEX_PAL.B);
    return;
  }
  if (look === 'opencode') {
    // Small silver terminal with a lit lower screen.
    rect(g, x - 2, y - 4, 5, 3, OPENCODE_PAL.s); rect(g, x - 3, y - 3, 7, 1, OPENCODE_PAL.h);
    rect(g, x - 1.5, y - 3.5, 4, 2, OPENCODE_PAL.K); rect(g, x - 1.5, y - 2, 4, 0.5, OPENCODE_PAL.i);
    fine(g, x - 1, y - 3, 1, 0.5, OPENCODE_PAL.e); fine(g, x + 0.5, y - 3, 1, 0.5, OPENCODE_PAL.e);
    rect(g, x - 1.5 + step, y - 1, 1, 1, OPENCODE_PAL.g); rect(g, x + 0.5 - step, y - 1, 1, 1, OPENCODE_PAL.g);
    return;
  }
  rect(g, x - 2, y - 4, 5, 3, BODY); rect(g, x - 3, y - 3, 7, 1, BODY);
  rect(g, x - 1, y - 3, 1, 1, EYE); rect(g, x + 1, y - 3, 1, 1, EYE);
  rect(g, x - 2 + step, y - 1, 1, 1, BODY_LO); rect(g, x + 1 + step, y - 1, 1, 1, BODY_LO);
}

// ─── desk figurines (half-pixel detail), one per Claude ────────────────
const FIGURINES = 10;
function drawFigurine(g, kind, [x, y], t, busy) {
  // (x, y): bottom centre on the desk top.
  const f = (dx, dy, w, h, c) => fine(g, x + dx, y + dy, w, h, c);
  switch (kind) {
    case 0: // mini Clawd
      f(-2, -3, 4, 2.5, BODY); f(-2.5, -2, 5, 1, BODY); f(-1, -2.5, 0.5, 1, EYE); f(0.5, -2.5, 0.5, 1, EYE);
      f(-1.5, -0.5, 0.5, 0.5, BODY_LO); f(-0.5, -0.5, 0.5, 0.5, BODY_LO); f(0.5, -0.5, 0.5, 0.5, BODY_LO); f(1.5, -0.5, 0.5, 0.5, BODY_LO); break;
    case 1: // rubber duck
      f(-2, -2, 3.5, 2, '#f2c14e'); f(0, -3.5, 1.5, 1.5, '#f2c14e'); f(1.5, -3, 1, 0.5, '#f08a3c'); f(0.5, -3, 0.5, 0.5, EYE); break;
    case 2: // cactus in a pot
      f(-1.5, -1.5, 3, 1.5, '#c46f4a'); f(-0.5, -5, 1, 3.5, '#4f9a5a'); f(-1.5, -4, 1, 0.5, '#4f9a5a'); f(-1.5, -4.5, 0.5, 1, '#4f9a5a'); f(0.5, -3.5, 1, 0.5, '#4f9a5a'); f(1, -4, 0.5, 1, '#4f9a5a');
      if (Math.floor(t / 7) % 3 === 0) f(-0.5, -5.5, 1, 0.5, '#e06c75'); break;
    case 3: // robot
      f(-1.5, -2, 3, 2, '#9aa0b4'); f(-1, -4, 2, 2, '#b0b4c4'); f(-0.5, -3.5, 0.5, 0.5, '#5ad1ff'); f(0.5, -3.5, 0.5, 0.5, '#5ad1ff');
      f(-0.25, -5, 0.5, 1, '#6b7088'); f(-0.25, -5.5, 0.5, 0.5, Math.floor(t * 2) % 2 ? '#e06c75' : '#7a2b31'); break;
    case 4: // rocket
      f(-0.75, -5, 1.5, 4, '#f4f1ea'); f(-0.5, -5.5, 1, 0.5, '#e06c75'); f(-1.5, -2, 0.75, 1.5, '#e06c75'); f(0.75, -2, 0.75, 1.5, '#e06c75'); f(-0.25, -4, 0.5, 0.5, '#5ad1ff');
      if (busy) f(-0.5, -1 + (Math.floor(t * 8) % 2) * 0.5, 1, 1, '#f0a35e'); break;
    case 5: { // black cat, blinking
      f(-1.5, -2.5, 3, 2.5, '#2b2e3f'); f(-1, -4, 2, 1.5, '#2b2e3f'); f(-1, -4.5, 0.5, 0.5, '#2b2e3f'); f(0.5, -4.5, 0.5, 0.5, '#2b2e3f'); f(1.5, -1.5, 1, 0.5, '#2b2e3f');
      if ((t % 5) > 0.2) { f(-0.5, -3.5, 0.5, 0.5, '#f2c14e'); f(0.5, -3.5, 0.5, 0.5, '#f2c14e'); } break; }
    case 6: // dino
      f(-2, -2.5, 3, 2, '#5fb06c'); f(0.5, -4, 2, 1.5, '#5fb06c'); f(-3, -2, 1, 0.5, '#5fb06c'); f(-1.5, -0.5, 0.5, 0.5, '#3f8a4c'); f(0, -0.5, 0.5, 0.5, '#3f8a4c'); f(1.5, -3.5, 0.5, 0.5, EYE); break;
    case 7: { // Rubik's cube
      const cs = ['#e06c75', '#f2c14e', '#5fb06c', '#5a8fe0', '#f4f1ea', '#f0a35e'];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) f(-1.5 + i, -3 + j, 1, 1, cs[(i * 3 + j + Math.floor(t / 4)) % 6]);
      break; }
    case 8: { // lava lamp
      f(-1, -0.5, 2, 0.5, '#2b2e3f'); f(-0.75, -4.5, 1.5, 4, '#5a2b6b'); f(-0.5, -5, 1, 0.5, '#2b2e3f');
      const b = (Math.sin(t * 0.8) + 1) * 1.5; f(-0.5, -1.5 - b, 1, 1, '#f0a35e'); f(-0.25, -3.5 + b * 0.5, 0.5, 0.5, '#e06c75'); break; }
    case 9: default: // trophy
      f(-1, -0.5, 2, 0.5, '#8a6d1f'); f(-0.25, -1.5, 0.5, 1, '#c9a227'); f(-1.25, -3.5, 2.5, 2, '#f2c14e'); f(-1.75, -3.5, 0.5, 1, '#f2c14e'); f(1.25, -3.5, 0.5, 1, '#f2c14e'); f(-0.5, -3, 0.5, 0.5, '#fff6d8');
  }
}

// ─── bubbles ────────────────────────────────────────────────────────────
// Long text wraps on words (up to 3 lines of 16 chars) instead of being cut.
function wrapLines(label, n = 16, max = 3) {
  const lines = [];
  for (const word of String(label || '').split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last + ' ' + word).length <= n) lines[lines.length - 1] = last + ' ' + word;
    else lines.push(word.length > n ? trunc(word, n) : word);
  }
  if (lines.length > max) { lines.length = max; lines[max - 1] = trunc(lines[max - 1] + ' …', n); }
  return lines.length ? lines : [''];
}
function bubble(g, cx, by, label, color, opts = {}) {
  const lines = wrapLines(label);
  const tw = Math.max(...lines.map(textW)) + (opts.icon ? 5 : 0);
  const w = tw + 6, h = 3 + lines.length * 6, y = Math.round(by - h - 3);
  // Stay inside the office picture so nothing gets cropped at the edges.
  const x = Math.max(1, Math.min(LW - w - 1, Math.round(cx - w / 2)));
  rect(g, x + 1, y, w - 2, h, '#1b1d29'); rect(g, x, y + 1, w, h - 2, '#1b1d29');
  rect(g, x + 1, y + 1, w - 2, h - 2, opts.bg || '#f4f1ea');
  rect(g, Math.round(cx) - 1, y + h, 3, 1, '#1b1d29'); rect(g, Math.round(cx), y + h - 1, 1, 1, opts.bg || '#f4f1ea'); rect(g, Math.round(cx), y + h + 1, 1, 1, '#1b1d29');
  let tx = x + 3;
  if (opts.icon) { rect(g, tx, y + 3, 3, 3, color); tx += 5; }
  lines.forEach((l, i) => text(g, l, tx, y + 2 + i * 6, opts.fg || '#26283a'));
}
function nameTag(g, cx, y, s, color) {
  s = trunc(s, 16);
  const w = textW(s) + 4;
  g.globalAlpha = 0.72; rect(g, Math.round(cx - w / 2), y, w, 7, '#12131c'); g.globalAlpha = 1;
  rect(g, Math.round(cx - w / 2), y + 6, w, 1, color);
  text(g, s, Math.round(cx - w / 2) + 2, y + 1, '#e8e6f0');
}

// ─── time of day ────────────────────────────────────────────────────────
const HOUR = Number(new URLSearchParams(location.search).get('hour'));
// Local hour of the viewer (or ?hour=N for previews): drives sky and habits.
function timeOfDay(d = new Date()) { return new URLSearchParams(location.search).has('hour') ? HOUR : d.getHours() + d.getMinutes() / 60; }
// Christmas season (Nov 15 – Jan 7, viewer's local date); ?xmas=1 / ?xmas=0 forces it.
function isXmas(d = new Date()) {
  const q = new URLSearchParams(location.search).get('xmas');
  if (q !== null) return q !== '0';
  const m = d.getMonth() + 1, day = d.getDate();
  return (m === 11 && day >= 15) || m === 12 || (m === 1 && day <= 7);
}
// Weather: random but shared — it changes every few minutes and is derived
// from the clock, so every viewer sees the same sky. Seasonal odds.
// ?weather=snow|rain|storm|fog|cloudy|clear forces it.
const WEATHERS = {
  clear: { label: 'sunny', icon: '☀️', bubble: 'nice weather' },
  cloudy: { label: 'cloudy', icon: '☁️', bubble: 'so grey...' },
  rain: { label: 'rain', icon: '🌧️', bubble: 'raining...' },
  storm: { label: 'storm', icon: '⛈️', bubble: 'storm!' },
  snow: { label: 'snow', icon: '❄️', bubble: 'snowing!' },
  fog: { label: 'fog', icon: '🌫️', bubble: 'can\'t see a thing' },
};
function weatherNow(d = new Date()) {
  const q = new URLSearchParams(location.search).get('weather');
  if (q && WEATHERS[q]) return q;
  const slot = Math.floor(d.getTime() / (5 * 60 * 1000));
  const m = d.getMonth() + 1, winter = m === 12 || m <= 2 || isXmas(d), summer = m >= 6 && m <= 8;
  const table = winter ? ['snow', 'snow', 'snow', 'snow', 'snow', 'cloudy', 'clear', 'fog', 'rain']
    : summer ? ['clear', 'clear', 'clear', 'clear', 'cloudy', 'storm', 'rain', 'cloudy']
      : ['clear', 'clear', 'cloudy', 'cloudy', 'rain', 'rain', 'fog', 'storm', 'snow'];
  return table[hash('weather' + slot) % table.length];
}
// Deterministic choice so a bubble does not flicker between words.
function pick2(a, k) { return a[Math.abs(Math.floor(k)) % a.length]; }
function daylight(d = new Date()) {
  const h = Number.isFinite(HOUR) && new URLSearchParams(location.search).has('hour') ? HOUR : d.getHours() + d.getMinutes() / 60;
  if (h >= 8 && h < 18) return { night: 0, sky: ['#7fb7ef', '#cfe6ff'], phase: 'day' };
  if (h >= 6.5 && h < 8) return { night: 0.15, sky: ['#f2a65a', '#ffd9a0'], phase: 'dawn' };
  if (h >= 18 && h < 20.5) return { night: 0.2, sky: ['#5b4b8a', '#f08a5d'], phase: 'dusk' };
  // From 1 am the office lights go out: only screens and Claudes remain.
  if (h >= 1 && h < 6.5) return { night: 0.62, sky: ['#0b1030', '#1c2350'], phase: 'night', off: true };
  return { night: 0.42, sky: ['#0b1030', '#1c2350'], phase: 'night' };
}

