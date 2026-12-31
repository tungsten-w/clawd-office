// ─── decor mode ──────────────────────────────────────────────────────────
// The "Decor" tab turns the office into a little decoration game:
//   • Move: hover a piece (a bouncing arrow points at it), pick it up
//     (it floats above the floor), slide it on the grid (green footprint:
//     fits, red: it bumps into something), drop it with a pop and sparkles.
//   • Catalogue: 150+ pieces in categories, with a search box.
//   • Mur: posters, frames, shelves, clocks… and a neon with free text, on
//     the back wall.
//   • Map: floor material, wall colour, office size, tile painting and
//     partitions drawn with the mouse.
//   • Rangement: stored pieces come back from here.
// Saved on the server (/deco, shared by every viewer), with this browser as
// a fallback. Objects are described in objects.js.
(() => {
  'use strict';
  const SNAP = 2;              // placement grid (world units)
  const GRID = 8;              // grid drawn on the floor
  const TILE = 14;             // floor tile (painting)
  const SEG_H = 22;            // height of drawn partitions
  const LS_KEY = 'clawd-deco', LS_MUTE = 'clawd-deco-mute';
  const OBJ = new Map((window.DECO_OBJECTS || []).map((o) => [o.id, o]));
  const WOBJ = new Map((window.DECO_WALL || []).map((o) => [o.id, o]));

  // ── the office's own furniture ──
  const MOVABLE = new Set(['counter', 'cooler', 'printer', 'bins', 'plant', 'couch', 'rug', 'bean', 'pingpong', 'arcade', 'books', 'statue', 'aquarium',
    'coatrack', 'floorlamp', 'bigplant', 'tree', 'xmastree', 'espresso', 'mailpile', 'mailspill', 'camera', 'ringlight', 'deskrug', 'obj']);
  const HEIGHT = { counter: 26, cooler: 20, printer: 21, bins: 10, plant: 24, couch: 13, bean: 4, pingpong: 12, arcade: 24, books: 28, statue: 26, aquarium: 24,
    coatrack: 33, floorlamp: 34, bigplant: 38, tree: 64, xmastree: 64, espresso: 20, mailpile: 44, camera: 22, ringlight: 30 };
  const NAMES = { counter: 'Coffee counter', cooler: 'Water cooler', printer: 'Printer', bins: 'Recycling bins', plant: 'Plant', couch: 'Couch', rug: 'Rug',
    bean: 'Pouf', pingpong: 'Ping-pong', arcade: "Arcade cabinet", books: 'Bookshelf', statue: 'Statue of Clawd I', aquarium: 'Aquarium', coatrack: 'Coat rack',
    floorlamp: 'Floor lamp', bigplant: 'Tall plant', tree: 'Tree bench', xmastree: 'Christmas tree', espresso: 'Espresso machine', mailpile: 'Mail pile',
    mailspill: 'Letters on the floor', camera: 'Camera', ringlight: 'Ring light', deskrug: 'Large rug' };
  // Where the Claudes go to use a piece: these spots move (or vanish) with it.
  const LINKS = { 'counter#0': ['coffee'], 'cooler#0': ['cooler'], 'printer#0': ['printer'], 'plant#1': ['plant'], 'tree#0': ['bench1', 'bench2'],
    'xmastree#0': ['xmas1', 'xmas2'], 'couch#0': ['couchL', 'couchR'], 'bean#0': ['bean1'], 'bean#1': ['bean2'], 'pingpong#0': ['pingL', 'pingR'],
    'arcade#0': ['arcade'], 'books#0': ['books'] };
  // Catalogue: the office's own pieces, then every object of objects.js.
  const LEGACY = [
    { kind: 'plant', w: 10, d: 10, solid: true, cat: 'plantes' },
    { kind: 'bigplant', w: 12, d: 12, solid: true, cat: 'plantes' },
    { kind: 'tree', w: 40, d: 22, solid: true, cat: 'plantes' },
    { kind: 'bean', w: 12, d: 12, color: '#c46f8e', label: 'Pink pouf', cat: 'salon' },
    { kind: 'bean', w: 12, d: 12, color: '#6fa8c4', label: 'Blue pouf', cat: 'salon' },
    { kind: 'bean', w: 12, d: 12, color: '#7fb069', label: 'Green pouf', cat: 'salon' },
    { kind: 'bean', w: 12, d: 12, color: '#e0b84f', label: 'Mustard pouf', cat: 'salon' },
    { kind: 'couch', w: 34, d: 12, solid: true, cat: 'salon' },
    { kind: 'floorlamp', w: 5, d: 5, solid: true, cat: 'salon' },
    { kind: 'rug', w: 46, d: 30, flat: true, cat: 'salon' },
    { kind: 'cooler', w: 9, d: 9, solid: true, cat: 'cuisine' },
    { kind: 'espresso', w: 11, d: 9, solid: true, cat: 'cuisine' },
    { kind: 'bins', w: 13, d: 5, solid: true, cat: 'bureau' },
    { kind: 'arcade', w: 12, d: 9, solid: true, cat: 'jeux' },
    { kind: 'pingpong', w: 34, d: 16, solid: true, cat: 'jeux' },
    { kind: 'books', w: 26, d: 7, solid: true, cat: 'rangement' },
    { kind: 'coatrack', w: 5, d: 5, solid: true, cat: 'rangement' },
    { kind: 'aquarium', w: 28, d: 10, solid: true, cat: 'deco' },
    { kind: 'statue', w: 11, d: 8, solid: true, cat: 'deco' },
  ];
  const CATALOG = [
    ...LEGACY.map((s) => ({ ...s, key: s.kind + (s.color || ''), label: s.label || NAMES[s.kind] })),
    ...[...OBJ.values()].map((o) => ({ kind: 'obj:' + o.id, key: 'obj:' + o.id, w: o.w, d: o.d, solid: o.solid !== false && !o.flat, flat: !!o.flat, cat: o.cat, label: o.name })),
  ];
  const CATS = [['tout', 'All'], ['bureau', 'Office'], ['salon', 'Lounge'], ['cuisine', 'Kitchen'], ['plantes', 'Plants'], ['jeux', 'Games'], ['musique', 'Music'],
    ['sport', 'Sport'], ['tech', 'Tech'], ['rangement', 'Storage'], ['deco', 'Decor'], ['dehors', 'Outdoors'], ['cloisons', 'Walls']];

  // ── map: floors and walls ──
  const FLOORS = {
    carpet: { name: 'Carpet', a: '#474a66', b: '#42455f' },
    carpetPink: { name: 'Pink carpet', a: '#9a6a86', b: '#93637f' },
    carpetGreen: { name: 'Green carpet', a: '#4a6a58', b: '#456352' },
    parquet: { name: 'Wood floor', a: '#a87a4f', b: '#a07249', line: '#8a6240' },
    darkwood: { name: 'Dark wood', a: '#6d4c35', b: '#664632', line: '#4f3524' },
    tiles: { name: 'Tiles', a: '#e3e1ea', b: '#d6d3e0', grout: '#b8b4c8' },
    checker: { name: 'Checkerboard', a: '#f0ede6', b: '#2b2e3f' },
    terracotta: { name: 'Terracotta tiles', a: '#b8643f', b: '#ad5c3a', grout: '#8f4c31' },
    concrete: { name: 'Polished concrete', a: '#8d90a0', b: '#888b9b', speck: '#7a7d8d' },
    marble: { name: 'Marble', a: '#ecebe6', b: '#e4e2dc', vein: '#c9c5bc' },
    grass: { name: 'Grass', a: '#5f9a4f', b: '#5a944a', speck: '#7cc07c' },
    sand: { name: 'Sand', a: '#e8d49a', b: '#e2cd92', speck: '#cdb57a' },
    water: { name: 'Water', a: '#4a8fc4', b: '#4688be', speck: '#8ccaf0' },
    sport: { name: 'Sports floor', a: '#3b6fd1', b: '#3768c6', grout: '#5a8ae0' },
    lava: { name: 'Lava (careful)', a: '#c2410c', b: '#b93a0a', speck: '#f7c948' },
  };
  const WALLS = {
    lavender: { name: 'Lavender', wall: '#c9c2d8', base: '#7d7391', cap: '#e7e1f0', side: '#b3abc4', side2: '#a29ab4' },
    white: { name: 'White', wall: '#e8e6ef', base: '#9a98a8', cap: '#f6f5fa', side: '#cfcdd8', side2: '#bdbbc8' },
    sage: { name: 'Sage', wall: '#a8bfa0', base: '#5f7a58', cap: '#d0e0c8', side: '#94ab8c', side2: '#86a07e' },
    mint: { name: 'Mint', wall: '#a8dcc8', base: '#5f9a84', cap: '#d0f0e4', side: '#94c8b4', side2: '#86baa6' },
    peach: { name: 'Peach', wall: '#f0c4a8', base: '#b07a5a', cap: '#f8e0d0', side: '#dcb094', side2: '#cca286' },
    terracotta: { name: 'Terracotta', wall: '#c8805f', base: '#8a4f36', cap: '#e8b49c', side: '#b4704f', side2: '#a46446' },
    yellow: { name: 'Sun', wall: '#ecd27a', base: '#a88a3a', cap: '#f6e8b0', side: '#d8be6a', side2: '#c8ae5e' },
    navy: { name: 'Midnight blue', wall: '#3b4a78', base: '#232c4a', cap: '#5b6a98', side: '#334068', side2: '#2c385c' },
    charcoal: { name: 'Anthracite', wall: '#4a4d5c', base: '#2b2e3f', cap: '#6a6d7c', side: '#40434f', side2: '#383b47' },
    brick: { name: 'Brick', wall: '#a8573f', base: '#5a3a27', cap: '#d8b8a8', side: '#94503a', side2: '#844832', pattern: 'brick', mortar: '#c99a86' },
    wood: { name: 'Panelling', wall: '#a87a4f', base: '#5a3a27', cap: '#d0a479', side: '#956c45', side2: '#86603d', pattern: 'wood', line: '#8a6240' },
  };

  const D = window.Deco = {
    on: false, tab: 'move', tool: 'move', brush: 'parquet', cat: 'tout', q: '', data: {}, held: null, hover: null, hoverWall: null, fx: [], muted: false,
    status: '', statusBad: false, needToken: false, remote: true, lastText: '', timer: 0, bgVer: 0, neonText: 'HELLO', neonColor: '#ff6ec7', seg: null, painting: false,
  };
  try { D.muted = localStorage.getItem(LS_MUTE) === '1'; } catch (_) { /* private mode */ }
  const NEON_COLORS = ['#ff6ec7', '#5ad1ff', '#7ee08a', '#f7c948', '#ff6b6b', '#c79bd8', '#ffffff'];

  // ── data ──
  function conf(name) {
    const c = D.data[name] || (D.data[name] = {});
    c.moves = c.moves && typeof c.moves === 'object' ? c.moves : {};
    for (const k of ['removed', 'added', 'stash', 'wall']) c[k] = Array.isArray(c[k]) ? c[k] : [];
    c.map = c.map && typeof c.map === 'object' ? c.map : {};
    c.map.paint = c.map.paint && typeof c.map.paint === 'object' ? c.map.paint : {};
    c.uid = c.uid || 1;
    return c;
  }
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  // A catalogue spec (or a saved entry) for a kind: legacy kind, obj:<id>, or seg.
  function specOf(kind, color, w, d, rot) {
    if (kind === 'seg') return { kind: 'obj', obj: 'seg', w: clampN(num(w, 24), 2, 400), d: clampN(num(d, 2), 2, 400), solid: true };
    if (kind.startsWith('obj:')) {
      const o = OBJ.get(kind.slice(4)), r = (Math.round(num(rot, 0)) % 4 + 4) % 4;
      return o ? { kind: 'obj', obj: o.id, w: r % 2 ? o.d : o.w, d: r % 2 ? o.w : o.d, rot: r, solid: o.solid !== false && !o.flat, flat: !!o.flat } : null;
    }
    const s = LEGACY.find((c) => c.kind === kind && (!color || c.color === color)) || LEGACY.find((c) => c.kind === kind);
    return s ? { ...s, color: color || s.color } : null;
  }
  const savedKind = (it) => (it.kind !== 'obj' ? it.kind : it.obj === 'seg' ? 'seg' : 'obj:' + it.obj);
  function makeItem(spec, id) {
    const it = { kind: spec.kind, x: num(spec.x, 0), y: num(spec.y, 0), w: spec.w, d: spec.d, depth: 0, solid: !!spec.solid, id };
    if (spec.obj) it.obj = spec.obj;
    if (spec.rot) it.rot = spec.rot;
    if (spec.flat) { it.flat = true; it.depth = -1; it.solid = false; }
    if (spec.color) it.color = spec.color;
    return it;
  }
  const entryOf = (it) => ({ kind: savedKind(it), ...(it.color ? { color: it.color } : {}), ...(it.obj === 'seg' ? { w: it.w, d: it.d } : {}), ...(it.rot ? { rot: it.rot } : {}) });

  // Office size added in the Map tab (read by Room.layout()).
  D.extra = (room) => { const m = conf(room.name).map; return { w: clampN(num(m.w, 0), 0, 400), d: clampN(num(m.d, 0), 0, 200) }; };

  // Keep the council relative to the glass and the nearest side wall as
  // extra desks change the office dimensions. Old office saves stay absolute.
  const floorEnd = room => RD + room.councilH / K;
  function position(it) {
    if (it.y < RD) return { x: it.x, y: it.y };
    const right = it.x + it.w / 2 > RW / 2;
    return { council: right ? 'right' : 'left', x: right ? RW - it.x - it.w : it.x, y: it.y - RD };
  }
  function restorePosition(it, saved) {
    it.x = saved.council === 'right' ? RW - saved.x - it.w : saved.x;
    it.y = saved.council ? RD + saved.y : saved.y;
  }

  // Called at the end of Room.layout(): ids, then the saved changes.
  D.apply = function (room) {
    const c = conf(room.name), n = {};
    // Use real animated plants so both corners can be rearranged or cleared.
    for (const x of [12, RW - 22]) room.items.push(makeItem({ ...specOf('plant'), x, y: RD + 36 }));
    for (const it of room.items) { const k = n[it.kind] || 0; n[it.kind] = k + 1; it.id = it.kind + '#' + k; it.x0 = it.x; it.y0 = it.y; }
    room.decoStored = [];
    room.items = room.items.filter((it) => {
      if (!MOVABLE.has(it.kind)) return true;
      const links = LINKS[it.id] || [];
      if (c.removed.includes(it.id)) { room.decoStored.push(it); for (const p of links) delete room.pois[p]; return false; }
      const m = c.moves[it.id];
      if (m && Number.isFinite(m.x) && Number.isFinite(m.y)) {
        restorePosition(it, m);
        for (const p of links) if (room.pois[p]) {
          const spot = room.pois[p];
          spot.x += it.x - it.x0;
          spot.y += it.y - it.y0;
          if (m.council) {
            spot.x = clampN(spot.x, 3, RW - 3);
            spot.y = clampN(spot.y, RD + 5, floorEnd(room) - 5);
          }
        }
      }
      return true;
    });
    for (const a of c.added) {
      const spec = a && a.uid && typeof a.kind === 'string' && specOf(a.kind, a.color, a.w, a.d, a.rot);
      if (spec && Number.isFinite(a.x) && Number.isFinite(a.y)) {
        const it = makeItem(spec, 'add:' + a.uid);
        restorePosition(it, a);
        room.items.push(it);
      }
    }
    if (!room.decoBound) bind(room);
  };

  // Rebuild the room with the new furniture; Claudes using a piece that
  // moved get up and pick something else to do.
  function relayout(room) {
    const before = JSON.stringify(room.pois);
    const old = { ...room.pois };
    room.layout(room.nDesks, room.racks, room.nVideo);
    room.bgKey = '';
    if (JSON.stringify(room.pois) === before) return;
    for (const b of room.bots.values()) {
      const poi = b.act && b.act.poi;
      if (!poi) continue;
      const a = old[poi], p = room.pois[poi];
      if (!p || !a || a.x !== p.x || a.y !== p.y) { b.release(); b.path = []; b.act = null; }
    }
  }
  function relayoutAll() { D.bgVer++; for (const r of rooms.values()) relayout(r); renderPanel(); }
  const mainRoom = () => rooms.get('office') || [...rooms.values()][0];

  // ── server ──
  async function load() {
    let text = '';
    try {
      const r = await fetch('deco', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      D.remote = true;
      text = await r.text();
    } catch (_) {
      D.remote = false;
      try { text = JSON.stringify({ rooms: JSON.parse(localStorage.getItem(LS_KEY) || '{}') }); } catch (_) { text = ''; }
    }
    if (!text || text === D.lastText) return;
    try {
      const j = JSON.parse(text);
      if (!j || !j.rooms || typeof j.rooms !== 'object') return;
      // Work saved only in this browser (before saving was open to all)
      // goes up to the server the first time it finds it empty.
      if (D.remote && !D.lastText && !Object.keys(j.rooms).length) {
        let mine = null;
        try { mine = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (_) { /* ignore */ }
        if (mine && typeof mine === 'object' && Object.keys(mine).length) { D.data = mine; D.lastText = text; relayoutAll(); save(); return; }
      }
      D.data = j.rooms; D.lastText = text; relayoutAll();
    } catch (_) { /* keep the current layout */ }
  }
  function save() {
    clearTimeout(D.timer);
    D.timer = setTimeout(async () => {
      const body = JSON.stringify({ rooms: D.data });
      try { localStorage.setItem(LS_KEY, JSON.stringify(D.data)); } catch (_) { /* private mode */ }
      if (!D.remote) { setStatus('✓ saved in this browser'); return; }
      try {
        const r = await fetch('deco', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
        if (r.status === 401) { D.needToken = true; setStatus('token required to save', true); return; }
        if (r.status === 404 || r.status === 405) { D.remote = false; setStatus('✓ saved in this browser'); return; }
        if (r.status === 413) { setStatus('⚠ too much to save', true); return; }
        if (!r.ok) throw new Error(r.status);
        D.needToken = false; D.lastText = body;
        setStatus('✓ saved for everyone');
      } catch (_) { setStatus('⚠ not saved (server unreachable)', true); }
    }, 350);
  }
  function setStatus(s, bad) { D.status = s; D.statusBad = !!bad; renderPanel(); }
  // Others' changes show up within a few seconds.
  setInterval(() => { if (!D.held && !D.painting && !D.seg && document.visibilityState === 'visible') load(); }, 15000);

  // ── sounds: tiny synthesized blips ──
  let ac = null;
  function blip(notes, type = 'triangle', vol = 0.07) {
    if (D.muted) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      let t0 = ac.currentTime;
      for (const [f, dur] of notes) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + dur);
        t0 += dur * 0.7;
      }
    } catch (_) { /* no audio */ }
  }
  const SFX = {
    pick: () => blip([[523, 0.07], [784, 0.09]]),
    place: () => blip([[659, 0.06], [988, 0.06], [1319, 0.12]]),
    nope: () => blip([[196, 0.09], [165, 0.14]], 'square', 0.04),
    store: () => blip([[880, 0.06], [587, 0.06], [392, 0.12]]),
    hover: () => blip([[1175, 0.03]], 'sine', 0.025),
    paint: () => blip([[740 + Math.random() * 200, 0.03]], 'sine', 0.02),
  };

  // ── drawing objects (objects.js) ──
  const SCR = ['#5ad1ff', '#7ee08a', '#f0a35e', '#c79bd8', '#5a8fe0'], RGB = ['#ff6b6b', '#f7c948', '#7ee08a', '#5ad1ff', '#c79bd8', '#ff6ec7'];
  function col(c, t, k) {
    if (typeof c !== 'string' || c[0] !== '@') return c;
    switch (c) {
      case '@scr': return SCR[Math.floor(t * 0.7 + k) % SCR.length];
      case '@led': return Math.floor(t * 2 + k) % 3 ? '#7ee08a' : '#2f5a3a';
      case '@blink': return Math.floor(t * 2.5 + k) % 2 ? '#ff4d4d' : '#6a2020';
      case '@fire': return ['#f7c948', '#f0a35e', '#e06c75'][Math.floor(t * 8 + k) % 3];
      case '@rgb': return RGB[Math.floor(t * 3 + k) % RGB.length];
      case '@water': return Math.floor(t * 1.5 + k) % 2 ? '#5aa7d6' : '#6ab8e6';
      default: return '#ff00ff';
    }
  }
  function wallPal(room) { const m = conf(room.name).map; return WALLS[m.wall] || WALLS.lavender; }
  // ── rotation (a quarter turn at a time, clockwise seen from above) ──
  // 1: the front turns to face right; 2: it faces the wall; 3: it faces left.
  function rotPt(r, w, d, x, y) { return r === 1 ? [y, w - x] : r === 2 ? [w - x, d - y] : r === 3 ? [d - y, x] : [x, y]; }
  function rotRect(r, w, d, x, y, bw, bd) {
    return r === 1 ? [y, w - x - bw, bd, bw] : r === 2 ? [w - x - bw, d - y - bd, bw, bd] : r === 3 ? [d - y - bd, x, bd, bw] : [x, y, bw, bd];
  }
  const backOf = (c) => (typeof c === 'string' && c[0] === '#' && c.length === 7 ? shade(c, -0.45) : '#2b2e3f');
  const rotCache = new Map();
  // The parts of def turned r quarters, sorted back to front for the painter.
  function rotatedParts(def, r) {
    const key = def.id + ':' + r;
    if (rotCache.has(key)) return rotCache.get(key);
    const W = def.w, Dd = def.d, out = [], backs = [];
    def.parts.forEach((p, i) => {
      let q = null, k = 0, rank = 0;
      switch (p[0]) {
        case 'b': { const [x, y, bw, bd] = rotRect(r, W, Dd, p[1], p[2], p[4], p[5]); q = ['b', x, y, p[3], bw, bd, ...p.slice(6)]; k = y + bd; break; }
        case 't': { const [x, y, bw, bd] = rotRect(r, W, Dd, p[1], p[2], p[3], p[4]); q = ['t', x, y, bw, bd, p[5], p[6]]; k = y + bd; rank = 0.5; break; }
        case 'wall': case 'glass': { const [x, y, bw, bd] = rotRect(r, W, Dd, p[1], p[2], p[3], p[4]); q = [p[0], x, y, bw, bd, p[5]]; k = y + bd; break; }
        case 'p': case 'l': case 'd': case 'c': case 's': {
          const [x, y] = rotPt(r, W, Dd, p[1], p[2]); q = [p[0], x, y, ...p.slice(3)];
          k = p[0] === 'l' ? 1000 + y : p[0] === 'c' ? y + p[4] * K : y; rank = p[0] === 'd' ? 2 : p[0] === 'l' ? 3 : 0.5;
          break;
        }
        case 'o': { const [x, y] = rotPt(r, W, Dd, p[1], p[2]), odd = r % 2; q = ['o', x, y, p[3], odd ? p[5] : p[4], odd ? p[4] : p[5], p[6]]; k = y + (odd ? p[4] : p[5]); rank = 1; break; }
        case 'f': {
          const yp = p[6] ?? Dd, onFront = yp >= Dd - 0.01;
          if (r === 1 || r === 3) {
            // Seen in profile, a screen or a front panel is a thin slice on
            // the side it faces (right for 1, left for 3); lights spill out.
            const xp = r === 1 ? yp : Dd - yp, [ya, yb] = r === 1 ? [W - p[2], W - p[1]] : [p[1], p[2]];
            q = ['edge', xp, ya, yb, p[3], p[4], p[5], r === 1 ? 1 : -1]; k = 999; rank = 1;
          } else if (r === 2) {
            if (!onFront) { q = ['f', W - p[2], W - p[1], p[3], p[4], backOf(p[5]), Dd - yp]; k = Dd - yp; rank = 1; }
            else if (backs.some(([a, b, c, d]) => p[1] >= a && p[2] <= b && p[3] >= c && p[4] <= d)) { /* drawn on a bigger panel: no back of its own */ }
            else {
              backs.push([p[1], p[2], p[3], p[4]]);
              // The back of a screen or panel: dark, behind everything else
              // of the object; a lit screen leaves a rim of light around it.
              out.push({ q: ['f', W - p[2], W - p[1], p[3], p[4], '#24263a', 0], k: -2, rank: 0, i });
              if (isLight(p[5])) { q = ['halo', W - p[2], W - p[1], p[3], p[4], p[5]]; k = -1; }
            }
          }
          break;
        }
        case 'k': if (r === 1) { q = ['ks', p[5] ?? Dd, W - p[2], W - p[1], p[3], p[4]]; k = 999; rank = 1; } break;
        // text stays on the front: hidden once turned
      }
      if (q) out.push({ q, k, rank, i });
    });
    out.sort((a, b) => a.k - b.k || a.rank - b.rank || a.i - b.i);
    const parts = out.map((o) => o.q);
    rotCache.set(key, parts);
    return parts;
  }
  const canTurn = (it) => it && it.kind === 'obj';
  // Colours that give light: animated screens/LEDs/fire, and lamp bulbs.
  const LIGHTS = new Set(['#ffe6a8', '#fff6d8', '#ffd98a', '#5ad1ff', '#7ee08a', '#f7c948']);
  function isLight(c) { return typeof c === 'string' && (c[0] === '@' || LIGHTS.has(c)); }
  function glowRect(g, x0, y0, w, h, c, a) {
    const ga = g.globalAlpha, op = g.globalCompositeOperation;
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = ga * a; fine(g, x0, y0, w, h, c);
    g.globalAlpha = ga; g.globalCompositeOperation = op;
  }
  const objParts = (it) => { const def = OBJ.get(it.obj); return !def ? [] : it.rot ? rotatedParts(def, it.rot) : def.parts; };
  D.drawObj = function (room, g, it, t) {
    const def = it.obj === 'seg' ? { parts: [['wall', 0, 0, it.w, it.d, SEG_H]] } : OBJ.get(it.obj);
    if (!def) return;
    const X = it.x, Y = it.y, Dp = it.d, seed = Math.abs(X * 7 + Y * 13) % 11;
    const parts = it.rot && it.obj !== 'seg' ? rotatedParts(def, it.rot) : def.parts;
    for (const p of parts) {
      switch (p[0]) {
        case 'edge': {
          const c = col(p[6], t, seed), [sx, top] = P(X + p[1], Y + p[2], p[5]), [, bot] = P(X + p[1], Y + p[3], p[4]), w = 0.8;
          fine(g, p[7] > 0 ? sx - w : sx, top, w, bot - top, c);
          if (isLight(p[6])) glowRect(g, p[7] > 0 ? sx : sx - 3, top, 3, bot - top, c, 0.22);
          break;
        }
        case 'halo': {
          const c = col(p[5], t, seed), [x0, y0] = P(X + p[1], Y, p[4]), [x1, y1] = P(X + p[2], Y, p[3]), b = 1.5;
          glowRect(g, x0 - b, y0 - b, x1 - x0 + 2 * b, b, c, 0.35); glowRect(g, x0 - b, y0, b, y1 - y0, c, 0.35); glowRect(g, x1, y0, b, y1 - y0, c, 0.35);
          break;
        }
        case 'sf': fillPoly(g, [P(X + p[1], Y + p[2], p[5]), P(X + p[1], Y + p[3], p[5]), P(X + p[1], Y + p[3], p[4]), P(X + p[1], Y + p[2], p[4])], col(p[6], t, seed)); break;
        case 'ks': {
          const xp = X + p[1], cols = ['#e06c75', '#88c0d0', '#ebcb8b', '#a3be8c', '#c79bd8', '#f0a35e', '#7fb4d6'];
          for (let b = 0, y = p[2]; y < p[3] - 1; b++) {
            const w = 1.5 + (hash(it.id + b) % 2) * 0.5, h = p[5] * (0.7 + (hash(b + it.id) % 4) * 0.1);
            fillPoly(g, [P(xp, Y + y, p[4] + h), P(xp, Y + y + w, p[4] + h), P(xp, Y + y + w, p[4]), P(xp, Y + y, p[4])], cols[(b + seed) % cols.length]);
            y += w + 0.4;
          }
          break;
        }
        case 'b': box(g, X + p[1], Y + p[2], p[3], p[4], p[5], p[6], col(p[7], t, seed), p[8] && col(p[8], t, seed), p[9] && col(p[9], t, seed)); break;
        case 'f': { const y = Y + (p[6] ?? Dp); fillPoly(g, [P(X + p[1], y, p[4]), P(X + p[2], y, p[4]), P(X + p[2], y, p[3]), P(X + p[1], y, p[3])], col(p[5], t, seed)); break; }
        case 't': fillPoly(g, [P(X + p[1], Y + p[2], p[5]), P(X + p[1] + p[3], Y + p[2], p[5]), P(X + p[1] + p[3], Y + p[2] + p[4], p[5]), P(X + p[1], Y + p[2] + p[4], p[5])], col(p[6], t, seed)); break;
        case 'p': { const [sx, sy0] = P(X + p[1], Y + p[2], p[3]), [, sy1] = P(X + p[1], Y + p[2], p[4]), w = p[6] || 1; fine(g, sx - w / 2, sy1, w, sy0 - sy1, col(p[5], t, seed)); break; }
        case 'l': {
          const [sx, sy] = P(X + p[1], Y + p[2], p[3]), r = p[4], sw = Math.sin(t * 1.3 + X * 0.3 + p[1]) * 0.5 * Math.min(1, r / 4);
          for (const [a, b, w, h] of [[-1, -1.3, 1.2, 1.2], [-0.2, -1.8, 1.2, 1.2], [-0.7, -2.2, 1.3, 1.1], [0.1, -1.1, 0.9, 1], [-1.1, -0.8, 0.9, 0.9]]) fine(g, sx + a * r + sw, sy + b * r, w * r, h * r, p[5]);
          for (const [a, b] of [[-0.6, -1.4], [0.3, -1.6], [-0.2, -2.0], [0.5, -0.9]]) fine(g, sx + a * r + sw, sy + b * r, Math.max(1, r * 0.35), Math.max(1, r * 0.35), p[6]);
          break;
        }
        case 'd': { const [sx, sy] = P(X + p[1], Y + p[2], p[3]), s = p[5] || 1; fine(g, sx - s / 2, sy - s / 2, s, s, col(p[4], t, seed)); break; }
        case 'o': { const [sx, sy] = P(X + p[1], Y + p[2], p[3]); g.fillStyle = col(p[6], t, seed); g.beginPath(); g.ellipse(sx, sy, p[4], Math.max(0.5, p[5] * K), 0, 0, Math.PI * 2); g.fill(); break; }
        case 'c': {
          const c = col(p[6], t, seed), [sx, sy] = P(X + p[1], Y + p[2], p[3]), r = p[4], h = p[5], ry = Math.max(0.5, r * K);
          g.fillStyle = shade(c, -0.25); g.beginPath(); g.ellipse(sx, sy, r, ry, 0, 0, Math.PI * 2); g.fill();
          g.fillRect(sx - r, sy - h, 2 * r, h);
          g.fillStyle = c; g.beginPath(); g.ellipse(sx, sy - h, r, ry, 0, 0, Math.PI * 2); g.fill();
          break;
        }
        case 'k': {
          const y = Y + (p[5] ?? Dp), cols = ['#e06c75', '#88c0d0', '#ebcb8b', '#a3be8c', '#c79bd8', '#f0a35e', '#7fb4d6'];
          for (let b = 0, x = p[1]; x < p[2] - 1; b++) {
            const w = 1.5 + (hash(it.id + b) % 2) * 0.5, h = p[4] * (0.7 + (hash(b + it.id) % 4) * 0.1);
            fillPoly(g, [P(X + x, y, p[3] + h), P(X + x + w, y, p[3] + h), P(X + x + w, y, p[3]), P(X + x, y, p[3])], cols[(b + seed) % cols.length]);
            x += w + 0.4;
          }
          break;
        }
        case 'x': { const [sx, sy] = P(X + p[1], Y + (p[5] ?? Dp), p[2]); text(g, p[3], sx, sy, col(p[4], t, seed)); break; }
        case 's': for (let k = 0; k < 3; k++) { const s = (t * 4 + k * 2) % 6, [sx, sy] = P(X + p[1] + Math.sin(t * 2 + k) * 0.6, Y + p[2], p[3] + s); g.globalAlpha = 1 - s / 6; fine(g, sx, sy, 0.6, 0.6, '#e8e6f0'); g.globalAlpha = 1; } break;
        case 'wall': { const w = wallPal(room); box(g, X + p[1], Y + p[2], 0, p[3], p[4], p[5], w.cap, w.wall, w.side); box(g, X + p[1], Y + p[2], 0, p[3], p[4], 2, w.base, w.base, shade(w.base, -0.15)); box(g, X + p[1], Y + p[2], p[5], p[3], p[4], 0.01, w.cap); break; }
        case 'glass': { const a = g.globalAlpha; g.globalAlpha = a * 0.32; box(g, X + p[1], Y + p[2], 0, p[3], p[4], p[5], '#cfefff', '#a8d8f0', '#8cc8e8'); g.globalAlpha = a; break; }
      }
    }
  };

  // ── wall decorations ──
  const neonText = (e) => String(e.text || 'HELLO').slice(0, 24);
  function wallSize(e) {
    const def = WOBJ.get(e.kind);
    if (!def) return { w: 8, h: 8 };
    if (def.neon) return { w: textW(neonText(e)) + 4, h: 9 };
    return { w: def.w, h: def.h };
  }
  function drawWallEntry(room, g, e, t, glowOnly) {
    const def = WOBJ.get(e.kind);
    if (!def) return;
    const X = e.x, Z = e.z, seed = Math.abs(X * 7) % 11;
    if (def.neon) {
      const s = neonText(e), c = e.color || '#ff6ec7', dark = room.lightsOff && room.lightsOff(), flick = dark ? 0.3 : Math.sin(t * 13 + X) > 0.985 ? 0.4 : 1;
      const tx = X + 2, tz = Z + 7, a = g.globalAlpha;
      if (!glowOnly) { wallY(g, X, X + textW(s) + 4, Z, Z + 9, '#1b1d29'); wallY(g, X + 0.5, X + textW(s) + 3.5, Z + 0.5, Z + 8.5, '#262838'); }
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = a * (glowOnly ? 0.35 : 0.25) * flick;
      for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) textWallY(g, s, tx + dx, tz + dz, c);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = a * flick;
      if (!glowOnly) textWallY(g, s, tx, tz, c);
      g.globalAlpha = a;
      return;
    }
    if (glowOnly) {
      if (!def.glow) return;
      const [x0, y0] = P(X - 4, 0, Z + def.h + 4), [x1, y1] = P(X + def.w + 4, 0, Z - 4);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.18; rect(g, x0, y0, x1 - x0, y1 - y0, def.glow);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      return;
    }
    for (const p of def.parts) {
      switch (p[0]) {
        case 'r': wallY(g, X + p[1], X + p[2], Z + p[3], Z + p[4], col(p[5], t, seed)); break;
        case 'x': textWallY(g, p[3], X + p[1], Z + p[2], col(p[4], t, seed)); break;
        case 'o': { const [sx, sy] = P(X + p[1], 0, Z + p[2]); g.fillStyle = col(p[4], t, seed); g.beginPath(); g.arc(sx, sy, p[3], 0, Math.PI * 2); g.fill(); break; }
        case 'clock': {
          const [cx, cy] = P(X + p[1], 0, Z + p[2]), d = new Date(), r = p[3];
          const hand = (a, len, c) => { for (let k = 0; k <= len * 2; k++) fine(g, cx + Math.sin(a) * k / 2 - 0.25, cy - Math.cos(a) * k / 2 - 0.25, 0.5, 0.5, c); };
          hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2, r * 0.55, '#2b2e3f');
          hand(d.getMinutes() / 60 * Math.PI * 2, r * 0.85, '#2b2e3f');
          hand(d.getSeconds() / 60 * Math.PI * 2, r * 0.85, '#e06c75');
          break;
        }
      }
    }
  }
  // Every wall decoration (called from Room.render, deco mode or not).
  D.drawWall = function (room, g, t) {
    const c = conf(room.name), h = D.held && D.held.wall && D.held.room === room ? D.held : null;
    for (const e of c.wall) if (!h || h.e !== e) drawWallEntry(room, g, e, t);
    if (h) {
      const dx = h.shake && performance.now() - h.shake < 320 ? Math.sin((performance.now() - h.shake) / 22) * 2 : 0;
      g.save(); g.translate(dx, -1.5 - Math.sin(t * 6) * 0.8);
      if (!h.ok) g.globalAlpha = 0.75;
      drawWallEntry(room, g, h.e, t);
      g.restore();
    }
  };
  // Neons and lamps glow over the night (called after the night layer).
  D.afterNight = function (room, g, t) {
    for (const e of conf(room.name).wall) drawWallEntry(room, g, e, t, true);
    const night = room.day ? room.day.night : 0;
    if (night <= 0) return;
    // Screens, LEDs, bulbs and fires of catalogue objects light up the night,
    // whichever way the object is turned.
    for (const it of room.items) {
      if (it.kind !== 'obj' || it.obj === 'seg' || it.lift) continue;
      const X = it.x, Y = it.y, seed = Math.abs(X * 7 + Y * 13) % 11, a = Math.min(1, night * 1.6);
      for (const p of objParts(it)) {
        if (p[0] === 'f' && isLight(p[5])) {
          const y = Y + (p[6] ?? it.d), [x0, y0] = P(X + p[1], y, p[4]), [x1, y1] = P(X + p[2], y, p[3]);
          glowRect(g, x0, y0, x1 - x0, y1 - y0, col(p[5], t, seed), 0.55 * a);
          glowRect(g, x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4, col(p[5], t, seed), 0.18 * a);
        } else if (p[0] === 'edge' && isLight(p[6])) {
          const [sx, top] = P(X + p[1], Y + p[2], p[5]), [, bot] = P(X + p[1], Y + p[3], p[4]);
          glowRect(g, p[7] > 0 ? sx - 1 : sx - 5, top - 1, 6, bot - top + 2, col(p[6], t, seed), 0.3 * a);
        } else if (p[0] === 'halo' && isLight(p[5])) {
          // Light from the screen spilling around its back.
          const [x0, y0] = P(X + p[1], Y, p[4]), [x1, y1] = P(X + p[2], Y, p[3]), b = 4, c = col(p[5], t, seed);
          glowRect(g, x0 - b, y0 - b, x1 - x0 + 2 * b, b, c, 0.3 * a); glowRect(g, x0 - b, y0, b, y1 - y0, c, 0.3 * a); glowRect(g, x1, y0, b, y1 - y0, c, 0.3 * a);
        } else if (p[0] === 'd' && isLight(p[4])) {
          const [sx, sy] = P(X + p[1], Y + p[2], p[3]), s = (p[5] || 1) + 2;
          glowRect(g, sx - s / 2, sy - s / 2, s, s, col(p[4], t, seed), 0.45 * a);
        }
      }
    }
  };
  // Fixed parts of the back wall that decorations must not cover.
  function wallBlocks(room) {
    const dx = room.door.x, bo = room.boss, out = [[4, 44, 12, 54], [dx + 28, dx + 68, 12, 54], [46, 62, 36, 52], [64, 122, 19, 53], [80, 106, 53, 64], [dx - 10, dx + 32, 0, 59],
      [bo.x - 3, bo.x + 2, 0, WALL], [bo.x + 5, bo.x + 19, 29, 45], [bo.x + 19, bo.x + 39, 18, 59], [bo.x + 38, bo.x + 72, 12, 54]];
    (room.racks || []).forEach((m, i) => out.push([128 + i * 16, 128 + i * 16 + 14, 0, 57]));
    if (room.emperor) out.push([room.emperor.fx0 - 3, room.emperor.fx1 + 3, 4, WALL + 3]);
    return out;
  }
  function wallFits(room, e) {
    const s = wallSize(e);
    if (e.x < 1 || e.x + s.w > RW - 1 || e.z < 2 || e.z + s.h > WALL - 1) return false;
    for (const [a, b, z0, z1] of wallBlocks(room)) if (e.x < b && a < e.x + s.w && e.z < z1 && z0 < e.z + s.h) return false;
    for (const o of conf(room.name).wall) {
      if (o === e) continue;
      const so = wallSize(o);
      if (e.x < o.x + so.w && o.x < e.x + s.w && e.z < o.z + so.h && o.z < e.z + s.h) return false;
    }
    return true;
  }
  function wallAt(room, sx, sy) {
    const c = conf(room.name);
    for (let i = c.wall.length - 1; i >= 0; i--) {
      const e = c.wall[i], s = wallSize(e), [x0, y0] = P(e.x, 0, e.z + s.h), [x1, y1] = P(e.x + s.w, 0, e.z);
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) return e;
    }
    return null;
  }

  // ── map: floor and wall colours (called from renderBackground) ──
  D.bgKey = () => String(D.bgVer);
  D.wallColors = (room) => wallPal(room);
  D.wallPattern = function (room, g) {
    const w = wallPal(room), x1 = room.boss ? room.boss.x : RW;
    if (w.pattern === 'brick') {
      for (let z = 4, row = 0; z < WALL; z += 4, row++) {
        wallY(g, 0, x1, z, z + 0.5, w.mortar);
        for (let x = (row % 2) * 4; x < x1; x += 8) wallY(g, x, x + 0.5, z, Math.min(WALL, z + 4), w.mortar);
      }
    } else if (w.pattern === 'wood') {
      for (let x = 0; x < x1; x += 5) wallY(g, x, x + 0.5, 4, WALL, w.line);
    }
  };
  function drawTile(g, room, x, y, x1, y1, f, alt, i, j) {
    fillPoly(g, [P(x, y), P(x1, y), P(x1, y1), P(x, y1)], alt ? f.a : f.b);
    if (f.line) for (const k of [4.5, 9.5]) if (y + k < y1) fillPoly(g, [P(x, y + k), P(x1, y + k), P(x1, y + k + 0.6), P(x, y + k + 0.6)], f.line);
    if (f.line) { const ox = x + ((i + j * 2) % 3) * 4.5; if (ox < x1) fillPoly(g, [P(ox, y), P(ox + 0.6, y), P(ox + 0.6, y1), P(ox, y1)], f.line); }
    if (f.grout) { fillPoly(g, [P(x, y), P(x1, y), P(x1, y + 0.6), P(x, y + 0.6)], f.grout); fillPoly(g, [P(x, y), P(x + 0.6, y), P(x + 0.6, y1), P(x, y1)], f.grout); }
    if (f.speck) for (let k = 0; k < 3; k++) { const h = hash(room.name + i + ',' + j + k), [sx, sy] = P(x + (h % 13), y + ((h >> 4) % 13)); if (sx < P(x1, y)[0] && sy < P(x, y1)[1]) px(g, sx, sy, f.speck); }
    if (f.vein) { const h = hash('v' + i + ',' + j); if (h % 3 === 0) { const [sx, sy] = P(x + 2 + (h % 8), y + 3 + ((h >> 3) % 7)); rect(g, sx, sy, 4, 1, f.vein); } }
  }
  D.drawFloor = function (room, g) {
    const m = conf(room.name).map, paint = m.paint;
    if (!m.floor && !Object.keys(paint).length) return false;
    for (let x = 0, i = 0; x < RW; x += TILE, i++) for (let y = 0, j = 0; y < RD; y += TILE, j++) {
      const f = FLOORS[paint[i + ',' + j]] || FLOORS[m.floor] || FLOORS.carpet;
      drawTile(g, room, x, y, Math.min(x + TILE, RW), Math.min(y + TILE, RD), f, ((i + j) % 2) === 0, i, j);
    }
    return true;
  };

  // The council has its own tile origin so resizing the desk area never
  // shifts painted rows. Preserve the oval rug on top of the parquet.
  D.drawCouncilFloor = function (room, g) {
    const { paint } = conf(room.name).map;
    if (!Object.keys(paint).length) return;
    const { x, y, rx, ry } = vg.set;
    g.save();
    g.beginPath(); g.rect(0, 0, RW, room.councilH);
    g.ellipse(x, y + 5, rx + 30, ry + 25, 0, 0, Math.PI * 2);
    g.clip('evenodd');
    g.translate(-OX, -room.councilY);
    for (let i = 0; i * TILE < RW; i++) for (let j = 0; j * TILE < floorEnd(room) - RD; j++) {
      const f = FLOORS[paint['c:' + i + ',' + j]];
      if (f) drawTile(g, room, i * TILE, RD + j * TILE, (i + 1) * TILE, RD + (j + 1) * TILE, f, (i + j) % 2 === 0, i, j);
    }
    g.restore();
  };

  // ── geometry ──
  const floorAt = (sx, sy) => [sx - OX, (sy - OY) / K];
  const snap = (v) => Math.round(v / SNAP) * SNAP;
  const heightOf = (it) => (it.kind === 'obj' ? (it.obj === 'seg' ? SEG_H : OBJ.get(it.obj)?.h ?? 14) : HEIGHT[it.kind] || 14);
  function screenBox(it) {
    const h = it.flat ? 0 : heightOf(it);
    const [x0, yTop] = P(it.x, it.y, h), [x1, yBot] = P(it.x + it.w, it.y + it.d, 0);
    return { x0: x0 - 1, x1: x1 + 1, y0: yTop - 1, y1: yBot + 1 };
  }
  function itemAt(room, sx, sy) {
    let best = null, bestFlat = null;
    for (const it of room.items) {
      if (!MOVABLE.has(it.kind)) continue;
      const b = screenBox(it);
      if (sx < b.x0 || sx > b.x1 || sy < b.y0 || sy > b.y1) continue;
      if (it.flat) { if (!bestFlat || it.w * it.d < bestFlat.w * bestFlat.d) bestFlat = it; } else if (!best || it.y + it.d > best.y + best.d) best = it;
    }
    return best || bestFlat;
  }
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.d && b.y < a.y + a.d;
  const inside = (p, it) => p.x >= it.x && p.x < it.x + it.w && p.y >= it.y && p.y < it.y + it.d;
  // Does the piece fit here? Inside the room, not on another piece, and not
  // on a spot a Claude needs (a seat, the door, the coffee…).
  function fits(room, it) {
    if (it.x < 0 || it.y < 2 || it.x + it.w > RW || it.y + it.d > floorEnd(room)) return false;
    if (it.y < RD && it.y + it.d > RD) return false;
    const door = room.councilDoor;
    if (!it.flat && overlap(it, { x: door.x - 4, y: RD - 12, w: door.w + 8, d: 74 / K })) return false;
    if (it.y >= RD) {
      // Keep the entire walk around the oval clear, even between sessions.
      const { x, y, rx, ry } = vg.set;
      const back = it.y - (it.flat ? 0 : heightOf(it) / K);
      const dx = x - clampN(x, it.x, it.x + it.w);
      const dy = y + 5 - clampN(y + 5, (back - RD) * K, (it.y + it.d - RD) * K);
      if ((dx / (rx + 30)) ** 2 + (dy / (ry + 25)) ** 2 < 1) return false;
      if (!it.flat) for (const board of room.councilBoards) {
        if (it.x < board.x + board.w + 2 && it.x + it.w > board.x - 2 && back < board.y + board.d + 2) return false;
      }
    }
    if (it.flat) return true;
    for (const o of room.items) if (o !== it && !o.flat && overlap(it, o)) return false;
    const mine = new Set(LINKS[it.id] || []);
    for (const [n, p] of Object.entries(room.pois)) if (!mine.has(n) && inside(p, it)) return false;
    for (const d of room.desks) if (inside(d.seat, it) || inside(d.stand, it)) return false;
    return true;
  }

  // ── holding ──
  function pickUp(room, it, fx, fy, isNew) {
    D.held = { room, it, ox: isNew ? it.w / 2 : fx - it.x, oy: isNew ? it.d / 2 : fy - it.y, from: { x: it.x, y: it.y, w: it.w, d: it.d, rot: it.rot || 0 }, isNew, moved: false, t0: performance.now() };
    it.lift = true;
    D.held.ok = fits(room, it);
    D.hover = null; D.hoverWall = null;
    SFX.pick();
    renderPanel();
  }
  function pickUpWall(room, e, sx, sy, isNew) {
    const s = wallSize(e);
    D.held = { wall: true, room, e, ox: isNew ? s.w / 2 : sx - OX - e.x, oz: isNew ? s.h / 2 : OY - sy - e.z, from: { x: e.x, z: e.z }, isNew, moved: false, t0: performance.now() };
    D.held.ok = wallFits(room, e);
    D.hover = null; D.hoverWall = null;
    SFX.pick();
    renderPanel();
  }
  function cancel() {
    const h = D.held;
    if (!h) return false;
    if (h.wall) { if (!h.isNew) { h.e.x = h.from.x; h.e.z = h.from.z; } }
    else {
      if (h.isNew) h.room.items = h.room.items.filter((i) => i !== h.it);
      else { h.it.x = h.from.x; h.it.y = h.from.y; h.it.w = h.from.w; h.it.d = h.from.d; if (h.from.rot) h.it.rot = h.from.rot; else delete h.it.rot; }
      h.it.lift = false;
    }
    D.held = null;
    renderPanel();
    return true;
  }
  function place() {
    const h = D.held, room = h.room, c = conf(room.name);
    if (h.wall) {
      h.ok = wallFits(room, h.e);
      if (!h.ok) { h.shake = performance.now(); SFX.nope(); return; }
      if (h.isNew) { const { kind, x, z, text: tx, color } = h.e; c.wall.push({ uid: c.uid++, kind, x, z, ...(tx ? { text: tx } : {}), ...(color ? { color } : {}) }); if (h.isNew === 'stash') c.stash.splice(h.stashIdx, 1); }
      D.held = null;
      const s = wallSize(h.e);
      sparkleAt(room, h.e.x + s.w / 2, 1, h.e.z + s.h / 2);
      D.status = ''; SFX.place(); save(); renderPanel();
      return;
    }
    const it = h.it;
    D.status = '';
    h.ok = fits(room, it);
    if (!h.ok) { h.shake = performance.now(); SFX.nope(); return; }
    if (h.isNew === 'catalog' || h.isNew === 'stash') {
      c.added.push({ uid: c.uid++, ...entryOf(it), ...position(it) });
      if (h.isNew === 'stash') c.stash.splice(h.stashIdx, 1);
    } else if (h.isNew === 'stored') {
      c.removed = c.removed.filter((id) => id !== it.id);
      setMove(c, it);
    } else if (it.id.startsWith('add:')) {
      const a = c.added.find((k) => 'add:' + k.uid === it.id);
      if (a) {
        delete a.council; Object.assign(a, position(it));
        if (it.obj === 'seg') { a.w = it.w; a.d = it.d; } else if (it.rot) a.rot = it.rot; else delete a.rot;
      }
    } else setMove(c, it);
    it.lift = false;
    D.held = null;
    sparkleAt(room, it.x + it.w / 2, it.y + it.d / 2, 4);
    SFX.place();
    relayout(room);
    save();
    renderPanel();
  }
  // Turn the piece in hand a quarter, around its centre (T, wheel, button).
  function turn(dir = 1) {
    const h = D.held;
    if (!h || h.wall) return;
    const it = h.it;
    if (!canTurn(it)) { setStatus('This piece cannot be turned (only catalog items can).', true); SFX.nope(); return; }
    const cx = it.x + it.w / 2, cy = it.y + it.d / 2;
    if (it.obj !== 'seg') it.rot = (((it.rot || 0) + dir) % 4 + 4) % 4;
    [it.w, it.d] = [it.d, it.w];
    if (!it.rot) delete it.rot;
    it.x = snap(cx - it.w / 2); it.y = snap(cy - it.d / 2);
    h.ox = it.w / 2; h.oy = it.d / 2;
    h.ok = fits(h.room, it); h.turned = performance.now();
    blip([[880, 0.04], [1047, 0.06]], 'triangle', 0.05);
    renderPanel();
  }
  function setMove(c, it) {
    if (it.x === it.x0 && it.y === it.y0) delete c.moves[it.id];
    else c.moves[it.id] = position(it);
  }
  // Into the storage box: default pieces are hidden, added ones go to the stash.
  function store(room, it) {
    const c = conf(room.name);
    if (D.held && D.held.it === it) {
      if (D.held.isNew) { cancel(); return; }
      it.lift = false; D.held = null;
    }
    if (it.id.startsWith('add:')) {
      const i = c.added.findIndex((k) => 'add:' + k.uid === it.id);
      if (i >= 0) { const a = c.added.splice(i, 1)[0]; const { uid, x, y, ...rest } = a; c.stash.push(rest); }
    } else {
      if (!c.removed.includes(it.id)) c.removed.push(it.id);
      delete c.moves[it.id];
    }
    D.hover = null;
    SFX.store(); relayout(room); save(); renderPanel();
  }
  function storeWall(room, e) {
    const c = conf(room.name);
    if (D.held && D.held.e === e) { if (D.held.isNew) { cancel(); return; } D.held = null; }
    const i = c.wall.indexOf(e);
    if (i >= 0) { c.wall.splice(i, 1); c.stash.push({ wall: true, kind: e.kind, ...(e.text ? { text: e.text } : {}), ...(e.color ? { color: e.color } : {}) }); }
    D.hoverWall = null;
    SFX.store(); save(); renderPanel();
  }
  // The free spot nearest to (x, y): a new piece lands where it fits.
  function freeSpot(room, it, x, y) {
    let best = null, bestD = Infinity;
    const ox = it.x, oy = it.y;
    for (let cx = 0; cx + it.w <= RW; cx += 4) for (let cy = 2; cy + it.d <= floorEnd(room); cy += 4) {
      const d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d >= bestD) continue;
      it.x = cx; it.y = cy;
      if (fits(room, it)) { best = [cx, cy]; bestD = d; }
    }
    it.x = ox; it.y = oy;
    return best;
  }
  function freeWallSpot(room, e, x, z) {
    let best = null, bestD = Infinity;
    const ox = e.x, oz = e.z;
    for (let cx = 1; cx < RW; cx += 2) for (let cz = 2; cz < WALL; cz += 2) {
      const d = (cx - x) ** 2 + ((cz - z) * 2) ** 2;
      if (d >= bestD) continue;
      e.x = cx; e.z = cz;
      if (wallFits(room, e)) { best = [cx, cz]; bestD = d; }
    }
    e.x = ox; e.z = oz;
    return best;
  }
  function spawn(room, it, isNew, extra = {}) {
    if (D.held) cancel();
    setTool('move');
    const v = room.view();
    const [fx, fy] = room.lastFloor || floorAt(v.x0 + v.w / 2, v.y0 + v.h / 2);
    it.x = snap(clampN(fx - it.w / 2, 0, RW - it.w)); it.y = snap(clampN(fy - it.d / 2, 2, floorEnd(room) - it.d));
    room.items.push(it);
    const spot = freeSpot(room, it, it.x, it.y);
    if (spot) [it.x, it.y] = spot;
    pickUp(room, it, it.x + it.w / 2, it.y + it.d / 2, isNew);
    Object.assign(D.held, extra);
    if (!spot) setStatus('No floor space left for this: store some furniture or enlarge the office (Map tab).', true);
  }
  function spawnWall(room, e, isNew, extra = {}) {
    if (D.held) cancel();
    setTool('move');
    const s = wallSize(e);
    e.x = Math.round(clampN((room.lastFloor ? room.lastFloor[0] : RW / 2) - s.w / 2, 1, RW - s.w - 1)); e.z = 24;
    const spot = freeWallSpot(room, e, e.x, e.z);
    if (spot) [e.x, e.z] = spot;
    pickUpWall(room, e, 0, 0, isNew);
    Object.assign(D.held, extra);
    if (!spot) setStatus('No wall space left: enlarge the office (Map tab, Width) or store a decoration.', true);
  }
  function sparkleAt(room, x, y, z) {
    const now = performance.now();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      D.fx.push({ room, x, y, vx: Math.cos(a) * (8 + Math.random() * 6), vy: Math.sin(a) * (8 + Math.random() * 6), z: z + Math.random() * 8, t0: now, c: ['#fff6b0', '#a8f0b0', '#ffd0e8', '#ffffff'][k % 4] });
    }
  }

  // ── map tools ──
  function setTool(t) { D.tool = t; D.seg = null; D.painting = false; D.paintHover = null; renderPanel(); }
  function tileAt(room, [x, y]) {
    const end = floorEnd(room);
    if (x < 0 || x >= RW || y < 0 || y >= end) return null;
    const offset = y >= RD ? RD : 0;
    const i = Math.floor(x / TILE), j = Math.floor((y - offset) / TILE);
    const top = offset + j * TILE;
    return { room, key: (offset ? 'c:' : '') + i + ',' + j, x: i * TILE, y: top,
      w: Math.min(TILE, RW - i * TILE), d: Math.min(TILE, (offset ? end : RD) - top) };
  }
  function paintAt(room, f) {
    const tile = tileAt(room, f);
    if (!tile) return;
    const m = conf(room.name).map, k = tile.key, cur = m.paint[k];
    if (D.brush === 'erase') { if (cur === undefined) return; delete m.paint[k]; }
    else { if (cur === D.brush) return; m.paint[k] = D.brush; }
    D.bgVer++; room.bgKey = '';
    SFX.paint();
  }
  function segItem(s) {
    const dx = s.x1 - s.x0, dy = s.y1 - s.y0, horiz = Math.abs(dx) >= Math.abs(dy);
    const it = horiz ? { x: Math.min(s.x0, s.x1), y: s.y0 - 1, w: Math.max(4, Math.abs(dx)), d: 2 } : { x: s.x0 - 1, y: Math.min(s.y0, s.y1), w: 2, d: Math.max(4, Math.abs(dy)) };
    return makeItem({ kind: 'obj', obj: 'seg', solid: true, ...it }, 'new:seg');
  }

  // ── mouse / touch on the office ──
  function bind(room) {
    room.decoBound = true;
    const cv = room.canvas;
    const where = (e) => { const [sx, sy] = room.toLogical(e); return { sx, sy, f: floorAt(sx, sy) }; };
    cv.addEventListener('pointermove', (e) => {
      if (!D.on) return;
      const { sx, sy, f } = where(e);
      room.lastFloor = f;
      if (D.tool === 'paint') {
        D.paintHover = tileAt(room, f);
        if (D.painting) paintAt(room, f);
        cv.style.cursor = 'crosshair';
        return;
      }
      if (D.tool === 'seg') {
        if (D.seg && D.seg.room === room) { D.seg.x1 = snap(f[0]); D.seg.y1 = snap(f[1]); D.seg.it = segItem(D.seg); D.seg.ok = fits(room, D.seg.it); }
        D.segHover = { room, x: snap(f[0]), y: snap(f[1]) };
        cv.style.cursor = 'crosshair';
        return;
      }
      const h = D.held;
      if (h && h.room === room) {
        if (h.wall) {
          const x = Math.round(sx - OX - h.ox), z = Math.round(OY - sy - h.oz);
          if (x !== h.e.x || z !== h.e.z) { const was = h.ok; h.e.x = x; h.e.z = z; h.moved = true; h.ok = wallFits(room, h.e); if (was !== h.ok) renderPanel(); }
        } else {
          const x = snap(f[0] - h.ox), y = snap(f[1] - h.oy);
          if (x !== h.it.x || y !== h.it.y) { const was = h.ok; h.it.x = x; h.it.y = y; h.moved = true; h.ok = fits(room, h.it); if (was !== h.ok) renderPanel(); }
        }
        cv.style.cursor = 'grabbing';
        return;
      }
      const it = itemAt(room, sx, sy), w = it ? null : wallAt(room, sx, sy);
      if (it !== D.hover || w !== D.hoverWall) { D.hover = it; D.hoverWall = w; D.hoverRoom = room; if (it || w) SFX.hover(); renderPanel(); }
      cv.style.cursor = it || w ? 'grab' : 'default';
    });
    cv.addEventListener('pointerleave', () => { if (D.on && !D.held) { D.hover = null; D.hoverWall = null; D.paintHover = null; D.segHover = null; renderPanel(); } });
    cv.addEventListener('pointerdown', (e) => {
      if (!D.on) return;
      e.preventDefault();
      const { sx, sy, f } = where(e);
      room.lastFloor = f;
      if (D.tool === 'paint') { try { cv.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } D.painting = true; paintAt(room, f); return; }
      if (D.tool === 'seg') { D.seg = { room, x0: snap(f[0]), y0: snap(f[1]), x1: snap(f[0]), y1: snap(f[1]) }; D.seg.it = segItem(D.seg); D.seg.ok = fits(room, D.seg.it); return; }
      if (D.held) { if (D.held.room === room) { D.held.down = true; if (e.button === 2) cancel(); else place(); } return; }
      const it = itemAt(room, sx, sy);
      if (it) { if (e.button === 2) store(room, it); else { pickUp(room, it, f[0], f[1], false); D.held.down = true; } return; }
      const w = wallAt(room, sx, sy);
      if (w) { if (e.button === 2) storeWall(room, w); else { pickUpWall(room, w, sx, sy, false); D.held.down = true; } }
    });
    cv.addEventListener('pointerup', () => {
      if (!D.on) return;
      if (D.painting) { D.painting = false; save(); return; }
      if (D.seg && D.seg.room === room) {
        const s = D.seg; D.seg = null;
        const len = Math.max(Math.abs(s.x1 - s.x0), Math.abs(s.y1 - s.y0));
        if (len < 4) return;
        if (!s.ok) { SFX.nope(); return; }
        const c = conf(room.name), it = s.it;
        c.added.push({ uid: c.uid++, kind: 'seg', ...position(it), w: it.w, d: it.d });
        sparkleAt(room, it.x + it.w / 2, it.y + it.d / 2, SEG_H);
        SFX.place(); relayout(room); save();
        return;
      }
      const h = D.held;
      if (!h || h.room !== room) return;
      if (h.down && h.moved && performance.now() - h.t0 > 180) place();
      if (D.held) D.held.down = false;
    });
    cv.addEventListener('contextmenu', (e) => { if (D.on) e.preventDefault(); });
    // Mouse wheel turns the piece in hand.
    cv.addEventListener('wheel', (e) => {
      if (!D.on || !D.held || D.held.wall || D.held.room !== room) return;
      e.preventDefault();
      const now = performance.now();
      if (now - (D.lastWheel || 0) < 160) return;
      D.lastWheel = now; turn(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  }

  // ── overlays (called from Room.render in decor mode) ──
  function footprint(g, it, color, alpha) {
    g.globalAlpha = alpha;
    fillPoly(g, [P(it.x, it.y), P(it.x + it.w, it.y), P(it.x + it.w, it.y + it.d), P(it.x, it.y + it.d)], color);
    g.globalAlpha = 1;
  }
  function outline(g, it, color) {
    const a = P(it.x, it.y), b = P(it.x + it.w, it.y), c = P(it.x + it.w, it.y + it.d), d = P(it.x, it.y + it.d);
    g.strokeStyle = color; g.lineWidth = 0.5;
    g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.lineTo(...c); g.lineTo(...d); g.closePath(); g.stroke();
  }
  function wallOutline(g, e, color, fill) {
    const s = wallSize(e), [x0, y0] = P(e.x - 1, 0, e.z + s.h + 1), [x1, y1] = P(e.x + s.w + 1, 0, e.z - 1);
    if (fill) { g.globalAlpha = 0.25; rect(g, x0, y0, x1 - x0, y1 - y0, color); g.globalAlpha = 1; }
    g.strokeStyle = color; g.lineWidth = 0.5; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
  D.underlay = function (room, g, t) {
    // Tile grid on the floor (the painting grid in paint mode).
    const paint = D.tool === 'paint', step = paint ? TILE : GRID, y0 = paint ? 0 : 2;
    g.globalAlpha = paint ? 0.25 : 0.16; g.strokeStyle = '#fff7d6'; g.lineWidth = 0.5;
    g.beginPath();
    const end = floorEnd(room);
    for (let x = 0; x <= RW; x += step) { g.moveTo(...P(x, y0)); g.lineTo(...P(x, end)); }
    for (const [start, stop] of [[y0, RD], [RD, end]]) {
      for (let y = start; y < stop; y += step) { g.moveTo(...P(0, y)); g.lineTo(...P(RW, y)); }
    }
    g.stroke(); g.globalAlpha = 1;
    if (paint && D.paintHover && D.paintHover.room === room) {
      const tile = D.paintHover, f = FLOORS[D.brush];
      footprint(g, tile, f ? f.a : '#ff6b6b', 0.6); outline(g, tile, '#fff7d6');
    }
    if (D.tool === 'seg' && D.seg && D.seg.room === room) { const c2 = D.seg.ok ? '#7be38a' : '#ff6b6b'; footprint(g, D.seg.it, c2, 0.45); outline(g, D.seg.it, c2); }
    const h = D.held && D.held.room === room && !D.held.wall ? D.held : null;
    if (D.hover && D.hoverRoom === room && !D.held) { footprint(g, D.hover, '#ffe27a', 0.28 + Math.sin(t * 5) * 0.08); outline(g, D.hover, '#ffe27a'); }
    if (h) {
      const c = h.ok ? '#7be38a' : '#ff6b6b';
      footprint(g, h.it, c, 0.42); outline(g, h.it, c);
      const [cx, cy] = P(h.it.x + h.it.w / 2, h.it.y + h.it.d / 2);
      g.globalAlpha = 0.35; g.fillStyle = '#000';
      g.beginPath(); g.ellipse(cx, cy, h.it.w / 2.2, Math.max(1.5, h.it.d * K / 2.4), 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
    }
  };
  D.drawLifted = function (room, g, it, t) {
    const h = D.held, sh = h && h.shake ? performance.now() - h.shake : 1e9;
    const lift = 6 + Math.sin(t * 6) * 1.2, dx = sh < 320 ? Math.sin(sh / 22) * 2 * (1 - sh / 320) : 0;
    g.save(); g.translate(dx, -lift);
    if (h && !h.ok) g.globalAlpha = 0.75;
    room.drawItem(g, it, t);
    g.restore();
  };
  function arrowOver(g, cx, top, name, t) {
    const y = top - 4 - Math.abs(Math.sin(t * 5)) * 3;
    g.fillStyle = '#3d2f1c'; g.beginPath(); g.moveTo(cx - 4, y - 5); g.lineTo(cx + 4, y - 5); g.lineTo(cx, y + 1); g.fill();
    g.fillStyle = '#ffe27a'; g.beginPath(); g.moveTo(cx - 3, y - 4.5); g.lineTo(cx + 3, y - 4.5); g.lineTo(cx, y); g.fill();
    const s = trunc(name, 24), w = textW(s);
    rect(g, cx - w / 2 - 2, y - 13, w + 4, 7, '#fbf6e4'); rect(g, cx - w / 2 - 2, y - 6, w + 4, 1, '#c9b88a');
    text(g, s, cx - w / 2, y - 12, '#5b4426');
  }
  D.overlay = function (room, g, t) {
    if (!D.held && D.hoverRoom === room) {
      if (D.hover) { const b = screenBox(D.hover); arrowOver(g, (b.x0 + b.x1) / 2, b.y0, itemName(D.hover), t); }
      else if (D.hoverWall) { const e = D.hoverWall, s = wallSize(e), [x0, y0] = P(e.x, 0, e.z + s.h); wallOutline(g, e, '#ffe27a', true); arrowOver(g, x0 + s.w / 2, y0, wallName(e), t); }
    }
    const h = D.held && D.held.room === room ? D.held : null;
    if (h && h.wall) wallOutline(g, h.e, h.ok ? '#7be38a' : '#ff6b6b', true);
    else if (h) { g.globalAlpha = 0.9; outline(g, h.it, h.ok ? '#7be38a' : '#ff6b6b'); g.globalAlpha = 1; }
    if (D.tool === 'seg' && D.seg && D.seg.room === room) { g.globalAlpha = 0.6; D.drawObj(room, g, D.seg.it, t); g.globalAlpha = 1; }
    if (D.tool === 'seg' && !D.seg && D.segHover && D.segHover.room === room) { const [sx, sy] = P(D.segHover.x, D.segHover.y); rect(g, sx - 1, sy - 1, 3, 3, '#ffe27a'); }
    const now = performance.now();
    D.fx = D.fx.filter((p) => now - p.t0 < 650);
    for (const p of D.fx) {
      if (p.room !== room) continue;
      const k = (now - p.t0) / 650, [sx, sy] = P(p.x + p.vx * k, p.y + p.vy * k, p.z + k * 10);
      g.globalAlpha = 1 - k; fine(g, sx - 0.5, sy - 1.5, 1, 4, p.c); fine(g, sx - 2, sy, 4, 1, p.c); g.globalAlpha = 1;
    }
  };

  // ── names and pictures ──
  function itemName(it) {
    if (it.kind === 'obj') return it.obj === 'seg' ? 'Wall' : OBJ.get(it.obj)?.name || 'Item';
    if (it.kind === 'bean' && it.color) { const s = LEGACY.find((c) => c.kind === 'bean' && c.color === it.color); if (s) return s.label; }
    return NAMES[it.kind] || it.kind;
  }
  function wallName(e) { const d = WOBJ.get(e.kind); return d ? (d.neon ? 'Neon “' + neonText(e) + '”' : d.name) : 'Decor'; }
  const thumbs = new Map();
  function thumb(room, spec) {
    const key = spec.kind + (spec.obj || '') + (spec.color || '') + (spec.rot ? '@' + spec.rot : '') + (spec.obj === 'seg' ? spec.w + 'x' + spec.d : '');
    if (thumbs.has(key)) return thumbs.get(key);
    const it = makeItem({ ...spec, x: 0, y: 0 }, 'thumb');
    const h = spec.flat ? 0 : heightOf(it), pad = 4;
    const W = spec.w + pad * 2 + 6, H = h + spec.d * K + pad * 2 + 4;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(W * RES); cv.height = Math.ceil(H * RES);
    const g = cv.getContext('2d');
    g.setTransform(RES, 0, 0, RES, 0, 0);
    g.translate(pad + 3 - OX, pad + 4 + h - OY);
    try { room.drawItem(g, it, 0); } catch (_) { /* some pieces need the room */ }
    const url = cv.toDataURL();
    thumbs.set(key, url);
    return url;
  }
  function thumbWall(room, e) {
    const key = 'w:' + e.kind + (e.text || '') + (e.color || '');
    if (thumbs.has(key)) return thumbs.get(key);
    const s = wallSize(e), pad = 3, cv = document.createElement('canvas');
    cv.width = Math.ceil((s.w + pad * 2) * RES); cv.height = Math.ceil((s.h + pad * 2) * RES);
    const g = cv.getContext('2d');
    g.setTransform(RES, 0, 0, RES, 0, 0);
    g.translate(pad - OX, pad + s.h - OY);
    try { drawWallEntry(room, g, { ...e, x: 0, z: 0 }, 0); } catch (_) { /* ignore */ }
    const url = cv.toDataURL();
    thumbs.set(key, url);
    return url;
  }
  const card = (img, label, act, i) => `<button class="deco-card" data-act="${act}" data-i="${i}" title="${esc(label)}"><img alt="" src="${img}"><span>${esc(label)}</span></button>`;

  // ── the panel ──
  const $ = (id) => document.getElementById(id);
  const panel = document.createElement('div');
  panel.id = 'deco';
  panel.className = 'deco hidden';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Decor mode');
  panel.innerHTML = `
    <div class="deco-head">
      <span class="deco-leaf">🍃</span><b>Decor mode</b>
      <div class="deco-tabs" role="tablist">
        <button data-tab="move" class="on">✋ Move</button>
        <button data-tab="catalog">📖 Catalog</button>
        <button data-tab="wall">🖼 Wall</button>
        <button data-tab="map">🗺 Map</button>
        <button data-tab="stash">📦 Storage <span id="deco-n"></span></button>
      </div>
      <button id="deco-mute" class="deco-icon" title="Sounds"></button>
      <button id="deco-close" class="deco-icon" title="Done (Esc)" aria-label="Done">✓</button>
    </div>
    <div id="deco-tools" class="deco-tools hidden">
      <input id="deco-q" type="search" placeholder="Search for an item…" autocomplete="off">
      <div class="deco-chips">${CATS.map(([k, l]) => `<button data-cat="${k}">${l}</button>`).join('')}</div>
    </div>
    <div id="deco-neon" class="deco-tools deco-neon hidden">
      <label>Neon text <input id="deco-neon-text" maxlength="24" autocomplete="off"></label>
      <div class="deco-swatches">${NEON_COLORS.map((c) => `<button data-neon="${c}" style="--c:${c}" title="${c}" aria-label="couleur ${c}"></button>`).join('')}</div>
    </div>
    <div id="deco-body" class="deco-body"></div>
    <div class="deco-foot"><span id="deco-status"></span>
      <form id="deco-auth" class="deco-auth hidden"><input id="deco-token" type="password" autocomplete="off" placeholder="talk.token"><button type="submit">OK</button></form>
    </div>`;
  document.body.appendChild(panel);
  panel.querySelectorAll('.deco-tabs button').forEach((b) => b.addEventListener('click', () => { D.tab = b.dataset.tab; if (D.tab !== 'map') setTool('move'); renderPanel(); }));
  panel.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { D.cat = b.dataset.cat; renderPanel(); }));
  $('deco-q').addEventListener('input', (e) => { D.q = e.target.value; renderPanel(); });
  $('deco-neon-text').value = D.neonText;
  $('deco-neon-text').addEventListener('input', (e) => {
    D.neonText = e.target.value.slice(0, 24) || ' ';
    const h = D.held;
    if (h && h.wall && WOBJ.get(h.e.kind)?.neon) { h.e.text = D.neonText; h.ok = wallFits(h.room, h.e); }
    renderPanel();
  });
  panel.querySelectorAll('[data-neon]').forEach((b) => b.addEventListener('click', () => {
    D.neonColor = b.dataset.neon;
    const h = D.held;
    if (h && h.wall && WOBJ.get(h.e.kind)?.neon) h.e.color = D.neonColor;
    renderPanel();
  }));
  $('deco-close').addEventListener('click', () => setMode(false));
  $('deco-mute').addEventListener('click', () => { D.muted = !D.muted; try { localStorage.setItem(LS_MUTE, D.muted ? '1' : '0'); } catch (_) { /* ignore */ } renderPanel(); });
  $('deco-auth').addEventListener('submit', (e) => { e.preventDefault(); const v = $('deco-token').value.trim(); if (v) { setTalkToken(v); $('deco-token').value = ''; save(); } });
  // Size sliders: the label follows while dragging, the office changes on release.
  panel.addEventListener('input', (e) => { const el = e.target; if (el.dataset && el.dataset.size) { const out = $('deco-size-' + el.dataset.size); if (out) out.textContent = '+' + el.value; } });
  panel.addEventListener('change', (e) => {
    const el = e.target, room = mainRoom();
    if (!room || !el.dataset || !el.dataset.size) return;
    conf(room.name).map[el.dataset.size] = Number(el.value) || 0;
    relayout(room); save(); renderPanel();
  });
  panel.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-act]') : null;
    if (!el) return;
    const room = mainRoom();
    if (!room) return;
    const act = el.dataset.act, i = Number(el.dataset.i), v = el.dataset.v, c = conf(room.name);
    if (act === 'cat') { const s = CATALOG[i]; const spec = s && specOf(s.kind, s.color); if (spec) spawn(room, makeItem(spec, 'new:' + i), 'catalog'); }
    else if (act === 'wallcat') { const def = [...WOBJ.values()][i]; if (def) spawnWall(room, { kind: def.id, x: 0, z: 0, ...(def.neon ? { text: D.neonText, color: D.neonColor } : {}) }, 'catalog'); }
    else if (act === 'stored') { const it = room.decoStored[i]; if (it) { const n = makeItem({ ...it }, it.id); n.x0 = it.x0; n.y0 = it.y0; spawn(room, n, 'stored'); } }
    else if (act === 'stash') {
      const s = c.stash[i];
      if (s && s.wall) spawnWall(room, { kind: s.kind, x: 0, z: 0, ...(s.text ? { text: s.text } : {}), ...(s.color ? { color: s.color } : {}) }, 'stash', { stashIdx: i });
      else { const spec = s && specOf(s.kind, s.color, s.w, s.d, s.rot); if (spec) spawn(room, makeItem(spec, 'new:stash'), 'stash', { stashIdx: i }); }
    }
    else if (act === 'cancel') cancel();
    else if (act === 'place') { if (D.held) place(); }
    else if (act === 'turn') turn(1);
    else if (act === 'store') { const h = D.held; if (h) { if (h.wall) storeWall(h.room, h.e); else store(h.room, h.it); } }
    else if (act === 'floor') { if (v === 'carpet') delete c.map.floor; else c.map.floor = v; D.bgVer++; room.bgKey = ''; save(); SFX.place(); renderPanel(); }
    else if (act === 'wallc') { if (v === 'lavender') delete c.map.wall; else c.map.wall = v; D.bgVer++; room.bgKey = ''; save(); SFX.place(); renderPanel(); }
    else if (act === 'brush') { D.brush = v; setTool('paint'); }
    else if (act === 'tool') setTool(D.tool === v ? 'move' : v);
    else if (act === 'unpaint') { if (!confirm('Erase all the floor paint?')) return; c.map.paint = {}; D.bgVer++; room.bgKey = ''; save(); renderPanel(); }
    else if (act === 'reset') {
      if (!confirm('Reset the whole office (furniture, walls, floor, size)? Added items go to storage.')) return;
      cancel();
      for (const a of c.added) { const { uid, x, y, ...rest } = a; c.stash.push(rest); }
      for (const w of c.wall) c.stash.push({ wall: true, kind: w.kind, ...(w.text ? { text: w.text } : {}), ...(w.color ? { color: w.color } : {}) });
      c.added = []; c.moves = {}; c.removed = []; c.wall = []; c.map = { paint: {} };
      D.bgVer++; relayout(room); save(); SFX.store(); renderPanel();
    }
  });

  const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function catalogItems() {
    const q = fold(D.q.trim());
    return CATALOG.map((s, i) => ({ s, i })).filter(({ s }) => (D.cat === 'tout' || s.cat === D.cat) && (!q || fold(s.label).includes(q)));
  }
  function swatch(act, v, name, colA, colB, on) {
    return `<button class="deco-sw${on ? ' on' : ''}" data-act="${act}" data-v="${v}" title="${esc(name)}"><i style="background:linear-gradient(135deg, ${colA} 50%, ${colB} 50%)"></i><span>${esc(name)}</span></button>`;
  }
  function renderPanel() {
    if (!D.on) return;
    const room = mainRoom();
    panel.querySelectorAll('.deco-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === D.tab));
    panel.querySelectorAll('[data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === D.cat));
    $('deco-mute').textContent = D.muted ? '🔇' : '🔊';
    const c = room ? conf(room.name) : { stash: [], map: {} }, nStored = (room?.decoStored?.length || 0) + c.stash.length;
    $('deco-n').textContent = nStored ? `(${nStored})` : '';
    const h = D.held, heldNeon = h && h.wall && WOBJ.get(h.e.kind)?.neon;
    $('deco-tools').classList.toggle('hidden', !!h || D.tab !== 'catalog');
    $('deco-neon').classList.toggle('hidden', !(heldNeon || (!h && D.tab === 'wall')));
    panel.querySelectorAll('[data-neon]').forEach((b) => b.classList.toggle('on', b.dataset.neon === (heldNeon ? h.e.color : D.neonColor)));
    const body = $('deco-body');
    let html = '';
    if (h) {
      const img = room ? (h.wall ? thumbWall(room, h.e) : thumb(room, h.it)) : '', name = h.wall ? wallName(h.e) : itemName(h.it);
      html = `<div class="deco-held"><img alt="" src="${img}"><div><b>${esc(name)}</b>
        <p>${h.ok ? (h.wall ? 'Drag it along the wall and click to hang it.' : 'Drag it where you want and click to place it.') : 'It does not fit here: find a green spot.'}</p></div>
        <div class="deco-actions">${h.ok ? '<button data-act="place">✓ Place here</button>' : ''}${!h.wall && canTurn(h.it) ? '<button data-act="turn">⟳ Turn <kbd>T</kbd></button>' : ''}<button data-act="cancel">↩ Cancel <kbd>Esc</kbd></button>${h.isNew === 'catalog' ? '' : '<button data-act="store">📦 Store <kbd>R</kbd></button>'}</div></div>`;
    } else if (D.tab === 'move') {
      const hv = D.hover ? itemName(D.hover) : D.hoverWall ? wallName(D.hoverWall) : '';
      html = `<div class="deco-help"><p><b>Click</b> a piece of furniture (or a wall decoration) to pick it up, then click where you want it (or drag it).
        The spot is <span class="ok">green</span> when it fits, <span class="ko">red</span> when it does not.</p>
        <p>Decorate the council room below the glass. Leave the boards, aisle and oval rug clear.</p>
        <p><kbd>T</kbd>, the wheel or ⟳: turn the item you are holding (Shift+T for the other way). <b>Right-click</b> ou <kbd>R</kbd> : store what is under the pointer. The Claudes follow: coffee, couch and ping-pong go with their furniture.</p>
        ${hv ? `<p class="deco-hover">👆 ${esc(hv)}</p>` : ''}
        <div class="deco-actions"><button data-act="reset">♻ Reset everything</button></div></div>`;
    } else if (D.tab === 'catalog') {
      const list = catalogItems();
      html = list.length && room ? `<p class="deco-count">${list.length} objet${list.length > 1 ? 's' : ''}</p><div class="deco-grid">${list.map(({ s, i }) => card(thumb(room, specOf(s.kind, s.color)), s.label, 'cat', i)).join('')}</div>` : '<p class="deco-empty">No matching item.</p>';
    } else if (D.tab === 'wall') {
      html = room ? `<p class="deco-count">${WOBJ.size} decorations for the back wall: one click hangs it in the nearest free spot. The neon uses the text and color chosen above. Need more wall? Map tab, Width.</p><div class="deco-grid">${[...WOBJ.values()].map((d, i) => card(thumbWall(room, { kind: d.id, x: 0, z: 0, ...(d.neon ? { text: D.neonText, color: D.neonColor } : {}) }), d.neon ? 'Neon “' + D.neonText + '”' : d.name, 'wallcat', i)).join('')}</div>` : '';
    } else if (D.tab === 'map') {
      const m = c.map, ex = room ? D.extra(room) : { w: 0, d: 0 };
      html = `<div class="deco-map">
        <h4>Office floor</h4><div class="deco-sws">${Object.entries(FLOORS).map(([k, f]) => swatch('floor', k, f.name, f.a, f.line || f.grout || f.b, (m.floor || 'carpet') === k)).join('')}</div>
        <h4>Wall color</h4><div class="deco-sws">${Object.entries(WALLS).map(([k, w]) => swatch('wallc', k, w.name, w.wall, w.base, (m.wall || 'lavender') === k)).join('')}</div>
        <h4>Office size</h4>
        <div class="deco-size"><label>Width <input type="range" min="0" max="240" step="8" value="${ex.w}" data-size="w"> <output id="deco-size-w">+${ex.w}</output></label>
        <label>Depth <input type="range" min="0" max="120" step="8" value="${ex.d}" data-size="d"> <output id="deco-size-d">+${ex.d}</output></label></div>
        <h4>Tools</h4>
        <div class="deco-actions"><button data-act="tool" data-v="paint" class="${D.tool === 'paint' ? 'on' : ''}">🖌 Paint tiles</button>
          <button data-act="tool" data-v="seg" class="${D.tool === 'seg' ? 'on' : ''}">🧱 Draw a wall</button>
          <button data-act="unpaint">🧽 Erase the paint</button></div>
        ${D.tool === 'paint' ? `<p class="deco-tip">Pick a floor, then click or drag over office or council tiles. The eraser brings back the base floor.</p><div class="deco-sws">${Object.entries(FLOORS).map(([k, f]) => swatch('brush', k, f.name, f.a, f.line || f.grout || f.b, D.brush === k)).join('')}${swatch('brush', 'erase', 'Eraser', '#fbf6e4', '#e6d9b0', D.brush === 'erase')}</div>` : ''}
        ${D.tool === 'seg' ? '<p class="deco-tip">Press, drag and release on the floor to draw a straight low wall. The Claudes walk around it. To remove it: Move tab, right-click it.</p>' : ''}
      </div>`;
    } else {
      const items = room ? [...room.decoStored.map((it, i) => card(thumb(room, it), itemName(it), 'stored', i)), ...c.stash.map((s, i) => {
        if (s.wall) return WOBJ.get(s.kind) ? card(thumbWall(room, { ...s, x: 0, z: 0 }), wallName(s), 'stash', i) : '';
        const spec = specOf(s.kind, s.color, s.w, s.d, s.rot);
        return spec ? card(thumb(room, spec), itemName(makeItem(spec, '')), 'stash', i) : '';
      })] : [];
      html = items.length ? `<div class="deco-grid">${items.join('')}</div>` : '<p class="deco-empty">Storage is empty. Right-click a piece of furniture or a decoration to put it here.</p>';
    }
    if (body.dataset.html !== html) { body.innerHTML = html; body.dataset.html = html; }
    const st = $('deco-status');
    st.textContent = D.status || (D.remote ? 'Changes are saved for everyone.' : 'Saved in this browser.');
    st.classList.toggle('bad', D.statusBad);
    $('deco-auth').classList.toggle('hidden', !D.needToken);
  }

  // ── the tab ──
  function setMode(on) {
    if (D.on === on) return;
    if (!on) { cancel(); D.tool = 'move'; D.seg = null; D.painting = false; }
    D.on = on; D.hover = null; D.hoverWall = null;
    if (on) { if (typeof closeInspector === 'function') closeInspector(); showcase = null; if (talkState.open) closeTalk(); load(); }
    document.body.classList.toggle('deco-on', on);
    panel.classList.toggle('hidden', !on);
    for (const [id, v] of [['mode-live', !on], ['mode-deco', on]]) { const b = $(id); if (b) { b.classList.toggle('on', v); if (id === 'mode-deco') b.setAttribute('aria-pressed', String(v)); } }
    for (const r of rooms.values()) r.canvas.style.cursor = 'default';
    if (on) { D.status = ''; renderPanel(); }
    try { history.replaceState(null, '', on ? '#deco' : location.pathname + location.search); } catch (_) { /* ignore */ }
  }
  D.setMode = setMode;
  $('mode-live')?.addEventListener('click', () => setMode(false));
  $('mode-deco')?.addEventListener('click', () => setMode(true));
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!D.on) { if ((e.key === 'd' || e.key === 'D') && !talkState.open) { setMode(true); e.preventDefault(); } return; }
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (cancel()) return;
      if (D.tool !== 'move') { setTool('move'); return; }
      setMode(false);
      return;
    }
    if (e.key === 'r' || e.key === 'R' || e.key === 'Delete' || e.key === 'Backspace') {
      const h = D.held;
      if (h && !h.isNew) { if (h.wall) storeWall(h.room, h.e); else store(h.room, h.it); }
      else if (!h && D.hover && D.hoverRoom) store(D.hoverRoom, D.hover);
      else if (!h && D.hoverWall && D.hoverRoom) storeWall(D.hoverRoom, D.hoverWall);
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if ((e.key === 't' || e.key === 'T') && D.held) { turn(e.shiftKey ? -1 : 1); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.key === 'd' || e.key === 'D') { setMode(false); e.stopImmediatePropagation(); return; }
    if (e.key === 'f' || e.key === 'F') return; // full screen still works
    e.stopImmediatePropagation();
  }, true);

  // Rooms built before this script loaded get their layout now.
  load().then(() => { for (const r of rooms.values()) if (!r.decoBound) relayout(r); if (location.hash === '#deco') setMode(true); });
})();
