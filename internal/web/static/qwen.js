'use strict';
// Qwen: a capybara in a T-shirt with the star of the logo, drawn for this
// project after the Qwen mascot. One character, dressed for each model
// (qwen3.8-max, qwen4-35b-a3b...). About 32×34 cells of half a logical pixel,
// like DeepSeek. Frames are composed once each, then copied.
const Qwen = (() => {
// Qwen: a capybara in a white T-shirt with the Qwen star. Same scale as the
// DeepSeek chibi (about 32×34 cells), drawn part by part on a 48×50 grid.
// qwenGrid(options) returns { w, h, px } where px[y*w+x] is a colour or null.
const QW = 48, QH = 50, CX = 24; // the body is centred between columns 23 and 24
const QC = { K: '#2b1d1a', T: '#c4a77a', t: '#d8c199', d: '#a98c61', B: '#ae815c', b: '#8d6446', i: '#d19c80',
  N: '#140d0c', W: '#ffffff', w: '#d9d9ee', P: '#615ced', p: '#3a348f', L: '#a5a1ff', pink: '#ee9a88',
  gold: '#ffc83d', goldD: '#d9932a', red: '#e4475b', blue: '#7cc4f0', steel: '#c3c8d8', steelD: '#7d8399', dark: '#262a3d', screen: '#8ff0d2', orange: '#ff9a3c', leaf: '#57a55a' };
// The evil twin of Qwen4 (UNSENSORED): the same capybara, in black with red eyes.
const EVIL = { K: '#0f1017', T: '#4b5066', t: '#61677f', d: '#363a4b', B: '#2e3240', b: '#20232e', i: '#ff5a5f', N: '#0a0b10', eye: '#ff5a5f' };
const furOf = (fur) => ({ ...QC, ...fur });
// The star of the logo: three folded bands around a triangle.
const QWEN_STAR = ['...PPP...', 'PPPPPPPPP', 'PWWWWWWWP', 'PPWPPPWPP', '.PPWPWPP.', 'PPPPWPPPP', 'PPPPPPPPP', '...PPP...'];
const OUTFITS = {
  tee: { shirt: QC.W, shade: QC.w, star: 'violet' },
  evil: { shirt: '#d23b45', shade: '#9a2530', star: 'white', hood: true },
  hoodie: { shirt: '#615ced', shade: '#4640b8', star: 'white', hood: true },
  bare: { bare: true },
  dark: { shirt: '#2a2747', shade: '#1b1932', star: 'violet' },
  suit: { shirt: '#353b57', shade: '#252a41', suit: true },
  lab: { shirt: '#ffffff', shade: '#d3dbe8', lab: true },
  stripes: { shirt: '#ffffff', shade: '#d9d9ee', stripes: true },
  kimono: { shirt: '#8f8bff', shade: '#615ced', kimono: true },
};
function qwenGrid(o = {}, QC = furOf(o.fur)) {
  const px = new Array(QW * QH).fill(null);
  const view = o.view || 'front', fit = OUTFITS[o.outfit || 'tee'], dy = o.dy || 0;
  const flip = view === 'left', side = view === 'left' || view === 'right', back = view === 'back';
  const at = (x, y) => y * QW + (flip ? QW - 1 - x : x);
  const set = (x, y, c) => { if (c && x >= 0 && x < QW && y >= 0 && y < QH) px[at(x, y)] = c; };
  // A part: its cells, then an outline all around that covers what is behind.
  const part = (cells, line = QC.K) => {
    const has = new Set(cells.map(([x, y]) => x + ',' + y));
    if (line) for (const [x, y] of cells) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!has.has((x + a) + ',' + (y + b))) set(x + a, y + b, line);
    for (const [x, y, c] of cells) set(x, y, c);
  };
  // rows: [first column, last column] from line y down; tone picks the shade.
  const spans = (y, rows, tone) => rows.flatMap(([a, b], j) => Array.from({ length: b - a + 1 }, (_, i) => [a + i, y + j, tone(i, j, b - a + 1, rows.length)]));
  const sym = (hw) => hw.map((n) => [CX - n, CX - 1 + n]);
  const stamp = (x, y, rows, pal = {}, line) => part(rows.flatMap((r, j) => [...r].flatMap((k, i) => k === '.' || k === ' ' ? [] : [[x + i, y + j, pal[k] || QC[k]]])), line);
  const paint = (x, y, rows, pal = {}) => stamp(x, y, rows, pal, null);

  const hy = (o.loaf ? 26 : 12) + dy, by = 29 + dy; // first line of the head and of the body
  const skinB = (i, j, w, h) => j >= h - 1 ? QC.b : QC.B;
  if (o.behind) o.behind({ stamp, paint, part, spans, set, hy, by });

  const step = o.step ?? -1;
  if (o.loaf) {
    // Lying down: a round back to the right, the head laid on the floor.
    const rows = [[2, 13], [0, 16], [-2, 18], [-3, 19], [-4, 19], [-4, 20], [-4, 20], [-4, 20], [-4, 20], [-4, 20], [-4, 19]].map(([a, b]) => [CX + a, CX + b]);
    part(spans(33, rows, (i, j, w, h) => { const x = i + rows[j][0]; return x > CX + 11 ? (j >= h - 2 ? QC.d : QC.T) : x === CX + 11 ? QC.K : j >= h - 2 ? fit.shade : fit.shirt; }));
    part(spans(41, [[CX + 13, CX + 18], [CX + 13, CX + 19], [CX + 13, CX + 19]], skinB));
  } else {
  // ── feet ──
  const fy = by + 12;
  const foot = (x, up) => part(spans(fy - up, [[x, x + 4], [x, x + 4], [x, x + 4]].slice(0, 3), skinB));
  if (!o.noLegs) {
    if (side && step >= 0) { const s = [[-7, 0, 3, 0], [-3, 1, -1, 0], [2, 0, -6, 0], [-1, 0, -3, 1]][step % 4]; foot(CX + s[0], s[1]); foot(CX + s[2], s[3]); }
    else { foot(CX - 8, step === 1 ? 2 : 0); foot(CX + 3, step === 3 ? 2 : 0); }
  }
  // ── body ──
  const skin = (i, j, w, h) => i >= w - 2 ? QC.d : QC.T;
  const cloth = (i, j, w) => i >= w - 2 ? fit.shade : fit.shirt;
  const hw = side ? [6, 7, 7, 7, 7, 8, 8, 8, 8, 8, 8, 8, 7] : [7, 8, 8, 9, 9, 9, 9, 9, 9, 9, 9, 9, 8];
  part(spans(by - 1, sym(hw), fit.bare ? (i, j, w) => i >= w - 2 ? QC.d : j > 2 && i > 3 && i < w - 5 ? QC.t : QC.T : skin));
  if (!fit.bare) {
    const long = fit.lab || fit.kimono ? 12 : 10;
    part(spans(by - 1, sym(hw).slice(0, long), cloth));
    for (let x = CX - hw[9]; x < CX + hw[9]; x++) if (px[at(x, by + long - 2)]) set(x, by + long - 2, fit.shade);
    const star = () => {
      const white = fit.star === 'white', x = side ? CX - 1 : CX - 4, pal = white ? { P: '#ffffff', p: '#ffffff', W: fit.shirt } : { P: QC.P, p: QC.p, W: o.outfit === 'dark' ? '#ffffff' : '#ffffff' };
      if (!back) paint(x, by, side ? QWEN_STAR.map((q) => q.slice(0, 8)) : QWEN_STAR, pal);
    };
    if (fit.star) star();
    if (back && fit.star) { set(CX - 1, by + 3, fit.shade); set(CX, by + 3, fit.shade); }
    if (!back && !side) {
      if (fit.suit) { paint(CX - 4, by, ['WWWWWWWW', '.WWWWWW.', '.WWWWWW.', '..WWWW..', '..WWWW..', '...WW...', '...WW...']); }
      if (fit.lab) { paint(CX - 3, by, ['LLLLLL', 'LLLLLL', '.LLLL.', '.LLLL.', '..LL..', '..KK..', '..KK..', '..KK..', '..KK..']); paint(CX + 4, by + 4, ['PP', 'ww']); }
      if (fit.stripes) for (const j of [1, 3, 5, 7]) for (let x = CX - 9; x < CX + 9; x++) if (px[at(x, by + j)] === fit.shirt || px[at(x, by + j)] === fit.shade) set(x, by + j, QC.P);
      if (fit.kimono) { paint(CX - 4, by, ['W.....WW', '.W...WW.', '..W.WW..', '...WW...', '..WW....']); for (let x = CX - 9; x < CX + 9; x++) { set(x, by + 5, QC.p); set(x, by + 6, QC.p); } }
      if (fit.hood) { paint(CX - 3, by + 0, ['W....W']); }
    }
  }
  if (o.tie && !side && !back) stamp(CX - 1, by, ['RR', 'rr', 'RR', 'RR', 'RR', 'RR', 'rr'], { R: o.tie[0], r: o.tie[1] }, null);

  }
  // ── arms ──: the sleeve, then the paw.
  const hx = o.loaf ? -7 : 0;
  const arm = (s, how) => {
    const m = (x) => s < 0 ? CX - 1 - x : CX + x; // mirror
    const blob = (cells, tone) => part(cells.map(([x, y]) => [m(x), y, tone(x, y)]));
    const box = (x, y, rows) => rows.flatMap((r, j) => [...r].flatMap((k, i) => k === '#' ? [[x + i, y + j]] : []));
    const P = { // [paw x, y, rows, sleeve x, y, rows] measured from the centre
      out: [[11, 3, ['.##.', '####', '####', '.###']], [7, 0, ['###..', '#####', '.####', '..##.']]],
      down: [[10, 4, ['###', '###', '###', '##.']], [8, 0, ['##..', '####', '####', '.###']]],
      up: [[12, -8, ['.##.', '####', '####', '###.', '##..']], [8, -3, ['..##', '####', '####', '###.']]],
      wave: [[13, -7, ['.##.', '####', '####', '###.', '##..']], [8, -2, ['..##.', '#####', '####.', '##...']]],
      fwd: [[4, 5, ['####', '####', '.##.']], [7, 1, ['###', '###', '###', '##.']]],
      chin: [[4, -1, ['###.', '####', '.###']], [7, 1, ['.##', '###', '###', '##.']]],
      hip: [[7, 5, ['###.', '####', '.###']], [9, 0, ['##.', '###', '###', '###']]],
      hug: [[2, 3, ['####', '####', '.###']], [6, 1, ['####', '####', '###.']]],
    }[how];
    if (!P) return;
    const draw = [() => blob(box(P[0][0], by + P[0][1], P[0][2]), (x, y) => QC.B), () => blob(box(P[1][0], by + P[1][1], P[1][2]), () => fit.bare ? QC.B : s > 0 ? fit.shade : fit.shirt)];
    if (how === 'fwd' || how === 'hug' || how === 'chin') draw.reverse();
    draw.forEach((f) => f());
  };
  if (o.loaf) { /* paws under the chin */ } else if (side) {
    const a = step >= 0 ? [2, 0, -3, 0][step % 4] : 0;
    if (o.armR !== 'none') { part(spans(by + 4, [[CX - 6 + a, CX - 4 + a], [CX - 6 + a, CX - 4 + a], [CX - 5 + a, CX - 4 + a]], skinB)); part(spans(by + 1, [[CX - 6, CX - 4], [CX - 6, CX - 3], [CX - 6 + (a >> 1), CX - 3 + (a >> 1)]], () => fit.bare ? QC.B : fit.shade)); }
  } else if (o.armsOver !== true) { arm(-1, o.armL || 'out'); arm(1, o.armR || 'out'); }
  if (o.mid) o.mid({ stamp, paint, part, spans, set, hy, by });

  // ── head ──
  { const CX = 24 + hx;
  const sym = (hw) => hw.map((n) => [CX - n, CX - 1 + n]);
  const ear = (x, r) => { stamp(x, hy - 1, r ? ['.###.', '#####', '#ii##', '#ii##', '.###.'] : ['.###.', '#####', '##ii#', '##ii#', '.###.'], { '#': QC.B, i: back ? QC.B : QC.i }); };
  const tuft = (x) => stamp(x, hy - 4, ['...##.', '#.###.', '#####.', '.####.', '.###..'], { '#': QC.T });
  if (side) {
    ear(CX - 8, true); tuft(CX - 2);
    const rows = [[-6, 4], [-8, 6], [-9, 7], [-10, 8], [-10, 9], [-11, 9], [-11, 9], [-11, 10], [-11, 10], [-11, 10], [-11, 10], [-11, 10], [-11, 10], [-10, 9], [-9, 8], [-7, 6]].map(([a, b]) => [CX + a, CX + b]);
    part(spans(hy, rows, (i, j, w, h) => j >= h - 1 || i < 2 ? QC.d : j < 2 ? QC.t : QC.T));
    part(spans(hy + 6, [[5, 11], [4, 13], [4, 14], [4, 14], [4, 14], [4, 14], [4, 13], [5, 12]].map(([a, b]) => [CX + a, CX + b]), (i, j, w, h) => j === h - 1 ? QC.b : QC.B));
    stamp(CX + 11, hy + 6, ['NNN', 'NNN', '.NN'], {}, null); set(CX + 12, hy + 6, '#6b5650');
    if (o.mouth === 'open') paint(CX + 9, hy + 11, ['RRRR', '.RR.'], { R: '#a83a48' }); else paint(CX + 9, hy + 11, ['K...', '.KKK'], {});
    ear(CX - 7, true);
    face(CX - 2, null);
    set(CX - 9, hy + 9, QC.K); set(CX - 8, hy + 9, QC.K); set(CX - 9, hy + 11, QC.K); set(CX - 8, hy + 11, QC.K);
  } else {
    ear(CX - 12, false); ear(CX + 7, true); tuft(CX - 3);
    part(spans(hy, sym([6, 8, 9, 10, 10, 11, 11, 11, 12, 12, 12, 12, 12, 12, 11, 10, 8]), (i, j, w, h) => j >= h - 1 || i >= w - 2 ? QC.d : j < 2 && i < w - 6 ? QC.t : QC.T));
    if (back) { paint(CX - 1, hy + 4, ['d', 'd', 'd']); paint(CX + 2, hy + 3, ['d', 'd']); paint(CX - 4, hy + 3, ['d', 'd']); part([[CX - 1, by + 9, QC.B], [CX, by + 9, QC.B]]); }
    else {
      // Whisker marks on the edge of the cheeks, as on the mascot.
      for (const j of [9, 11]) for (const x of [-13, -12, 11, 12]) set(CX + x, hy + j, QC.K);
      const m = o.look || 0;
      part(spans(hy + 6, [[-2, 1], [-3, 2], [-4, 3], [-4, 3], [-4, 3], [-4, 3], [-4, 3], [-4, 3], [-3, 2]].map(([a, b]) => [CX + a + m, CX + b + m]), (i, j, w, h) => j >= h - 1 ? QC.b : QC.B));
      paint(CX - 2 + m, hy + 6, ['NgNN', 'NNNN', '.NN.'], { g: '#6b5650' });
      const mouths = { cat: ['..KK..', '..KK..', '.K..K.'], open: ['..KK..', '.KKKK.', '.KRRK.', '..KK..'], smile: ['..KK..', 'K.KK.K', '.K..K.'], o: ['......', '..KK..', '..KK..'], flat: ['..KK..', '......', '.KKKK.'], wavy: ['..KK..', '.K..K.', 'K.KK.K'] };
      paint(CX - 3 + m, hy + 9, mouths[o.mouth || 'cat'], { R: '#d9596a' });
      face(CX - 9 + m, CX + 5 + m);
    }
  }
  function face(l, r) {
    // Eyes: [left], the right one is its mirror.
    const E = {
      grumpy: ['KK..', 'KKKK', '..KK'], open: ['.KK.', '.gK.', '.KK.', '.KK.'], up: ['.gK.', '.KK.', '.KK.'], closed: ['....', 'K..K', '.KK.'], happy: ['.KK.', 'K..K', 'K..K'],
      sleepy: ['....', '....', 'KKKK'], x: ['K..K', '.KK.', '.KK.', 'K..K'], wide: ['WWWW', 'WKKW', 'WKKW', 'WWWW'], angry: ['KK...', '.KKK.', '.gKK.', '..KK.'],
      sad: ['..KK', '.K..', '.KK.', '.gK.'], heart: ['R.R.', 'RRRR', '.RR.'], star: ['.KK.', 'KWWK', 'KWKK', 'KKKK', '.KgK'], half: ['KKKK', '.gK.', '.KK.'], wink: ['....', 'KKKK'],
    };
    const pal = { K: QC.eye || QC.K, g: '#ffffff', R: QC.red, Y: QC.gold, V: QC.p };
    const mir = (rows) => rows.map((s) => [...s].reverse().join(''));
    const draw = (x, name, m) => { const e = E[name] || E.grumpy; paint(m ? x + 4 - e[0].length : x, hy + 5, m ? mir(e).map((s) => name === 'heart' || name === 'star' ? s.trimStart() : s) : e, pal); };
    const e = o.eyes || 'grumpy';
    if (l !== null) draw(l, side ? e : e, side && true && e !== 'heart' ? true : false);
    if (r !== null) draw(r, e === 'wink' ? 'open' : e, true);
    if (o.blush && !side) for (const x of [CX - 10, CX + 7]) paint(x, hy + 10, ['RRR'], { R: QC.pink });
  }
  }
  if (o.armsOver) { arm(-1, o.armL || 'out'); arm(1, o.armR || 'out'); }
  if (o.front) o.front({ stamp, paint, part, spans, set, hy, by });
  return { w: QW, h: QH, px };
}

const V = QC.P, T2 = (f) => f & 1;
const PROPS = {
  crown: (k) => k.stamp(18, k.hy - 7, ['Y....Y....Y', 'YY..YYY..YY', 'YYYYYYYYYYY', 'YYRYYPYYRYY', 'yyyyyyyyyyy'], { Y: QC.gold, y: QC.goldD, R: QC.red, P: V }),
  flame: (k, f) => k.stamp(18, k.hy - 10, [T2(f) ? '......o.....' : '.....o......', '....oo...o..', '.o..ooo..o..', '.oo.ooo.oo..', '.ooooooooo.o', 'ooooyyoooooo', 'oooyyyyooyoo', '.ooyywyyyoo.', '..oyywwyyo..'], { o: '#ff8a2a', y: QC.gold, w: '#ffffff' }, '#8a2a12'),
  cap: (k) => { k.stamp(13, k.hy - 5, ['.....VVVVVVVVV......', '...VVVVVVVVVVVVV....', '..VVVVVVWWVVVVVVV...', '..VVVVVVVVVVVVVVV...'], { V }); k.stamp(11, k.hy - 1, ['pppppppppppppppppppp'], { p: QC.p }); },
  glasses: (k) => { for (const x of [13, 28]) k.paint(x, k.hy + 4, ['KKKKKKK', 'K.....K', 'K.....K', 'K.....K', 'K.....K', 'KKKKKKK']); k.paint(20, k.hy + 5, ['KKKKKKKK']); },
  phones: (k) => { k.stamp(15, k.hy - 3, ['..PPPPPPPPPPPPPP..', 'PPP............PPP'], { P: QC.dark }); for (const x of [9, 35]) k.stamp(x, k.hy + 4, ['VVVV', 'VLVV', 'VLVV', 'VLVV', 'VVVV', 'VVVV'], { V, L: QC.L }); },
  yuzu: (k) => { k.stamp(20, k.hy - 7, ['...GG...', '..OOOO..', '.OoOOOO.', '.OOOOOO.', '.OOOOOO.', '..OOOO..'], { O: QC.orange, o: '#ffd08a', G: QC.leaf }); },
  towel: (k) => k.stamp(15, k.hy - 3, ['.WWWWWWWWWWWWWWWW.', 'WWWWWWWWWWWWWWWWww', 'VVVVVVVVVVVVVVVVVV', 'WWWWWWWWWWWWWWWWww'], { V: QC.L }),
  nightcap: (k, f) => { k.stamp(9, k.hy - 5, ['........VVVVVV..', '.....VVVVVVVVVVV', '...VVVLVVVVVLVVV', '..VVVVVVVLVVVVV.', '.WWWWWWWWWWWWWW.', '.WWWWWWWWWWWWWw.'], { V, L: QC.L }); k.stamp(25, k.hy - 4 + T2(f >> 1), ['WWW', 'WWW', '.Ww']); },
  antenna: (k, f) => k.stamp(30, k.hy - 8, ['.G.', 'GGG', '.G.', '.K.', '.K.', '.K.', '.K.'], { G: T2(f) ? '#8dfc9b' : '#3fae58' }, null),
  scarf: (k) => { k.stamp(15, k.by - 2, ['VVVVLLVVVVLLVVVVLL', 'VVVVLLVVVVLLVVVVLL', '.VVVLLVVVVLLVVVVL.'], { V, L: QC.L }); k.stamp(27, k.by + 1, ['VVV', 'LLL', 'VVV', 'VVV', 'LLL', 'V.V'], { V, L: QC.L }); },
  laptop: (k, f) => { k.stamp(15, k.by + 3, ['SSSSSSSSSSSSSSSSSS', 'SSSSSSSSSSSSSSSSSS', 'SSSSSSSSVVSSSSSSSS', 'SSSSSSSVVVVSSSSSSS', 'SSSSSSSSVVSSSSSSSS', 'SSSSSSSSSSSSSSSSSS', 'ssssssssssssssssss'], { S: QC.steel, s: QC.steelD, V }); },
  cape: (k, f) => k.part(k.spans(k.by - 1, Array.from({ length: 13 }, (_, j) => [14 - Math.min(5, j >> 1) - (j > 8 ? T2(f >> 1) : 0), 33 + Math.min(5, j >> 1) + (j > 8 ? T2(f >> 1) : 0)]), (i, j, w) => j > 10 ? QC.gold : i < 3 || i > w - 4 ? QC.p : V)),
  capeKnot: (k) => { k.stamp(16, k.by - 1, ['VVV.........VVVV'], { V }); k.stamp(22, k.by - 1, ['YYYY', '.YY.'], { Y: QC.gold }); },
};

const sideCap = (k) => k.stamp(14, k.hy - 5, ['...VVVVVVVV...', '..VVVVVVVVVV..', '.VVVVWWVVVVV..', '.VVVVVVVVVVVVVVVVV'], { V });
const pY = { Y: QC.gold };
// What each model wears. head and back follow it everywhere; rest is what it
// carries when it stands still.
const MODELS = {
  'qwen3.7-plus': { outfit: 'hoodie', rest: { front: (k, f) => k.stamp(38, k.hy - 3 - T2(f >> 1), ['..YY..', '..YY..', 'YYYYYY', 'YYYYYY', '..YY..', '..YY..'], pY) } },
  'qwen3.8-flash': { head: (k, f, side) => (side ? sideCap : PROPS.cap)(k), walk: (k, f) => { k.stamp(3 + T2(f), k.hy + 4, ['..YYY', '.YYY.', 'YYYYY', '..YY.', '.YY..', '.Y...'], pY); k.paint(2 - T2(f), k.by + 1, ['LLLLLL', '......', '.LLLL.', '......', 'LLLLLL']); } },
  'qwen3.8-max': { head: PROPS.crown, rest: { armL: 'hip', armR: 'hip' } },
  'qwen4-35b-a3b': { outfit: 'dark', back: PROPS.antenna, rest: { armL: 'fwd', armR: 'fwd', armsOver: true, mid: (k, f) => k.stamp(18, k.by + 1, ['SSSSSSSSSSSS', 'SKKKKKKKKKKS', 'SK' + (T2(f) ? 'G' : 'g') + 'KKKLLLLKS', 'SKKKKKKKKKKS', 'SK' + (T2(f >> 1) ? 'G' : 'g') + 'KKKLLLLKS', 'SKKKKKKKKKKS', 'ssssssssssss'], { S: QC.steel, s: QC.steelD, G: '#8dfc9b', g: '#3fae58', K: QC.dark, L: QC.L }) } },
  unsensored: { fur: EVIL, outfit: 'evil', eyes: 'angry', mouth: 'smile', high: 22, head: PROPS.flame, rest: { armR: 'up', front: (k, f) => k.stamp(39, k.hy - 4 + T2(f >> 1), ['...yyy', '..yyy.', '.yyy..', 'yyyyyy', '..yyy.', '.yyy..', '.yy...', '.y....'], { y: QC.gold }, '#6b4a08') } },
  'qwen4-max': { head: (k, f, side) => { PROPS.crown(k); if (!side) PROPS.capeKnot(k); }, back: PROPS.cape, rest: { armL: 'hip' } },
  'qwen3-embedding-8b': { outfit: 'lab', head: (k, f, side) => { if (!side) PROPS.glasses(k); }, rest: { front: (k, f) => { const y = 2 + T2(f >> 1); for (let i = 0; i < 6; i++) k.set(38 + i, y + 4 + i, QC.L); for (let i = 0; i < 7; i++) k.set(37, y + 5 + i, QC.L); for (const [x, j, c] of [[36, 2, V], [42, 9, QC.gold], [36, 12, QC.red]]) k.stamp(x, y + j, ['CCC', 'CCC', 'CCC'], { C: c }); } } },
};
// Its own short scenes, under the names of the stickers (MOMENTS in app.js).
const SCENES = {
  coffee: (f) => ({ eyes: 'closed', armL: 'fwd', armR: 'fwd', armsOver: true, mid: (k) => k.stamp(20, k.by, ['WWWWWWWW..', 'WWWVVWWWWW', 'WWVVVVWW.W', 'WWWVVWWWWW', 'WWWWWWWW..', '.WWWWWW...'], { V }), front: (k) => { for (const x of [21, 25]) k.paint(x + T2(f >> 1), k.by - 4, ['w', '.', 'w']); } }),
  onsen: (f) => ({ outfit: 'bare', bare: true, eyes: 'closed', blush: true, noLegs: true, dy: 4, armL: 'none', armR: 'none', front: (k) => { PROPS.towel(k); k.stamp(21, k.hy - 9, ['..GG..', '.OOOO.', 'OoOOOO', 'OOOOOO', '.OOOO.'], { O: QC.orange, o: '#ffd08a', G: QC.leaf }); k.stamp(4, 35, [T2(f >> 1) ? '..WWWBBBBWWWWBBBBBBWWWBBBBBWWWWBBBBBWWW.' : '..BBWWWWBBBBWWWWBBBBBBWWWWBBBBBWWWWBBBB.', ...Array(4).fill('B'.repeat(40)), '.' + 'S'.repeat(38) + '.', '.' + 'S'.repeat(38) + '.', '.' + 'S'.repeat(38) + '.', '.' + 's'.repeat(38) + '.'], { B: QC.blue, W: '#e6f6ff', S: '#b98a5a', s: '#8a6238' }); } }),
  deploy: (f) => ({ eyes: 'star', mouth: 'open', armL: 'up', front: (k) => k.stamp(38, 15 - f * 2, ['..V..', '.VVV.', '.WWW.', '.WBW.', '.WWW.', 'VWWWV', 'V.O.V', ...(T2(f) ? ['.OYO.', '..O..'] : ['..Y..'])], { V, O: QC.orange, Y: QC.gold, B: QC.blue }) }),
  bug: (f) => ({ eyes: 'wide', mouth: 'o', look: 1, armL: 'up', front: (k) => k.stamp(37 + T2(f), 38, ['.K..K.', '.GGGG.', 'GGKGGG', '.GGKG.', T2(f) ? 'K.K.K.' : '.K.K.K'], { G: '#6cc24a' }) }),
  duck: (f) => ({ look: 1, mouth: T2(f >> 1) ? 'open' : 'cat', front: (k) => k.stamp(37, 35, ['..YYY.', '..YKYO', 'Y.YYY.', 'YYYYY.', 'YYYYY.', '.YYY..'], { Y: QC.gold, O: QC.orange }) }),
  lgtm: (f) => ({ eyes: 'wink', mouth: 'smile', armL: 'hip', armR: 'none', front: (k) => { k.stamp(32, k.by, ['..SS', 'SSSS', 'SSS.'], { S: QC.w }); k.stamp(36, k.by - 6 - T2(f >> 1), ['.BB...', '.BB...', '.BBBBB', 'BBBBB.', 'BBBBBB', '.BBBB.']); } }),
  thinking: (f) => ({ eyes: 'up', mouth: 'o', armL: 'up', armR: 'up', front: (k) => [[1, 8], [9, 1], [34, 1], [41, 8]].forEach(([x, y], i) => k.stamp(x, y + T2(f + i), ['VVV.', '..VV', '.VV.', '.V..', '....', '.V..'], { V: [V, QC.gold, QC.red, QC.L][i] }, null)) }),
  ultrathink: (f) => ({ outfit: 'dark', eyes: 'closed', armL: 'hug', armR: 'hug', behind: (k) => { for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6 + f / 8 * Math.PI / 6; for (let r = 19; r < 22 + T2(i + f) * 2; r++) k.set(Math.round(24 + Math.cos(a) * r * 1.02), Math.round(23 + Math.sin(a) * r), i & 1 ? QC.gold : QC.L); } } }),
  hello: (f) => ({ eyes: 'happy', mouth: 'smile', blush: true, armR: T2(f) ? 'wave' : 'up' }),
  error: (f) => ({ eyes: 'x', mouth: 'open', armL: T2(f) ? 'up' : 'out', armR: T2(f) ? 'out' : 'up' }),
};
// Which of them an activity may play.
const PLAYS = { working: ['bug', 'deploy'], thinking: ['thinking', 'ultrathink', 'duck'], error: ['error', 'bug'], waiting: ['hello'], done: ['lgtm'], idle: ['coffee', 'onsen', 'duck', 'hello', 'lgtm'], night: ['coffee', 'onsen'], hello: ['hello'], bye: ['hello'] };

const cache = new Map();
// The canvas of a frame; o is made only when it is not known yet.
function frame(key, make, tint) {
  key += '|' + (tint || '');
  let c = cache.get(key);
  if (!c) {
    const mix = tint && hex(tint), g = (c = document.createElement('canvas')).getContext('2d');
    c.width = QW; c.height = QH;
    qwenGrid(make()).px.forEach((col, i) => {
      if (!col) return;
      g.fillStyle = mix ? `rgb(${hex(col).map((v, j) => Math.round((v + mix[j]) / 2)).join()})` : col;
      g.fillRect(i % QW, Math.floor(i / QW), 1, 1);
    });
    if (cache.size > 1500) cache.clear();
    cache.set(key, c);
  }
  return c;
}
// Adds what the model wears to a pose.
function dress(m, p, f, resting) {
  const side = p.view === 'left' || p.view === 'right', r = resting && m.rest || {}, naked = p.bare || p.loaf;
  return { ...p, fur: m.fur, eyes: p.eyes || m.eyes, mouth: p.mouth || m.mouth, outfit: p.outfit || m.outfit, armL: r.armL || p.armL, armR: r.armR || p.armR, armsOver: r.armsOver || p.armsOver,
    behind: (k) => { if (!naked) m.back?.(k, f); p.behind?.(k); }, mid: (k) => { r.mid?.(k, f); p.mid?.(k); },
    front: (k) => { if (!naked) m.head?.(k, f, side); if (p.step >= 0) m.walk?.(k, f); r.front?.(k, f); p.front?.(k); } };
}
const armAt = (n) => n < 1 ? 'up' : n < 3 ? 'wave' : 'out';
function poseOf(o, t) {
  const pose = o.pose || 'stand', f = Math.floor(t * 4) % 4, two = T2(f);
  if (pose === 'sleep') return { loaf: true, eyes: 'closed', front: (k) => PROPS.nightcap(k, f) };
  if (pose === 'walk') {
    const step = Math.floor(t * 8) % 4, p = { step, dy: -T2(step) };
    if (o.face) return { ...p, view: o.face > 0 ? 'right' : 'left' };
    return { ...p, armL: step > 1 ? 'down' : 'out', armR: step > 1 ? 'out' : 'down' };
  }
  const closed = ((t + (o.seed || 0)) % 4.2) < 0.13 || o.eyes === 'closed';
  const p = { look: Math.sign(o.face || 0), armL: 'out', armR: 'out' };
  if (pose === 'type' || pose === 'play') { p.eyes = 'half'; p.armL = two ? 'fwd' : 'hug'; p.armR = two ? 'hug' : 'fwd'; }
  else if (pose === 'think') { p.eyes = 'up'; p.armR = 'chin'; }
  else if (pose === 'wave') { p.eyes = 'open'; p.mouth = 'smile'; p.armR = two ? 'wave' : 'up'; }
  else if (pose === 'swing' || pose === 'draw') p.armR = two ? 'wave' : 'out';
  else if (pose === 'stretch') { p.eyes = 'closed'; p.armL = p.armR = 'up'; }
  else if (pose === 'hop') { p.eyes = 'happy'; p.mouth = 'open'; p.armL = p.armR = 'up'; }
  if (o.arms) { p.armL = armAt(o.arms[0]); p.armR = armAt(o.arms[1]); }
  if (o.eyes === 'up') p.eyes = 'up';
  if (o.eyes === 'x') { p.eyes = 'x'; p.mouth = 'open'; }
  if (o.panic) { const u = Math.floor(t * 12) % 2; p.eyes = 'wide'; p.mouth = 'open'; p.armL = u ? 'up' : 'wave'; p.armR = u ? 'wave' : 'up'; }
  if (closed) p.eyes = o.eyes === 'closed' ? 'closed' : 'sleepy';
  return p;
}
function blit(g, c, cx, yb) { // the feet stand on row 44
  const smooth = g.imageSmoothingEnabled; g.imageSmoothingEnabled = false;
  g.drawImage(c, cx - 12, yb - 22.5, QW / 2, QH / 2);
  g.imageSmoothingEnabled = smooth;
}
const shadow = (g, cx, yb) => { g.globalAlpha *= 0.28; rect(g, cx - 7, yb - 1, 14, 2, '#000'); g.globalAlpha /= 0.28; };
// Same poses as drawClawd, feet centre at (sx, sy).
function draw(g, sx, sy, o) {
  const pose = o.pose || 'stand', t = o.t || 0, cx = Math.round(sx), yb = Math.round(sy), m = MODELS[o.look] || {};
  const f = Math.floor(t * 4) % 4, p = poseOf(o, t), tie = /^#[0-9a-fA-F]{6}$/.test(o.tie || '') ? o.tie : null;
  const resting = pose === 'stand' && !o.arms && !o.panic && !o.boss;
  if (o.boss) p.outfit = 'suit';
  if (o.boss || tie) p.tie = tie ? [tie, shadeHex(tie, 0.75)] : ['#d1303d', '#a8202c'];
  const make = () => { const d = dress(m, p, f, resting); if (!o.boss || p.loaf || p.view) return d; const front = d.front; return { ...d, front: (k) => { front(k); PROPS.glasses(k); } }; };
  const { behind, mid, front, ...plain } = p;
  const c = frame([o.look, f, resting, !!o.boss, JSON.stringify(plain)].join('|'), make, o.tint);
  const x = cx + (pose === 'shake' ? (Math.floor(t * 20) % 2 ? 0.5 : -0.5) : 0);
  const up = pose === 'hop' ? Math.max(0, Math.round(Math.sin(t * 9) * 3)) : o.panic ? Math.floor(t * 12) % 2 : 0;
  if (!o.noShadow) shadow(g, cx, yb);
  blit(g, c, x, yb - up);
  const h = pose === 'sleep' ? 13 : (m.high || (m.head || m.back ? 20 : 18)) + up;
  return { x: cx - 8, y: yb - h, w: 17, h };
}
function scene(g, sx, sy, look, name, t) {
  const f = Math.floor(t * 4) % 8, cx = Math.round(sx), yb = Math.round(sy);
  shadow(g, cx, yb);
  blit(g, frame(['scene', look, name, f].join('|'), () => dress(MODELS[look] || {}, SCENES[name](f), f % 4, false)), cx, yb);
  return { x: cx - 8, y: yb - 20, w: 17, h: 20 };
}
function mini(g, x, y, step, look) {
  const QC = furOf(MODELS[look]?.fur);
  rect(g, x - 2, y - 4, 5, 3, QC.T); fine(g, x - 2, y - 4.5, 1, 1, QC.B); fine(g, x + 2, y - 4.5, 1, 1, QC.B);
  fine(g, x - 1.5, y - 3, 1, 0.5, QC.eye || QC.K); fine(g, x + 1.5, y - 3, 1, 0.5, QC.eye || QC.K);
  fine(g, x - 0.5, y - 3, 2, 1.5, QC.B); fine(g, x, y - 3, 1, 0.5, QC.N);
  fine(g, x - 2, y - 1.5, 5, 1, look === 'unsensored' ? OUTFITS.evil.shirt : QC.W); fine(g, x, y - 1.5, 1, 1, QC.P);
  fine(g, x - 2 + step, y - 0.5, 1.5, 0.5, QC.b); fine(g, x + 1.5 - step, y - 0.5, 1.5, 0.5, QC.b);
}
return { is: (look) => Object.hasOwn(MODELS, look || ''), draw, scene, mini, plays: PLAYS, paw: (look) => furOf(MODELS[look]?.fur).B };
})();
