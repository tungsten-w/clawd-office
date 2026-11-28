// ─── mode déco ──────────────────────────────────────────────────────────
// The "Déco" tab turns the office into a little decoration game: hover a
// piece of furniture (a bouncing arrow points at it), pick it up (it floats
// above the floor), slide it on the tile grid (green footprint: fits, red:
// it bumps into something), drop it with a pop and a few sparkles. Furniture
// can go to the storage box and come back, and the catalogue adds new
// pieces. Saved on the server (/deco, shared by every viewer), with this
// browser as a fallback.
(() => {
  'use strict';
  const SNAP = 2;              // placement grid (world units)
  const GRID = 8;              // grid drawn on the floor
  const LS_KEY = 'clawd-deco', LS_MUTE = 'clawd-deco-mute';

  const MOVABLE = new Set(['counter', 'cooler', 'printer', 'bins', 'plant', 'couch', 'rug', 'bean', 'pingpong', 'arcade', 'books', 'statue', 'aquarium',
    'coatrack', 'floorlamp', 'bigplant', 'tree', 'xmastree', 'espresso', 'mailpile', 'mailspill', 'camera', 'ringlight', 'deskrug']);
  // Height of each piece, for picking it with the mouse.
  const HEIGHT = { counter: 26, cooler: 20, printer: 21, bins: 10, plant: 24, couch: 13, bean: 4, pingpong: 12, arcade: 24, books: 28, statue: 26, aquarium: 24,
    coatrack: 33, floorlamp: 34, bigplant: 38, tree: 64, xmastree: 64, espresso: 20, mailpile: 44, camera: 22, ringlight: 30 };
  const NAMES = { counter: 'Comptoir café', cooler: 'Fontaine à eau', printer: 'Imprimante', bins: 'Poubelles de tri', plant: 'Plante', couch: 'Canapé', rug: 'Tapis',
    bean: 'Pouf', pingpong: 'Ping-pong', arcade: "Borne d'arcade", books: 'Bibliothèque', statue: 'Statue de Clawd I', aquarium: 'Aquarium', coatrack: 'Portemanteau',
    floorlamp: 'Lampadaire', bigplant: 'Grande plante', tree: 'Arbre-banc', xmastree: 'Sapin', espresso: 'Machine espresso', mailpile: 'Pile de courrier',
    mailspill: 'Lettres par terre', camera: 'Caméra', ringlight: 'Lumière annulaire', deskrug: 'Grand tapis' };
  // Where the Claudes go to use a piece: these spots move (or vanish) with it.
  const LINKS = { 'counter#0': ['coffee'], 'cooler#0': ['cooler'], 'printer#0': ['printer'], 'plant#1': ['plant'], 'tree#0': ['bench1', 'bench2'],
    'xmastree#0': ['xmas1', 'xmas2'], 'couch#0': ['couchL', 'couchR'], 'bean#0': ['bean1'], 'bean#1': ['bean2'], 'pingpong#0': ['pingL', 'pingR'],
    'arcade#0': ['arcade'], 'books#0': ['books'] };
  const CATALOG = [
    { kind: 'plant', w: 10, d: 10, solid: true },
    { kind: 'bigplant', w: 12, d: 12, solid: true },
    { kind: 'bean', w: 12, d: 12, color: '#c46f8e', label: 'Pouf rose' },
    { kind: 'bean', w: 12, d: 12, color: '#6fa8c4', label: 'Pouf bleu' },
    { kind: 'bean', w: 12, d: 12, color: '#7fb069', label: 'Pouf vert' },
    { kind: 'bean', w: 12, d: 12, color: '#e0b84f', label: 'Pouf moutarde' },
    { kind: 'floorlamp', w: 5, d: 5, solid: true },
    { kind: 'coatrack', w: 5, d: 5, solid: true },
    { kind: 'aquarium', w: 28, d: 10, solid: true },
    { kind: 'arcade', w: 12, d: 9, solid: true },
    { kind: 'books', w: 26, d: 7, solid: true },
    { kind: 'bins', w: 13, d: 5, solid: true },
    { kind: 'cooler', w: 9, d: 9, solid: true },
    { kind: 'espresso', w: 11, d: 9, solid: true },
    { kind: 'statue', w: 11, d: 8, solid: true },
    { kind: 'couch', w: 34, d: 12, solid: true },
    { kind: 'pingpong', w: 34, d: 16, solid: true },
    { kind: 'tree', w: 40, d: 22, solid: true },
    { kind: 'rug', w: 46, d: 30, flat: true },
  ];

  const D = window.Deco = {
    on: false, tab: 'move', data: {}, held: null, hover: null, fx: [], muted: false,
    status: '', statusBad: false, needToken: false, remote: true, lastText: '', timer: 0,
  };
  try { D.muted = localStorage.getItem(LS_MUTE) === '1'; } catch (_) { /* private mode */ }

  // ── data ──
  function conf(name) {
    const c = D.data[name] || (D.data[name] = {});
    c.moves = c.moves && typeof c.moves === 'object' ? c.moves : {};
    c.removed = Array.isArray(c.removed) ? c.removed : [];
    c.added = Array.isArray(c.added) ? c.added : [];
    c.stash = Array.isArray(c.stash) ? c.stash : [];
    c.uid = c.uid || 1;
    return c;
  }
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  function makeItem(spec, id) {
    const it = { kind: spec.kind, x: num(spec.x, 0), y: num(spec.y, 0), w: spec.w, d: spec.d, depth: 0, solid: !!spec.solid, id };
    if (spec.flat) { it.flat = true; it.depth = -1; it.solid = false; }
    if (spec.color) it.color = spec.color;
    return it;
  }
  const catSpec = (kind, color) => CATALOG.find((c) => c.kind === kind && (!color || c.color === color)) || CATALOG.find((c) => c.kind === kind);

  // Called at the end of Room.layout(): ids, then the saved changes.
  D.apply = function (room) {
    const c = conf(room.name), n = {};
    for (const it of room.items) { const k = n[it.kind] || 0; n[it.kind] = k + 1; it.id = it.kind + '#' + k; it.x0 = it.x; it.y0 = it.y; }
    room.decoStored = [];
    room.items = room.items.filter((it) => {
      if (!MOVABLE.has(it.kind)) return true;
      const links = LINKS[it.id] || [];
      if (c.removed.includes(it.id)) { room.decoStored.push(it); for (const p of links) delete room.pois[p]; return false; }
      const m = c.moves[it.id];
      if (m && Number.isFinite(m.x) && Number.isFinite(m.y)) {
        const dx = m.x - it.x, dy = m.y - it.y;
        it.x = m.x; it.y = m.y;
        for (const p of links) if (room.pois[p]) room.pois[p] = { ...room.pois[p], x: room.pois[p].x + dx, y: room.pois[p].y + dy };
      }
      return true;
    });
    for (const a of c.added) {
      const spec = catSpec(a.kind, a.color);
      if (!spec || !a.uid) continue;
      room.items.push(makeItem({ ...spec, x: a.x, y: a.y, color: a.color || spec.color }, 'add:' + a.uid));
    }
    if (!room.decoBound) bind(room);
  };

  // Rebuild the room with the new furniture; Claudes using a piece that
  // moved get up and pick something else to do.
  function relayout(room) {
    const before = JSON.stringify(room.pois);
    const old = { ...room.pois };
    room.layout(room.nDesks, room.racks, room.nVideo);
    if (JSON.stringify(room.pois) === before) return;
    for (const b of room.bots.values()) {
      const poi = b.act && b.act.poi;
      if (!poi) continue;
      const a = old[poi], p = room.pois[poi];
      if (!p || !a || a.x !== p.x || a.y !== p.y) { b.release(); b.path = []; b.act = null; }
    }
  }
  function relayoutAll() { for (const r of rooms.values()) relayout(r); renderPanel(); }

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
      if (j && j.rooms && typeof j.rooms === 'object') { D.data = j.rooms; D.lastText = text; relayoutAll(); }
    } catch (_) { /* keep the current layout */ }
  }
  function save() {
    clearTimeout(D.timer);
    D.timer = setTimeout(async () => {
      const body = JSON.stringify({ rooms: D.data });
      try { localStorage.setItem(LS_KEY, JSON.stringify(D.data)); } catch (_) { /* private mode */ }
      if (!D.remote) { setStatus('✓ enregistré dans ce navigateur'); return; }
      try {
        const r = await fetch('deco', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Clawd-Token': talkToken() }, body });
        if (r.status === 401) { D.needToken = true; setStatus('jeton requis pour enregistrer', true); return; }
        if (r.status === 404 || r.status === 405) { D.remote = false; setStatus('✓ enregistré dans ce navigateur'); return; }
        if (!r.ok) throw new Error(r.status);
        D.needToken = false; D.lastText = body;
        setStatus('✓ enregistré pour tout le monde');
      } catch (_) { setStatus('⚠ pas enregistré (serveur injoignable)', true); }
    }, 350);
  }
  function setStatus(s, bad) { D.status = s; D.statusBad = !!bad; renderPanel(); }
  // Others' changes show up within a few seconds.
  setInterval(() => { if (!D.held && document.visibilityState === 'visible') load(); }, 15000);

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
  };

  // ── geometry ──
  const floorAt = (sx, sy) => [sx - OX, (sy - OY) / K];
  const snap = (v) => Math.round(v / SNAP) * SNAP;
  function screenBox(it) {
    const h = it.flat ? 0 : HEIGHT[it.kind] || 14;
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
  // Does the held piece fit here? Inside the room, not on another piece,
  // and not on a spot a Claude needs (a seat, the door, the coffee…).
  function fits(room, it) {
    if (it.x < 0 || it.y < 2 || it.x + it.w > RW || it.y + it.d > RD) return false;
    if (it.flat) return true;
    for (const o of room.items) if (o !== it && !o.flat && overlap(it, o)) return false;
    const mine = new Set(LINKS[it.id] || []);
    for (const [n, p] of Object.entries(room.pois)) if (!mine.has(n) && inside(p, it)) return false;
    for (const d of room.desks) if (inside(d.seat, it) || inside(d.stand, it)) return false;
    return true;
  }

  // ── holding ──
  function pickUp(room, it, fx, fy, isNew) {
    D.held = { room, it, ox: isNew ? it.w / 2 : fx - it.x, oy: isNew ? it.d / 2 : fy - it.y, from: { x: it.x, y: it.y }, isNew, moved: false, t0: performance.now() };
    it.lift = true;
    D.held.ok = fits(room, it);
    D.hover = null;
    SFX.pick();
    renderPanel();
  }
  function cancel() {
    const h = D.held;
    if (!h) return false;
    if (h.isNew) h.room.items = h.room.items.filter((i) => i !== h.it);
    else { h.it.x = h.from.x; h.it.y = h.from.y; }
    h.it.lift = false;
    D.held = null;
    renderPanel();
    return true;
  }
  function place() {
    const h = D.held, room = h.room, it = h.it;
    h.ok = fits(room, it);
    if (!h.ok) { h.shake = performance.now(); SFX.nope(); return; }
    const c = conf(room.name);
    if (h.isNew === 'catalog' || h.isNew === 'stash') {
      const uid = c.uid++;
      c.added.push({ uid, kind: it.kind, x: it.x, y: it.y, ...(it.color ? { color: it.color } : {}) });
      if (h.isNew === 'stash') c.stash.splice(h.stashIdx, 1);
    } else if (h.isNew === 'stored') {
      c.removed = c.removed.filter((id) => id !== it.id);
      setMove(c, it);
    } else if (it.id.startsWith('add:')) {
      const a = c.added.find((k) => 'add:' + k.uid === it.id);
      if (a) { a.x = it.x; a.y = it.y; }
    } else setMove(c, it);
    it.lift = false;
    D.held = null;
    sparkle(room, it);
    SFX.place();
    relayout(room);
    save();
    renderPanel();
  }
  function setMove(c, it) {
    if (it.x === it.x0 && it.y === it.y0) delete c.moves[it.id];
    else c.moves[it.id] = { x: it.x, y: it.y };
  }
  // Into the storage box: default pieces are hidden, added ones go to the stash.
  function store(room, it) {
    const c = conf(room.name);
    if (D.held && D.held.it === it) {
      if (D.held.isNew === 'catalog') { cancel(); return; }
      if (D.held.isNew === 'stored' || D.held.isNew === 'stash') { cancel(); return; }
      it.lift = false; D.held = null;
    }
    if (it.id.startsWith('add:')) {
      const i = c.added.findIndex((k) => 'add:' + k.uid === it.id);
      if (i >= 0) { const a = c.added.splice(i, 1)[0]; c.stash.push({ kind: a.kind, ...(a.color ? { color: a.color } : {}) }); }
    } else {
      if (!c.removed.includes(it.id)) c.removed.push(it.id);
      delete c.moves[it.id];
    }
    D.hover = null;
    SFX.store();
    relayout(room);
    save();
    renderPanel();
  }
  function spawn(room, it, isNew, extra = {}) {
    if (D.held) cancel();
    const v = room.view();
    const [fx, fy] = room.lastFloor || floorAt(v.x0 + v.w / 2, v.y0 + v.h / 2);
    it.x = snap(fx - it.w / 2); it.y = snap(fy - it.d / 2);
    room.items.push(it);
    pickUp(room, it, fx, fy, isNew);
    Object.assign(D.held, extra);
  }
  function sparkle(room, it) {
    const now = performance.now();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      D.fx.push({ room, x: it.x + it.w / 2, y: it.y + it.d / 2, vx: Math.cos(a) * (8 + Math.random() * 6), vy: Math.sin(a) * (8 + Math.random() * 6), z: 4 + Math.random() * 8, t0: now, c: ['#fff6b0', '#a8f0b0', '#ffd0e8', '#ffffff'][k % 4] });
    }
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
      const h = D.held;
      if (h && h.room === room) {
        const x = snap(f[0] - h.ox), y = snap(f[1] - h.oy);
        if (x !== h.it.x || y !== h.it.y) { const was = h.ok; h.it.x = x; h.it.y = y; h.moved = true; h.ok = fits(room, h.it); if (was !== h.ok) renderPanel(); }
        cv.style.cursor = 'grabbing';
        return;
      }
      const it = itemAt(room, sx, sy);
      if (it !== D.hover) { D.hover = it; D.hoverRoom = room; if (it) SFX.hover(); renderPanel(); }
      cv.style.cursor = it ? 'grab' : 'default';
    });
    cv.addEventListener('pointerleave', () => { if (D.on && !D.held) { D.hover = null; renderPanel(); } });
    cv.addEventListener('pointerdown', (e) => {
      if (!D.on) return;
      e.preventDefault();
      const { sx, sy, f } = where(e);
      room.lastFloor = f;
      if (D.held) { if (D.held.room === room) { D.held.down = true; if (e.button === 2) cancel(); else place(); } return; }
      const it = itemAt(room, sx, sy);
      if (!it) return;
      if (e.button === 2) { store(room, it); return; }
      pickUp(room, it, f[0], f[1], false);
      D.held.down = true;
    });
    // Drag and drop too: releasing after a real move puts the piece down.
    cv.addEventListener('pointerup', () => {
      const h = D.held;
      if (!D.on || !h || h.room !== room) return;
      if (h.down && h.moved && performance.now() - h.t0 > 180) place();
      if (D.held) D.held.down = false;
    });
    cv.addEventListener('contextmenu', (e) => { if (D.on) e.preventDefault(); });
  }

  // ── drawing (called from Room.render) ──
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
  D.underlay = function (room, g, t) {
    // Tile grid on the floor.
    g.globalAlpha = 0.16; g.strokeStyle = '#fff7d6'; g.lineWidth = 0.5;
    g.beginPath();
    for (let x = 0; x <= RW; x += GRID) { const a = P(x, 2), b = P(x, RD); g.moveTo(...a); g.lineTo(...b); }
    for (let y = 2; y <= RD; y += GRID) { const a = P(0, y), b = P(RW, y); g.moveTo(...a); g.lineTo(...b); }
    g.stroke(); g.globalAlpha = 1;
    const h = D.held && D.held.room === room ? D.held : null;
    if (D.hover && D.hoverRoom === room && !h) { footprint(g, D.hover, '#ffe27a', 0.28 + Math.sin(t * 5) * 0.08); outline(g, D.hover, '#ffe27a'); }
    if (h) {
      const col = h.ok ? '#7be38a' : '#ff6b6b';
      footprint(g, h.it, col, 0.42); outline(g, h.it, col);
      // Soft shadow under the floating piece.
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
  D.overlay = function (room, g, t) {
    // Bouncing arrow over the piece under the mouse.
    const it = D.held && D.held.room === room ? null : D.hoverRoom === room ? D.hover : null;
    if (it) {
      const b = screenBox(it), cx = (b.x0 + b.x1) / 2, y = b.y0 - 4 - Math.abs(Math.sin(t * 5)) * 3;
      g.fillStyle = '#3d2f1c'; g.beginPath(); g.moveTo(cx - 4, y - 5); g.lineTo(cx + 4, y - 5); g.lineTo(cx, y + 1); g.fill();
      g.fillStyle = '#ffe27a'; g.beginPath(); g.moveTo(cx - 3, y - 4.5); g.lineTo(cx + 3, y - 4.5); g.lineTo(cx, y); g.fill();
      const name = trunc(itemName(it), 22), w = textW(name);
      rect(g, cx - w / 2 - 2, y - 13, w + 4, 7, '#fbf6e4'); rect(g, cx - w / 2 - 2, y - 6, w + 4, 1, '#c9b88a');
      text(g, name, cx - w / 2, y - 12, '#5b4426');
    }
    // The footprint's edge stays visible over the furniture in front.
    const h = D.held && D.held.room === room ? D.held : null;
    if (h) { g.globalAlpha = 0.9; outline(g, h.it, h.ok ? '#7be38a' : '#ff6b6b'); g.globalAlpha = 1; }
    // Sparkles after a drop.
    const now = performance.now();
    D.fx = D.fx.filter((p) => now - p.t0 < 650);
    for (const p of D.fx) {
      if (p.room !== room) continue;
      const k = (now - p.t0) / 650, [sx, sy] = P(p.x + p.vx * k, p.y + p.vy * k, p.z + k * 10);
      g.globalAlpha = 1 - k; fine(g, sx - 0.5, sy - 1.5, 1, 4, p.c); fine(g, sx - 2, sy, 4, 1, p.c); g.globalAlpha = 1;
    }
  };

  // ── the panel ──
  const $ = (id) => document.getElementById(id);
  const panel = document.createElement('div');
  panel.id = 'deco';
  panel.className = 'deco hidden';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Mode déco');
  panel.innerHTML = `
    <div class="deco-head">
      <span class="deco-leaf">🍃</span><b>Mode déco</b>
      <div class="deco-tabs" role="tablist">
        <button data-tab="move" class="on">✋ Déplacer</button>
        <button data-tab="catalog">📖 Catalogue</button>
        <button data-tab="stash">📦 Rangement <span id="deco-n"></span></button>
      </div>
      <button id="deco-mute" class="deco-icon" title="Sons"></button>
      <button id="deco-close" class="deco-icon" title="Terminer (Échap)" aria-label="Terminer">✓</button>
    </div>
    <div id="deco-body" class="deco-body"></div>
    <div class="deco-foot"><span id="deco-status"></span>
      <form id="deco-auth" class="deco-auth hidden"><input id="deco-token" type="password" autocomplete="off" placeholder="jeton talk.token"><button type="submit">OK</button></form>
    </div>`;
  document.body.appendChild(panel);
  panel.querySelectorAll('.deco-tabs button').forEach((b) => b.addEventListener('click', () => { D.tab = b.dataset.tab; renderPanel(); }));
  $('deco-close').addEventListener('click', () => setMode(false));
  $('deco-mute').addEventListener('click', () => { D.muted = !D.muted; try { localStorage.setItem(LS_MUTE, D.muted ? '1' : '0'); } catch (_) { /* ignore */ } renderPanel(); });
  $('deco-auth').addEventListener('submit', (e) => { e.preventDefault(); const v = $('deco-token').value.trim(); if (v) { setTalkToken(v); $('deco-token').value = ''; save(); } });
  panel.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-act]') : null;
    if (!el) return;
    const room = rooms.get('office') || [...rooms.values()][0];
    if (!room) return;
    const act = el.dataset.act, i = Number(el.dataset.i);
    if (act === 'cat') { const s = CATALOG[i]; spawn(room, makeItem(s, 'new:' + i), 'catalog'); }
    else if (act === 'stored') { const it = room.decoStored[i]; if (it) { const n = makeItem({ ...it }, it.id); n.x0 = it.x0; n.y0 = it.y0; spawn(room, n, 'stored'); } }
    else if (act === 'stash') { const c = conf(room.name), s = c.stash[i], spec = s && catSpec(s.kind, s.color); if (spec) spawn(room, makeItem({ ...spec, color: s.color || spec.color }, 'new:stash'), 'stash', { stashIdx: i }); }
    else if (act === 'cancel') cancel();
    else if (act === 'store') { const h = D.held; if (h) store(h.room, h.it); }
    else if (act === 'reset') {
      if (!confirm('Remettre tout le bureau comme au départ ? Les meubles ajoutés vont au rangement.')) return;
      cancel();
      const c = conf(room.name);
      for (const a of c.added) c.stash.push({ kind: a.kind, ...(a.color ? { color: a.color } : {}) });
      c.added = []; c.moves = {}; c.removed = [];
      relayout(room); save(); SFX.store(); renderPanel();
    }
  });
  function itemName(it) {
    if (it.kind === 'bean' && it.color) { const s = CATALOG.find((c) => c.kind === 'bean' && c.color === it.color); if (s) return s.label; }
    return NAMES[it.kind] || it.kind;
  }

  // Small pictures of each piece, drawn by the office itself.
  const thumbs = new Map();
  function thumb(room, spec) {
    const key = spec.kind + (spec.color || '');
    if (thumbs.has(key)) return thumbs.get(key);
    const h = spec.flat ? 0 : HEIGHT[spec.kind] || 14, pad = 4;
    const W = spec.w + pad * 2 + 6, H = h + spec.d * K + pad * 2;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(W * RES); cv.height = Math.ceil(H * RES);
    const g = cv.getContext('2d');
    g.setTransform(RES, 0, 0, RES, 0, 0);
    g.translate(pad + 3 - OX, pad + h - OY);
    try { room.drawItem(g, makeItem({ ...spec, x: 0, y: 0 }, 'thumb'), 0); } catch (_) { /* some pieces need the room */ }
    const url = cv.toDataURL();
    thumbs.set(key, url);
    return url;
  }
  function card(room, spec, label, act, i) {
    return `<button class="deco-card" data-act="${act}" data-i="${i}" title="${esc(label)}"><img alt="" src="${thumb(room, spec)}"><span>${esc(label)}</span></button>`;
  }
  function renderPanel() {
    if (!D.on) return;
    const room = rooms.get('office') || [...rooms.values()][0];
    panel.querySelectorAll('.deco-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === D.tab));
    $('deco-mute').textContent = D.muted ? '🔇' : '🔊';
    const c = room ? conf(room.name) : { stash: [] }, nStored = (room?.decoStored?.length || 0) + c.stash.length;
    $('deco-n').textContent = nStored ? `(${nStored})` : '';
    const body = $('deco-body'), h = D.held;
    let html = '';
    if (h) {
      html = `<div class="deco-held"><img alt="" src="${room ? thumb(room, h.it) : ''}"><div><b>${esc(itemName(h.it))}</b>
        <p>${h.ok ? 'Glisse-le où tu veux et clique pour le poser.' : 'Ça ne rentre pas ici : trouve une case verte.'}</p></div>
        <div class="deco-actions"><button data-act="cancel">↩ Annuler <kbd>Échap</kbd></button>${h.isNew === 'catalog' ? '' : '<button data-act="store">📦 Ranger <kbd>R</kbd></button>'}</div></div>`;
    } else if (D.tab === 'move') {
      html = `<div class="deco-help"><p><b>Clique</b> sur un meuble pour le prendre, puis clique là où tu veux le poser (ou glisse-le).
        La case est <span class="ok">verte</span> quand il rentre, <span class="ko">rouge</span> quand il gêne.</p>
        <p><b>Clic droit</b> ou <kbd>R</kbd> : ranger le meuble survolé. Les Claudes suivent : le café, le canapé ou le ping-pong vont avec leur meuble.</p>
        ${D.hover ? `<p class="deco-hover">👆 ${esc(itemName(D.hover))}</p>` : ''}
        <div class="deco-actions"><button data-act="reset">♻ Tout remettre comme avant</button></div></div>`;
    } else if (D.tab === 'catalog') {
      html = `<div class="deco-grid">${room ? CATALOG.map((s, i) => card(room, s, s.label || NAMES[s.kind], 'cat', i)).join('') : ''}</div>`;
    } else {
      const items = room ? [...room.decoStored.map((it, i) => card(room, it, itemName(it), 'stored', i)), ...c.stash.map((s, i) => { const spec = catSpec(s.kind, s.color); return spec ? card(room, { ...spec, color: s.color || spec.color }, itemName({ kind: s.kind, color: s.color }), 'stash', i) : ''; })] : [];
      html = items.length ? `<div class="deco-grid">${items.join('')}</div>` : '<p class="deco-empty">Le rangement est vide. Clic droit sur un meuble pour l\'y mettre.</p>';
    }
    if (body.dataset.html !== html) { body.innerHTML = html; body.dataset.html = html; }
    const st = $('deco-status');
    st.textContent = D.status || (D.remote ? 'Les changements sont enregistrés pour tout le monde.' : 'Enregistré dans ce navigateur.');
    st.classList.toggle('bad', D.statusBad);
    $('deco-auth').classList.toggle('hidden', !D.needToken);
  }

  // ── the tab ──
  function setMode(on) {
    if (D.on === on) return;
    if (!on) cancel();
    D.on = on; D.hover = null;
    if (on) { if (typeof closeInspector === 'function') closeInspector(); showcase = null; if (talkState.open) closeTalk(); load(); }
    document.body.classList.toggle('deco-on', on);
    panel.classList.toggle('hidden', !on);
    for (const [id, v] of [['mode-live', !on], ['mode-deco', on]]) { const b = $(id); if (b) { b.classList.toggle('on', v); b.setAttribute('aria-selected', String(v)); } }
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
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!cancel()) setMode(false); return; }
    if (e.key === 'r' || e.key === 'R' || e.key === 'Delete' || e.key === 'Backspace') {
      const it = D.held ? D.held.it : D.hover, room = D.held ? D.held.room : D.hoverRoom;
      if (it && room && D.held?.isNew !== 'catalog') { store(room, it); e.preventDefault(); }
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === 'd' || e.key === 'D') { setMode(false); e.stopImmediatePropagation(); return; }
    if (e.key === 'f' || e.key === 'F') return; // full screen still works
    e.stopImmediatePropagation();
  }, true);

  // Rooms built before this script loaded get their layout now.
  load().then(() => { for (const r of rooms.values()) if (!r.decoBound) relayout(r); if (location.hash === '#deco') setMode(true); });
})();
