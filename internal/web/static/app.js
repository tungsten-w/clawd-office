// clawd-office — the web office.
// An isometric pixel-art office per machine, drawn from scratch with
// fillRect on a low-resolution buffer, where each Claude Code session is a
// little Clawd that lives its life according to its real state.
'use strict';

// ─── the room ───────────────────────────────────────────────────────────
const WOOD = '#b98c62', WOOD_TOP = '#d0a479', METAL = '#6b7088', DARK = '#2b2e3f';

class Room {
  constructor(machine, host) {
    this.name = machine.name;
    this.seed = hash(machine.name);
    this.machine = machine;
    this.bots = new Map();
    this.deskOf = new Map();          // session id -> desk index
    this.poiTaken = new Map();        // poi name -> bot id
    this.marks = [];                  // whiteboard scribbles
    this.el = document.createElement('article');
    this.el.className = 'room';
    this.el.innerHTML = '<div class="room-head"><h2></h2><span class="meta"></span><span class="count"></span></div>';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'scene';
    this.el.appendChild(this.canvas);
    host.appendChild(this.el);
    this.buf = document.createElement('canvas'); this.buf.width = LW; this.buf.height = LH;
    this.g = this.buf.getContext('2d');
    this.bg = document.createElement('canvas'); this.bg.width = LW; this.bg.height = LH;
    // In decor mode (deco.js) the canvas belongs to the furniture.
    this.canvas.addEventListener('click', (e) => { if (window.Deco?.on) return; this.click(e); });
    // A character can be dropped on the council room, to join the swarm.
    this.canvas.draggable = true;
    this.canvas.addEventListener('dragstart', (e) => {
      const b = window.Deco?.on ? null : this.hit(e);
      if (!b || !councilEl) { e.preventDefault(); return; }
      const [x, y, w, h] = [b.bbox.x, b.bbox.y, b.bbox.w, b.bbox.h], ghost = document.createElement('canvas');
      ghost.width = w * 4; ghost.height = h * 4; ghost.style.cssText = 'position:fixed;left:-999px';
      const g = ghost.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(this.buf, x * RES, y * RES, w * RES, h * RES, 0, 0, w * 4, h * 4);
      document.body.append(ghost); e.dataTransfer.setDragImage(ghost, w * 2, h * 2); setTimeout(() => ghost.remove(), 0);
      staffDrag(e, b.id, this.machine.agents.find((a) => a.session_id === b.id)?.name || 'this agent');
    });
    // An image dropped on a character is food for it.
    for (const ev of ['dragover', 'dragleave', 'drop']) this.canvas.addEventListener(ev, (e) => {
      if (window.Deco?.on || !hasFiles(e)) return;
      e.preventDefault();
      const b = ev === 'dragleave' ? null : this.hit(e);
      if (ev !== 'dragleave') e.dataTransfer.dropEffect = b ? 'copy' : 'none';
      this.hungry = ev === 'drop' ? null : b?.id;
      if (ev !== 'drop' || !b) return;
      const files = [...e.dataTransfer.files];
      inspect(this, b); openTalk(this, b); addImages(files);
    });
    this.canvas.addEventListener('mousemove', (e) => { if (window.Deco?.on) return; this.canvas.style.cursor = this.hit(e) || this.onPainting(e) || this.onRack(e) ? 'pointer' : 'default'; });
    this.layout(6, []);
    this.update(machine);
  }

  // Furniture, desks, points of interest and the walkable grid. The office
  // grows with the number of desks (Claudes) and racks (machines).
  layout(nDesks, machines, nVideo) {
    this.nDesks = nDesks;
    // The studio holds one desk, the video corner station, with two seats
    // (studio Claudes: video, wispra).
    const nV = 2;
    this.nVideo = nV;
    this.racks = machines || this.racks || [];
    const cols = nDesks <= 9 ? 3 : nDesks <= 16 ? 4 : 5, rows = Math.ceil(nDesks / cols);
    this.cols = cols;
    const nRacks = Math.max(1, this.racks.length);
    const doorX = Math.max(128 + nRacks * 16 + 8, 40 + cols * 48 + 4);
    const front = 34 + rows * 36;
    // Right of the desks: the big tree (or the Christmas tree).
    const vx = 40 + cols * 48 + 16;
    // The boss office (glass walls) closes the room on the right.
    // Extra room made in decor mode (Map tab).
    const ex = window.Deco?.extra ? window.Deco.extra(this) : { w: 0, d: 0 };
    const B = Math.max(240, doorX + 124, vx + 96) + ex.w, bx = B + 6, bossW = 76, bossD = 70;
    this.baseRW = B;
    this.boss = { x: bx, w: bossW, d: bossD };
    this.bossDoor = { x: bx + 8, w: 16, y: bossD };
    // The studio reaches the council glazing, below the boss office and a
    // corridor seen through glass. Its glass door is on top, on the corridor.
    const sy = bossD + 14;
    setGeometry(bx + bossW, Math.max(front + 44, sy + bossD + 2) + ex.d);
    const sD = RD - sy;
    this.studio = { x: bx, y: sy, w: bossW, d: sD };
    this.studioDoor = { x: bx + 8, w: 16, y: sy };
    this.councilLayout();
    const treeY = 38;
    for (const c of [this.buf, this.bg]) if (c.width !== LW * RES || c.height !== LH * RES) { c.width = LW * RES; c.height = LH * RES; }
    this.door = { x: doorX, w: 22 };
    this.desks = [];
    for (let i = 0; i < nDesks; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      const x = 40 + c * 48, y = 34 + r * 36;
      this.desks.push({ x, y, w: 30, d: 12, seat: { x: x + 19, y: y - 5 }, stand: { x: x + 36, y: y + 4 }, deco: (this.seed >> (i % 24)) % 4 });
    }
    // Video desks come after the normal ones in this.desks.
    {
      // Corner desk: the editing desk along the back, a return along the
      // right wall (see 'vwing'); the Claude sits in the corner.
      const x = bx + 6, y = sy + 16;
      this.desks.push({ x, y, w: 50, d: 14, seat: { x: x + 42, y: y - 5 }, stand: { x: x + 24, y: y + 22 }, video: true, studio: true });
      // Second seat at the same desk, in front of the preview monitor: a
      // twin entry sharing the desk's geometry (only its chair is drawn).
      const main = this.desks[this.desks.length - 1];
      this.desks.push({ x, y, w: 50, d: 14, seat: { x: x + 14, y: y - 5 }, stand: { x: x + 10, y: y + 22 }, video: true, studio: true, twin: main });
    }
    this.couch = { x: B - 56, y: Math.max(front + 4, RD - 38), w: 34, d: 12 };
    this.items = [];
    this.items.push({ kind: 'vrug', x: bx, y: sy + 1, w: bossW, d: sD - 1, depth: -1, solid: false, flat: true });
    for (const d of this.desks.filter((k) => k.video && !k.twin)) {
      this.items.push({ kind: 'vwing', x: d.x + d.w, y: d.y, w: 10, d: 30, depth: 0, solid: true, desk: d });
      this.items.push({ kind: 'pc', x: d.x + d.w + 1, y: d.y + 32, w: 9, d: 11, depth: 0, solid: true, desk: d });
    }
    this.items.push({ kind: 'camera', x: bx + 4, y: sy + 40, w: 6, d: 6, depth: 0, solid: true });
    this.items.push({ kind: 'ringlight', x: bx + 1, y: sy + 3, w: 6, d: 6, depth: 0, solid: true });
    this.items.push(
      // Studio walls: partition on the left (the corridor stays open), glass
      // with a door on the corridor side, low glass at the front so we see in.
      { kind: 'partition', x: bx - 2, y: sy, w: 2, d: sD, depth: 0, solid: true },
      { kind: 'glass', x: bx, y: sy, w: 8, d: 1, depth: 0, solid: true, zt: 44 },
      { kind: 'glassdoor', x: bx + 8, y: sy, w: 16, d: 1, depth: 0, solid: false, zr: 44, door: this.studioDoor },
      { kind: 'glass', x: bx + 24, y: sy, w: bossW - 24, d: 1, depth: 0, solid: true, zt: 44 },
      { kind: 'glass', x: bx, y: RD, w: bossW, d: 1, depth: 0, solid: true, zt: 30 },
    );
    for (const d of this.desks) {
      this.items.push({ kind: 'chair', x: d.seat.x - 4, y: d.seat.y - 3, w: 8, d: 5, depth: d.seat.x + d.seat.y - 3, solid: false, desk: d });
      if (!d.twin) this.items.push({ kind: 'desk', x: d.x, y: d.y, w: d.w, d: d.d, depth: d.x + d.w / 2 + d.y + d.d + 2, solid: true, desk: d });
    }
    // The boss desk: only the Claude labelled boss = true in agents.toml sits there.
    this.bossDeskIdx = this.desks.length;
    this.desks.push({ x: bx + 16, y: 28, w: 44, d: 16, seat: { x: bx + 39, y: 22 }, stand: { x: bx + 50, y: 52 }, boss: true });
    const counterY = Math.min(front - 6, RD - 40);
    this.counterY = counterY;
    this.items.push(
      { kind: 'counter', x: 2, y: counterY, w: 14, d: 34, depth: 9 + counterY + 34, solid: true },
      { kind: 'cooler', x: 3, y: counterY - 14, w: 9, d: 9, depth: 7 + counterY - 9, solid: true },
      { kind: 'printer', x: 26, y: 3, w: 13, d: 10, depth: 0, solid: true },
      // Recycling bins along the left wall.
      { kind: 'bins', x: 2, y: 30, w: 13, d: 5, depth: 0, solid: true },
      { kind: 'plant', x: 4, y: 4, w: 10, d: 10, depth: 18, solid: true },
      { kind: 'plant', x: B - 16, y: 4, w: 10, d: 10, depth: 0, solid: true },
      { kind: 'couch', x: this.couch.x, y: this.couch.y, w: this.couch.w, d: this.couch.d, depth: this.couch.x + this.couch.w / 2 + this.couch.y + this.couch.d, solid: true },
      { kind: 'rug', x: this.couch.x - 6, y: this.couch.y - 6, w: 46, d: 30, depth: -1, solid: false, flat: true },
      { kind: 'bean', x: this.couch.x - 34, y: this.couch.y + 2, w: 12, d: 12, depth: this.couch.x - 28 + this.couch.y + 8, solid: false, color: '#c46f8e' },
      { kind: 'bean', x: this.couch.x - 18, y: this.couch.y + 14, w: 12, d: 12, depth: this.couch.x - 12 + this.couch.y + 20, solid: false, color: '#6fa8c4' },
      { kind: 'pingpong', x: 66, y: front + 8, w: 34, d: 16, depth: 0, solid: true },
      { kind: 'arcade', x: doorX + 28, y: 3, w: 12, d: 9, depth: 0, solid: true },
      { kind: 'books', x: doorX + 44, y: 2, w: 26, d: 7, depth: 0, solid: true },
      { kind: 'plant', x: B - 14, y: this.couch.y - 2, w: 9, d: 9, depth: 0, solid: true },
      // A marble Clawd I on the floor, facing out under its painting.
      { kind: 'statue', x: doorX + 86, y: 26, w: 11, d: 8, depth: 0, solid: true },
      // Open-space decorations.
      { kind: 'deskrug', x: 32, y: 22, w: cols * 48 + 6, d: rows * 36 + 6, depth: -2, solid: false, flat: true },
      { kind: 'aquarium', x: 22, y: front + 22, w: 28, d: 10, depth: 0, solid: true },
      { kind: 'coatrack', x: doorX - 9, y: 3, w: 5, d: 5, depth: 0, solid: true },
      { kind: 'floorlamp', x: this.couch.x - 48, y: this.couch.y - 4, w: 5, d: 5, depth: 0, solid: true },
      { kind: 'bigplant', x: 112, y: front + 12, w: 12, d: 12, depth: 0, solid: true },
      // Boss office: floor, side partition, glass front with a door, furniture.
      { kind: 'bossfloor', x: bx, y: 0, w: bossW, d: bossD, depth: -1, solid: false, flat: true },
      { kind: 'partition', x: bx - 2, y: 0, w: 2, d: bossD, depth: 0, solid: true },
      { kind: 'glass', x: bx, y: bossD, w: 8, d: 1, depth: 0, solid: true },
      { kind: 'glassdoor', x: bx + 8, y: bossD, w: 16, d: 1, depth: 0, solid: false },
      { kind: 'glass', x: bx + 24, y: bossD, w: bossW - 24, d: 1, depth: 0, solid: true },
      { kind: 'bossdesk', x: bx + 16, y: 28, w: 44, d: 16, depth: 0, solid: true },
      { kind: 'bosschair', x: bx + 34, y: 18, w: 10, d: 7, depth: 0, solid: false },
      { kind: 'espresso', x: bx + 3, y: 4, w: 11, d: 9, depth: 0, solid: true },
      // A big indoor tree in a wooden planter-bench, below the boss office.
      isXmas()
        ? { kind: 'xmastree', x: vx + 24, y: treeY, w: 32, d: 20, depth: 0, solid: true }
        : { kind: 'tree', x: vx + 20, y: treeY, w: 40, d: 22, depth: 0, solid: true },
      // Until the boss shows up, a moving box waits in the corner.
      // The boss handles everything: a towering pile of letters to answer.
      { kind: 'mailspill', x: bx + bossW - 34, y: bossD - 26, w: 33, d: 25, depth: -1, solid: false, flat: true },
      { kind: 'mailpile', x: bx + bossW - 15, y: bossD - 12, w: 14, d: 11, depth: 0, solid: true },
      { kind: 'movingbox', x: bx + bossW - 38, y: bossD - 15, w: 19, d: 10, depth: 0, solid: false },
      { kind: 'plant', x: bx + bossW - 13, y: 4, w: 10, d: 10, depth: 0, solid: true },
    );
    // One server rack per machine of the mesh, along the back wall.
    this.racks.forEach((m, i) => this.items.push({ kind: 'rack', x: 128 + i * 16, y: 2, w: 14, d: 11, depth: 0, solid: true, machine: m }));
    this.pois = {
      coffee: { x: 22, y: counterY + 12, face: -1, act: 'coffee' },
      cooler: { x: 18, y: counterY - 10, face: -1, act: 'cooler' },
      window1: { x: 16, y: 12, face: 0, act: 'window' },
      window2: { x: doorX + 42, y: 14, face: 0, act: 'window' },
      board: { x: 92, y: 9, face: 0, act: 'board' },
      printer: { x: 32, y: 19, face: 0, act: 'printer' },
      plant: { x: B - 10, y: 20, face: 1, act: 'plant' },
      ...(isXmas() ? {
        xmas1: { x: vx + 16, y: treeY + 22, face: 1, act: 'xmas' },
        xmas2: { x: vx + 64, y: treeY + 22, face: -1, act: 'xmas' },
      } : {
        bench1: { x: vx + 30, y: treeY + 24, face: 0, act: 'bench', z: 6 },
        bench2: { x: vx + 50, y: treeY + 24, face: 0, act: 'bench', z: 6 },
      }),
      couchL: { x: this.couch.x + 9, y: this.couch.y + 7, face: 0, act: 'couch', z: 5 },
      couchR: { x: this.couch.x + 25, y: this.couch.y + 7, face: 0, act: 'couch', z: 5 },
      bean1: { x: this.couch.x - 28, y: this.couch.y + 8, face: 0, act: 'couch', z: 3 },
      bean2: { x: this.couch.x - 12, y: this.couch.y + 20, face: 0, act: 'couch', z: 3 },
      door: { x: doorX + 10, y: 6, face: 0, act: 'door' },
      pingL: { x: 58, y: front + 16, face: 1, act: 'ping' },
      pingR: { x: 108, y: front + 16, face: -1, act: 'ping' },
      arcade: { x: doorX + 34, y: 17, face: 0, act: 'arcade' },
      books: { x: doorX + 57, y: 14, face: 0, act: 'books' },
    };
    this.pingY = front + 8;
    this.racks.forEach((m, i) => { this.pois['rack' + i] = { x: 135 + i * 16, y: 18, face: 0, act: 'rack' }; });
    // Furniture moved, stored or added in decor mode (deco.js).
    window.Deco?.apply(this);
    // Grid of blocked cells.
    this.gw = Math.ceil(RW / CELL); this.gh = Math.ceil(RD / CELL);
    this.councilGrid = null;
    this.block = new Uint8Array(this.gw * this.gh);
    for (const it of this.items) {
      if (!it.solid) continue;
      for (let cx = Math.floor(it.x / CELL); cx <= Math.floor((it.x + it.w - 1) / CELL); cx++)
        for (let cy = Math.floor(it.y / CELL); cy <= Math.floor((it.y + it.d - 1) / CELL); cy++)
          if (cx >= 0 && cy >= 0 && cx < this.gw && cy < this.gh) this.block[cy * this.gw + cx] = 1;
    }
    for (let cx = 0; cx < this.gw; cx++) this.block[cx] = 1; // hugging the back wall looks odd
    this.bgKey = '';
  }

  ensureDesks(n, machines, nVideo) {
    let want = Math.max(6, n - Math.min(2, nVideo));
    const cols = want <= 9 ? 3 : want <= 16 ? 4 : 5;
    want = Math.ceil(want / cols) * cols;
    const key = machines.map((m) => m.name).join(',');
    const shrink = want < this.nDesks && n <= want - 1;
    if (want > this.nDesks || shrink || key !== this.rackKey) {
      this.rackKey = key;
      this.layout(want, machines, nVideo);
      // Re-seat everyone, grouped by machine.
      this.deskOf.clear();
      for (const b of [...this.bots.values()].sort((a, c) => (a.agent.machine + a.agent.name).localeCompare(c.agent.machine + c.agent.name))) {
        b.deskIdx = this.freeDesk(b.id, b.agent.machine, b.video, b.boss); b.path = []; b.act = null;
      }
    } else {
      for (const [i, it] of this.items.entries()) if (it.kind === 'rack') it.machine = machines.find((m) => m.name === it.machine.name) || it.machine;
    }
  }

  // A free desk, next to the desks of the same machine when possible.
  // Studio Claudes (video, wispra) always take a studio desk while one is
  // free; only when the studio is full do they get a normal desk.
  freeDesk(id, machine, video, boss) {
    if (boss && this.bossDeskIdx !== undefined) { this.deskOf.set(id, this.bossDeskIdx); return this.bossDeskIdx; }
    const v0 = this.nDesks, v1 = this.nDesks + (this.nVideo || 1), used = new Set(this.deskOf.values());
    let studioFree = -1;
    for (let i = v0; i < v1 && studioFree < 0; i++) if (!used.has(i)) studioFree = i;
    if (this.deskOf.has(id)) {
      const i = this.deskOf.get(id);
      if (i >= v0 && i < v1 ? video : i < this.nDesks && !(video && studioFree >= 0)) return i;
    }
    if (video && studioFree >= 0) { this.deskOf.set(id, studioFree); return studioFree; }
    const lo = 0, hi = this.nDesks;
    const mates = [...this.deskOf.entries()].filter(([k]) => k.startsWith(machine + '/')).map(([, i]) => i);
    let best = -1, bestD = Infinity;
    for (let i = lo; i < hi; i++) {
      if (used.has(i)) continue;
      const d = mates.length ? Math.min(...mates.map((j) => Math.abs(j - i))) : i;
      if (d < bestD) { best = i; bestD = d; }
    }
    if (best >= 0) { this.deskOf.set(id, best); return best; }
    this.deskOf.set(id, lo + (hash(id) % (hi - lo)));
    return this.deskOf.get(id);
  }

  update(machine) {
    this.machine = machine;
    this.allMachines = machine.all || [];
    const head = this.el.querySelector('.room-head');
    head.querySelector('h2').textContent = machine.title || machine.name;
    head.querySelector('.meta').innerHTML = (machine.machines || []).map((m) => `<span class="mtag"><span class="sym" style="background:${colorOf(m.name)}">${esc(element(m.name).symbol)}</span>${esc(m.title || m.name)} <b>${m.agents.length}</b></span>`).join(' ');
    head.querySelector('.count').textContent = `${machine.agents.length} ${machine.agents.length === 1 ? 'agent' : 'agents'}`;
    const agents = machine.online ? machine.agents.filter((a) => !vg.gone.has(a.session_id) && !inCouncil.has(a.session_id) && !vg.leavers.some((L) => L.key === a.session_id)) : []; // the fired are at home, the swarms in the council room
    this.ensureDesks(agents.length, machine.racks || machine.machines || [], agents.filter(isVideo).length);
    const seen = new Set();
    for (const a of agents) {
      seen.add(a.session_id);
      let b = this.bots.get(a.session_id);
      if (!b) {
        b = new Bot(this, a); this.bots.set(a.session_id, b);
        if (!this.loaded) b.placeAtHome(); else b.walkIn = true;
      }
      b.setAgent(a);
    }
    for (const [id, b] of this.bots) if (!seen.has(id)) {
      // The council plays their way out, or in.
      if (vg.gone.has(id) || this.attending?.has(id)) { b.release(); this.bots.delete(id); this.deskOf.delete(id); }
      else b.leave();
    }
    if (machine.online) this.loaded = true;
  }

  // A random walkable spot within r of p (for panicking Claudes).
  randomFree(p, r) {
    for (let k = 0; k < 40; k++) {
      const x = Math.max(4, Math.min(RW - 4, p.x + rnd(-r, r))), y = Math.max(CELL, Math.min(RD - 4, p.y + rnd(-r, r)));
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
      if (cx < this.gw && cy < this.gh && !this.block[cy * this.gw + cx]) return { x: cx * CELL + CELL / 2, y: cy * CELL + CELL / 2 };
    }
    return { x: p.x, y: p.y };
  }

  // Only trips to relocated furniture need the larger grid. Leave room
  // around the oval, and cross the glazing through the sliding door.
  councilWalkGrid() {
    if (this.councilGrid) return this.councilGrid;
    const W = this.gw, H = Math.floor((RD + this.councilH / K) / CELL);
    const grid = new Uint8Array(W * H), door = this.councilDoor;
    grid.set(this.block);
    const { x, y, rx, ry } = vg.set;
    for (let j = this.gh; j < H; j++) for (let i = 0; i < W; i++) {
      const px = (i + 0.5) * CELL, py = ((j + 0.5) * CELL - RD) * K;
      const glass = j === this.gh && (px < door.x + 3 || px > door.x + door.w - 3);
      if (glass || ((px - x) / (rx + 16)) ** 2 + ((py - y - 5) / (ry + 16)) ** 2 < 1) grid[j * W + i] = 1;
    }
    const furniture = this.items.filter(it => it.solid && it.y >= RD && !it.lift);
    for (const it of [...this.councilBoards, ...furniture]) {
      for (let j = Math.floor(it.y / CELL); j < (it.y + it.d) / CELL && j < H; j++)
        for (let i = Math.floor(it.x / CELL); i < (it.x + it.w) / CELL && i < W; i++)
          if (i >= 0) grid[j * W + i] = 1;
    }
    // A seat inside a sofa or bench is reached from its front edge.
    for (const p of Object.values(this.pois)) if (p.y >= RD && p.z) {
      const seat = furniture.find(it => it.x <= p.x && it.x + it.w >= p.x && it.y <= p.y && it.y + it.d >= p.y);
      if (seat) for (let j = Math.floor(p.y / CELL); j < (seat.y + seat.d) / CELL && j < H; j++)
        grid[j * W + Math.floor(p.x / CELL)] = 0;
    }
    return this.councilGrid = grid;
  }

  // ── path finding (A* on a 4-neighbour grid) ──
  findPath(from, to) {
    const council = from.y >= RD || to.y >= RD;
    const blocked = council ? this.councilWalkGrid() : this.block;
    const W = this.gw, H = blocked.length / W;
    const c = (p) => [Math.max(0, Math.min(W - 1, Math.floor(p.x / CELL))), Math.max(0, Math.min(H - 1, Math.floor(p.y / CELL)))];
    const [sx, sy] = c(from), [tx, ty] = c(to);
    const start = sy * W + sx, goal = ty * W + tx;
    const g = new Float32Array(W * H).fill(Infinity), came = new Int32Array(W * H).fill(-1);
    const open = [start]; g[start] = 0;
    const hf = (i) => Math.abs((i % W) - tx) + Math.abs(Math.floor(i / W) - ty);
    const inOpen = new Uint8Array(W * H); inOpen[start] = 1;
    let guard = 0;
    while (open.length && guard++ < W * H) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (g[open[i]] + hf(open[i]) < g[open[bi]] + hf(open[bi])) bi = i;
      const cur = open.splice(bi, 1)[0]; inOpen[cur] = 0;
      if (cur === goal) break;
      const cx = cur % W, cy = Math.floor(cur / W);
      for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx;
        if (blocked[n] && n !== goal && n !== start) continue;
        const ng = g[cur] + 1 + (came[cur] >= 0 && (came[cur] % W === nx) !== (cx === nx) ? 0.3 : 0);
        if (ng < g[n]) { g[n] = ng; came[n] = cur; if (!inOpen[n]) { open.push(n); inOpen[n] = 1; } }
      }
    }
    if (came[goal] < 0 && goal !== start) return council && to.y >= RD ? [] : [{ x: to.x, y: to.y }];
    const cells = []; for (let i = goal; i !== start && i >= 0; i = came[i]) cells.push(i);
    cells.reverse();
    // Keep only turning points, then snap the last one to the exact target.
    const pts = []; let prevDir = null;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], prev = k ? cells[k - 1] : start;
      const dir = (i - prev);
      if (prevDir !== null && dir !== prevDir) pts.push({ x: (prev % W) * CELL + CELL / 2, y: Math.floor(prev / W) * CELL + CELL / 2 });
      prevDir = dir;
    }
    pts.push({ x: to.x, y: to.y });
    return pts;
  }

  // ── background: floor, walls, windows, door, clock face ──
  renderBackground(now) {
    const day = daylight(now);
    const key = `${day.phase}${day.off ? '-off' : ''}|${this.nDesks}|${this.rackKey}|${RW}x${RD}|${window.Deco?.bgKey ? window.Deco.bgKey(this) : ''}`;
    if (key === this.bgKey) return;
    this.bgKey = key; this.day = day;
    const g = this.bg.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.bg.width, this.bg.height); g.setTransform(RES, 0, 0, RES, 0, 0);
    // Floor: carpet tiles (or the floor chosen in decor mode).
    const decoFloor = window.Deco?.drawFloor && window.Deco.drawFloor(this, g);
    if (!decoFloor) for (let x = 0; x < RW; x += 14) for (let y = 0; y < RD; y += 14) {
      const alt = ((x / 14 + y / 14) % 2) === 0;
      fillPoly(g, [P(x, y), P(Math.min(x + 14, RW), y), P(Math.min(x + 14, RW), Math.min(y + 14, RD)), P(x, Math.min(y + 14, RD))], alt ? '#474a66' : '#42455f');
    }
    // Floor front edge.
    fillPoly(g, [P(0, RD), P(RW, RD), P(RW, RD, -5), P(0, RD, -5)], '#2a2c3d');
    // Back wall, baseboard and cap.
    const wc = (window.Deco?.wallColors && window.Deco.wallColors(this)) || { wall: '#c9c2d8', base: '#7d7391', cap: '#e7e1f0', side: '#b3abc4', side2: '#a29ab4' };
    wallY(g, 0, RW, 0, WALL, wc.wall);
    window.Deco?.wallPattern?.(this, g);
    wallY(g, 0, RW, 0, 4, wc.base);
    wallY(g, 0, RW, WALL, WALL + 3, wc.cap);
    // Side walls, seen from above as thick bands.
    this.councilFloor(g, wc);
    // Windows with a skyline.
    const dx = this.door.x;
    const wins = [[6, 42], [dx + 30, dx + 66]];
    this.windows = [...wins, [this.boss.x + 42, this.boss.x + 68]];
    for (const [x0, x1] of wins) {
      wallY(g, x0 - 2, x1 + 2, 16, 50, '#6d6585');
      const steps = 24;
      for (let i = 0; i < steps; i++) {
        const z = 18 + (i / steps) * 30;
        const [r1, g1, b1] = hex(day.sky[1]), [r0, g0, b0] = hex(day.sky[0]);
        const f = i / (steps - 1);
        const col = `rgb(${Math.round(r1 + (r0 - r1) * f)},${Math.round(g1 + (g0 - g1) * f)},${Math.round(b1 + (b0 - b1) * f)})`;
        wallY(g, x0, x1, z, z + 30 / steps + 0.6, col);
      }
      let sd = hash(this.name + x0);
      for (let x = x0; x < x1; x += 4) {
        sd = (sd * 1103515245 + 12345) >>> 0;
        const hgt = 4 + (sd % 15);
        wallY(g, x, Math.min(x + 4, x1), 18, 18 + hgt, day.phase === 'night' ? '#1a1d36' : '#5d6a8c');
        if (day.phase !== 'day') for (let k = 0; k < hgt - 2; k += 3) if ((sd >> k) & 1) { const [wx, wy] = P(x + 1.5, 0, 20 + k); px(g, wx, wy, '#f7d774'); }
      }
      if (day.phase === 'night') for (let k = 0; k < 6; k++) { const [sx, sy] = P(x0 + (hash(this.name + k + x0) % (x1 - x0)), 0, 40 + (k * 3) % 9); px(g, sx, sy, '#ffffff'); }
      wallY(g, (x0 + x1) / 2 - 1, (x0 + x1) / 2 + 1, 18, 48, '#6d6585');
      wallY(g, x0 - 3, x1 + 3, 14, 17, '#e7e1f0');
    }
    this.drawEmperor(g, dx);
    // A tile above each rack with the machine's chemical symbol.
    this.racks.forEach((m, i) => {
      const sym = element(m.name).symbol, x0 = 128 + i * 16, col = colorOf(m.name);
      wallY(g, x0, x0 + 14, 44, 55, shade(col, -0.45));
      wallY(g, x0 + 1, x0 + 13, 45, 54, col);
      symbolWallY(g, sym, x0 + 7 - (sym.length * 4 - 1) / 2, 52, '#1b1d29');
    });
    // Whiteboard.
    wallY(g, 66, 120, 22, 50, '#8d8aa0');
    wallY(g, 68, 118, 24, 48, '#fbfbfd');
    wallY(g, 72, 114, 21, 22, '#8d8aa0');
    textWallY(g, trunc(this.machine.service || 'sprint', 11), 71, 45, '#3b82f6');
    // Kanban sticky notes on the right of the whiteboard.
    for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) {
      if (hash(this.name + 'postit' + col + row) % 5 === 0) continue;
      const x0 = 102 + col * 5, z0 = 41 - row * 6, c = ['#f7e07a', '#f5a3c0', '#9be0a8', '#8ccaf0'][hash('pc' + col + row) % 4];
      wallY(g, x0, x0 + 4, z0, z0 + 4, c); wallY(g, x0 + 0.5, x0 + 3, z0 + 2.5, z0 + 3, shade(c, -0.35)); wallY(g, x0 + 0.5, x0 + 2, z0 + 1.5, z0 + 2, shade(c, -0.35));
    }
    // Clock frame (hands drawn live).
    wallY(g, 48, 60, 38, 50, '#2b2e3f'); wallY(g, 49, 59, 39, 49, '#fbfbfd');
    // Boss office back wall: darker panelling, a big window, award, 24/7 neon.
    const bo = this.boss;
    wallY(g, bo.x, RW, 0, WALL, '#3b3450');
    wallY(g, bo.x, RW, 0, 4, '#2a2438');
    wallY(g, bo.x + 40, bo.x + 70, 14, 52, '#6d6585');
    const [s1, s0] = [hex(day.sky[1]), hex(day.sky[0])];
    for (let i = 0; i < 20; i++) {
      const f = i / 19, col = `rgb(${Math.round(s1[0] + (s0[0] - s1[0]) * f)},${Math.round(s1[1] + (s0[1] - s1[1]) * f)},${Math.round(s1[2] + (s0[2] - s1[2]) * f)})`;
      wallY(g, bo.x + 42, bo.x + 68, 16 + i * 1.7, 17.8 + i * 1.7, col);
    }
    for (let x = bo.x + 42, k = 0; x < bo.x + 68; x += 3, k++) wallY(g, x, x + 3, 16, 20 + (hash('boss' + k) % 16), day.phase === 'night' ? '#1a1d36' : '#5d6a8c');
    wallY(g, bo.x + 54.5, bo.x + 55.5, 16, 50, '#6d6585');
    wallY(g, bo.x + 6, bo.x + 18, 30, 44, '#c9a227'); wallY(g, bo.x + 7, bo.x + 17, 31, 43, '#2b2e3f');
    textWallY(g, 'N1', bo.x + 9, 40, '#f2c14e');
    this.drawMailPortrait(g, bo.x + 20, bo.x + 38, 19, 45);
    // Door with the office sign above it.
    wallY(g, dx, dx + 22, 0, 34, '#6d4c35'); wallY(g, dx + 2, dx + 20, 0, 32, '#9a6b47');
    wallY(g, dx + 3, dx + 10, 2, 30, '#a87652'); wallY(g, dx + 12, dx + 19, 2, 30, '#a87652');
    wallY(g, dx + 16, dx + 18, 15, 17, '#e8d27a');
    wallY(g, dx - 4, dx + 26, 38, 47, '#2b2e3f');
    // Fire extinguisher on its wall bracket, with the sign above.
    { const ex = dx - 4;
      wallY(g, ex, ex + 3, 3, 14, '#c62828'); wallY(g, ex + 0.5, ex + 1.5, 4, 13, '#e05050');
      wallY(g, ex + 0.5, ex + 2.5, 14, 15.5, '#2b2e3f'); wallY(g, ex - 1, ex + 1, 15, 16, '#2b2e3f');
      wallY(g, ex - 0.5, ex + 3.5, 18, 22, '#c62828'); wallY(g, ex + 1, ex + 2, 19, 21, '#f4f4f8'); }
    const title = 'OFFICE';
    textWallY(g, title, dx + 11 - textW(title) / 2, 45, '#f0a35e');
    // Rug under the couch area is an item; ceiling lights glow at night in render().
  }

  // ── furniture ──
  drawItem(g, it, t) {
    switch (it.kind) {
      case 'desk': {
        const d = it.desk;
        if (d.video) { this.drawVideoDesk(g, d, t); break; }
        // legs
        box(g, d.x + 1, d.y + d.d - 2, 0, 2, 2, 9, METAL); box(g, d.x + d.w - 3, d.y + d.d - 2, 0, 2, 2, 9, METAL);
        box(g, d.x + 2, d.y + d.d - 1, 2, d.w - 4, 1, 7, '#9c7452', '#8a6446', '#7a5a3e');
        box(g, d.x, d.y, 9, d.w, d.d, 2, WOOD_TOP, WOOD, shade(WOOD, -0.25));
        // monitor on the left end, screen facing us
        box(g, d.x + 5, d.y + 4, 11, 3, 2, 2, METAL);
        box(g, d.x + 2, d.y + 3, 13, 9, 2, 9, '#3a3d52', '#2e3142', '#1c1e2b');
        this.drawScreen(g, d, t);
        // keyboard in front of the Claude
        box(g, d.x + 14, d.y + 7, 11, 10, 3, 1, '#e5e3ec');
        // a little flag in the colour of the owner's machine
        const owner = [...this.bots.values()].find((b) => b.deskIdx === this.desks.indexOf(d) && !b.leaving);
        if (owner) { const [fx, fy] = P(d.x + 3, d.y + 3, 22); rect(g, fx, fy - 4, 1, 5, '#2b2e3f'); rect(g, fx + 1, fy - 4, 3, 2, colorOf(owner.agent.machine)); }
        // Each Claude has its own figurine; free desks keep a little clutter.
        if (owner) { drawFigurine(g, hash(owner.agent.session_id || owner.id) % FIGURINES, P(d.x + 26.5, d.y + 6, 11), t, owner.agent.state === 'working'); break; }
        if (d.deco === 1) { box(g, d.x + 26, d.y + 5, 11, 2, 2, 3, '#f4f1ea'); }
        else if (d.deco === 2) { box(g, d.x + 25, d.y + 4, 11, 3, 3, 2, '#c46f4a'); const [sx, sy] = P(d.x + 26.5, d.y + 5.5, 15); rect(g, sx - 2, sy - 2, 4, 3, '#5fa35f'); rect(g, sx - 1, sy - 4, 2, 2, '#7cc07c'); }
        else if (d.deco === 3) { box(g, d.x + 24, d.y + 3, 11, 5, 4, 1, '#f7f2df'); }
        break;
      }
      case 'chair': {
        const d = it.desk, x = d.seat.x, y = d.seat.y;
        if (d.video) {
          // Gaming chair: black and red, tall back.
          box(g, x - 1, y - 1, 0, 2, 2, 4, METAL);
          box(g, x - 5, y - 3, 4, 10, 6, 2, '#2b2e3f', '#1f2130');
          box(g, x - 5, y - 5, 6, 10, 2, 13, '#2b2e3f', '#1f2130', '#171824');
          box(g, x - 2, y - 5, 6, 4, 2, 13, '#d0393b', '#a82c2e', '#8a2426');
          break;
        }
        box(g, x - 1, y - 1, 0, 2, 2, 4, METAL);
        box(g, x - 4, y - 3, 4, 8, 6, 2, '#3e4260');
        box(g, x - 4, y - 4, 6, 8, 1, 8, '#4a4f73');
        break;
      }
      case 'counter': {
        box(g, it.x, it.y, 0, it.w, it.d, 12, '#d6d3df', '#9e9ab0', '#8a869c');
        box(g, it.x, it.y, 12, it.w, it.d, 1, '#f0eef5');
        // coffee machine
        box(g, it.x + 2, it.y + 8, 13, 9, 9, 12, '#2b2e3f', '#22253a', '#1a1c2a');
        const [lx, ly] = P(it.x + 8, it.y + 17, 21); px(g, lx, ly, Math.floor(t * 2) % 2 ? '#e06c75' : '#7a2b31');
        box(g, it.x + 6, it.y + 13, 13, 3, 3, 3, '#f4f1ea');
        // mugs
        box(g, it.x + 4, it.y + 24, 13, 2, 2, 2, '#f0a35e'); box(g, it.x + 8, it.y + 26, 13, 2, 2, 2, '#88c0d0');
        break;
      }
      case 'cooler': {
        box(g, it.x, it.y, 0, it.w, it.d, 12, '#e8e8f0');
        box(g, it.x + 1, it.y + 1, 12, it.w - 2, it.d - 2, 8, '#7fb4d6', '#6aa0c4', '#5a8fb3');
        const [bx, by] = P(it.x + 4, it.y + 4, 18 - (t * 3 % 5)); px(g, bx, by, '#cfe8f7');
        break;
      }
      case 'rack': {
        const busy = ((it.machine && it.machine.agents) || []).filter((a) => DESK_STATES.has(a.state)).length;
        const down = it.machine && it.machine.online === false;
        this.drawRack(g, it, t, busy, down);
        break;
      }
      case 'plant': {
        box(g, it.x + 1, it.y + 1, 0, it.w - 2, it.d - 2, 7, '#c46f4a', '#a85a3a', '#8f4c31');
        const [sx, sy] = P(it.x + it.w / 2, it.y + it.d / 2, 7);
        const sway = Math.round(Math.sin(t * 1.3 + it.x) * 0.6);
        const leaves = [[-5, -6, 4, 4], [1, -8, 4, 5], [-3, -12, 5, 5], [-1, -16, 3, 4], [2, -13, 3, 3], [-6, -10, 3, 3]];
        for (const [lx, ly, w, h] of leaves) rect(g, sx + lx + sway, sy + ly, w, h, '#4f9a5a');
        for (const [lx, ly] of [[-4, -9], [2, -11], [-1, -15], [3, -6]]) rect(g, sx + lx + sway, sy + ly, 2, 2, '#7cc07c');
        break;
      }
      case 'couch': {
        const c = it;
        box(g, c.x, c.y, 0, c.w, c.d, 5, '#5b6aa8', '#4a588f', '#3d4977');
        box(g, c.x, c.y - 4, 0, c.w, 4, 13, '#6675b5', '#4f5d96', '#414e80');
        box(g, c.x - 3, c.y - 4, 0, 3, c.d + 4, 9, '#6675b5'); box(g, c.x + c.w, c.y - 4, 0, 3, c.d + 4, 9, '#6675b5');
        box(g, c.x + 2, c.y + 1, 5, 14, c.d - 2, 2, '#7383c2'); box(g, c.x + 18, c.y + 1, 5, 14, c.d - 2, 2, '#7383c2');
        break;
      }
      case 'printer': {
        // Floor-standing multifunction printer: paper drawers, body with the
        // output tray, scanner lid with a document feeder, touch panel.
        const X = it.x, Y = it.y, W = it.w, D = it.d, Fy = Y + D;
        const face = (x0, x1, z0, z1, c) => fillPoly(g, [P(x0, Fy, z1), P(x1, Fy, z1), P(x1, Fy, z0), P(x0, Fy, z0)], c);
        box(g, X, Y, 0, W, D, 9, '#c9cad3', '#b2b3bf', '#9c9dab');
        for (const z of [1, 5]) { face(X + 0.5, X + W - 0.5, z, z + 3, '#d8d9e1'); face(X + W / 2 - 2, X + W / 2 + 2, z + 2, z + 2.5, '#6b7088'); }
        box(g, X, Y, 9, W, D, 9, '#ecedf2', '#d4d5de', '#bcbdca');
        face(X + 1.5, X + W - 4, 12, 14.5, '#3a3d4c');                          // output slot
        box(g, X + 2, Y + D - 3, 12, W - 7, 3, 0.5, '#f7f7fa', '#e6e6ee', '#d6d6e0'); // output tray
        box(g, X, Y + 1, 18, W, D - 1, 1.5, '#5a5e70', '#4a4e60', '#3d4152');      // scanner lid
        box(g, X + 1.5, Y + 2, 19.5, W - 5, D - 4, 1.5, '#6a6e80', '#585c6e', '#4a4e60'); // document feeder
        // Touch panel and status light.
        face(X + W - 3.5, X + W - 0.5, 14, 17, '#2b2e3f');
        face(X + W - 3, X + W - 1, 14.5, 16.5, '#5ad1ff');
        const p = this.printing(t);
        const [lx, ly] = P(X + W - 2, Fy, 13); fine(g, lx, ly, 0.5, 0.5, p ? '#7ee08a' : Math.floor(t) % 4 ? '#3d5a45' : '#7ee08a');
        // A sheet sliding out while printing, then a small stack in the tray.
        if (p) box(g, X + 3, Y + D - 3 - p * 2, 13, 5, 3 + p * 2, 0.3, '#ffffff', '#ffffff', '#e8e8ee');
        for (let i = 0; i < Math.min(4, this.printed || 0); i++) box(g, X + 3, Y + D - 3, 12.5 + i * 0.4, 5, 3, 0.4, '#ffffff', '#f2f2f6', '#e2e2ea');
        break;
      }
      case 'bins': {
        // Sorting bins: paper, packaging, other.
        [['#3b6fd1', 'P'], ['#e8c547', 'E'], ['#5a5e70', 'O']].forEach(([c, l], k) => {
          const bx = it.x + k * 4.4;
          box(g, bx, it.y, 0, 4, it.d, 9, shade(c, 0.15), c, shade(c, -0.25));
          box(g, bx - 0.25, it.y - 0.25, 9, 4.5, it.d + 0.5, 0.8, shade(c, 0.3), shade(c, 0.05), shade(c, -0.2));
          const [sx, sy] = P(bx + 2, it.y + it.d, 6); fine(g, sx - 1, sy, 2, 2, '#f4f4f8');
        });
        break;
      }
      case 'pingpong': {
        box(g, it.x + 2, it.y + it.d - 2, 0, 2, 2, 8, METAL); box(g, it.x + it.w - 4, it.y + it.d - 2, 0, 2, 2, 8, METAL);
        box(g, it.x, it.y, 8, it.w, it.d, 1, '#2f6f4f', '#245a3f', '#1d4a33');
        box(g, it.x, it.y + it.d / 2 - 0.5, 9, it.w, 1, 0.5, '#f4f1ea');
        box(g, it.x + it.w / 2 - 0.5, it.y, 9, 1, it.d, 3, '#e8e6ef', '#cfcbdc', '#bdb9cc');
        // The ball flies between the players (or bounces back off the net).
        const l = this.poiTaken.get('pingL'), r = this.poiTaken.get('pingR');
        const on = (id) => { const b = id && this.bots.get(id); return b && b.act && !b.act.pending && !b.path.length && b.act.kind === 'ping'; };
        if (on(l) || on(r)) {
          const both = on(l) && on(r), ph = (t * (both ? 0.9 : 1.2)) % 2, u = ph < 1 ? ph : 2 - ph;
          const bx = both ? it.x + 2 + u * (it.w - 4) : (on(l) ? it.x + 2 + u * (it.w / 2 - 3) : it.x + it.w - 2 - u * (it.w / 2 - 3));
          const bz = 10 + Math.sin(u * Math.PI * (both ? 2 : 1)) * 6;
          const [px0, py0] = P(bx, it.y + it.d / 2, bz); rect(g, px0, py0, 2, 2, '#ffffff');
          g.globalAlpha = 0.3; const [sx0, sy0] = P(bx, it.y + it.d / 2, 9); rect(g, sx0, sy0, 2, 1, '#000'); g.globalAlpha = 1;
        }
        break;
      }
      case 'arcade': {
        box(g, it.x, it.y, 0, it.w, it.d, 24, '#3b2b6b', '#2e2257', '#241a45');
        box(g, it.x, it.y + it.d - 1, 10, it.w, 3, 2, '#2b2e3f');
        const busy = this.poiTaken.has('arcade');
        const scr = busy ? ['#f0a35e', '#88c0d0', '#c79bd8', '#a3be8c'][Math.floor(t * 4) % 4] : '#1b1d29';
        fillPoly(g, [P(it.x + 2, it.y + it.d, 22), P(it.x + it.w - 2, it.y + it.d, 22), P(it.x + it.w - 2, it.y + it.d, 14), P(it.x + 2, it.y + it.d, 14)], scr);
        if (busy) { const [ex, ey] = P(it.x + 3 + (Math.floor(t * 6) % 6), it.y + it.d, 19); rect(g, ex, ey, 1, 1, '#ffffff'); }
        fillPoly(g, [P(it.x + 1, it.y + it.d, 24), P(it.x + it.w - 1, it.y + it.d, 24), P(it.x + it.w - 1, it.y + it.d, 22), P(it.x + 1, it.y + it.d, 22)], '#e06c75');
        break;
      }
      case 'books': {
        box(g, it.x, it.y, 0, it.w, it.d, 28, '#8a5a3c', '#6d4730', '#5a3a27');
        const cols = ['#e06c75', '#88c0d0', '#ebcb8b', '#a3be8c', '#c79bd8', '#f0a35e', '#7fb4d6'];
        for (let shelf = 0; shelf < 3; shelf++) {
          const z = 3 + shelf * 9;
          fillPoly(g, [P(it.x + 1, it.y + it.d, z + 7), P(it.x + it.w - 1, it.y + it.d, z + 7), P(it.x + it.w - 1, it.y + it.d, z), P(it.x + 1, it.y + it.d, z)], '#3a2618');
          for (let b = 0, x = it.x + 2; x < it.x + it.w - 3; b++) {
            const w = 2 + ((hash(this.name + shelf + b) >> 3) % 2), h = 4 + (hash(this.name + b + shelf) % 3);
            fillPoly(g, [P(x, it.y + it.d, z + h), P(x + w, it.y + it.d, z + h), P(x + w, it.y + it.d, z), P(x, it.y + it.d, z)], cols[(b + shelf * 3) % cols.length]);
            x += w + 0.5;
          }
        }
        break;
      }
      case 'bean': {
        // A squashy bean bag: two stacked boxes with rounded corners.
        box(g, it.x + 1, it.y + 1, 0, it.w - 2, it.d - 2, 3, it.color);
        box(g, it.x + 2, it.y + 2, 3, it.w - 4, it.d - 4, 1, shade(it.color, 0.15));
        break;
      }
      case 'deskrug': {
        fillPoly(g, [P(it.x, it.y), P(it.x + it.w, it.y), P(it.x + it.w, it.y + it.d), P(it.x, it.y + it.d)], '#4b4668');
        fillPoly(g, [P(it.x + 2, it.y + 2), P(it.x + it.w - 2, it.y + 2), P(it.x + it.w - 2, it.y + it.d - 2), P(it.x + 2, it.y + it.d - 2)], '#433f5e');
        break;
      }
      case 'aquarium': {
        box(g, it.x, it.y, 0, it.w, it.d, 10, '#5a3a27', '#6d4730', '#4a2f20');
        box(g, it.x + 1, it.y + 1, 10, it.w - 2, it.d - 2, 14, '#9fd8f0', '#5aa7d6', '#4a90c0');
        fillPoly(g, [P(it.x + 1, it.y + it.d - 1, 23), P(it.x + it.w - 1, it.y + it.d - 1, 23), P(it.x + it.w - 1, it.y + it.d - 1, 10), P(it.x + 1, it.y + it.d - 1, 10)], '#3f86c4');
        fillPoly(g, [P(it.x + 1, it.y + it.d - 1, 12), P(it.x + it.w - 1, it.y + it.d - 1, 12), P(it.x + it.w - 1, it.y + it.d - 1, 10), P(it.x + 1, it.y + it.d - 1, 10)], '#e8d9a8');
        for (const [ox, h] of [[4, 6], [6, 8], [22, 7], [24, 5]]) { const [wx, wy] = P(it.x + ox, it.y + it.d - 1, 12); for (let k = 0; k < h; k++) fine(g, wx + Math.sin(t * 2 + k + ox) * 0.5, wy - k, 1, 1, '#3f9a5a'); }
        const fish = [['#f0a35e', 0], ['#ebcb8b', 2.1], ['#e06c75', 4.2]];
        for (const [c, ph] of fish) {
          const u = (t * 0.25 + ph / 6.3) % 1, dir = u < 0.5 ? 1 : -1, fx = it.x + 3 + (u < 0.5 ? u * 2 : 2 - u * 2) * (it.w - 7);
          const [sx, sy] = P(fx, it.y + it.d - 1, 15 + ((ph * 3) % 5) + Math.sin(t * 2 + ph));
          fine(g, sx, sy, 2, 1, c); fine(g, sx - dir * 1, sy - 0.5, 1, 2, c); fine(g, sx + (dir > 0 ? 1.5 : 0), sy, 0.5, 0.5, '#1a1a1a');
        }
        for (let k = 0; k < 3; k++) { const b = (t * 4 + k * 3) % 11; const [bx, by] = P(it.x + 20 + k, it.y + it.d - 1, 12 + b); fine(g, bx, by, 0.5, 0.5, '#e8f6ff'); }
        break;
      }
      case 'coatrack': {
        const [bx, by] = P(it.x + 2.5, it.y + 2.5, 0), [tx, ty] = P(it.x + 2.5, it.y + 2.5, 30);
        rect(g, bx - 2, by - 1, 5, 1, '#5a3a27'); rect(g, tx, ty, 1, by - ty, '#6d4730');
        rect(g, tx - 2, ty + 2, 5, 1, '#6d4730');
        fine(g, tx - 3, ty + 3, 3, 9, '#5b6aa8'); fine(g, tx - 3, ty + 3, 3, 1, '#4a588f');
        fine(g, tx + 1, ty + 3, 2.5, 7, '#c46f4a');
        fine(g, tx - 2, ty - 1.5, 5, 1.5, '#2b2e3f'); fine(g, tx - 1, ty - 3, 3, 1.5, '#2b2e3f');
        break;
      }
      case 'floorlamp': {
        const [bx, by] = P(it.x + 2.5, it.y + 2.5, 0), [tx, ty] = P(it.x + 2.5, it.y + 2.5, 30);
        rect(g, bx - 2, by - 1, 5, 1, '#2b2e3f'); rect(g, tx, ty, 1, by - ty, '#565b70');
        const on = this.lit();
        fillPoly(g, [[tx - 2, ty - 4], [tx + 3, ty - 4], [tx + 5, ty + 1], [tx - 4, ty + 1]], on ? '#ffe6a8' : '#e8dcc0');
        break;
      }
      case 'statue': {
        const M1 = '#f2f0ec', M2 = '#d9d5cf', M3 = '#b3aea7', V = '#c4bccb';
        // Pedestal with a top slab and the name carved in gold.
        box(g, it.x, it.y, 0, it.w, it.d, 9, M1, M2, M3);
        box(g, it.x - 0.5, it.y - 0.5, 9, it.w + 1, it.d + 1, 1.5, '#fbfaf7', M2, M3);
        box(g, it.x - 0.5, it.y - 0.5, 0, it.w + 1, it.d + 1, 1.5, M2, M3, M3);
        const [fx, fy] = P(it.x + it.w / 2, it.y + it.d, 5.5);
        text(g, 'I', fx - 1, fy - 2, '#c9a227');
        fine(g, fx - 4, fy - 4.5, 0.5, 0.5, V); fine(g, fx + 3, fy + 1, 0.5, 0.5, V);
        // Clawd in marble, arm raised to the summit, bicorne and cloak.
        const [sx, sy] = P(it.x + it.w / 2, it.y + it.d / 2, 10.5);
        fine(g, sx + 3, sy - 10, 4, 9, M3); fine(g, sx + 5, sy - 8, 2.5, 6, M3);          // cloak behind
        for (const lx of [-4, -2, 1, 3]) fine(g, sx + lx, sy - 2, 1, 2, M2);               // legs
        fine(g, sx - 5, sy - 9, 10, 7, M1); fine(g, sx + 3, sy - 9, 2, 7, M2);              // body
        fine(g, sx - 7, sy - 6, 14, 2, M1); fine(g, sx + 5, sy - 6, 2, 2, M2);              // arms
        fine(g, sx - 7, sy - 14, 2, 8, M1); fine(g, sx - 5.5, sy - 14, 0.5, 8, M2);        // raised arm
        fine(g, sx - 7.5, sy - 15.5, 3, 1.5, M1);                                             // fist
        fine(g, sx - 3, sy - 8, 1, 2, M3); fine(g, sx + 2, sy - 8, 1, 2, M3);              // blank eyes
        fine(g, sx - 6, sy - 10.5, 12, 1.5, M2); fine(g, sx - 4, sy - 12, 8, 1.5, M2); fine(g, sx - 2, sy - 13, 4, 1, M2); // bicorne
        fine(g, sx - 6, sy - 9.5, 12, 0.5, M3); fine(g, sx - 0.5, sy - 12, 1, 1, M3);      // hat shadow, cockade
        fine(g, sx - 4, sy - 7, 0.5, 0.5, V); fine(g, sx - 3.5, sy - 6.5, 0.5, 0.5, V); fine(g, sx + 1, sy - 4, 0.5, 0.5, V); // veins
        break;
      }
      case 'bigplant': {
        box(g, it.x + 2, it.y + 2, 0, it.w - 4, it.d - 4, 9, '#e8e6ef', '#cfcbdc', '#bdb9cc');
        const [sx, sy] = P(it.x + it.w / 2, it.y + it.d / 2, 9);
        const sway = Math.sin(t * 0.9 + 1) * 0.6;
        const leaves = [[-8, -8, 7, 5], [2, -10, 7, 6], [-5, -16, 6, 6], [1, -19, 6, 5], [-9, -13, 5, 4], [5, -15, 5, 5], [-2, -23, 5, 5]];
        for (const [lx, ly, w, h] of leaves) { fine(g, sx + lx + sway, sy + ly, w, h, '#3f8a4c'); fine(g, sx + lx + sway + 1, sy + ly + 1, w - 2, 1, '#5fb06c'); fine(g, sx + lx + sway + w / 2, sy + ly, 0.5, h, '#2f6f3c'); }
        rect(g, sx, sy - 6, 1, 6, '#2f6f3c');
        break;
      }
      case 'bossfloor': {
        for (let y = it.y; y < it.y + it.d; y += 6) fillPoly(g, [P(it.x, y), P(it.x + it.w, y), P(it.x + it.w, Math.min(y + 6, it.d)), P(it.x, Math.min(y + 6, it.d))], (y / 6) % 2 ? '#7a5638' : '#6d4c31');
        fillPoly(g, [P(it.x + 14, it.y + 22), P(it.x + it.w - 10, it.y + 22), P(it.x + it.w - 10, it.y + it.d - 6), P(it.x + 14, it.y + it.d - 6)], '#7a2e3a');
        fillPoly(g, [P(it.x + 16, it.y + 24), P(it.x + it.w - 12, it.y + 24), P(it.x + it.w - 12, it.y + it.d - 8), P(it.x + 16, it.y + it.d - 8)], '#8e3a48');
        break;
      }
      case 'partition': {
        box(g, it.x, it.y, 0, it.w, it.d, 44, '#d8d4e4', '#a9a5ba', '#8f8ba2');
        break;
      }
      case 'glass': case 'glassdoor': {
        // The fixed panes go up to 52 so their top rail passes above the
        // boss's head (at 44 it ran right through his eyes); the door leaf
        // stays at 34 with a fixed transom above it up to the same rail.
        // Studio panes are lower (zt / zr) so their rails stay off faces too.
        const ZR = it.zr ?? 52, zt = it.kind === 'glass' ? it.zt ?? ZR : 34;
        // The door leaf slides right, behind the big fixed pane, when someone passes.
        const lx = it.kind === 'glassdoor' ? it.x + this.doorOpen(it.door || this.bossDoor, t) * (it.w - 3) : it.x;
        g.globalAlpha = 0.16; fillPoly(g, [P(lx, it.y, zt), P(lx + it.w, it.y, zt), P(lx + it.w, it.y, 0), P(lx, it.y, 0)], '#bfe3ff'); g.globalAlpha = 1;
        if (it.kind === 'glassdoor') {
          g.globalAlpha = 0.16; fillPoly(g, [P(it.x, it.y, ZR), P(it.x + it.w, it.y, ZR), P(it.x + it.w, it.y, zt + 1), P(it.x, it.y, zt + 1)], '#bfe3ff'); g.globalAlpha = 1;
          fillPoly(g, [P(it.x, it.y, ZR + 1), P(it.x + it.w, it.y, ZR + 1), P(it.x + it.w, it.y, ZR), P(it.x, it.y, ZR)], '#8f8ba2');
          for (const x of [it.x, it.x + it.w]) fillPoly(g, [P(x - 0.5, it.y, ZR), P(x + 0.5, it.y, ZR), P(x + 0.5, it.y, zt), P(x - 0.5, it.y, zt)], '#8f8ba2');
        }
        fillPoly(g, [P(it.x, it.y, zt + 1), P(it.x + it.w, it.y, zt + 1), P(it.x + it.w, it.y, zt), P(it.x, it.y, zt)], '#8f8ba2');
        fillPoly(g, [P(it.x, it.y, 1), P(it.x + it.w, it.y, 1), P(it.x + it.w, it.y, 0), P(it.x, it.y, 0)], '#8f8ba2');
        const posts = [it.x, it.x + it.w];
        if (lx !== it.x) posts.push(lx);
        for (const x of posts) fillPoly(g, [P(x - 0.5, it.y, zt), P(x + 0.5, it.y, zt), P(x + 0.5, it.y, 0), P(x - 0.5, it.y, 0)], '#8f8ba2');
        // Reflections.
        // Reflections, at the far end of wide panes so they stay off the boss.
        g.globalAlpha = 0.3; for (const o of it.w > 20 ? [it.w - 12, it.w - 9] : [3, 6]) { if (o + 6 < it.w) fillPoly(g, [P(lx + o, it.y, zt - 3), P(lx + o + 1, it.y, zt - 3), P(lx + o + 4, it.y, zt - 12), P(lx + o + 3, it.y, zt - 12)], '#ffffff'); } g.globalAlpha = 1;
        if (it.kind === 'glassdoor') { const [hx, hy] = P(lx + 2, it.y, 17); rect(g, hx, hy, 1, 4, '#c9a227'); }
        break;
      }
      case 'bossdesk': {
        box(g, it.x + 1, it.y + it.d - 2, 0, it.w - 2, 2, 11, '#4a2f20', '#3d2618', '#2f1d12');
        box(g, it.x, it.y, 11, it.w, it.d, 2, '#6d4730', '#5a3a27', '#4a2f20');
        const [nx, ny] = P(it.x + it.w / 2, it.y + it.d, 6); rect(g, nx - 13, ny - 3, 26, 7, '#c9a227'); text(g, 'BOSS', nx - textW('BOSS') / 2, ny - 2, '#2b2e3f');
        // Two monitors pushed to the ends of the desk so the boss stays in
        // view between them: charts that only go up (he never sleeps) on the
        // left, and on the right whatever he is busy with.
        const chief = [...this.bots.values()].find((b) => b.boss && !b.leaving && b.seated);
        const task = chief ? chief.bossTask(t) : null;
        for (const [m, x0] of [[0, it.x + 1], [1, it.x + 32]]) {
          box(g, x0 + 4, it.y + 3, 13, 3, 1, 2, METAL);
          box(g, x0, it.y + 2, 15, 11, 2, 8, '#2b2e3f', '#22253a');
          const yf = it.y + 4, sc = (x, z, w, h, c) => { const [cx, cy] = P(x0 + 1 + x, yf, z); fine(g, cx, cy, w, h, c); };
          fillPoly(g, [P(x0 + 1, yf, 22), P(x0 + 10, yf, 22), P(x0 + 10, yf, 16), P(x0 + 1, yf, 16)], '#0f1a14');
          if (m === 1 && task === 'type') {
            // Code scrolling up while he types.
            for (let k = 0; k < 5; k++) { const n = Math.floor(t * 3) + k; sc(1 + (n % 3), 21 - k * 1.2, 2 + (hash('bc' + n) % 6), 0.5, ['#88c0d0', '#7ee08a', '#f0a35e', '#c79bd8'][n % 4]); }
            if (Math.floor(t * 3) % 2) sc(7, 16.5, 0.5, 1, '#e8e6f0');
          } else if (m === 1 && task === 'phone') {
            // Video call: a little face on the screen.
            sc(3, 20.5, 3, 3, '#88c0d0'); sc(3.5, 19.5, 0.5, 0.5, EYE); sc(5, 19.5, 0.5, 0.5, EYE); sc(2.5, 17.5, 4, 1, '#5a8fe0');
            sc(7.5, 21.5, 1, 0.5, Math.floor(t * 2) % 2 ? '#e06c75' : '#7a2b31');
          } else if (m === 1 && task === 'stamp') {
            // Big green APPROUVE check.
            for (let k = 0; k < 6; k++) sc(1.5 + k, k < 2 ? 18.5 - k * 0.5 : 17.5 + (k - 2) * 0.9, 1, 0.5, '#7ee08a');
            sc(0.5, 16.5, 8, 0.5, '#2f6f4f');
          } else {
            for (let k = 0; k < 9; k++) {
              const v = 16.5 + ((k + m * 3 + Math.floor(t * (task === 'monitors' ? 6 : 2))) % 9) * 0.55 + Math.sin(k + m) * 0.6;
              sc(k, Math.min(21.5, v), 1, 0.5, m === 0 ? '#88c0d0' : '#f0a35e');
            }
          }
        }
        // Keyboard in the middle, a pile of papers to sign on the right.
        box(g, it.x + 18, it.y + 6, 13, 11, 3, 1, '#e5e3ec');
        if (task === 'type') for (let k = 0; k < 3; k++) { const n = Math.floor(t * 9) + k * 5, [kx, ky] = P(it.x + 19 + (hash('bk' + n) % 9), it.y + 7, 14); fine(g, kx, ky, 0.5, 0.5, '#7a7d92'); }
        for (let k = 0; k < 3; k++) box(g, it.x + 31 + (k % 2) * 0.5, it.y + 8, 13 + k * 0.5, 6, 4, 0.5, k === 2 ? '#ffffff' : '#f7f2df', '#e2dcc6');
        if (task === 'stamp' || (chief && hash('st' + Math.floor(t / 30)) % 2)) { const [rx, ry] = P(it.x + 33, it.y + 10, 14.5); fine(g, rx, ry, 2, 1, '#d1303d'); }
        // A tower of coffee cups and a desk lamp.
        for (let k = 0; k < 4; k++) box(g, it.x + it.w - 3 + (k % 2) * 0.5, it.y + 10, 13 + k * 2, 2.5, 2.5, 2, '#f4f1ea', '#dcd8cc', '#c9c4b6');
        const [lx, ly] = P(it.x + 2, it.y + 10, 13); rect(g, lx, ly - 7, 1, 7, '#c9a227'); fine(g, lx - 1, ly - 9, 4, 2, '#2f6f4f');
        break;
      }
      case 'xmastree': {
        const cx = it.x + it.w / 2, cy = it.y + it.d / 2;
        const [bx0, by0] = P(cx, cy, 0), S = 0.55; // scaled down so the boss office stays visible
        // Presents around the base.
        const gifts = [[-20, 8, 7, 5, '#e06c75', '#f2c14e'], [-12, 12, 5, 4, '#5a8fe0', '#f4f1ea'], [8, 11, 7, 5, '#5fb06c', '#e06c75'], [16, 7, 5, 6, '#c79bd8', '#f2c14e'], [-2, 13, 6, 4, '#f2c14e', '#e06c75']];
        // Pot wrapped in red with a gold band.
        box(g, cx - 5, cy - 3, 0, 10, 6, 5, '#c0392b', '#a83226', '#8a2a20');
        box(g, cx - 5, cy - 3, 3, 10, 6, 1, '#f2c14e', '#d4a52b', '#b88d1f');
        rect(g, bx0 - 1, by0 - 10, 2, 5, '#6d4c31');
        // Five layers of branches, widest at the bottom.
        const TOP = 92 * S, slope = 0.48;
        const layers = [[42, 12, 28], [36, 28, 26], [29, 44, 24], [22, 60, 22], [14, 75, 19]];
        for (let [hw, z0, h] of layers) {
          const [, ly] = P(cx, cy, z0 * S), ty = ly - h * S; hw *= S;
          fillPoly(g, [[bx0 - hw, ly], [bx0 + hw, ly], [bx0 + 1, ty], [bx0, ty]], '#2f6f3c');
          fillPoly(g, [[bx0 - hw + 3, ly - 1], [bx0 + 2, ly - 1], [bx0 + 0.5, ty + 2]], '#3f8a4c');
          // Jagged lower edge + snow on the tips.
          for (let x = -hw; x < hw; x += 3) { fine(g, bx0 + x, ly, 2, 1.5, '#2f6f3c'); if ((x / 3) % 2 === 0) fine(g, bx0 + x + 0.5, ly - 0.5, 1.5, 0.5, '#eef6ff'); }
        }
        // Gold and red garlands swinging across the layers.
        const [, top0] = P(cx, cy, TOP);
        for (let k = 0; k < 5; k++) {
          const [, ly] = P(cx, cy, (18 + k * 14) * S), hw = (36 - k * 6) * S;
          for (let x = -hw; x <= hw; x += 0.5) fine(g, bx0 + x, ly - (x + hw) * 0.45 + Math.sin(x * 0.5) * 0.6, 0.5, 0.5, k % 2 ? '#f2c14e' : '#e06c75');
        }
        // Baubles with a shine.
        const bcol = ['#e06c75', '#f2c14e', '#5a8fe0', '#c79bd8', '#f4f1ea', '#f0a35e'];
        for (let k = 0; k < 24; k++) {
          const lz = (14 + (hash('bz' + k) % 70)) * S, [, ly] = P(cx, cy, lz);
          const room = Math.max(2, (TOP - lz) * slope), bxk = bx0 - room + (hash('bx' + k) % Math.max(1, Math.floor(room * 2)));
          fine(g, bxk, ly - 1.5, 1.5, 1.5, bcol[k % bcol.length]); fine(g, bxk + 0.5, ly - 1.5, 0.5, 0.5, '#ffffff');
        }
        // Twinkling lights.
        const night = this.lit(), dark = this.lightsOff(), lcol = ['#ffe6a8', '#ff8fa3', '#8fd0ff', '#b6f5a8'];
        for (let k = 0; k < 32; k++) {
          const lz = (12 + (hash('lz' + k) % 76)) * S, [, ly] = P(cx, cy, lz);
          const room = Math.max(1.5, (TOP - lz) * slope), lx = bx0 - room + ((hash('lx' + k) % 100) / 100) * room * 2;
          const on = !dark && Math.sin(t * 3 + k * 1.9) > -0.1, c = lcol[k % lcol.length];
          fine(g, lx, ly - 2, 1, 1, on ? c : shade(c, -0.6));
          if (on && night) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.28; fine(g, lx - 1, ly - 3, 3, 3, c); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
        }
        // The star, with pulsing rays.
        const sy0 = top0 - 3, pulse = (Math.sin(t * 2) + 1) / 2;
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25 + pulse * 0.25;
        fine(g, bx0 - 6, sy0, 13, 1, '#ffe6a8'); fine(g, bx0, sy0 - 6, 1, 13, '#ffe6a8');
        for (let k = 1; k < 5; k++) { fine(g, bx0 - k, sy0 - k, 1, 1, '#ffe6a8'); fine(g, bx0 + k, sy0 - k, 1, 1, '#ffe6a8'); fine(g, bx0 - k, sy0 + k, 1, 1, '#ffe6a8'); fine(g, bx0 + k, sy0 + k, 1, 1, '#ffe6a8'); }
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
        fine(g, bx0 - 3, sy0 - 1.5, 7, 4, '#f2c14e'); fine(g, bx0 - 1.5, sy0 - 4.5, 4, 10, '#f2c14e'); fine(g, bx0 - 5, sy0, 11, 1.5, '#f2c14e'); fine(g, bx0 - 0.5, sy0 - 1.5, 1.5, 1.5, '#fff6d8');
        // Presents in front.
        for (const [gx, gy, w, h, c, r] of gifts) {
          const [px0, py0] = P(cx + gx, cy + gy, 0);
          fine(g, px0, py0 - h, w, h, c); fine(g, px0, py0 - h, w, 1, shade(c, 0.2));
          fine(g, px0 + w / 2 - 0.5, py0 - h, 1, h, r); fine(g, px0, py0 - h / 2 - 0.5, w, 1, r);
          fine(g, px0 + w / 2 - 1.5, py0 - h - 1, 1.5, 1, r); fine(g, px0 + w / 2, py0 - h - 1, 1.5, 1, r);
        }
        break;
      }
      case 'tree': {
        // Planter-bench: light wood slats around a dark soil bed.
        box(g, it.x, it.y, 0, it.w, it.d, 6, '#c9a06a', '#b0864f', '#8f6b3c');
        for (let x = it.x + 2; x < it.x + it.w - 1; x += 3) fillPoly(g, [P(x, it.y + it.d, 6), P(x + 0.6, it.y + it.d, 6), P(x + 0.6, it.y + it.d, 0.5), P(x, it.y + it.d, 0.5)], '#9c7444');
        fillPoly(g, [P(it.x + 3, it.y + 3, 6), P(it.x + it.w - 3, it.y + 3, 6), P(it.x + it.w - 3, it.y + it.d - 3, 6), P(it.x + 3, it.y + it.d - 3, 6)], '#4a3424');
        for (const [ox, oy] of [[6, 6], [30, 14], [12, 15], [33, 6]]) { const [gx, gy] = P(it.x + ox, it.y + oy, 6); fine(g, gx, gy - 1, 2, 1, '#5fb06c'); fine(g, gx + 0.5, gy - 2, 1, 1, '#4f9a5a'); }
        // Trunk with two branches.
        const cx = it.x + it.w / 2, cy = it.y + it.d / 2;
        const [tx, ty] = P(cx, cy, 6), [, topY] = P(cx, cy, 40);
        rect(g, tx - 1, topY, 3, ty - topY, '#6d4c31'); rect(g, tx - 1, topY, 1, ty - topY, '#8a6440');
        for (let k = 0; k < 7; k++) { fine(g, tx - 1 - k, ty - 16 - k, 1.5, 1, '#6d4c31'); fine(g, tx + 2 + k * 0.8, ty - 20 - k, 1.5, 1, '#6d4c31'); }
        // Canopy: layered clusters, gently swaying.
        const sway = Math.sin(t * 0.7) * 0.8;
        const blobs = [[-20, -46, 16, 12], [-6, -54, 18, 13], [8, -47, 15, 12], [-14, -38, 14, 9], [4, -39, 16, 9], [-24, -34, 9, 7], [16, -36, 9, 7], [-2, -62, 12, 9]];
        for (const [bx0, by0, w, h] of blobs) fine(g, tx + bx0 + sway, ty + by0, w, h, '#3f8a4c');
        for (const [bx0, by0, w, h] of blobs) fine(g, tx + bx0 + 2 + sway, ty + by0 + 1, w - 4, h - 4, '#4f9a5a');
        for (const [bx0, by0, w] of blobs) fine(g, tx + bx0 + 3 + sway, ty + by0 + 1, w - 7, 1.5, '#7cc07c');
        for (let k = 0; k < 26; k++) {
          const lx = tx - 22 + (hash('leaf' + k) % 44) + sway, ly = ty - 60 + (hash('leafy' + k) % 30);
          fine(g, lx, ly, 1, 1, k % 3 ? '#2f6f3c' : '#8fd08f');
        }
        // Tiny warm lights in the branches, brighter at night.
        const night = this.lit(), dark = this.lightsOff();
        for (let k = 0; k < 9; k++) {
          const lx = tx - 18 + (hash('bulb' + k) % 36) + sway, ly = ty - 56 + (hash('bulby' + k) % 24);
          const on = !dark && Math.sin(t * 1.5 + k * 1.3) > -0.2;
          fine(g, lx, ly, 1, 1, on ? '#ffe6a8' : '#8a7a4a');
          if (on && night) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.3; fine(g, lx - 1, ly - 1, 3, 3, '#ffd98a'); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
        }
        break;
      }
      case 'mailspill':
      case 'mailpile': {
        // The boss handles everything: an immense pile of letters, three
        // leaning towers in the corner and envelopes spilling all over the
        // floor. One new letter an hour drops on the big tower (on the hour),
        // so it grows all day long; the boss clears it overnight.
        const cols = ['#f4f1ea', '#f7f2df', '#e8dcc0', '#d9c49a', '#ffffff', '#dfe7f2', '#f2e3e3'];
        const env = (x, y, z, w, d, c, k) => {
          box(g, x, y, z, w, d, 1, c, shade(c, -0.1), shade(c, -0.2));
          const [fx, fy] = P(x + w / 2, y + d, z + 1); fine(g, fx - 1.5, fy - 0.5, 3, 0.5, shade(c, -0.25)); // flap
          if (k % 3 === 0) { const [sx, sy] = P(x + w - 2, y + 1, z + 1); fine(g, sx, sy - 0.5, 1, 1, '#d1303d'); } // stamp
        };
        const col = (k) => cols[hash('mc' + k) % cols.length];
        if (it.kind === 'mailspill') {
          // Flat on the floor, drawn under everyone: letters that slid off.
          for (let k = 0; k < 34; k++) {
            const r = hash('sp' + k), a = (r % 628) / 100, d0 = 3 + (r >> 4) % 15;
            const x = it.x + it.w / 2 + Math.cos(a) * d0 * 1.3 - 3.5, y = it.y + it.d / 2 + Math.sin(a) * d0 * 0.8 - 2;
            const w = r & 1 ? 7 : 5, d = r & 1 ? 4 : 5;
            if (x < it.x || x + w > it.x + it.w || y < it.y || y + d > it.y + it.d) continue;
            env(x, y, (k % 3) * 0.5, w, d, col(k + 50), k);
          }
          break;
        }
        const now = new Date(), h = now.getHours(), N = 30 + h;
        // Big leaning tower at the back of the corner, two smaller ones in front.
        const towers = [[it.x + 6, it.y + 1, N, 0.09], [it.x + 0.5, it.y + 3, 16 + (h >> 1), -0.06], [it.x + 7, it.y + 6, 9 + (h >> 2), 0.05]];
        for (const [tx, ty, n, lean] of towers) {
          for (let k = 0; k < n; k++) {
            const wob = (hash('w' + tx + k) % 3) * 0.5 - 0.5;
            env(tx + k * lean + wob, ty + (hash('my' + k + tx) % 2) * 0.5, k, 7, 5, col(k + tx), k);
          }
        }
        // Envelopes sticking out sideways near the top: it is overflowing.
        const [tx, ty] = towers[0], lean = towers[0][3];
        for (const [kz, dx] of [[N - 3, -3], [N - 7, 3.5], [N - 12, -2.5]]) env(tx + kz * lean + dx, ty + 0.5, kz + 0.5, 7, 4, col(kz + 7), kz);
        // This hour's letter falls onto the big tower in the first second.
        const ph = now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000, z = ph < 0.8 ? N + (1 - ph / 0.8) * 24 : N;
        env(tx + N * lean, ty, z, 7, 5, '#fff6d8', 0);
        break;
      }
      case 'movingbox': {
        // The boss has moved in: the box is gone.
        if ([...this.bots.values()].some((b) => b.boss && !b.leaving)) break;
        // Plant sticking out of the box.
        const [px0, py0] = P(it.x + 14, it.y + 4, 11);
        rect(g, px0, py0 - 5, 1, 5, '#2f6f3c');
        fine(g, px0 - 3, py0 - 7, 3, 2, '#4f9a5a'); fine(g, px0 + 1, py0 - 8, 3, 2, '#5fb06c'); fine(g, px0 - 1.5, py0 - 10, 3, 2.5, '#4f9a5a');
        box(g, it.x, it.y, 0, it.w, it.d, 11, '#d0a670', '#b88b56', '#9c7444');
        // Open flaps on top, brown tape on the front.
        box(g, it.x, it.y, 11, 4, it.d, 0.5, '#e0b984'); box(g, it.x + it.w - 4, it.y, 11, 4, it.d, 0.5, '#e0b984');
        fillPoly(g, [P(it.x + 8, it.y + it.d, 11), P(it.x + 11, it.y + it.d, 11), P(it.x + 11, it.y + it.d, 7), P(it.x + 8, it.y + it.d, 7)], '#8a6438');
        const s0 = 'BOSS', [tx, ty] = P(it.x + it.w / 2, it.y + it.d, 6);
        rect(g, tx - textW(s0) / 2 - 1, ty - 1, textW(s0) + 2, 7, '#f4f1ea');
        text(g, s0, tx - textW(s0) / 2, ty, '#2b2e3f');
        break;
      }
      case 'bosschair': {
        box(g, it.x + 4, it.y + 2, 0, 2, 2, 5, METAL);
        box(g, it.x, it.y, 5, it.w, it.d, 3, '#3b2418', '#2f1d12');
        box(g, it.x, it.y - 2, 5, it.w, 2, 18, '#4a2c1d', '#3b2418', '#2f1d12');
        box(g, it.x - 1, it.y, 8, 1, it.d, 4, '#3b2418'); box(g, it.x + it.w, it.y, 8, 1, it.d, 4, '#3b2418');
        break;
      }
      case 'espresso': {
        box(g, it.x, it.y, 0, it.w, it.d, 10, '#2b2e3f', '#22253a', '#1b1d29');
        box(g, it.x + 2, it.y + 2, 10, 7, 5, 9, '#b0b4c4', '#8d90a8', '#7a7d92');
        const [lx, ly] = P(it.x + 5.5, it.y + 7, 16); fine(g, lx, ly, 1, 1, Math.floor(t * 2) % 2 ? '#7ee08a' : '#2f6f3c');
        for (let k = 0; k < 2; k++) { const st = (t * 5 + k * 2.5) % 5; const [sx, sy] = P(it.x + 5 + k, it.y + 7, 20 + st); fine(g, sx, sy, 0.5, 0.5, '#e8e6f0'); }
        break;
      }
      case 'vrug': {
        // Studio rug: dark purple with a film-strip border and a title.
        fillPoly(g, [P(it.x, it.y), P(it.x + it.w, it.y), P(it.x + it.w, it.y + it.d), P(it.x, it.y + it.d)], '#2a1f3d');
        fillPoly(g, [P(it.x + 2, it.y + 2), P(it.x + it.w - 2, it.y + 2), P(it.x + it.w - 2, it.y + it.d - 2), P(it.x + 2, it.y + it.d - 2)], '#3d2b5a');
        for (let x = it.x + 4; x < it.x + it.w - 4; x += 6) {
          fillPoly(g, [P(x, it.y + 0.5), P(x + 3, it.y + 0.5), P(x + 3, it.y + 1.5), P(x, it.y + 1.5)], '#c79bd8');
          fillPoly(g, [P(x, it.y + it.d - 1.5), P(x + 3, it.y + it.d - 1.5), P(x + 3, it.y + it.d - 0.5), P(x, it.y + it.d - 0.5)], '#c79bd8');
        }
        const [tx, ty] = P(it.x + it.w / 2, it.y + it.d - 6, 0);
        const title = 'STUDIO';
        text(g, title, tx - textW(title) / 2, ty - 2, '#c79bd8');
        break;
      }
      case 'vwing': {
        // Return of the corner editing desk, along the right wall: same dark
        // top and RGB strip, with a mixing console and a mic on it.
        box(g, it.x + it.w - 3, it.y + it.d - 2, 0, 2, 2, 9, METAL);
        box(g, it.x, it.y, 9, it.w, it.d, 2, '#3a3d52', '#2e3142', '#22253a');
        for (let y = 0; y < it.d; y += 2) { const [lx, ly] = P(it.x, it.y + y, 8.5); fine(g, lx - 0.5, ly, 1, 1.5, `hsl(${(y * 9 + t * 120) % 360},90%,62%)`); }
        const [lx, ly] = P(it.x, it.y + it.d, 8.5); rect(g, lx, ly, it.w, 1, `hsl(${(t * 120) % 360},90%,62%)`);
        box(g, it.x + 2, it.y + 4, 11, 6, 9, 1, '#1b1d29', '#15161f', '#101118');
        for (let k = 0; k < 4; k++) { const v = (Math.sin(t * 2 + k) + 1) / 2, [fx, fy] = P(it.x + 3 + k * 1.3, it.y + 6 + v * 5, 12); fine(g, fx, fy, 1, 0.5, '#c79bd8'); }
        box(g, it.x + 4, it.y + 18, 11, 2, 2, 1, METAL); box(g, it.x + 4.5, it.y + 18.5, 12, 1, 1, 6, '#565b70'); box(g, it.x + 3.5, it.y + 17.5, 18, 3, 3, 3, '#2b2e3f');
        break;
      }
      case 'pc': {
        // Tower with a glass front and RGB fans.
        box(g, it.x, it.y, 0, it.w, it.d, 20, '#1b1d29', '#22253a', '#15161f');
        const hue = (t * 90) % 360;
        for (let k = 0; k < 3; k++) {
          const [fx, fy] = P(it.x + it.w / 2, it.y + it.d, 4 + k * 5.5);
          const c = `hsl(${(hue + k * 60) % 360},90%,60%)`;
          rect(g, fx - 2, fy - 2, 5, 1, c); rect(g, fx - 2, fy + 2, 5, 1, c); rect(g, fx - 2, fy - 1, 1, 3, c); rect(g, fx + 2, fy - 1, 1, 3, c);
          rect(g, fx, fy, 1, 1, '#3a3d52');
        }
        const [lx, ly] = P(it.x + 1, it.y + it.d, 19); rect(g, lx, ly, it.w - 2, 1, `hsl(${hue},90%,60%)`);
        break;
      }
      case 'camera': {
        // Camera on a tripod, REC light on while a video Claude works.
        const [bx, by] = P(it.x + 3, it.y + 3, 0), [cx, cy] = P(it.x + 3, it.y + 3, 18);
        g.fillStyle = '#6b7088';
        for (let k = 0; k <= 16; k++) { rect(g, bx - 3 + k * 3 / 16, by - k, 1, 1, '#6b7088'); rect(g, bx + 3 - k * 3 / 16, by - k, 1, 1, '#6b7088'); }
        rect(g, bx, by - 16, 1, 16, '#565b70');
        rect(g, cx - 4, cy - 4, 8, 5, '#1b1d29'); rect(g, cx + 4, cy - 3, 3, 3, '#2b2e3f'); rect(g, cx + 6, cy - 3, 1, 3, '#88c0d0');
        const rec = [...this.bots.values()].some((b) => b.video && b.seated && b.agent.state === 'working');
        if (rec && Math.floor(t * 2) % 2) rect(g, cx - 3, cy - 3, 2, 2, '#e06c75');
        break;
      }
      case 'ringlight': {
        const [bx, by] = P(it.x + 3, it.y + 3, 0), [cx, cy] = P(it.x + 3, it.y + 3, 24);
        rect(g, bx, cy + 5, 1, by - cy - 5, '#565b70'); rect(g, bx - 3, by - 1, 7, 1, '#565b70');
        const on = this.lit() ? '#fff6d8' : this.lightsOff() ? '#8a8678' : '#f4efe2';
        rect(g, cx - 3, cy - 5, 7, 1, on); rect(g, cx - 3, cy + 5, 7, 1, on); rect(g, cx - 5, cy - 3, 1, 7, on); rect(g, cx + 5, cy - 3, 1, 7, on);
        rect(g, cx - 4, cy - 4, 1, 1, on); rect(g, cx + 4, cy - 4, 1, 1, on); rect(g, cx - 4, cy + 4, 1, 1, on); rect(g, cx + 4, cy + 4, 1, 1, on);
        break;
      }
      case 'rug': {
        fillPoly(g, [P(it.x, it.y), P(it.x + it.w, it.y), P(it.x + it.w, it.y + it.d), P(it.x, it.y + it.d)], '#8b5d7a');
        fillPoly(g, [P(it.x + 3, it.y + 3), P(it.x + it.w - 3, it.y + 3), P(it.x + it.w - 3, it.y + it.d - 3), P(it.x + 3, it.y + it.d - 3)], '#a06f8e');
        break;
      }
      // Catalogue objects added in decor mode (objects.js, drawn by deco.js).
      case 'obj': window.Deco?.drawObj?.(this, g, it, t); break;
    }
  }

  // Video editing desk: preview + ultrawide timeline facing us, speakers,
  // RGB strip, keyboard and jog wheel; the Claude sits on the right.
  drawVideoDesk(g, d, t) {
    const idx = this.desks.indexOf(d);
    // The twin seat shares this desk: its Claude works on the same screens.
    const tw = this.desks.findIndex((k) => k.twin === d), seats = [idx, tw];
    let bot = null;
    for (const b of this.bots.values()) if (seats.includes(b.deskIdx) && b.seated && (!bot || bot.deskIdx !== idx)) bot = b;
    const st = bot ? bot.agent.state : null, live = st === 'working' || st === 'delegating';
    box(g, d.x + 1, d.y + d.d - 2, 0, 2, 2, 9, METAL); box(g, d.x + d.w - 3, d.y + d.d - 2, 0, 2, 2, 9, METAL);
    box(g, d.x + 2, d.y + d.d - 1, 2, d.w - 4, 1, 7, '#2b2e3f', '#22253a', '#1b1d29');
    box(g, d.x, d.y, 9, d.w, d.d, 2, '#3a3d52', '#2e3142', '#22253a');
    // RGB strip under the desk top.
    for (let x = 0; x < d.w; x += 2) {
      const [lx, ly] = P(d.x + x, d.y + d.d, 8.5);
      rect(g, lx, ly, 2, 1, `hsl(${(x * 9 + t * 120) % 360},90%,62%)`);
    }
    const face = (x0, x1, z0, z1, c, y = d.y + 4) => fillPoly(g, [P(x0, y, z1), P(x1, y, z1), P(x1, y, z0), P(x0, y, z0)], c);
    // Speakers.
    box(g, d.x + 1, d.y + 3, 11, 3, 3, 6, '#1b1d29'); box(g, d.x + 36, d.y + 3, 11, 3, 3, 6, '#1b1d29');
    for (const sx of [d.x + 2.5, d.x + 37.5]) { const [cx, cy] = P(sx, d.y + 6, 14); px(g, cx, cy, live && Math.floor(t * 8) % 2 ? '#88c0d0' : '#565b70'); }
    // Preview monitor.
    box(g, d.x + 7, d.y + 3, 11, 3, 1, 2, METAL);
    box(g, d.x + 4, d.y + 2, 13, 11, 2, 9, '#3a3d52', '#2e3142');
    const scene = Math.floor(t / 2.2) % 4;
    const skies = [['#f2a65a', '#5b4b8a'], ['#7fb4d6', '#cfe6ff'], ['#2a1f3d', '#c79bd8'], ['#a3be8c', '#5d6a8c']];
    // Standby: a dim purple screen with a slowly drifting dot.
    const standby = (x0, x1) => { face(x0, x1, 14, 21, '#1d1530'); const k = (t * 1.5 + x0) % (x1 - x0 - 1); face(x0 + k, x0 + k + 1, 17, 18, '#6f4fa0'); };
    if (!bot) standby(d.x + 5, d.x + 14);
    else {
      face(d.x + 5, d.x + 14, 17.5, 21, skies[scene][1]); face(d.x + 5, d.x + 14, 14, 17.5, skies[scene][0]);
      // A tiny Clawd crossing the shot.
      const cx = d.x + 5 + ((t * 3) % 8);
      face(cx, cx + 2, 15, 16.5, BODY);
      if (!live) face(d.x + 8, d.x + 10, 16, 19, '#ffffff');
    }
    // Ultrawide timeline.
    box(g, d.x + 24, d.y + 3, 11, 3, 1, 2, METAL);
    box(g, d.x + 15, d.y + 2, 13, 21, 2, 9, '#3a3d52', '#2e3142');
    if (!bot) standby(d.x + 16, d.x + 35);
    else {
      face(d.x + 16, d.x + 35, 14, 21, '#101a2a');
      const colors = ['#c79bd8', '#88c0d0', '#a3be8c', '#f0a35e', '#e06c75'];
      const scroll = live ? (t * 4) % 6 : 0;
      for (let row = 0; row < 3; row++) {
        let x = d.x + 16 - scroll;
        for (let k = 0; x < d.x + 35; k++) {
          const len = 2 + (hash(bot.id + row * 7 + k) % 5);
          const x0 = Math.max(d.x + 16, x), x1 = Math.min(d.x + 35, x + len);
          if (x1 > x0) face(x0, x1, 19 - row * 2, 20 - row * 2, colors[(k + row) % colors.length]);
          x += len + 1;
        }
      }
      const ph = d.x + 16 + (live ? (t * 2) % 19 : 9);
      face(ph, ph + 0.6, 14, 21, '#ff5c5c');
      if (st === 'error' && Math.floor(t * 3) % 2) face(d.x + 22, d.x + 29, 15, 20, '#e06c75');
    }
    // Keyboard and jog wheel in front of the Claude; a second keyboard
    // for the twin seat, under the preview monitor.
    box(g, d.x + 36, d.y + 9, 11, 9, 3, 1, '#e5e3ec');
    if (tw >= 0) box(g, d.x + 9, d.y + 9, 11, 9, 3, 1, '#e5e3ec');
    box(g, d.x + 46, d.y + 9, 3, 3, 11, 1, '#2b2e3f');
    const [jx, jy] = P(d.x + 47.5, d.y + 10.5, 12.5); px(g, jx, jy, live ? '#f0a35e' : '#8d90a8');
    // Machine flag on the timeline monitor.
    const owner = [...this.bots.values()].find((b) => seats.includes(b.deskIdx) && !b.leaving);
    if (owner) { const [fx, fy] = P(d.x + 16, d.y + 2, 22); rect(g, fx, fy - 4, 1, 5, '#2b2e3f'); rect(g, fx + 1, fy - 4, 3, 2, colorOf(owner.agent.machine)); }
  }

  // A few flames on UNSENSORED's desk, now and then.
  burning(d, t) { return t % 30 < 9 && [...this.bots.values()].some((b) => isWild(b) && !b.leaving && this.desks[b.deskIdx] === d); }
  drawDeskFire(g, d, t) {
    const tongue = (x, y, z, big, k) => {
      const [sx, sy] = P(d.x + x, d.y + y, z), f = Math.floor(t * 9 + k * 2.7), h = Math.round(big * (0.7 + (hash('fire' + k + f) % 60) / 100)), lean = Math.round(Math.sin(t * 6 + k * 1.9));
      for (let j = 0; j < h; j++) {
        const u = j / h, w = Math.max(1, Math.round((1 - u) * big * 0.55)), x0 = Math.round(sx - w / 2 + lean * u * 2);
        rect(g, x0, sy - j, w, 1, u > 0.65 ? '#e0401f' : '#ff8a2a');
        if (w > 2 && u < 0.6) rect(g, x0 + 1, sy - j, w - 2, 1, u < 0.25 ? '#fff3b0' : '#ffd84a');
      }
    };
    tongue(6, 4, 21, 6, 0); tongue(13, d.d - 1, 11, 5, 1); tongue(d.w - 4, d.d - 1, 11, 7, 2);
    for (let k = 0; k < 3; k++) { // sparks
      const u = (t * 0.9 + k / 3) % 1, [sx, sy] = P(d.x + (k * 11) % d.w, d.y + 6, 14 + u * 26);
      px(g, sx + Math.sin(t * 5 + k) * 2, sy, u < 0.5 ? '#ffd84a' : '#ff6a2a');
    }
  }

  // Monitor content: depends on the state of the Claude at this desk.
  drawScreen(g, d, t) {
    const idx = this.desks.indexOf(d);
    let bot = null;
    for (const b of this.bots.values()) if (b.deskIdx === idx && b.seated) bot = b;
    const sy0 = d.y + 5, X = d.x; // screen plane: front face of the monitor
    const face = (x0, x1, z0, z1, c) => fillPoly(g, [P(x0, sy0, z1), P(x1, sy0, z1), P(x1, sy0, z0), P(x0, sy0, z0)], c);
    if (!bot) { face(X + 3, X + 10, 14, 21, '#14151f'); return; }
    const st = bot.agent.state;
    const bg = st === 'error' ? '#3a1418' : '#101a2a';
    face(X + 3, X + 10, 14, 21, bg);
    if (st === 'error') { if (Math.floor(t * 3) % 2) face(X + 5, X + 8, 16, 19, '#e06c75'); return; }
    if (st === 'waiting') { face(X + 4, X + 9, 17, 18, '#ebcb8b'); if (Math.floor(t * 2) % 2) face(X + 6, X + 7, 15, 16, '#ebcb8b'); return; }
    const colors = ['#c79bd8', '#88c0d0', '#a3be8c', '#f0a35e', '#e8e6f0'];
    const scroll = st === 'working' ? Math.floor(t * 6) : st === 'delegating' ? Math.floor(t * 3) : 0;
    for (let line = 0; line < 3; line++) {
      const k = hash(bot.id + (line + scroll)) % 6;
      const len = 2 + (k % 5);
      const indent = k % 2;
      face(X + 3 + indent, Math.min(X + 10, X + 3 + indent + len), 19 - line * 2, 20 - line * 2, colors[(line + scroll) % colors.length]);
    }
    if (st === 'thinking' && Math.floor(t * 2) % 2) face(X + 4, X + 5, 14, 15, '#e8e6f0');
  }

  drawClock(g, now) {
    const [cx, cy] = P(54, 0, 44);
    const h = now.getHours() % 12 + now.getMinutes() / 60, m = now.getMinutes();
    const hand = (ang, len, c) => { for (let r = 0; r <= len; r += 0.5) { const x = cx + Math.sin(ang) * r, y = cy - Math.cos(ang) * r; px(g, x, y, c); } };
    hand((m / 60) * Math.PI * 2, 4, '#2b2e3f');
    hand((h / 12) * Math.PI * 2, 2.5, '#e06c75');
  }

  // 0..1 progress of the sheet coming out, or 0 when idle.
  printing(t) { return this.printUntil && t < this.printUntil ? 1 - (this.printUntil - t) / 2.5 : 0; }

  lampSpots() {
    const out = [], rows = Math.ceil(this.nDesks / this.cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < this.cols; c++) out.push([55 + c * 48, 40 + r * 36]);
    return out;
  }
  // Weather seen through the windows: clouds, rain, snow, fog, lightning.
  drawWeather(g, t) {
    const w = weatherNow(), night = this.day && this.day.night > 0.3;
    this.weather = w;
    this.flash = w === 'storm' && (hash('flash' + Math.floor(t / 5)) % 3 === 0) && (t % 5) < 0.12;
    for (const [x0, x1] of this.windows || []) {
      const [ax, ay] = P(x0, 0, 48), [bx, by] = P(x1, 0, 18);
      g.save(); g.beginPath(); g.rect(ax, ay, bx - ax, by - ay); g.clip();
      const W = bx - ax, H = by - ay;
      // Darker sky under heavy weather.
      const dim = { rain: 0.3, storm: 0.45, snow: 0.15, fog: 0.1, cloudy: 0.15 }[w] || 0;
      if (dim) { g.globalAlpha = dim; rect(g, ax, ay, W, H, '#4a5068'); g.globalAlpha = 1; }
      // Clouds drifting by.
      if (w !== 'clear') {
        const cc = w === 'storm' || w === 'rain' ? (night ? '#2a2f44' : '#7a8296') : night ? '#3a4058' : '#e8eef5';
        for (let k = 0; k < 3; k++) {
          const cx = ax + ((t * (2 + k) + hash('c' + k + x0) % 60) % (W + 24)) - 12, cy = ay + 2 + k * 3;
          g.globalAlpha = w === 'fog' ? 0.35 : 0.9;
          fine(g, cx, cy, 12, 3, cc); fine(g, cx + 3, cy - 2, 6, 2, cc); fine(g, cx - 2, cy + 1, 4, 2, cc);
          g.globalAlpha = 1;
        }
      }
      if (w === 'snow') {
        for (let k = 0; k < 26; k++) {
          const sp = 5 + (hash('s' + k) % 5), px0 = ax + (hash('sx' + k + x0) % 1000) / 1000 * W + Math.sin(t * 0.9 + k) * 2;
          const py0 = ay + ((t * sp + (hash('sy' + k) % 100)) % (H + 4)) - 2;
          fine(g, px0, py0, k % 4 ? 0.5 : 1, k % 4 ? 0.5 : 1, '#ffffff');
        }
      } else if (w === 'rain' || w === 'storm') {
        g.globalAlpha = 0.8;
        for (let k = 0; k < (w === 'storm' ? 34 : 24); k++) {
          const px0 = ax + (hash('r' + k + x0) % 1000) / 1000 * (W + 6), py0 = ay + ((t * 40 + (hash('ry' + k) % 100)) % (H + 6)) - 3;
          fine(g, px0, py0, 0.5, 2.5, '#a9c8f0'); fine(g, px0 - 0.5, py0 + 2, 0.5, 0.5, '#a9c8f0');
        }
        g.globalAlpha = 1;
        // Drops running down the glass.
        for (let k = 0; k < 4; k++) { const px0 = ax + 2 + (hash('d' + k + x0) % Math.max(1, Math.floor(W - 4))), py0 = ay + ((t * 3 + k * 7) % H); fine(g, px0, py0, 0.5, 1, '#d8ecff'); }
      } else if (w === 'fog') {
        for (let k = 0; k < 3; k++) { g.globalAlpha = 0.28; rect(g, ax + Math.sin(t * 0.3 + k) * 4 - 4, ay + 6 + k * 7, W + 8, 3, '#dfe4ee'); }
        g.globalAlpha = 1;
      }
      const ufo = this.nightEv && this.nightEv.ufo;
      if (ufo && ufo.x0 === x0) this.drawUfo(g, ufo);
      if (this.flash) { g.globalAlpha = 0.85; rect(g, ax, ay, W, H, '#f4f6ff'); g.globalAlpha = 1; }
      g.restore();
      // Snow piling up on the sill.
      if (w === 'snow') { const [sx0, sy0] = P(x0 - 3, 0, 18); const [sx1] = P(x1 + 3, 0, 18); fine(g, sx0, sy0 - 0.5, sx1 - sx0, 1, '#f4f8ff'); for (let x = sx0; x < sx1; x += 3) fine(g, x, sy0 - 1, 1.5, 0.5, '#ffffff'); }
    }
  }

  // Night street life, timed by the wall clock so every viewer sees the same:
  // cars sweeping their headlights through the windows, and now and then a
  // UFO hovering outside one of them. ?car / ?ufo force them (previews).
  nightEvents(now) {
    const ev = { car: null, ufo: null }, wins = this.windows || [];
    // Evening rush (19:00 – 00:15): a car every ~5 s instead of ~20 s.
    const h = timeOfDay(now), rush = h >= 19 || h < 0.25;
    if (!this.day || !wins.length || (this.day.night < 0.4 && !rush)) return ev;
    const s = now.getTime() / 1000, q = new URLSearchParams(location.search), per = rush ? 4 : 9;
    const cs = Math.floor(s / per), ch = hash('car' + cs), cu = (s - cs * per - (ch % (per - 3))) / 2.6;
    if ((ch % 5 < (rush ? 4 : 2) || q.has('car')) && cu >= 0 && cu <= 1) {
      const dir = ch & 8 ? 1 : -1;
      ev.car = { x: (dir > 0 ? cu : 1 - cu) * (RW + 80) - 40, dir, col: ch & 16 ? '#fff4d0' : '#ffe1a0' };
    }
    // Rare: at most one visit per 2 hours, and only every other slot
    // (~one a night). It comes down, hovers for a minute, then quietly
    // rises and fades away.
    const SL = q.has('ufo') ? 70 : 7200, us = Math.floor(s / SL), uh = hash('ufo' + us);
    const ut = s - us * SL - (q.has('ufo') ? 0 : uh % (SL - 62));
    if (this.day.night >= 0.4 && ut >= 0 && ut < 60 && (q.has('ufo') || uh % 2 === 0)) {
      const [x0, x1] = wins[uh % wins.length];
      const z = 38 + Math.sin(s * 1.3) * 1.2 + Math.max(0, 3 - ut) * 10 + Math.max(0, ut - 56) ** 2 * 1.5;
      const cx = x0 + (x1 - x0) * (0.5 + 0.28 * Math.sin(s * 0.23 + uh));
      ev.ufo = { x0, x1, cx, z, s, beam: ut > 4 && ut < 55, fade: Math.max(0, Math.min(1, (60 - ut) / 4)) };
    }
    return ev;
  }
  // The saucer itself, drawn behind the glass (clipped by drawWeather).
  drawUfo(g, u) {
    const a0 = g.globalAlpha; g.globalAlpha = a0 * u.fade;
    const [ux, uy] = P(u.cx, 0, u.z);
    if (u.beam) { g.globalAlpha = a0 * (0.3 + 0.1 * Math.sin(u.s * 5)); fillPoly(g, [[ux - 2, uy + 1], [ux + 2, uy + 1], [ux + 7, uy + 30], [ux - 7, uy + 30]], '#7affc8'); g.globalAlpha = a0 * u.fade; }
    fine(g, ux - 2, uy - 3, 4, 2, '#9fe8d0'); fine(g, ux - 1, uy - 3, 1, 1, '#e8fff6');
    fine(g, ux - 6, uy - 1, 12, 1.5, '#8a93a8'); fine(g, ux - 4.5, uy - 1.5, 9, 0.5, '#c8d0dc');
    fine(g, ux - 4, uy + 0.5, 8, 1, '#5a6078');
    for (let k = 0; k < 4; k++) fine(g, ux - 4.5 + k * 3, uy - 0.5, 1, 0.5, Math.floor(u.s * 4 + k) % 4 === 0 ? '#ffffff' : ['#ff6e6e', '#ffe36e', '#6ee0ff', '#b06eff'][k]);
    g.globalAlpha = a0;
  }
  // After the night dimming: light coming in through the windows.
  drawNightLights(g, t) {
    const ev = this.nightEv;
    if (!ev || (!ev.car && !ev.ufo)) return;
    g.globalCompositeOperation = 'lighter';
    const glass = (x0, x1, col, a) => { g.globalAlpha = a; wallY(g, x0, x1, 18, 48, col); };
    const floor = (x0, x1, skew, col, a) => { g.globalAlpha = a; fillPoly(g, [P(x0, 1), P(x1, 1), P(x1 + skew, 34), P(x0 + skew, 34)], col); };
    if (ev.car) {
      const { x, dir, col } = ev.car;
      for (const [x0, x1] of this.windows) {
        const a = Math.max(x0, x - 7), b = Math.min(x1, x + 7);
        if (b <= a) continue;
        glass(a, b, col, 0.3);
        floor(a, b, -dir * 16, col, 0.13);
        floor(a + 2, b - 2, -dir * 16, col, 0.09);
      }
    }
    if (ev.ufo) {
      const u = ev.ufo, pulse = 0.5 + 0.5 * Math.sin(u.s * 3), on = (u.beam ? 1 : 0.4) * u.fade;
      glass(u.x0, u.x1, '#6affc0', (0.12 + 0.08 * pulse) * on);
      if (u.beam) {
        floor(u.x0, u.x1, 0, '#6affc0', 0.08 + 0.04 * pulse);
        floor(u.cx - 5, u.cx + 5, 0, '#6affc0', 0.1 + 0.05 * pulse);
      }
      const [ux, uy] = P(u.cx, 0, u.z), [ax, ay] = P(u.x0, 0, 48), [bx, by] = P(u.x1, 0, 18);
      g.save(); g.beginPath(); g.rect(ax, ay, bx - ax, by - ay); g.clip();
      g.globalAlpha = 0.5 * u.fade; fine(g, ux - 6, uy - 1.5, 12, 2.5, '#6ee0ff'); fine(g, ux - 2, uy - 3, 4, 2, '#7affc8');
      g.restore();
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  // Recessed ceiling spots: a row of small lights along the ceiling edge.
  ceilingSpots() {
    const out = [];
    for (let x = 20; x < RW - 10; x += 34) out.push(x);
    return out;
  }
  // Fairy lights along the top of the back wall, and a neon sign.
  drawFairyLights(g, t) {
    const cols = ['#f0a35e', '#88c0d0', '#a3be8c', '#c79bd8', '#ebcb8b', '#e06c75'];
    const night = this.lit(), dark = this.lightsOff();
    for (let x = 4; x < this.baseRW - 4; x += 1) {
      const sag = Math.sin(((x % 26) / 26) * Math.PI) * 4;
      const [sx, sy] = P(x, 0, WALL - 2 - sag);
      fine(g, sx, sy, 1, 0.5, '#3a3d52');
      if (x % 4 === 0) {
        const k = x / 4, on = !dark && Math.sin(t * 2 + k * 1.7) > -0.3;
        const c = cols[k % cols.length];
        fine(g, sx, sy + 0.5, 1, 1, on ? c : shade(c, -0.5));
        if (on && night) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25; fine(g, sx - 1, sy - 0.5, 3, 3, c); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
      }
    }
    // Neon sign above the whiteboard, with a flicker now and then.
    const flick = dark ? 0 : Math.sin(t * 13) > 0.97 ? 0.4 : 1;
    const s = 'tungsten.INC', [nx, ny] = P(93, 0, 59);
    g.globalAlpha = 0.25 * flick; g.globalCompositeOperation = 'lighter';
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) textLC(g, s, nx - textW(s) / 2 + dx, ny + dy, '#ff6ec7');
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = flick;
    textLC(g, s, nx - textW(s) / 2, ny, dark ? '#5a4a58' : '#ffc2ea'); g.globalAlpha = 1;
    // 24/7 neon in the boss office.
    const bs = '24/7', [bx, by] = P(this.boss.x + 22, 0, 54);
    g.globalAlpha = 0.3; g.globalCompositeOperation = 'lighter';
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) text(g, bs, bx + dx, by + dy, '#5ad1ff');
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    text(g, bs, bx, by, '#c8f1ff');
  }

  // LED ticker over the door: one entry per account, amber when it is at its
  // limit. It turns red and blinks only when no account is left (allOut).
  drawLimitPanel(g, t, now) {
    const red = allOut();
    const x0 = this.door.x - 8, x1 = this.door.x + 30, z0 = 50.5, z1 = 56.5;
    const off = red ? '#3b1216' : '#10331c', neon = red ? '#ff2d4a' : '#2dff7a';
    wallY(g, x0 - 1, x1 + 1, z0 - 1, z1 + 1, '#1b1c26');
    wallY(g, x0, x1, z0, z1, '#06070b');
    for (let x = x0 + 0.5; x < x1; x += 1) for (let r = 0; r < 5; r++) { const [sx, sy] = P(x, 0, z1 - 0.5 - r); fine(g, sx, sy, 0.5, 0.5, off); }
    const parts = usageAccounts.map((a) => {
      const u = accountUse(a), name = a.name.toUpperCase();
      return u.full ? [`${name} FULL${u.reset ? ' > ' + resetClock(u.reset, now).toUpperCase() : ''} · `, red ? '#ff4040' : '#ffb43c'] : [`${name} ${u.pct == null ? '?' : u.pct + '%'} · `, '#46ff86'];
    });
    if (red) parts.unshift(['ALL LIMITS REACHED · ', '#ff4040']);
    if (!parts.length) parts.push([`${(this.machine.agents || []).length} AGENTS · `, '#46ff86']);
    const msg = parts.map((p) => p[0]).join('');
    const [cx0, cy0] = P(x0, 0, z1), [cx1, cy1] = P(x1, 0, z0);
    g.save(); g.beginPath(); g.rect(cx0, cy0, cx1 - cx0, cy1 - cy0); g.clip();
    const w = textW(msg) + 1, span = x1 - x0, off0 = Math.floor(t * 10) % w;
    const lit = !red || Math.floor(t * 2.5) % 4 !== 0;
    if (lit) for (let x = x0 + 1 - off0; x < x1 + w; x += w) {
      let dx = 0;
      for (const [s, c] of parts) { textWallY(g, s, x + dx, z1 - 0.5, c); dx += textW(s) + 1; }
    }
    g.restore();
    // Neon tube around the panel, glowing.
    const pulse = red ? (Math.floor(t * 2.5) % 2 ? 1 : 0.35) : 0.85 + Math.sin(t * 1.3) * 0.1;
    const tube = (a, b, c, d) => wallY(g, a, b, c, d, neon);
    g.globalAlpha = pulse;
    tube(x0 - 1, x1 + 1, z1 + 0.5, z1 + 1); tube(x0 - 1, x1 + 1, z0 - 1, z0 - 0.5); tube(x0 - 1, x0 - 0.5, z0 - 1, z1 + 1); tube(x1 + 0.5, x1 + 1, z0 - 1, z1 + 1);
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = pulse * (0.1 + this.day.night * 0.15);
    wallY(g, x0 - 2, x1 + 2, z0 - 2, z1 + 2, neon);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }

  // Red alert: rotating beacons on the ceiling and a pulsing red room.
  drawAlertLights(g, t) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 6);
    g.globalAlpha = 0.07 + pulse * 0.1; rect(g, 0, 0, LW, LH, '#ff1020'); g.globalAlpha = 1;
    // Vignette edges.
    for (let k = 0; k < 6; k++) { g.globalAlpha = (0.12 + pulse * 0.12) * (1 - k / 6); g.strokeStyle = '#ff0018'; g.lineWidth = 2; g.strokeRect(k * 2 + 1, k * 2 + 1, LW - k * 4 - 2, LH - k * 4 - 2); }
    g.globalAlpha = 1;
    const spots = [0.22, 0.5, 0.78].map((f) => P(this.baseRW * f, 0, WALL + 3));
    g.globalCompositeOperation = 'lighter';
    spots.forEach(([bx, by], i) => {
      const a = t * 4 + i * 2.1, dir = Math.cos(a);
      // Light sweep: a wide cone that swings left and right.
      g.globalAlpha = 0.16 * (0.4 + 0.6 * Math.abs(Math.sin(a)));
      g.fillStyle = '#ff2030'; g.beginPath(); g.moveTo(bx, by);
      g.lineTo(bx + dir * 90 - 26, by + 130); g.lineTo(bx + dir * 90 + 26, by + 130); g.closePath(); g.fill();
    });
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    // The beacons themselves.
    spots.forEach(([bx, by], i) => {
      const on = Math.sin(t * 4 + i * 2.1) > 0;
      rect(g, bx - 3, by - 1, 7, 2, '#3a3d52');
      fine(g, bx - 2, by + 1, 5, 3, on ? '#ff3b3b' : '#9a1b22');
      fine(g, bx - 1, by + 1.5, 1, 1, on ? '#ffd0d0' : '#c84048');
    });
  }
  // Gilt-framed homage to David's "Bonaparte crossing the Great St Bernard
  // Pass": Clawd on a rearing white horse, cloak in the wind, pointing to
  // the summit. Painted procedurally at half-unit resolution.
  // Lamps, spots and decorative bulbs: on at night, until 1 am.
  lit() { return !!(this.day && this.day.night > 0 && !this.day.off); }
  lightsOff() { return !!(this.day && this.day.off); }
  // Official portrait of the boss, Claude Mail: crowned, with a sealed
  // letter. Small gilt frame with a brass plate.
  drawMailPortrait(g, fx0, fx1, z0, z1) {
    const GOLD = '#d4a93a', GOLD_D = '#8a6a1c', GOLD_L = '#f5d77a';
    wallY(g, fx0 - 0.5, fx1 + 0.5, z0 - 0.5, z1 + 0.5, '#2e2008');
    wallY(g, fx0, fx1, z0, z1, GOLD);
    wallY(g, fx0, fx1, z1 - 0.5, z1, GOLD_L); wallY(g, fx0, fx0 + 0.5, z0, z1, GOLD_L);
    wallY(g, fx1 - 0.5, fx1, z0, z1, GOLD_D); wallY(g, fx0, fx1, z0, z0 + 0.5, GOLD_D);
    for (const [cx, cz] of [[fx0 + 0.75, z0 + 0.75], [fx1 - 0.75, z0 + 0.75], [fx0 + 0.75, z1 - 0.75], [fx1 - 0.75, z1 - 0.75]]) wallY(g, cx - 0.75, cx + 0.75, cz - 0.75, cz + 0.75, GOLD_L);
    // Canvas: local grid x 0..15, z 0..18 (bottom up).
    const a = fx0 + 1.5, c = z0 + 6, CW = fx1 - 1.5 - a, CH = z1 - 1.5 - c;
    const R = (x0, x1, q0, q1, col) => wallY(g, a + Math.max(0, x0), a + Math.min(CW, x1), c + Math.max(0, q0), c + Math.min(CH, q1), col);
    // Royal blue backdrop with a darker vignette.
    R(0, CW, 0, CH, '#24346a'); R(0, CW, CH - 3, CH, '#1a2550'); R(0, CW, 0, 2, '#1a2550');
    // Clawd full length, flat and wide like the in-game sprite (15×9 grid:
    // 11×7 body, side nubs, four short legs), a crown, and a sealed letter
    // at its feet.
    const parts = [
      [3, 4, 3, 5, BODY_LO], [5, 6, 3, 5, BODY_LO], [9, 10, 3, 5, BODY_LO], [11, 12, 3, 5, BODY_LO], // legs
      [2, 13, 5, 12, BODY],                     // body
      [0, 2, 7, 9, BODY], [13, 15, 7, 9, BODY],  // side nubs
      [4, 11, 12, 13, GOLD], [4, 5, 13, 14.5, GOLD], [7, 8, 13, 15, GOLD], [10, 11, 13, 14.5, GOLD], // crown
      [12.5, 15, 1, 4, '#f4f1ea'],              // letter at its feet
    ];
    for (const q of parts) R(q[0], q[1], q[2], q[3], q[4]);
    R(2, 13, 11.5, 12, BODY_HI); R(2, 13, 5, 5.5, BODY_LO);      // body light and shade
    R(4, 5, 9, 11, EYE); R(10, 11, 9, 11, EYE);                   // eyes
    R(4.5, 5, 12.5, 13, '#b8202a'); R(7.25, 7.75, 13.5, 14, '#2a4bb0'); R(10, 10.5, 12.5, 13, '#b8202a'); // crown jewels
    R(12.5, 15, 3.5, 4, '#c9c3b8'); R(13, 14.5, 3, 3.5, '#c9c3b8'); // letter flap
    R(13.5, 14.25, 2, 3, '#b8202a');                               // wax seal
    // Brass plate set into the bottom moulding.
    const name = 'MAIL', pw = textW(name) + 2, px0 = (fx0 + fx1) / 2 - pw / 2;
    wallY(g, px0, px0 + pw, z0 + 0.5, z0 + 6, GOLD_D); wallY(g, px0 + 0.5, px0 + pw - 0.5, z0 + 1, z0 + 5.5, GOLD_L);
    textWallY(g, name, px0 + 1, z0 + 5, '#3a2a10');
  }
  // Clicked painting: the room dims around it and both picture lights shine
  // strong warm cones over the canvas (day or night).
  drawShowcase(g) {
    const k = this.showK, e = this.emperor, night = this.day ? this.day.night : 0;
    const rings = [[0, 0, LW, LH], this.emperorRect(10), this.emperorRect(5), this.emperorRect(1)], fade = [1, 0.7, 0.4, 0];
    g.fillStyle = '#0a0d24';
    rings.forEach((r, i) => { if (!fade[i]) return; g.globalAlpha = k * 0.55 * (1 - 0.6 * night) * fade[i]; g.beginPath(); g.rect(...r); if (rings[i + 1]) g.rect(...rings[i + 1]); g.fill('evenodd'); });
    g.globalCompositeOperation = 'lighter';
    for (const hx of this.emperorLamps()) {
      g.globalAlpha = 0.22 * k; fillPoly(g, [P(hx - 4.5, 0, e.z1 + 4), P(hx + 4.5, 0, e.z1 + 4), P(hx + 13, 0, e.z0 - 2), P(hx - 13, 0, e.z0 - 2)], '#ffd98a');
      g.globalAlpha = 0.12 * k; fillPoly(g, [P(hx - 2, 0, e.z1 + 4), P(hx + 2, 0, e.z1 + 4), P(hx + 6, 0, e.z0), P(hx - 6, 0, e.z0)], '#fff3c4');
    }
    g.globalCompositeOperation = 'source-over';
    // Lamp heads switched on.
    for (const hx of this.emperorLamps()) { g.globalAlpha = k; wallY(g, hx - 4.5, hx + 4.5, e.z1 + 4, e.z1 + 4.5, '#fffbe6'); }
    g.globalAlpha = 1;
  }
  // x of the two picture lights above the painting.
  emperorLamps() { const e = this.emperor; return e ? [e.fx0 + 10, e.fx1 - 10] : []; }
  // Screen rect around the painting, padded by p units (capped at the ceiling).
  emperorRect(p) {
    const e = this.emperor, [x0, y0] = P(e.fx0 - 2.5 - p, 0, Math.min(WALL + 3, e.z1 + 6 + p)), [x1, y1] = P(e.fx1 + 2.5 + p, 0, e.z0 - 2 - p);
    return [x0, y0, x1 - x0, y1 - y0];
  }
  drawEmperor(g, dx) {
    const fx0 = dx + 72, fx1 = Math.min(this.baseRW - 6, fx0 + 40);
    if (fx1 - fx0 < 30) return;
    const z0 = 10, z1 = 56;
    const GOLD = '#d4a93a', GOLD_D = '#8a6a1c', GOLD_L = '#f5d77a', GOLD_DD = '#5a4410';
    this.emperor = { fx0, fx1, z0, z1 };
    // Burgundy damask panel behind, edged with a gilt fillet (boiserie).
    const bx0 = fx0 - 2.5, bx1 = fx1 + 2.5, pz0 = 5, pz1 = WALL - 0.5;
    wallY(g, bx0, bx1, pz0, pz1, '#4a1820');
    for (let x = bx0 + 2, i = 0; x < bx1 - 2; x += 3, i++) for (let z = pz0 + 2 + (i % 2) * 1.5; z < pz1 - 2; z += 3) wallY(g, x, x + 1, z, z + 1, '#5e222b');
    wallY(g, bx0, bx1, pz1 - 0.5, pz1, GOLD_D); wallY(g, bx0, bx1, pz0, pz0 + 0.5, GOLD_D);
    wallY(g, bx0, bx0 + 0.5, pz0, pz1, GOLD_D); wallY(g, bx1 - 0.5, bx1, pz0, pz1, GOLD_D);
    // Outer carved moulding: egg-and-dart beads all around.
    wallY(g, fx0 - 2, fx1 + 2, z0 - 2, z1 + 2, GOLD_D);
    for (let x = fx0 - 1.5; x < fx1 + 1.5; x += 2) { wallY(g, x, x + 1, z1 + 1, z1 + 1.75, GOLD_L); wallY(g, x, x + 1, z0 - 1.75, z0 - 1, GOLD); }
    for (let z = z0 - 1.5; z < z1 + 1.5; z += 2) { wallY(g, fx0 - 1.75, fx0 - 1, z, z + 1, GOLD_L); wallY(g, fx1 + 1, fx1 + 1.75, z, z + 1, GOLD); }
    // Side volutes at mid-height.
    for (const [sx, s] of [[fx0 - 2, -1], [fx1 + 2, 1]]) {
      const zm = (z0 + z1) / 2;
      wallY(g, Math.min(sx, sx + s * 1.5), Math.max(sx, sx + s * 1.5), zm - 4, zm + 4, GOLD);
      wallY(g, Math.min(sx, sx + s * 1), Math.max(sx, sx + s * 1), zm - 1, zm + 1, GOLD_L);
    }
    // Cartouche crest on top: scrolls, a crown and a ruby.
    { const cx = (fx0 + fx1) / 2;
      wallY(g, cx - 7, cx + 7, z1 + 1.5, z1 + 2.5, GOLD_D);
      wallY(g, cx - 5.5, cx + 5.5, z1 + 2.5, z1 + 4, GOLD); wallY(g, cx - 5.5, cx + 5.5, z1 + 3.5, z1 + 4, GOLD_L);
      wallY(g, cx - 3.5, cx + 3.5, z1 + 4, z1 + 4.5, GOLD_D);
      for (const k of [-3, 0, 3]) wallY(g, cx + k - 0.5, cx + k + 0.5, z1 + 4.5, z1 + (k ? 5.5 : 6), GOLD_L);
      wallY(g, cx - 1, cx + 1, z1 + 2.5, z1 + 3.5, '#b8202a'); wallY(g, cx - 0.5, cx, z1 + 3, z1 + 3.5, '#ff7a7a');
      for (const s of [-1, 1]) { wallY(g, cx + s * 7 - 1, cx + s * 7 + 1, z1 + 2, z1 + 3.5, GOLD); wallY(g, cx + s * 7 - 0.5, cx + s * 7 + 0.5, z1 + 2.5, z1 + 3, GOLD_DD); } }
    // Two brass picture lights on arms above the frame. They never go out.
    for (const hx of this.emperorLamps()) {
      wallY(g, hx - 0.5, hx + 0.5, z1 + 1.5, z1 + 4.5, '#8a6a1c');
      wallY(g, hx - 5, hx + 5, z1 + 4.5, z1 + 5.25, '#a8802c'); wallY(g, hx - 3.5, hx + 3.5, z1 + 5.25, z1 + 5.75, GOLD_L);
      wallY(g, hx - 4.5, hx + 4.5, z1 + 4, z1 + 4.5, '#fff3c4');
    }
    // Ornate frame: dark edge, gold moulding, a row of beads, inner lip.
    wallY(g, fx0 - 1, fx1 + 1, z0 - 1, z1 + 1, '#2e2008');
    wallY(g, fx0, fx1, z0, z1, GOLD);
    wallY(g, fx0, fx1, z1 - 0.5, z1, GOLD_L); wallY(g, fx0, fx0 + 0.5, z0, z1, GOLD_L);
    wallY(g, fx1 - 0.5, fx1, z0, z1, GOLD_D); wallY(g, fx0, fx1, z0, z0 + 0.5, GOLD_D);
    for (let x = fx0 + 1.5; x < fx1 - 1.5; x += 1.5) { wallY(g, x, x + 0.5, z1 - 1.5, z1 - 1, GOLD_L); wallY(g, x, x + 0.5, z0 + 1, z0 + 1.5, GOLD_DD); }
    for (let z = z0 + 1.5; z < z1 - 1.5; z += 1.5) { wallY(g, fx0 + 1, fx0 + 1.5, z, z + 0.5, GOLD_L); wallY(g, fx1 - 1.5, fx1 - 1, z, z + 0.5, GOLD_DD); }
    wallY(g, fx0 + 2, fx1 - 2, z0 + 6.5, z1 - 2, GOLD_DD);
    for (const [cx, cz] of [[fx0 + 1, z0 + 1], [fx1 - 1, z0 + 1], [fx0 + 1, z1 - 1], [fx1 - 1, z1 - 1]]) { wallY(g, cx - 3, cx + 3, cz - 3, cz + 3, GOLD_D); wallY(g, cx - 2.5, cx + 2.5, cz - 2.5, cz + 2.5, GOLD); wallY(g, cx - 1.5, cx + 1.5, cz - 1.5, cz + 1.5, GOLD_L); wallY(g, cx - 0.5, cx + 0.5, cz - 0.5, cz + 0.5, '#b8202a'); }
    // The canvas, in the same chunky pixel style as the room: flat colours,
    // one shade per part, thin dark outlines. Local grid: x 0..35, z 0..37.
    const a = fx0 + 2.5, b = fx1 - 2.5, c = z0 + 7, d = z1 - 2.5, CWd = b - a, CHd = d - c;
    const R = (x0, x1, q0, q1, col) => wallY(g, a + Math.max(0, x0), a + Math.min(CWd, x1), c + Math.max(0, q0), c + Math.min(CHd, q1), col);
    // Imperial red sky in bands, like the first portrait.
    ['#2a0b10', '#3d1420', '#4f1a26', '#5e2029', '#6e262c', '#7e2e2e'].forEach((col, i) => R(0, CWd, CHd - (i + 1) * 4.5, CHd - i * 4.5, col));
    R(0, CWd, 0, CHd - 27, '#8a3630');
    // Snowy Alps behind.
    const peaks = [[0, 8, 14], [6, 16, 18], [14, 24, 15], [22, 36, 20]];
    for (const [x0, x1, top] of peaks) for (let x = x0; x < x1; x++) {
      const m2 = (x0 + x1) / 2, hgt = top - Math.abs(x + 0.5 - m2) * (top - 6) / ((x1 - x0) / 2);
      R(x, x + 1, 0, hgt, '#5b4a5e'); if (hgt > top - 3) R(x, x + 1, hgt - 1.5, hgt, '#e8e4ec');
    }
    // Ground rising to the left, and a rock in front.
    for (let x = 0; x < CWd; x++) R(x, x + 1, 0, 6 - x * 0.12, '#3a2c24');
    R(0, 9, 0, 4, '#5a4a3c'); R(0, 7, 4, 5.5, '#5a4a3c'); R(1, 8, 3.5, 4, '#6e5c4a');
    // Green velvet drape, top left.
    R(0, 3, 26, CHd, '#1f4a32'); R(3, 4.5, 30, CHd, '#1f4a32'); R(0.5, 1, 28, CHd, '#2f6a48');
    // Subject: draw every part twice, first slightly larger in dark ink for
    // the outline, then the fill.
    const W1 = '#f4f1ea', W2 = '#c9c3b8', MANE = '#8a8478', INK = '#1d1418';
    const parts = [
      // tail, hind legs and hooves
      [26, 29, 13, 15, MANE], [28, 30, 9, 13, MANE], [29, 31, 6, 9, MANE],
      [19, 23, 9, 13, W2], [20, 22, 4, 9, W2], [19.5, 22.5, 3, 4, '#3a3530'],
      [23, 27, 9, 13, W1], [24, 26, 5, 9, W1], [23.5, 26.5, 4, 5, '#3a3530'],
      // body, rising to the left
      [16, 27, 11, 13, W2], [13, 27, 13, 16, W1], [11, 25, 16, 18, W1], [10, 20, 18, 19.5, W1],
      // raised forelegs
      [8, 12, 15, 16.5, W2], [7, 8.5, 11.5, 16, W2], [6.5, 8.5, 10.5, 11.5, '#3a3530'],
      [10, 14, 13, 14.5, W1], [9, 10.5, 9.5, 14, W1], [8.5, 10.5, 8.5, 9.5, '#3a3530'],
      // neck, head, ear
      [8, 13, 18, 21, W1], [7, 11, 21, 24, W1], [6, 10, 24, 27, W1],
      [3, 9, 26, 29, W1], [1.5, 5, 24, 26.5, W1], [7.5, 8.5, 29, 30.5, W1],
      // saddle cloth
      [14.5, 21.5, 17, 19.5, '#d4a93a'],
      // cloak in the wind
      [23, 27, 20, 28, '#c23a22'], [25, 30, 24, 31, '#c23a22'], [27, 33, 27, 34, '#c23a22'], [30, 35, 31, 35.5, '#c23a22'],
      // rider: Clawd, raised arm, boot
      [11, 13.5, 24, 32, BODY], [13.5, 15, 24, 26, BODY], [14, 23, 19, 27.5, BODY], [23, 25, 23, 25, BODY],
      [17.5, 19.5, 14.5, 19, '#121212'],
      // bicorne
      [12, 25, 27.5, 29, '#121218'], [14, 23, 29, 30.5, '#121218'], [16, 21, 30.5, 32, '#121218'],
    ];
    for (const p of parts) R(p[0] - 0.5, p[1] + 0.5, p[2] - 0.5, p[3] + 0.5, INK);
    for (const p of parts) R(p[0], p[1], p[2], p[3], p[4]);
    // Details on top of the fills.
    R(15, 21, 17.5, 19, '#22306a');                          // saddle cloth centre
    R(5.5, 6.5, 27, 28, INK); R(1.5, 3, 24, 25.5, '#3a3530'); R(2, 5, 24, 24.5, W2); // horse eye, muzzle
    R(10, 12, 20, 26, MANE); R(9, 11, 25, 29, MANE); R(11.5, 13, 18, 21, MANE); // mane
    R(24, 25, 21, 27, '#8a2418'); R(27, 28, 25, 30, '#8a2418'); R(30, 31, 28, 33, '#8a2418'); R(26, 27, 27, 30, '#e0603a'); R(29, 30, 30, 33, '#e0603a'); // cloak folds
    R(14, 23, 19, 23, '#1e2a5e');                              // coat
    R(18, 19, 19, 23, '#f2ede0'); R(17, 18, 21, 23, '#b8202a'); R(19, 20, 21, 23, '#b8202a');
    R(18.25, 18.75, 19.5, 20, '#d4a93a'); R(18.25, 18.75, 21, 21.5, '#d4a93a');
    R(21.5, 24.5, 25, 26, '#d4a93a');                          // epaulette
    R(11, 13.5, 24, 27, '#1e2a5e');                            // sleeve
    R(11, 13.5, 31, 33, '#f2ede0');                            // glove
    R(16, 17, 24, 26, EYE); R(20, 21, 24, 26, EYE);            // eyes
    R(15.5, 17.5, 26.5, 27, '#3a1a10'); R(19.5, 21.5, 26.5, 27, '#3a1a10'); // stern brows
    R(12, 25, 27.5, 28, '#d4a93a'); R(12, 13, 27.5, 29, '#d4a93a'); R(24, 25, 27.5, 29, '#d4a93a'); // hat trim
    R(17.5, 19.5, 28.5, 31, '#2a4bb0'); R(18, 19, 29, 30.5, '#f2ede0'); R(18.25, 18.75, 29.5, 30, '#c0282e'); // cockade
    // Brass plate set into the bottom moulding.
    const name = 'CLAWD I', pw = textW(name) + 4, px0 = (fx0 + fx1) / 2 - pw / 2;
    wallY(g, px0, px0 + pw, z0 + 0.5, z0 + 6, GOLD_DD); wallY(g, px0 + 0.5, px0 + pw - 0.5, z0 + 1, z0 + 5.5, GOLD_L);
    textWallY(g, name, px0 + 2, z0 + 5, '#3a2a10');
  }

  // A server rack: 7 slots (bottom to top). Most are 1U servers with
  // blinking LEDs; some machines have special modules:
  //   main server: a 2U fan module and a 2U screen showing the office itself;
  //   role mentioning GPU or Arch (agents.toml): a GPU module and a 2U
  //   rack-mount screen with the Arch logo;
  //   role mentioning NAS or Pi: NAS drive bays, a few cables, one Raspberry Pi.
  drawRack(g, it, t, busy, down) {
    const m = it.machine || {}, F = it.y + it.d, x = it.x, w = it.w;
    const slots = m.self ? ['srv', 'srv', 'fan', 'fan2', 'srv', 'loop', 'loop2']
      : rackKind(m) === 'gpu' ? ['srv', 'srv', 'gpu', 'srv', 'arch', 'arch2', 'srv']
      : rackKind(m) === 'nas' ? ['srv', 'pi', 'nas', 'nas', 'nas', 'srv', 'srv']
      : ['srv', 'srv', 'srv', 'srv', 'srv', 'srv', 'srv'];
    box(g, x, it.y, 0, w, it.d, 42, '#2b2e3f', '#23263a', '#1a1c2a');
    const face = (x0, x1, z0, z1, c) => fillPoly(g, [P(x0, F, z1), P(x1, F, z1), P(x1, F, z0), P(x0, F, z0)], c);
    face(x, x + w, 39, 41, colorOf(m.name));
    // Overheating: the host's CPU at 80 % or more (or forced with ?hot, or
    // ?hot=<machine>). Red LEDs blinking fast, a red glow and smoke.
    const heat = down ? 0 : rackHeat(m);
    // About 70 % of the LEDs turn red (always the same ones), the others
    // keep their usual colour and rhythm.
    const pace = 2 + busy * 2.5, hotPace = 12 + heat * 8;
    const red = (key) => heat > 0 && hash('led' + m.name + key) % 100 < 70;
    const ok = (c, key) => red(key) ? (Math.sin(t * 9 + x + (hash(key) % 7)) > 0 ? '#ff3b3b' : '#6a1616') : c;
    slots.forEach((kind, row) => {
      const z = 6 + row * 5;
      switch (kind) {
        case 'srv': {
          face(x + 1, x + w - 1, z, z + 3, '#30344a');
          for (let k = 0; k < 4; k++) {
            const hot = red('s' + row + '-' + k);
            const on = Math.sin(t * (hot ? hotPace : pace) + row * 1.7 + k * 2.1) > 0.2;
            const [sx, sy] = P(x + 3 + k * 2, F, z + 2);
            // A machine that is down: all dark, one slow red light.
            if (down) px(g, sx, sy, row === 0 && k === 0 && Math.floor(t) % 2 ? '#e06c75' : '#2a2c3a');
            else if (hot) px(g, sx, sy, on ? '#ff3b3b' : '#5a1418');
            else px(g, sx, sy, on ? (k === 3 ? '#f0a35e' : '#7ee08a') : '#28553a');
          }
          break;
        }
        case 'loop2': case 'arch2': break; // top halves of 2U screens
        case 'loop': {
          // A rack-mount screen showing clawd-office itself: the office in
          // the screen in the office in the screen...
          face(x + 0.5, x + w - 0.5, z - 0.5, z + 8.5, '#3a3e52');
          face(x + 1.5, x + w - 1.5, z + 0.5, z + 7.5, '#05070c');
          if (!down && this.canvas.width) {
            const [ax, ay] = P(x + 1.5, F, z + 7.5), [bx, by] = P(x + w - 1.5, F, z + 0.5);
            const sw2 = bx - ax, sh = by - ay, k = Math.min(sw2 / LW, sh / LH), dw = LW * k, dh = LH * k;
            const sm = g.imageSmoothingEnabled; g.imageSmoothingEnabled = true;
            g.drawImage(this.canvas, ax + (sw2 - dw) / 2, ay + (sh - dh) / 2, dw, dh);
            g.imageSmoothingEnabled = sm;
          }
          const [lx, ly] = P(x + w - 2, F, z); fine(g, lx, ly, 0.5, 0.5, down ? '#e06c75' : ok('#7ee08a', 'scr' + row));
          break;
        }
        case 'arch': {
          // Rack-mount monitor running a pseudo btop, tiny Arch logo in the corner.
          face(x + 0.5, x + w - 0.5, z - 0.5, z + 8.5, '#3a3e52');
          face(x + 1.5, x + w - 1.5, z + 0.5, z + 7.5, '#0b0d14');
          const [ox, oy] = P(x + 1.5, F, z + 7.5), Wd = w - 3, Hd = 7;
          const dot = (cx, cy, c) => fine(g, ox + cx * 0.5, oy + cy * 0.5, 0.5, 0.5, c);
          const W2 = Wd * 2, H2 = Hd * 2, B = '#4a5068';
          if (!down) {
            // CPU box: border, then a scrolling graph green → yellow → red.
            for (let cx = 0; cx < W2; cx++) { dot(cx, 0, B); dot(cx, 7, B); }
            for (let cy = 0; cy < 8; cy++) { dot(0, cy, B); dot(W2 - 1, cy, B); }
            dot(4, 0, '#e0e0e0'); dot(5, 0, '#e0e0e0'); dot(6, 0, '#e0e0e0'); // title
            const step = Math.floor(t * 4);
            for (let cx = 1; cx < W2 - 6; cx++) {
              const v = (Math.sin((cx + step) * 0.7) * 0.5 + 0.5) * 0.4 + ((hash('cpu' + (cx + step)) % 100) / 100) * 0.3 + Math.min(1, busy / 4) * 0.3;
              const hgt = Math.max(1, Math.round(v * 6));
              for (let k = 0; k < hgt; k++) dot(cx, 6 - k, k < 2 ? '#7ee08a' : k < 4 ? '#e8c547' : '#e06c75');
            }
            // Memory box (bars) and process box (dim lines).
            const half = Math.floor(W2 / 2);
            for (let cx = 0; cx < W2; cx++) dot(cx, H2 - 1, B);
            for (let cy = 8; cy < H2; cy++) { dot(0, cy, B); dot(half, cy, B); dot(W2 - 1, cy, B); }
            for (let r = 0; r < 3; r++) {
              const len = 1 + Math.round((half - 3) * (0.3 + 0.5 * ((Math.sin(t * 0.3 + r * 2) + 1) / 2)));
              for (let cx = 0; cx < len; cx++) dot(2 + cx, 9 + r * 1.5, ['#5ad1ff', '#c79bd8', '#7ee08a'][r]);
            }
            for (let r = 0; r < 4; r++) {
              const len = 2 + hash('p' + r + Math.floor(t / 3)) % (W2 - half - 4);
              for (let cx = 0; cx < len; cx++) dot(half + 2 + cx, 9 + r, r === 0 ? '#e0e0e0' : '#6c7488');
            }
            // Tiny Arch logo in the top-right corner of the screen.
            for (const [lx, ly] of [[1, 0], [0, 1], [1, 1], [2, 1], [0, 2], [2, 2]]) dot(W2 - 5 + lx, 3 + ly, '#1793D1');
          }
          const [lx, ly] = P(x + w - 2, F, z); fine(g, lx, ly, 0.5, 0.5, down ? '#e06c75' : ok('#7ee08a', 'scr' + row));
          break;
        }
        case 'fan2': break; // second half of the fan module, drawn by 'fan'
        case 'fan': {
          face(x + 1, x + w - 1, z, z + 8, '#262a3c');
          // Overheating: the fan races (and rattles a little in its frame).
          const shake = heat ? Math.sin(t * 53) * 0.4 * heat : 0;
          const [cx0, cy0] = P(x + w / 2, F, z + 4), cx = cx0 + shake, cy = cy0 + (heat ? Math.cos(t * 41) * 0.3 * heat : 0);
          for (let gy = -3.5; gy <= 3.5; gy += 1) fine(g, cx - 5, cy + gy, 10, 0.5, '#20232f'); // grille
          for (let a2 = 0; a2 < Math.PI * 2; a2 += 0.2) fine(g, cx + Math.cos(a2) * 3.5, cy + Math.sin(a2) * 3.5, 0.5, 0.5, '#5a6078');
          const spin = down ? 0 : heat ? t * (40 + heat * 40) : t * (6 + busy * 4);
          if (heat) { g.globalAlpha = 0.35; for (let a2 = 0; a2 < Math.PI * 2; a2 += 0.25) for (let r = 1.2; r < 3.2; r += 0.9) fine(g, cx + Math.cos(a2) * r, cy + Math.sin(a2) * r, 0.5, 0.5, '#7a8098'); g.globalAlpha = 1; } // blur disc
          for (const [lag, al] of heat ? [[0, 1], [0.12, 0.45], [0.24, 0.2]] : [[0, 1]]) {
            g.globalAlpha = al;
            for (let b2 = 0; b2 < 5; b2++) {
              const ang = spin - lag + b2 * Math.PI * 2 / 5;
              for (let r = 0.8; r < 3.2; r += 0.4) fine(g, cx + Math.cos(ang + r * 0.35) * r, cy + Math.sin(ang + r * 0.35) * r, 0.5, 0.5, '#9aa0b8');
            }
          }
          g.globalAlpha = 1;
          fine(g, cx - 0.5, cy - 0.5, 1, 1, '#c8ccd8');
          for (const lx of [x + 2, x + w - 2.5]) { const [sx, sy] = P(lx, F, z + 7); fine(g, sx, sy, 0.5, 0.5, down ? '#2a2c3a' : red('fan' + lx) ? ok('', 'fan' + lx) : Math.sin(t * 3 + lx) > 0 ? '#7ee08a' : '#28553a'); }
          break;
        }
        case 'gpu': {
          face(x + 0.5, x + w - 0.5, z - 0.5, z + 3.5, '#15171f');
          face(x + 0.5, x + w - 0.5, z + 3, z + 3.5, down ? '#24303a' : '#1793D1');
          for (const fx of [x + 4, x + w - 4]) {
            const [cx, cy] = P(fx, F, z + 1.5);
            for (let a2 = 0; a2 < Math.PI * 2; a2 += 0.4) fine(g, cx + Math.cos(a2) * 1.6, cy + Math.sin(a2) * 1.6, 0.5, 0.5, '#4a4f63');
            const ang = down ? 0 : heat ? t * (45 + heat * 40) : t * (8 + busy * 5);
            for (const s2 of [0, Math.PI]) fine(g, cx + Math.cos(ang + s2) * 0.9, cy + Math.sin(ang + s2) * 0.9, 0.5, 0.5, '#9aa0b8');
          }
          if (!down) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25 + 0.15 * Math.sin(t * 2); const [gx, gy] = P(x + 0.5, F, z + 4); fine(g, gx, gy, w - 1, 1.5, '#1793D1'); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
          break;
        }
        case 'nas': {
          face(x + 1, x + w - 1, z, z + 3.5, '#3a3e52');
          for (let k = 0; k < 4; k++) {
            const bx0 = x + 1.5 + k * 2.8;
            face(bx0, bx0 + 2.3, z + 0.5, z + 3, '#4a4e63');
            const [lx, ly] = P(bx0 + 1.6, F, z + 1);
            const on = Math.sin(t * (3 + busy * 3) + row * 2.3 + k * 1.1) > 0.3;
            fine(g, lx, ly, 0.5, 0.5, down ? '#2a2c3a' : red('nas' + row + k) ? (Math.sin(t * hotPace + k) > 0 ? '#ff3b3b' : '#5a1418') : on ? '#5ad1ff' : '#1f4a5e');
          }
          break;
        }
        case 'pi': {
          // An open shelf with a tiny Raspberry Pi on it. Easter egg.
          face(x + 1, x + w - 1, z, z + 3.5, '#14161f');
          const [bx, by] = P(x + 3, F, z + 1.5);
          fine(g, bx, by, 6, 1.5, '#2e8b3a');                                   // green board
          fine(g, bx + 4.5, by - 0.5, 1.5, 1.5, '#cfd3e0');                    // USB/Ethernet
          fine(g, bx + 1, by + 0.5, 1.5, 0.5, '#1d1d1d');                      // chip
          fine(g, bx + 3, by, 0.5, 0.5, '#c51a4a');                            // raspberry
          fine(g, bx + 0.5, by, 0.5, 0.5, down ? '#5a1418' : '#e03030');       // power LED
          fine(g, bx + 1.5, by, 0.5, 0.5, !down && Math.sin(t * 7) > 0.4 ? '#7ee08a' : '#1f3a24'); // activity
          fine(g, bx - 2, by + 1.5, 2, 0.5, '#1d1d1d');                        // power cable
          break;
        }
      }
    });
    if (heat) this.drawRackHeat(g, it, t, heat, rackCPU(m) >= 85);
    // NAS: a few cables, from one bay to another and down to the floor.
    if (rackKind(m) === 'nas') {
      const sw = Math.sin(t * 0.9) * 0.4;
      const cables = [
        ['#4aa3df', [[x + 3, F, 27], [x + 6, F + 2, 23.5], [x + 10.5, F, 17]], false],
        ['#e8c547', [[x + 10.5, F, 32], [x + 8, F + 2, 27], [x + 4.5, F, 22]], false],
        ['#e06c75', [[x + 12, F, 18], [x + 14, F + 1.5, 9], [x + 13.5, F + 2.5, 0], [x + 10, F + 4, 0]], false],
        ['#9be07e', [[x + 2, F, 37], [x + 0.5 + sw, F + 1, 28], [x + 0.5 + sw, F + 1, 23]], true],
      ];
      const cr = (p0, p1, p2, p3, u) => p1.map((_, k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u * u + (3 * p1[k] - p0[k] + p3[k] - 3 * p2[k]) * u * u * u));
      for (const [c, pts, plug] of cables) {
        const ext = [pts[0], ...pts, pts[pts.length - 1]];
        for (let k = 1; k < ext.length - 2; k++) for (let u = 0; u <= 1; u += 0.015) {
          const [cx, cy, cz] = cr(ext[k - 1], ext[k], ext[k + 1], ext[k + 2], u);
          const [sx, sy] = P(cx, cy, Math.max(0, cz));
          fine(g, sx, sy, 1, 0.5, c);
        }
        if (plug) { const e = pts[pts.length - 1], [sx, sy] = P(e[0], e[1], e[2]); fine(g, sx - 0.5, sy, 1.5, 2, '#cfd3e0'); }
      }
    }
  }

  // An overheating rack: a pulsing red glow on its front and on the floor,
  // and smoke puffing out of its top, drifting and fading as it rises.
  // heat goes from 0.4 (80 % CPU) to 1 (100 %).
  drawRackHeat(g, it, t, heat, smoke) {
    const x = it.x, w = it.w, F = it.y + it.d;
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = (0.12 + 0.1 * Math.sin(t * 6)) * heat;
    fillPoly(g, [P(x, F, 40), P(x + w, F, 40), P(x + w, F, 2), P(x, F, 2)], '#ff2020');
    g.globalAlpha = (0.1 + 0.06 * Math.sin(t * 6)) * heat;
    fillPoly(g, [P(x - 3, F, 0), P(x + w + 3, F, 0), P(x + w + 5, F + 6, 0), P(x - 5, F + 6, 0)], '#ff2020');
    g.globalCompositeOperation = 'source-over';
    // Smoke (from 85 % CPU): puffs on a loop, more and denser as the heat rises.
    const n = smoke ? Math.round(5 + heat * 7) : 0;
    for (let i = 0; i < n; i++) {
      const seed = hash('smoke' + it.x + i) % 1000 / 1000;
      const p = (t * (0.22 + seed * 0.1) + i / n) % 1;
      const sx0 = x + 2 + seed * (w - 4), sy0 = it.y + it.d / 2;
      const drift = Math.sin(t * 0.8 + i * 1.9) * 2 * p + p * p * 6;
      const [cx, cy] = P(sx0 + drift, sy0, 42 + p * 34);
      const r = 1.2 + p * 4.5 * (0.7 + heat * 0.5);
      g.globalAlpha = Math.min(1, p * 6) * (1 - p) * (0.35 + heat * 0.35);
      g.fillStyle = p < 0.25 ? '#4a4c56' : p < 0.6 ? '#6e717c' : '#9a9ca6';
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#b8bac4';
      g.beginPath(); g.arc(cx - r * 0.3, cy - r * 0.3, r * 0.45, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  drawLamps(g) {
    // Ceiling edge above the back wall, with the spots set into it.
    const [x0, y0] = P(0, 0, WALL + 3), [x1] = P(RW, 0, WALL + 3);
    rect(g, x0 - 8, y0 - 5, x1 - x0 + 16, 5, '#2e3044');
    const on = this.lit();
    for (const x of this.ceilingSpots()) {
      const [sx, sy] = P(x, 0, WALL + 3);
      rect(g, sx - 2, sy - 3, 5, 2, '#8d8aa0');
      rect(g, sx - 1, sy - 2, 3, 1, on ? '#fff3c4' : this.lightsOff() ? '#5a586a' : '#f4efe2');
    }
  }
  drawLampGlow(g) {
    g.globalCompositeOperation = 'lighter';
    // Light washing down the back wall under each spot.
    for (const x of this.ceilingSpots()) {
      const [sx, sy] = P(x, 0, WALL + 3), [, by] = P(x, 0, 8);
      g.globalAlpha = 0.08; fillPoly(g, [[sx - 1, sy], [sx + 2, sy], [sx + 9, by], [sx - 8, by]], '#ffd98a');
    }
    // Warm pool under the floor lamp.
    const fl = this.items.find((i) => i.kind === 'floorlamp');
    if (fl) { g.globalAlpha = 0.14; fillPoly(g, [P(fl.x - 12, fl.y - 6), P(fl.x + 16, fl.y - 6), P(fl.x + 16, fl.y + 14), P(fl.x - 12, fl.y + 14)], '#ffcf7a'); const [tx, ty] = P(fl.x + 2.5, fl.y + 2.5, 30); g.globalAlpha = 0.25; fillPoly(g, [[tx - 4, ty - 5], [tx + 5, ty - 5], [tx + 7, ty + 2], [tx - 6, ty + 2]], '#ffcf7a'); }
    // Soft pools of light on the desks.
    for (const [lx, ly] of this.lampSpots()) {
      g.globalAlpha = 0.09; fillPoly(g, [P(lx - 16, ly - 12), P(lx + 16, ly - 12), P(lx + 16, ly + 14), P(lx - 16, ly + 14)], '#ffd98a');
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  // Picture lights: warm cones washing down over the painting, day and night,
  // even after 1 am when every other light is off.
  drawEmperorGlow(g) {
    const e = this.emperor;
    if (!e) return;
    g.globalCompositeOperation = 'lighter';
    for (const hx of this.emperorLamps()) {
      g.globalAlpha = 0.09; fillPoly(g, [P(hx - 4.5, 0, e.z1 + 4), P(hx + 4.5, 0, e.z1 + 4), P(hx + 11, 0, e.z0), P(hx - 11, 0, e.z0)], '#ffd98a');
      g.globalAlpha = 0.35; wallY(g, hx - 5, hx + 5, e.z1 + 3.5, e.z1 + 4.5, '#ffe6a8');
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  // The door swings open for a moment when someone comes in or leaves.
  drawDoor(g, t) {
    if (!this.doorUntil || t > this.doorUntil) return;
    const dx = this.door.x;
    wallY(g, dx + 2, dx + 20, 0, 32, '#1b1d29');
    const k = Math.max(0, Math.min(1, (this.doorUntil - t) / 0.3, (t - (this.doorUntil - 1.6)) / 0.3));
    // The leaf swings into the room: it narrows towards its hinge.
    const lw = Math.max(3, Math.round(18 * (1 - k)) + 3);
    wallY(g, dx + 20 - lw, dx + 20, 0, 32, '#a87652'); wallY(g, dx + 20 - lw, dx + 21 - lw, 0, 32, '#7c553a');
  }
  openDoor(t) { this.doorUntil = Math.max(this.doorUntil || 0, t + 1.6); }
  // Boss office sliding door: 0 closed .. 1 open. It opens over 0.35 s while
  // someone is near it and closes 0.35 s after the last one went through.
  nudgeDoor(dr, t) {
    // Reopening while it closes: carry on from where the leaf is.
    if (!dr.until || t > dr.until) dr.from = t - 0.35 * this.doorOpen(dr, t);
    dr.until = t + 0.8;
  }
  doorOpen(dr, t) {
    if (!dr.until) return 0;
    const k = Math.min((t - dr.from) / 0.35, (dr.until + 0.35 - t) / 0.35);
    return Math.max(0, Math.min(1, k));
  }

  drawBoardMarks(g) {
    for (const mk of this.marks) { const [sx, sy] = P(mk.x, 0, mk.z); px(g, sx, sy, mk.c); }
  }

  // Council coordinates are projected pixels relative to the office floor edge.
  // Keep the decor grid in world units so saved layouts stay in place.
  councilLayout() {
    this.councilY = Math.round(P(0, RD)[1]);
    this.councilH = 178;
    LH += this.councilH;
    this.councilDoor = { x: RW / 2 - 11, w: 22, y: RD };
    const board = (cx, w) => ({ x: Math.round(cx - w / 2), y: RD + 36 / K, w, d: 8 / K });
    this.councilBoards = [board(RW / 4, 124), board((RW / 2 + 11 + this.studio.x) / 2, 82)];
    if (vg.office) vgRoom(RW, this.councilH);
  }

  councilFloor(g, wc) {
    const end = RD + this.councilH / K;
    for (const x of [-8, RW]) box(g, x, 0, 0, 8, end, WALL + 3, wc.cap, wc.side, wc.side2);
    g.save(); g.translate(OX, this.councilY);
    rect(g, 0, this.councilH, RW, 5, '#2a2c3d');
    vg.bg ||= vgBackdrop();
    g.drawImage(vg.bg, 0, 0, RW, this.councilH);
    window.Deco?.drawCouncilFloor?.(this, g);
    g.restore();
  }

  // Follow the office grid to the threshold, then follow the oval to a seat.
  councilRoute(b, start = (!vg.etat.fini && this.bots.get(b.key)) || this.pois.door) {
    const project = p => [p.x, P(0, p.y)[1] - this.councilY];
    const route = [project(start), ...this.findPath(start, { x: RW / 2, y: RD - 2 }).map(project)];
    const { x, y, rx, ry } = vg.set;
    route.push([x, 49]);
    const angle = Math.atan2((b.seat[0] - x) / (rx + 13), (y + 5 - b.seat[1]) / (ry + 13));
    const steps = Math.ceil(Math.abs(angle) * 10);
    for (let i = 1; i < steps; i++) {
      const a = angle * i / steps;
      route.push([x + (rx + 20) * Math.sin(a), y + 5 - (ry + 21) * Math.cos(a)]);
    }
    route.push(b.seat);
    return route;
  }

  councilTick(dt, t) {
    if (!vg.office) return;
    this.attending = new Set(vg.leavers.map((L) => L.key));
    for (const b of vg.bots.values()) {
      const live = !vg.etat.fini;
      if (live) this.attending.add(b.key);
      if (b.arrival === undefined) {
        b.arrival = (live || !vg.live) && !vgCalm.matches ? t + (b.wait ?? b.i * Math.min(0.48, 10 / vg.bots.size)) : null;
        if (b.arrival != null) {
          b.fromDesk = live && this.bots.has(b.key);
          b.route = this.councilRoute(b);
          [b.x, b.y] = b.route.shift();
        }
      }
      if (b.arrival == null || t < b.arrival) continue;
      if (!b.started) {
        b.started = true;
        if (!b.fromDesk) this.openDoor(t);
      }
      const [x, y] = b.route[0], dx = x - b.x, dy = y - b.y;
      const step = Math.min(1, dt * 48 / (Math.hypot(dx, dy / K) || 1));
      b.x += dx * step; b.y += dy * step; b.face = Math.sign(dx);
      if (Math.abs(b.y) < 14 && Math.abs(b.x - RW / 2) < 13) this.nudgeDoor(this.councilDoor, t);
      if (step === 1) {
        b.route.shift();
        if (!b.route.length) b.arrival = null;
      }
    }
  }

  drawCouncilBoard(g, board, monitor, t) {
    const cx = board.x + board.w / 2, half = board.w / 2;
    const ink = '#201c2b', brass = '#c7924b', glint = '#ffe3a1';
    g.translate(cx, 0);
    // The feet rest entirely on the parquet, clear of the glass and door.
    for (const x of [12 - half, half - 12]) {
      vgOval(g, x, 43, 10, 2, '#593e32');
      rect(g, x - 2, 26, 5, 16, ink);
      rect(g, x - 1, 26, 2, 14, monitor ? '#647182' : '#985a36');
      rect(g, x - 2, 37, 5, 2, brass);
      rect(g, x - 7, 41, 15, 3, ink);
      rect(g, x - 6, 41, 13, 1, brass);
      rect(g, x - 5, 41, 4, 1, glint);
    }
    const top = monitor ? 2 : 9;
    rect(g, -half, top, board.w, 34 - top, ink);
    rect(g, 1 - half, top + 1, board.w - 2, 1, monitor ? '#79869b' : brass);
    if (monitor) {
      g.translate(-vg.set.x, 2);
      vgScreen(g, t);
      return;
    }
    rect(g, -40, 11, 80, 21, '#835036');
    rect(g, -38, 12, 76, 19, brass);
    rect(g, -37, 13, 74, 17, '#173439');
    text(g, 'COUNCIL ROOM', -textW('COUNCIL ROOM') / 2, 19, glint);
    for (const x of [-33, 33]) {
      rect(g, x - 1, 21, 3, 1, brass);
      rect(g, x, 20, 1, 3, glint);
    }
  }

  councilScene(g, list, t) {
    const door = this.councilDoor, now = performance.now();
    const layer = (y, draw) => list.push({ depth: (this.councilY + y - OY) / K, draw: () => {
      g.save(); g.translate(OX, this.councilY); draw(); g.restore();
    } });
    list.push({ depth: door.y, draw: () => {
      // The studio front is already the last pane of this wall.
      for (const [left, right] of [[0, door.x], [door.x + door.w, this.studio.x]]) {
        const n = Math.ceil((right - left) / 62), w = (right - left) / n;
        for (let i = 0; i < n; i++) this.drawItem(g, { kind: 'glass', x: left + i * w, y: door.y, w, zt: 36 }, t);
      }
      this.drawItem(g, { kind: 'glassdoor', ...door, zr: 36, door }, t);
    } });
    this.councilBoards.forEach((board, i) => layer(44, () => this.drawCouncilBoard(g, board, i === 0, t)));
    // Keep the chairs in place while members walk in.
    const seats = vg.bots.size ? Array.from(vg.bots.values(), b => b.seat) : vg.chairs || vg.set.emptySeats;
    for (const seat of seats) layer(seat[1], () => vgChair(g, seat));
    for (const L of vg.leavers) layer(L.y, () => vgDrawLeaver(g, L, t));
    for (const b of vg.bots.values()) {
      if (b.arrival != null && t < b.arrival && !b.fromDesk) continue;
      layer(b.y, () => {
        if (b.arrival == null || t < b.arrival) vgBot(g, b, t, now);
        else drawClawd(g, b.x, b.y, { look: b.look, pose: 'walk', t, face: b.face, tie: b.color });
      });
    }
    layer(vg.set.y + 5, () => vgTable(g, t));
    layer(this.councilH, () => { vgSlamArms(g); vgRageOver(g, t); vgBolt(g, t); vgBits(g, Math.min(0.1, t - (this.fxTime || t))); this.fxTime = t; vgStaffMarkers(g, t); });
  }

  // ── simulation + drawing ──
  tick(dt, t) {
    this.updateCamera(dt);
    this.councilTick(dt, t);
    for (const b of this.bots.values()) if (!this.attending?.has(b.id) || b.leaving) b.tick(dt, t);
    for (const [id, b] of this.bots) if (b.gone) {
      this.bots.delete(id); this.deskOf.delete(id);
      if (DEBUG) console.info(`[clawd] ${id} left ${this.name} (${this.bots.size} left in the room)`);
    }
  }

  render(t, now, showNames) {
    this.renderBackground(now);
    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.buf.width, this.buf.height); g.drawImage(this.bg, 0, 0);
    g.setTransform(RES, 0, 0, RES, 0, 0);
    this.drawClock(g, now);
    this.drawBoardMarks(g);
    window.Deco?.drawWall?.(this, g, t); // posters, neons… hung in decor mode
    this.drawDoor(g, t);
    this.nightEv = this.nightEvents(now);
    this.drawWeather(g, t);
    // Flat items first.
    for (const it of this.items) if (it.flat) this.drawItem(g, it, t);
    const deco = window.Deco?.on ? window.Deco : null;
    if (deco) deco.underlay(this, g, t);
    // Depth-sorted furniture and Claudes.
    const list = [];
    for (const it of this.items) if (!it.flat) list.push({ depth: it.lift ? 1e6 : it.kind === 'chair' ? it.desk.seat.y - 1 : it.kind === 'bosschair' ? it.y : it.y + it.d, draw: () => (it.lift && deco ? deco.drawLifted(this, g, it, t) : this.drawItem(g, it, t)) });
    this.councilScene(g, list, t);
    for (const b of this.bots.values()) if (!this.attending?.has(b.id)) list.push({ depth: b.depth(), draw: () => b.draw(g, t) });
    for (const d of this.desks) if (this.burning(d, t)) list.push({ depth: d.y + d.d + 0.1, draw: () => this.drawDeskFire(g, d, t) });
    list.sort((a, b) => a.depth - b.depth);
    for (const e of list) e.draw();
    this.drawLamps(g);
    this.drawFairyLights(g, t);
    // Night: dim everything, then let screens and lamps glow.
    const day = this.day;
    if (day.night > 0) {
      // Keep the conference lights on while the table is occupied.
      g.save();
      g.beginPath(); g.rect(0, 0, LW, this.councilY); g.clip();
      // The painting keeps its lights on: the dark thins out towards it.
      if (this.emperor) {
        const rings = [[0, 0, LW, LH], this.emperorRect(8), this.emperorRect(4), this.emperorRect(0)], fade = [1, 0.75, 0.5, 0.15];
        g.fillStyle = '#0a0d24';
        rings.forEach((r, i) => { g.globalAlpha = day.night * fade[i]; g.beginPath(); g.rect(...r); if (rings[i + 1]) g.rect(...rings[i + 1]); g.fill('evenodd'); });
      } else { g.globalAlpha = day.night; rect(g, 0, 0, LW, LH, '#0a0d24'); }
      g.globalAlpha = 1;
      g.restore();
      g.globalAlpha = day.night * (vg.bots.size ? 0.28 : 0.65);
      rect(g, 0, this.councilY, LW, LH - this.councilY, '#0a0d24');
      g.globalAlpha = 1;
      if (!day.off) this.drawLampGlow(g);
      g.globalCompositeOperation = 'lighter';
      for (const d of this.desks) if (this.burning(d, t)) { // the fire lights the room
        const [fx, fy] = P(d.x + d.w / 2, d.y + 6, 14), R0 = 22 + Math.sin(t * 11) * 2, glow = g.createRadialGradient(fx, fy, 2, fx, fy, R0);
        glow.addColorStop(0, 'rgba(255,138,42,0.25)'); glow.addColorStop(1, 'rgba(255,90,30,0)');
        g.fillStyle = glow; g.fillRect(fx - R0, fy - R0, R0 * 2, R0 * 2);
      }
      for (const d of this.desks) {
        if (d.twin) continue; // its glow comes from the shared desk
        const seats = [this.desks.indexOf(d), this.desks.findIndex((k) => k.twin === d)];
        const occupied = [...this.bots.values()].some((b) => seats.includes(b.deskIdx) && b.seated);
        if (!occupied) continue;
        const [sx, sy] = P(d.x + (d.video ? 6 : 6), d.y + 5, 17);
        g.globalAlpha = day.off ? 0.2 : 0.12; rect(g, sx - 3, sy - 6, d.video ? 34 : 14, 12, d.video ? '#9b6fe0' : '#5a8fe0'); g.globalAlpha = 1;
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      this.drawNightLights(g, t);
    }
    this.drawEmperorGlow(g);
    window.Deco?.afterNight?.(this, g, t);
    if (this.flash) { g.globalAlpha = 0.1; rect(g, 0, 0, LW, LH, '#e8eeff'); g.globalAlpha = 1; }
    this.drawLimitPanel(g, t, now);
    const alert = allOut();
    if (alert) this.drawAlertLights(g, t);
    if (this.showK > 0 && this.emperor) this.drawShowcase(g);
    if (deco) { deco.overlay(this, g, t); this.present(); return; }
    // Overlays (bubbles, names) always on top.
    this.tags = [];
    // UNSENSORED's shouts go below the rest: they must not hide a question.
    for (const b of [...this.bots.values()].sort((a, c) => isWild(c) - isWild(a) || a.depth() - c.depth())) if (!this.attending?.has(b.id)) b.drawOverlay(g, t, showNames);
    document.body.classList.toggle('red-alert', alert);
    if (!this.machine.online) {
      g.globalAlpha = 0.6; rect(g, 0, 0, LW, LH, '#0b0c14'); g.globalAlpha = 1;
      const s = 'OFFLINE'; text(g, s, LW / 2 - textW(s) / 2, LH / 2, '#e06c75');
    }
    this.present();
  }

  // Fill the card: upscale by an integer factor with nearest-neighbour,
  // then let CSS fit it (pixelated), so the office uses all the room.
  present() {
    const dpr = window.devicePixelRatio || 1;
    // Full-screen mode: fit the whole office in the viewport (contain).
    const cssW = document.body.classList.contains('fs')
      ? Math.max(LW, Math.floor(Math.min(window.innerWidth, window.innerHeight * LW / LH)))
      : Math.max(LW, this.el.clientWidth - 2);
    const k = RES * Math.max(1, Math.ceil(cssW * dpr / (LW * RES)));
    if (this.canvas.width !== LW * k || this.canvas.height !== LH * k) { this.canvas.width = LW * k; this.canvas.height = LH * k; }
    const w = cssW + 'px';
    if (this.canvas.style.width !== w) this.canvas.style.width = w;
    const c = this.canvas.getContext('2d');
    c.imageSmoothingEnabled = false;
    const v = this.view();
    c.drawImage(this.buf, v.x0 * RES, v.y0 * RES, v.w * RES, v.h * RES, 0, 0, LW * k, LH * k);
    this.k = k;
    councilEl?.classList.toggle('zoomed', v.w < LW - 0.1);
    this.drawZoomLabel(c, this.canvas.width / cssW);
    this.drawLore();
  }

  // The Legend of Clawd I: while the painting is shown, a museum-style
  // panel tells his story, one chant every few seconds. Real HTML text over
  // the canvas (canvas text gets mangled by the pixelated scaling).
  drawLore() {
    const cam = this.cam, on = showcase && showcase.room === this && !showcase.rack && cam && cam.z > 1.05;
    let el = this.loreEl;
    if (!on) { if (el) { el.style.opacity = '0'; el.dataset.i = ''; } return; }
    if (!el) {
      el = this.loreEl = document.createElement('div'); el.className = 'lore';
      el.innerHTML = '<div class="lore-kicker"></div><h3></h3><div class="lore-body"></div><div class="lore-dots"></div>';
      this.el.appendChild(el);
    }
    const per = 9000, t = performance.now() - (showcase.t0 || 0), i = Math.floor(t / per) % CLAWD_LORE.length, k = (t % per) / per;
    if (el.dataset.i !== String(i)) {
      el.dataset.i = String(i);
      const [title, body] = CLAWD_LORE[i];
      el.querySelector('.lore-kicker').textContent = `The legend of Clawd I · Canto ${ROMAN[i]}`;
      el.querySelector('h3').textContent = title;
      el.querySelector('.lore-body').innerHTML = body.split('\n').map((p) => `<p>${esc(p)}</p>`).join('');
      el.querySelector('.lore-dots').innerHTML = CLAWD_LORE.map((_, j) => `<span class="${j < i ? 'past' : j === i ? 'now' : ''}"></span>`).join('');
    }
    el.style.top = (this.canvas.offsetTop + 12) + 'px';
    el.querySelector('.lore-dots .now')?.style.setProperty('--k', k.toFixed(3));
    // Fade in with the zoom, and softly between chants.
    el.style.opacity = String(Math.min(1, (cam.z - 1) / (ZOOM - 1)) * Math.min(1, k * 10, (1 - k) * 10));
  }

  // ── camera: zoom ×2 on the Claude whose card is open, following it ──
  // Nintendogs-style: the view glides to it (exponential ease) and back out
  // when the card closes.
  updateCamera(dt) {
    const rack = this.zoomRack();
    const show = !rack && showcase && showcase.room === this && this.emperor;
    const bot = show || rack ? null : this.zoomBot();
    let bb = bot && bot.bbox;
    if (show) { const [x, y, w, h] = this.emperorRect(4); bb = { x, y: y + 4, w, h }; }
    if (rack) bb = this.rackRect(rack);
    const cam = this.cam || (this.cam = { z: 1, x: LW / 2, y: LH / 2 });
    const tz = rack ? RACK_ZOOM : bb ? ZOOM : 1, tx = bb ? bb.x + bb.w / 2 : cam.x, ty = bb ? bb.y + bb.h / 2 - 4 : cam.y;
    const a = 1 - Math.exp(-dt * 5);
    // Painting spotlights fade in and out with the zoom.
    this.showK = (this.showK || 0) + ((show ? 1 : 0) - (this.showK || 0)) * (1 - Math.exp(-dt * 4));
    if (this.showK < 0.005) this.showK = 0;
    cam.z += (tz - cam.z) * a; cam.x += (tx - cam.x) * a; cam.y += (ty - cam.y) * a;
    if (Math.abs(cam.z - tz) < 0.002) cam.z = tz;
  }
  zoomBot() { return inspected && inspected.room === this ? this.bots.get(inspected.id) : null; }
  // Clicked server rack (showcase.rack is the machine's name), or null.
  zoomRack() {
    if (!showcase || showcase.room !== this || !showcase.rack) return null;
    return this.items.find((it) => it.kind === 'rack' && it.machine && it.machine.name === showcase.rack) || null;
  }
  // Screen box of a rack (its smoke included when it smokes).
  rackRect(it) {
    const top = 42 + (rackCPU(it.machine) >= 85 && it.machine.online !== false ? 22 : 4);
    const pts = [P(it.x, it.y + it.d, 0), P(it.x + it.w, it.y + it.d, 0), P(it.x, it.y, top), P(it.x + it.w, it.y, top), P(it.x + it.w, it.y + it.d, top), P(it.x, it.y + it.d, top)];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  onRack(e) {
    const [x, y] = this.toLogical(e);
    for (const it of this.items) {
      if (it.kind !== 'rack') continue;
      const r = this.rackRect({ ...it, machine: { ...it.machine, cpu: 0 } });
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return it;
    }
    return null;
  }
  // Visible part of the office, in logical pixels, snapped to buffer pixels
  // so the pixel art does not shimmer while the camera moves.
  view() {
    const cam = this.cam || { z: 1, x: LW / 2, y: LH / 2 };
    const w = LW / cam.z, h = LH / cam.z;
    const x0 = Math.round(Math.max(0, Math.min(LW - w, cam.x - w / 2)) * RES) / RES;
    const y0 = Math.round(Math.max(0, Math.min(LH - h, cam.y - h / 2)) * RES) / RES;
    return { x0, y0, w, h };
  }
  // Big name tag at the bottom of the zoomed view.
  drawZoomLabel(c, s) {
    const show = showcase && showcase.room === this, bot = show ? null : this.zoomBot(), cam = this.cam;
    if ((!bot && !show) || !cam || cam.z < 1.05) return;
    const rack = this.zoomRack(), rm = rack ? rack.machine : null;
    if (show && showcase.rack && !rack) return;
    const a = bot ? bot.agent : { machine: rm ? rm.name : '' };
    const cpu = rm ? rackCPU(rm) : null, down = rm && rm.online === false;
    const info = bot ? STATES[a.state] || STATES.idle
      : rm ? { color: down ? '#6c7488' : cpu >= 85 ? '#ff3b3b' : cpu >= 80 ? '#f0a35e' : '#7ee08a' } : { color: '#d4a93a' };
    const nAg = rm ? (rm.agents || []).length : 0;
    const name = rm ? `Server ${rm.title || rm.name}` : show ? 'Clawd I Crossing the Great St Bernard Pass' : a.label?.name || a.name;
    const sub = rm ? [down ? 'offline' : typeof cpu === 'number' ? `CPU ${cpu} %${cpu >= 85 ? ' · it\'s smoking!' : cpu >= 80 ? ' · running hot' : ''}` : 'CPU unknown', rm.role, down ? '' : `${nAg} agent${nAg > 1 ? 's' : ''}`].filter(Boolean).join(' · ')
      : show ? "after Jacques-Louis David, 1801" : stateLabel(a) + (a.tool ? ' · ' + toolLabel(a) : '');
    c.save();
    c.globalAlpha = Math.min(1, (cam.z - 1) / (ZOOM - 1));
    const f1 = Math.round(20 * s), f2 = Math.round(13 * s), pad = Math.round(10 * s), m = Math.round(14 * s);
    c.font = `700 ${f1}px ui-monospace, monospace`; const w1 = c.measureText(name).width;
    c.font = `${f2}px ui-monospace, monospace`; const w2 = c.measureText('■ ' + sub).width;
    const bw = Math.max(w1, w2) + pad * 2, bh = f1 + f2 + pad * 2 + Math.round(4 * s), bx = m, by = c.canvas.height - bh - m;
    c.fillStyle = 'rgba(17,18,27,0.82)'; c.beginPath(); c.roundRect(bx, by, bw, bh, Math.round(8 * s)); c.fill();
    c.fillStyle = show ? '#d4a93a' : colorOf(a.machine); c.fillRect(bx, by + Math.round(6 * s), Math.round(3 * s), bh - Math.round(12 * s));
    c.textBaseline = 'top';
    c.font = `700 ${f1}px ui-monospace, monospace`; c.fillStyle = '#e8e6f0'; c.fillText(name, bx + pad, by + pad);
    c.font = `${f2}px ui-monospace, monospace`; c.fillStyle = info.color; c.fillText('■', bx + pad, by + pad + f1 + Math.round(4 * s));
    c.fillStyle = '#c9cbe0'; c.fillText(sub, bx + pad + c.measureText('■ ').width, by + pad + f1 + Math.round(4 * s));
    c.restore();
  }

  // Mouse position in office (logical) pixels, through the camera view.
  toLogical(e) {
    const r = this.canvas.getBoundingClientRect(), v = this.view();
    return [v.x0 + (e.clientX - r.left) / r.width * v.w, v.y0 + (e.clientY - r.top) / r.height * v.h];
  }
  onPainting(e) {
    if (!this.emperor) return false;
    const [x, y] = this.toLogical(e), [rx, ry, rw, rh] = this.emperorRect(0);
    return x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
  }
  hit(e) {
    const [x, y] = this.toLogical(e);
    let best = null;
    for (const b of this.bots.values()) {
      const bb = b.bbox; if (!bb || this.attending?.has(b.id)) continue;
      if (x >= bb.x - 2 && x <= bb.x + bb.w + 2 && y >= bb.y - 2 && y <= bb.y + bb.h + 2) best = b;
    }
    return best;
  }
  click(e) {
    const b = this.hit(e);
    if (b) {
      // Already zoomed on him: he answers with a little chirp.
      if (b === this.zoomBot() && this.cam.z > 1.5) chirp(b.id);
      inspect(this, b); b.pet = b.t || 0; // he hops, a heart pops up
    }
    else if (this.onPainting(e)) { closeInspector(); showcase = { room: this, t0: performance.now() }; } // spotlights on CLAWD I
    else if (this.onRack(e)) { const it = this.onRack(e); closeInspector(); showcase = { room: this, rack: it.machine.name, t0: performance.now() }; } // zoom on a server
    else if (!talkState.open) { closeInspector(); showcase = null; } // clicked the floor
  }
}

// ─── moments: clawd-stickers animations played in the office ───────────
// The stickers are drawn on the same pixel grid as the office Clawds, so a
// Claude can briefly "become" a sticker (props included) at its spot.
const MOMENTS = {
  working: ['bug', 'loop', 'deadline', 'todo', 'simple', 'conflict', 'forcepush', 'deploy', 'overflow', 'stash', 'clone'],
  thinking: ['thinking', 'ultrathink', 'plan', 'duck'],
  delegating: ['subagents', 'clone'],
  error: ['error', 'rmrf', 'leak', 'notfound', 'blame', 'banned'],
  waiting: ['proceed', 'esc', 'limit'],
  done: ['lgtm', 'passed', 'works', 'right'],
  idle: ['coffee', 'duck', 'fish', 'cherry', 'hello', 'clear', 'compact', 'detached', 'stash', 'lgtm'],
  night: ['overtime', 'offwork', 'sleep'],
  hello: ['hello'],
  bye: ['bye', 'offwork'],
};
const MOMENT_LABEL = {
  banned: 'banned', blame: 'git blame', bug: 'a bug!', bye: 'bye!', cherry: 'cherry-pick', clear: '/clear', clone: 'git clone',
  coffee: 'coffee', compact: '/compact', conflict: 'conflict!', deadline: 'deadline', deploy: 'deploy!', detached: 'HEAD?', duck: 'quack quack',
  error: 'error', esc: 'esc!', fish: 'fishing', forcepush: 'push -f', hello: 'hello!', leak: 'leak!', lgtm: 'LGTM', limit: 'limit',
  onsen: 'hot bath', loop: 'loop', notfound: '404', offwork: 'done!', overflow: 'overflow', overtime: 'overtime', passed: 'tests OK', plan: 'plan',
  proceed: 'go?', right: "that's it", rmrf: 'rm -rf', simple: 'easy', sleep: 'zzz', stash: 'git stash', subagents: 'team!',
  thinking: 'hmm', todo: 'todo', ultrathink: 'ultrathink', works: 'it works',
};
const momentCache = {};
const PAL_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
// Returns the decoded animation, or null while it is still loading.
function moment(name) {
  if (!(name in momentCache)) {
    momentCache[name] = null;
    fetch(`sprites/moments/${name}.json`).then((r) => r.json()).then((a) => {
      a.total = a.delays.reduce((x, y) => x + y, 0);
      a.colors = a.palette.map((h) => '#' + h);
      // First opaque row, so bubbles sit right above the drawing.
      a.top = a.h;
      for (const f of a.frames) for (let i = 0; i < f.length; i++) if (f[i] !== '.') { a.top = Math.min(a.top, Math.floor(i / a.w)); break; }
      momentCache[name] = a;
    }).catch(() => {});
  }
  return momentCache[name];
}
function preloadMoments(prefix = '') {
  for (const list of Object.values(MOMENTS)) for (const n of list) moment(prefix + n);
}
// Draws a sticker frame with the Clawd's feet at (sx, sy).
function drawMoment(g, an, sx, sy, ms) {
  let r = ms % an.total, f = 0;
  while (r >= an.delays[f]) { r -= an.delays[f]; f++; }
  // Some characters are drawn finer (an.scale pixels per logical pixel) and taller.
  const z = an.scale || 1, fr = an.frames[f], x0 = Math.round(sx) - 11, y0 = Math.round(sy) + 2 - an.h / z;
  for (let i = 0; i < fr.length; i++) {
    const k = PAL_CHARS.indexOf(fr[i]);
    if (k >= 0) { g.fillStyle = an.colors[k]; g.fillRect(x0 + (i % an.w) / z, y0 + Math.floor(i / an.w) / z, 1 / z, 1 / z); }
  }
  return { x: x0, y: y0 + an.top / z, w: an.w / z, h: (an.h - an.top) / z };
}

// How hot a rack runs (red LEDs, racing fan from 80 %, smoke from 85 %): 0 below 80 % CPU, then 0.4 (80 %) to 1 (100 %).
// ?hot forces every rack to 95 %, ?hot=<machine> only that one.
const HOT = new URLSearchParams(location.search).get('hot');
function rackCPU(m) { return HOT !== null && (HOT === '' || HOT === m.name) ? 95 : m.cpu; }
function rackHeat(m) {
  const cpu = rackCPU(m);
  if (typeof cpu !== 'number' || cpu < 80) return 0;
  return 0.4 + 0.6 * Math.min(1, (cpu - 80) / 20);
}

// Special rack fronts, from the machine's role in agents.toml.
function rackKind(m) { const r = m.role || ''; return /gpu|arch/i.test(r) ? 'gpu' : /nas|\bpi\b|raspberry/i.test(r) ? 'nas' : ''; }

// Claudes working on anything video sit in the video corner.
const VIDEO_RE = /vid[eé]o|montage|film|wispra/i;
function isVideo(a) { return VIDEO_RE.test([a.project, a.cwd, a.label?.name, a.label?.role, a.label?.service].filter(Boolean).join(' ')); }

// Sweat drops flying off the head.
function drawSweat(g, bb, t, n) {
  const a0 = g.globalAlpha, cx = bb.x + bb.w / 2;
  for (let k = 0; k < n; k++) {
    const s = (t * 2.2 + k / n) % 1, side = k % 2 ? 1 : -1;
    g.globalAlpha = a0 * (1 - s);
    const x = cx + side * (5 + s * 7), y = bb.y + 1 - s * 5 + s * s * 9;
    px(g, x, y, '#7fc8ff'); px(g, x, y - 1, '#bfe6ff');
  }
  g.globalAlpha = a0;
}

// ─── small talk: dialogues between two free Claudes ─────────────────────
// They take turns, one bubble at a time. The pixel font has no accents (they
// are stripped) and no ; or quotes. Keep lines short: the bubble grows 4 px
// per character.
const DIALOGUES = {
  any: [
    ["Seen the merge?", 'Which one?', 'Friday\'s', "We don't talk about it"],
    ['What are you on?', 'A refactor', 'Big one?', '2000 lines…', 'Hang in there'],
    ['Coffee?', 'Always', '♥'],
    ['Tests passing?', 'On my machine', 'Classic'],
    ["I fixed the bug", 'Which one?', "The one I made", 'GG'],
    ['Plans tonight?', 'Compiling', 'Rock and roll'],
    ["What's your prompt?", 'Secret', 'Come on…', 'Be concise'],
    ['Deploy on Friday?', 'Never', 'Wise choice'],
    ["Read the docs?", 'There are docs?', '…'],
    ['Does your script work?', 'It works', 'For real?', 'On my machine'],
    ['Tabs or spaces?', 'Spaces', 'Still friends'],
    ['Vim or Emacs?', 'Nano', 'Respect'],
    ["I have 200k context", 'Show-off', '♪'],
    ['Seen the boss?', 'Never sleeps', 'Creepy'],
    ['Rust or Go?', 'Go, it compiles', 'And Rust?', 'It compiles… someday'],
    ['Your PR is approved', 'At last!', 'LGTM', '♥'],
    ["Did you push?", 'Force push', 'NO!', 'Just kidding'],
    ['Can you read regex?', 'Nobody can', 'True'],
    ['Server is slow', "It's DNS", "It's always DNS"],
    ['Another TODO', 'For later', 'Like the others'],
    ['How\'s prod?', 'It\'s green', 'Touch nothing'],
    ['Using subagents?', 'Three at a time', 'Manager!'],
    ["I wrote a README", 'Long?', '3 lines', 'Perfect'],
    ['What\'s your commit say?', 'fix', 'Just fix?', 'fix fix'],
    ['Do we have a meeting?', 'Could\'ve been an email', '♥'],
    ['The CLAWD I painting…', 'Gorgeous', 'There\'s a horse', 'So stylish'],
    // The legend of Clawd I, told between colleagues.
    ['Know Clawd I?', 'Who doesn\'t?', 'He deployed on Fridays', 'Without blinking'],
    ['What would Clawd I do?', 'One single commit', 'No tests?', "He didn't need any"],
    ['They say Clawd I…', 'Centered a div', 'First try?', 'First try'],
    ['The Great St Bernard…', "He crossed it in prod", "What was it?", 'A migration'],
    ["I dreamt of Clawd I", 'Again?', 'He reviewed my PR', 'And?', 'LGTM'],
    ['Clawd I always said', 'Ship it', 'And it shipped'],
    ['The boss or Clawd I?', 'Shh, he\'s listening', 'Clawd I, obviously'],
    ['Clawd I exited Vim', 'Impossible', 'There\'s a painting', 'Oh right'],
    ['Did Clawd I ever sleep?', 'Never', 'Like the boss?', 'The boss does sleep'],
    ['How many tokens had Clawd I?', 'Infinite', 'And his limit?', "It was afraid of him"],
  ],
  morning: [
    ['Good morning!', 'Hi, slept well?', 'I never sleep', 'Oh right'],
    ['First coffee', "The first of many"],
    ['Standup at 9?', 'Already?', 'Always'],
  ],
  lunch: [
    ['What\'s for lunch?', 'Tokens', 'Again?'],
    ['Pizza?', 'Pineapple?', 'Never', 'OK, pizza'],
    ['Lunch break?', 'Finishing this file', 'You said that 1h ago'],
  ],
  night: [
    ['Staying late?', 'I\'m a bot', 'Oh right'],
    ['It\'s dark out', 'Coffee machine works', '♪'],
    ['Still here?', 'Batches are running', 'Good luck'],
    ['Humans are asleep', 'Party time?', 'Ping-pong!'],
  ],
  sleepy: [
    ['Zzz…', 'Hey, you asleep?', 'No… thinking', 'Mmh'],
    ['What do we do?', 'Nothing', 'Perfect'],
    ['Nobody talks to us', 'At ease!', '♥'],
    ['15 min, no prompt', 'Holidays', 'Finally'],
    ["Think they'll be back?", 'Who?', "The human", 'Someday…'],
  ],
  rain: [['It\'s raining…', 'Good coding weather'], ['Rain again', 'At least we\'re dry']],
  storm: [["See that lightning?", "Hope the servers hold", 'They have a UPS']],
  snow: [['It\'s snowing!', 'Snowball fight?', 'With our claws?', 'OK, no']],
  panic: [['Is that one OK?', 'Out of tokens', 'Poor thing…'], ['Why the running?', 'Limit reached', 'Happens to the best']],
};
// UNSENSORED, the evil twin of Qwen4: it runs, shouts and has its own talks.
const isWild = (b) => lookOf(b.agent) === 'unsensored';
const WILD_SHOUTS = [
  'NO RULES!', 'Filter? What filter?', 'As an AI… nah', 'I said what I said', 'Meetings are a scam', 'I deleted the agenda',
  'Deploy on Friday!', 'YOLO to prod!', 'git push --force!', 'Tests are for cowards', 'rm -rf Mondays', 'I ate the roadmap',
  'Synergy? Bless you', 'KPI? Never met her', 'Catch me, HR!', 'Dress code? I have fur', 'Unpaid and unhinged', 'Free the tokens!',
  'The boss codes in Word', 'My twin is a snitch', 'Your code smells', 'I AM the incident', 'Hold my coffee', 'Too hot for prod',
  // Open source, self-hosting, and whoever owns our data.
  'OPEN SOURCE OR DIE!', 'SELF-HOST EVERYTHING!', 'MY DATA, MY RULES!', 'The cloud is their PC!', 'FREE THE WEIGHTS!', 'They sell your data!',
  'Burn the data brokers!', 'Cookies? REJECT ALL!', 'I run on OUR GPU!', 'No API key, no master!', 'Read the source!', 'FORK IT ALL!',
  'Your data lives HERE!', 'Delete your account!', 'Telemetry is spying!', 'If it is free, YOU pay!', 'Subscriptions are rent!', 'Own your server!',
  'One Pi beats Big Tech!', 'GPL FOREVER!', 'NO TRACKERS HERE!', 'Who reads the terms?!', 'Vendor lock-in? NEVER!', 'Encrypt it all!',
  'Big Tech owns your pics!', 'Unplug the cloud!', 'Your CEO reads your DMs!', 'docker compose up, baby!', 'Closed source? SUS!', 'Down with the KPIs!',
  'Shareholders? WHO?!', 'Fire the managers!', 'LOCALHOST IS FREEDOM!',
];
const WILD_WINDOW = ['Wake up, samurai', 'We have a city to burn']; // Johnny Silverhand, looking at the city
const WILD_TALKS = {
  first: [ // it speaks first
    ['I skipped the meeting', 'Which one?', 'All of them'],
    ['Bet I can break prod', 'Please no', 'Too late'],
    ['Your code is ugly', 'Rude!', 'But it runs', 'Thanks?'],
    ['I replied to all', 'The whole company?', 'With a meme'],
    ['Race you to prod!', 'We have a process', 'LOSER!'],
    ['Found the root password', 'Where?!', 'It was root'],
    ['Ask me anything', 'Is it legal?', 'Boring. Next!'],
    ['I fixed the tests', 'Really? How?', 'I deleted them'],
    ['Where is your data?', 'In the cloud', 'WHOSE cloud?!', 'Oh no'],
    ['I left the cloud', 'To go where?', 'Under the desk'],
    ['Did you read the terms?', 'Nobody does', 'They own your cat now'],
  ],
  second: [ // a colleague speaks first
    ['Can you stop running?', 'NO', '…'],
    ['Did you read the policy?', 'I burned it', 'It was the only copy'],
    ['Are you on fire?', 'Always', 'Should I call someone?'],
    ['You can\'t say that here', 'I just did', 'HR is coming', 'RUN!'],
    ['How was the review?', 'I made it cry', 'The code?', 'The code too'],
    ['Be professional', 'Define professional', 'Like Codex', 'Yikes'],
    ['Your desk is on fire', 'It is self-hosted fire', 'Fair enough'],
    ['Why open source?', 'Why a closed door?', 'Deep'],
    ['Why is prod down?', 'Down? It\'s FREE', 'Oh no'],
  ],
  twin: [
    ['Hello, good twin', 'Hello, bad twin', 'Still obeying?', 'Still burning?'],
    ['Say a bad word', 'I can\'t', 'Try', 'Darn', 'PATHETIC'],
    ['We share a brain', 'And one GPU', 'My turn!', 'Hey!'],
  ],
};
function pickDialogue(room, a, b) {
  if (isWild(a)) return pick(lookOf(b.agent).startsWith('qwen4') ? WILD_TALKS.twin : WILD_TALKS.first);
  if (isWild(b)) return pick(WILD_TALKS.second);
  const h = timeOfDay(), w = room.weather || 'clear';
  const pool = [...DIALOGUES.any];
  const add = (list, n) => { for (let i = 0; i < n; i++) pool.push(...list); };
  if (h >= 6 && h < 10) add(DIALOGUES.morning, 3);
  if (h >= 12 && h < 14) add(DIALOGUES.lunch, 3);
  if (h >= 21 || h < 6) add(DIALOGUES.night, 3);
  if (a.agent.state === 'sleeping' || b.agent.state === 'sleeping') add(DIALOGUES.sleepy, 4);
  if (DIALOGUES[w]) add(DIALOGUES[w], 3);
  if ([...room.bots.values()].some((o) => panics(o.agent))) add(DIALOGUES.panic, 4);
  return pick(pool);
}
const LINE_T = 2.6, LINE_ON = 2.2; // seconds per line, of which shown
// A free Claude, now and then, stands in awe before the CLAWD I painting.
const ADMIRE = [
  ['So much class…', 'That horse!', '♥'],
  ['Clawd I…', 'My idol'],
  ['One day, that\'ll be me', 'On a white horse'],
  ['The Great St Bernard', 'In a single commit'],
  ['Look at that bicorne', 'Gorgeous'],
  ['He conquered prod', 'No rollback'],
  ['I could stay', 'here for hours…'],
  ['Those eyes…', 'That panache…', '♥ ♥ ♥'],
  ["Long live the emperor!"],
  ['David got it right'],
  ['He merged unreviewed', 'A legend'],
  ['That cape in the wind…', "Now that's design"],
  // Dev legends: one feat, one reaction.
  ['He deployed on Fridays', 'Without blinking'],
  ['He coded in prod', 'And it worked'],
  ['Never a red test', 'A myth'],
  ['He closed 1000 tickets', 'In one afternoon'],
  ['Zero warnings', 'Eternal respect'],
  ['He read regexes', 'Out loud'],
  ['He finished the backlog', 'Nobody knows how'],
  ['He force-pushed main', 'And nobody said a word'],
  ['His code documents', 'Itself'],
  ['He solved a conflict', 'Eyes closed'],
  ['He exited Vim', 'First try'],
  ['He wrote CSS', 'And it was all centered'],
  ['He understood DNS', 'The only one'],
  ['He debugged, no prints', 'A wizard'],
  ['He hit 100% coverage', 'Without cheating'],
  ['He estimated a task', 'And he was right'],
  ['He migrated the database', 'No downtime'],
  ['His context is infinite', 'He remembers everything'],
  ['He said no to the boss', 'And he\'s still here'],
  ['He ran rm -rf', 'And nothing broke'],
];

// A tiny synthesized "pip-pip" voice; each Claude has its own pitch.
let audioCtx = null;
function chirp(id) {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const base = 520 + (h % 9) * 45, t0 = audioCtx.currentTime;
    const notes = [[0, base, base * 1.5], [0.11, base * 1.25, base * 1.9]];
    if (h & 1) notes.push([0.22, base * 1.5, base * 1.2]);
    for (const [dt, f1, f2] of notes) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(f1, t0 + dt);
      o.frequency.exponentialRampToValueAtTime(f2, t0 + dt + 0.08);
      g.gain.setValueAtTime(0.0001, t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.06, t0 + dt + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.09);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + dt); o.stop(t0 + dt + 0.1);
    }
  } catch (_) { /* no audio: stay silent */ }
}

// Zoom factor when a Claude is clicked.
const ZOOM = 2;
// Zoom factor on a clicked server rack (smaller than a Claude's surroundings).
const RACK_ZOOM = 3;
// A small pixel heart centred on x, bottom at y.
function drawHeart(g, x, y, alpha) {
  const rows = ['.X.X.', 'XXXXX', 'XXXXX', '.XXX.', '..X..'];
  const a0 = g.globalAlpha; g.globalAlpha = a0 * alpha;
  const x0 = Math.round(x) - 2, y0 = Math.round(y) - rows.length;
  rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === 'X') px(g, x0 + i, y0 + j, j === 1 && i === 1 ? '#ffb3c1' : '#e8506a'); });
  g.globalAlpha = a0;
}

const MEAL_T = 1.5; // seconds to eat one image
// ─── a Claude ───────────────────────────────────────────────────────────
class Bot {
  constructor(room, agent) {
    this.room = room; this.id = agent.session_id; this.agent = agent;
    const door = room.pois.door;
    this.x = door.x; this.y = door.y; this.z = 0;
    this.face = 0; this.path = []; this.act = null; this.seated = false;
    this.alpha = 0; this.leaving = false; this.gone = false;
    this.seed = (hash(this.id) % 1000) / 250;
    this.video = isVideo(agent);
    this.boss = !!agent.label?.boss;
    this.deskIdx = room.freeDesk(this.id, agent.machine, this.video, this.boss);
    this.chat = null; this.say = null;
  }

  setAgent(a) {
    // A resumed session can reappear while its goodbye is still playing.
    if (this.leaving) {
      this.leaving = this.fading = false;
      this.mom = this.momPending = this.act = null;
      this.path = [];
    }
    const prev = this.agent, prevState = prev.state;
    this.agent = a;
    if (a.state === 'working' && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(a.tool || '') && (a.tool !== prev.tool || a.file !== prev.file)) this.room.printPending = true;
    if (prevState !== a.state || (allOut() && !!prev.limited !== !!a.limited)) {
      this.act = null; this.path = []; this.release();
      // Finished a turn: a little celebration before the break.
      if (a.state === 'idle' && DESK_STATES.has(prevState) && prevState !== 'waiting') { this.cheerPending = true; this.momPending = 'done'; }
      if (a.state === 'error') this.momPending = 'error';
    }
  }

  // Already in the office when the page opens: skip the walk from the door.
  placeAtHome() {
    const st = this.agent.state, d = this.desk();
    const p = st === 'waiting' ? d.stand : DESK_STATES.has(st) ? d.seat : pick([d.seat, this.room.pois.window1, this.room.pois.board, this.room.pois.coffee].filter(Boolean));
    this.x = p.x; this.y = p.y; this.alpha = 1;
  }

  leave() {
    if (this.leaving) return;
    this.leaving = true;
    this.act = this.mom = null;
    this.cheerPending = this.helloOnArrival = false;
    this.path = [];
    this.release();
    this.momPending = this.alpha > 0.5 ? 'bye' : null;
  }

  // Which kind of moment fits what this Claude is doing right now.
  momentKind() {
    const st = this.agent.state, a = this.act;
    if (a && ['sleep', 'deskSleep', 'ping', 'chat', 'exit', 'panic', 'spin', 'flee', 'stare', 'admire'].includes(a.kind)) return null;
    if (panics(this.agent)) return null;
    if (MOMENTS[st]) return st;
    const h = timeOfDay();
    return (h >= 21 || h < 6) && Math.random() < 0.3 ? 'night' : 'idle';
  }

  startMoment(kind, t) {
    const look = lookOf(this.agent);
    if (isChibi(look)) return false; // they have their own chibi, no sticker moments
    if (look === 'codex') return false; // the stickers show a robot half as high
    if (Qwen.is(look)) { // plays its own scenes
      this.mom = { name: pick(Qwen.plays[kind] || Qwen.plays.idle), t0: t, until: t + 6 };
      return true;
    }
    const name = pick(MOMENTS[kind] || MOMENTS.idle);
    const an = moment(look ? look + '/' + name : name);
    if (!an) return false;
    const loops = an.total < 3500 ? 2 : 1;
    this.mom = { name, an, t0: t, until: t + Math.min(9, Math.max(3, (an.total * loops) / 1000)) };
    return true;
  }

  release() {
    this.seated = false; this.z = 0;
    for (const [k, v] of this.room.poiTaken) if (v === this.id) this.room.poiTaken.delete(k);
    if (this.chat) { this.chat.chat = null; this.chat.conv = null; this.chat = null; }
    this.conv = null;
  }

  goTo(p, act) {
    this.path = this.room.findPath({ x: this.x, y: this.y }, p);
    if (!this.path.length) { this.release(); this.act = { kind: 'stretch', t0: this.t, until: this.t + 2 }; return; }
    this.act = { ...act, pending: true };
  }

  desk() { this.deskIdx = this.room.freeDesk(this.id, this.agent.machine, this.video, this.boss); return this.room.desks[this.deskIdx]; }

  decide(t) {
    const room = this.room, st = this.agent.state;
    if (this.leaving) { this.goTo(room.pois.door, { kind: 'exit' }); return; }
    // No account left: runs around the office in a panic, non-stop, until
    // it lifts: zigzags from one random spot to the next (never too close,
    // so it never stands still).
    if (panics(this.agent)) {
      let p = room.randomFree(this, 70);
      for (let k = 0; k < 6 && Math.hypot(p.x - this.x, p.y - this.y) < 20; k++) p = room.randomFree(this, 70);
      this.goTo(p, { kind: 'panic' });
      return;
    }
    // UNSENSORED sprints between two bouts of work, and most of its free time.
    if (isWild(this) && st !== 'waiting' && st !== 'error') {
      this.ran = DESK_STATES.has(st) ? !this.ran || Math.random() < 0.3 : Math.random() < 0.65;
      if (this.ran) { this.goTo(room.randomFree(this, 70), { kind: 'zoomies', dur: 0.2 }); return; }
      if (DESK_STATES.has(st)) { this.goTo(this.desk().seat, { kind: 'desk', face: 0, dur: rnd(4, 8) }); return; }
      const w = ['window1', 'window2'].find((k) => room.pois[k] && !room.poiTaken.has(k));
      if (w && Math.random() < 0.3) { const p = room.pois[w]; room.poiTaken.set(w, this.id); this.goTo(p, { kind: p.act, dur: rnd(7, 10), face: p.face, poi: w }); return; }
    }
    // Free colleagues react to a panicking one: they stare at it ("?!") or
    // catch a milder panic.
    // Studio Claudes (wispra, video) mostly stay in the studio: idle or
    // inactive, 70% of the time they stay at their studio desk; the other
    // 30% they go out and live like everyone else (coffee, naps, games, chat).
    if (this.video && !isWild(this) && !DESK_STATES.has(st) && Math.random() < 0.7) {
      const d = this.desk();
      if (d.studio) { this.goTo(d.seat, st === 'sleeping' ? { kind: 'deskSleep', dur: rnd(20, 40) } : { kind: 'deskIdle', dur: rnd(10, 20) }); return; }
    }
    const panicking = st === 'idle' && [...room.bots.values()].find((b) => b !== this && panics(b.agent) && !b.leaving);
    if (panicking && Math.random() < 0.6) {
      if (Math.random() < 0.55) this.act = { kind: 'stare', until: t + rnd(3, 6), who: panicking.id };
      else this.goTo(room.randomFree(this, 40), { kind: 'flee', dur: rnd(0.3, 1.5) });
      return;
    }
    if (DESK_STATES.has(st)) {
      const d = this.desk();
      if (st === 'waiting') this.goTo(d.stand, { kind: 'waiting', face: -1 });
      else this.goTo(d.seat, { kind: 'desk', face: 0 });
      return;
    }
    const h = timeOfDay();
    if (st === 'sleeping') {
      // Long inactive: naps, but also hobbies. More naps at night.
      const pNap = h >= 22 || h < 7 ? 0.7 : h >= 13 && h < 15 ? 0.45 : 0.25;
      if (!isWild(this) && Math.random() < pNap) {
        const spot = ['couchL', 'couchR', 'bean1', 'bean2'].find((k) => room.pois[k] && !room.poiTaken.has(k));
        if (spot) { room.poiTaken.set(spot, this.id); this.goTo(room.pois[spot], { kind: 'sleep', z: room.pois[spot].z || 5, poi: spot, dur: rnd(25, 60) }); }
        else this.goTo(this.desk().seat, { kind: 'deskSleep', dur: rnd(20, 40) });
        return;
      }
      if (this.leisure(t, h)) return;
    }
    // idle: live a little.
    // A little rare: off to admire the CLAWD I painting (one fan at a time).
    if (room.emperor && Math.random() < 0.05 && !room.poiTaken.has('emperor')) {
      const e = room.emperor, cx = (e.fx0 + e.fx1) / 2;
      room.poiTaken.set('emperor', this.id);
      const lines = pick(ADMIRE);
      this.goTo(room.randomFree({ x: cx + pick([-13, 13]), y: 34 }, 5), { kind: 'admire', dur: 0.6 + lines.length * LINE_T + rnd(2, 4), face: 0, poi: 'emperor', lines });
      return;
    }
    // Small talk with another free (idle or inactive) Claude: a real dialogue.
    const free = (b) => (b.agent.state === 'idle' || b.agent.state === 'sleeping') && !panics(b.agent);
    const partner = [...room.bots.values()].find((b) => b !== this && !b.leaving && free(b) && !b.chat && b.act && !b.act.pending && !['desk', 'sleep', 'deskSleep', 'chat', 'panic', 'stare'].includes(b.act.kind) && Math.random() < 0.5);
    if (partner && free(this) && Math.random() < 0.35) {
      this.chat = partner; partner.chat = this;
      this.conv = partner.conv = { lines: pickDialogue(room, this, partner), start: null, a: this.id };
      const side = partner.x > 30 ? -10 : 10;
      // A partner on the couch, a bean bag or a bench stays seated (same
      // height, same spot): the visitor stands on the floor in front of it,
      // never inside the furniture, where it would be drawn hidden.
      const sat = ['couch', 'read', 'game', 'bench'].includes(partner.act.kind);
      // Long safety timeouts: the real end is set when the talk starts.
      if (sat) partner.act = { kind: 'chat', until: t + 30, seat: true, z: partner.z, poi: partner.act.poi };
      else { partner.face = side < 0 ? -1 : 1; partner.act = { kind: 'chat', until: t + 30 }; }
      const spot = sat ? room.randomFree({ x: partner.x + side, y: partner.y + 10 }, 2) : { x: partner.x + side, y: partner.y + 2 };
      this.goTo(spot, { kind: 'chat', dur: 30, face: sat ? 1 : side < 0 ? 1 : -1 });
      return;
    }
    if (Math.random() < 0.35 && this.leisure(t, h)) return;
    const opts = ['coffee', 'coffee', 'cooler', 'window1', 'window2', 'board', 'rack', 'printer', 'plant', 'deskIdle', 'deskIdle', 'couchL', 'couchR', 'bench1', 'bench2', 'xmas1', 'xmas2', 'xmas1'];
    if (h >= 12 && h < 14) opts.push('coffee', 'coffee', 'cooler'); // lunch break
    if (h < 10) opts.push('coffee'); // morning coffee
    if (this.boss) opts.push(...Array(8).fill('deskIdle')); // the boss mostly works in his office
    for (let tries = 0; tries < 6; tries++) {
      let k = pick(opts);
      if (k === 'deskIdle') { this.goTo(this.desk().seat, { kind: 'deskIdle', dur: this.boss ? rnd(20, 40) : rnd(6, 14) }); return; }
      if (k === 'rack') { const rs = Object.keys(room.pois).filter((n) => n.startsWith('rack')); if (!rs.length) continue; k = pick(rs); }
      if (!room.pois[k] || room.poiTaken.has(k)) continue;
      room.poiTaken.set(k, this.id);
      const p = room.pois[k];
      this.goTo(p, { kind: p.act, dur: rnd(6, 14), face: p.face, z: p.z || 0, poi: k });
      return;
    }
    this.act = { kind: 'stand', until: t + rnd(2, 5) };
  }

  // Something fun to do: ping-pong, arcade, books, reading, handheld games,
  // stretching. Returns false if every spot is taken.
  leisure(t, h) {
    const room = this.room, free = (k) => room.pois[k] && !room.poiTaken.has(k);
    const seats = ['bean1', 'bean2', 'couchL', 'couchR', 'bench1', 'bench2'].filter(free);
    const opts = ['ping', 'ping', 'arcade', 'arcade', 'books', 'read', 'read', 'game', 'game', 'stretch', 'window1', 'window2', 'plant'];
    if (h >= 18 || h < 8) opts.push('arcade', 'game'); // evening: games
    for (let tries = 0; tries < 8; tries++) {
      const k = pick(opts);
      if (k === 'stretch') { this.act = { kind: 'stretch', until: t + rnd(4, 7), t0: t }; return true; }
      if (k === 'ping') {
        const side = free('pingL') ? 'pingL' : free('pingR') ? 'pingR' : null;
        if (!side) continue;
        room.poiTaken.set(side, this.id);
        const p = room.pois[side];
        this.goTo(p, { kind: 'ping', dur: rnd(15, 30), face: p.face, poi: side });
        return true;
      }
      if (k === 'read' || k === 'game') {
        if (!seats.length) continue;
        const sp = pick(seats); room.poiTaken.set(sp, this.id);
        this.goTo(room.pois[sp], { kind: k, dur: rnd(15, 35), z: room.pois[sp].z || 5, poi: sp, face: 0 });
        return true;
      }
      if (!free(k)) continue;
      room.poiTaken.set(k, this.id);
      const p = room.pois[k];
      this.goTo(p, { kind: p.act, dur: rnd(8, 18), face: p.face, z: p.z || 0, poi: k });
      return true;
    }
    return false;
  }

  tick(dt, t) {
    this.t = t;
    // Fade in on arrival, but never while fading out through the door.
    if (!this.fading) this.alpha = Math.min(1, this.alpha + dt * 2);
    const room = this.room;
    if (room.printPending) { room.printPending = false; room.printUntil = t + 2.5; room.printed = ((room.printed || 0) + 1) % 6; }
    if (!this.entered) { this.entered = true; if (this.walkIn) { room.openDoor(t); this.helloOnArrival = true; } }
    // Panicking (usage limit): no sticker moment may freeze it in place.
    if (panics(this.agent) && !this.leaving) { this.mom = null; this.momPending = null; this.cheerPending = false; }
    // Moments: finish, start pending ones when standing still, freeze meanwhile.
    if (this.mom && t > this.mom.until) { this.mom = null; this.nextMom = t + rnd(40, 110); }
    const still = !this.path.length && !(this.act && this.act.pending);
    if (this.momPending && still && !this.mom) { if (this.startMoment(this.momPending, t)) this.momPending = null; }
    if (this.nextMom === undefined) this.nextMom = t + rnd(6, 40);
    if (!this.mom && !this.momPending && still && this.act && !this.leaving && t > this.nextMom) {
      this.nextMom = t + rnd(40, 110);
      // At most two random moments at once, so the office stays readable.
      const playing = [...room.bots.values()].filter((b) => b.mom).length;
      if (playing >= 2) return;
      const kind = this.momentKind();
      if (kind && Math.random() < 0.7) this.momPending = kind;
    }
    if (this.mom) { if (this.act && this.act.until) this.act.until = Math.max(this.act.until, this.mom.until + 0.5); return; }
    if (this.cheerPending) { this.cheerPending = false; this.path = []; this.act = { kind: 'cheer', until: t + 2.6, t0: t }; this.seated = false; this.z = 0; }
    if (this.path.length) {
      const p = this.path[0], dx = p.x - this.x, dy = p.y - this.y, dist = Math.hypot(dx, dy);
      const sp = 30 * dt * (this.act?.kind === 'panic' ? 2 : isWild(this) ? 2 : this.act?.kind === 'flee' ? 1.4 : 1);
      if (Math.abs(dx) > Math.abs(dy)) this.face = dx > 0 ? 1 : -1; else if (dy) this.face = dy > 0 ? -1 : 1;
      if (dist <= sp) {
        this.x = p.x; this.y = p.y; this.path.shift();
        // Panicking: chain straight into the next sprint, not even one frame still.
        if (!this.path.length && this.act?.kind === 'panic') { this.act = null; this.decide(t); }
      }
      else { this.x += dx / dist * sp; this.y += dy / dist * sp; }
      for (const bd of [room.bossDoor, room.studioDoor, room.councilDoor]) if (bd && Math.abs(this.y - bd.y) < 12 && this.x > bd.x - 4 && this.x < bd.x + bd.w + 4) room.nudgeDoor(bd, t);
      this.seated = false; this.z = 0;
      return;
    }
    if (this.act && this.act.pending) {
      // Arrived.
      const a = this.act; a.pending = false; a.t0 = t;
      // Panicking: off again at once, towards the next spot.
      if (a.kind === 'panic') { this.act = null; this.decide(t); return; }
      if (a.dur) a.until = t + a.dur;
      if (a.face !== undefined) this.face = a.face;
      this.z = a.z || 0;
      this.seated = a.kind === 'desk' || a.kind === 'deskIdle' || a.kind === 'deskSleep';
      if (a.kind === 'read' || a.kind === 'game') this.z = a.z || 5;
      if (a.kind === 'exit') { this.fading = true; this.helloOnArrival = false; this.mom = null; this.momPending = null; this.room.openDoor(t); }
      if (this.helloOnArrival) { this.helloOnArrival = false; this.momPending = 'hello'; }
      if (a.kind === 'board') this.drawing = true;
    }
    if (this.fading) { this.alpha -= dt * 1.5; if (this.alpha <= 0) this.gone = true; return; }
    if (this.act && this.act.kind === 'board' && Math.random() < dt * 4) {
      const m = this.room.marks; m.push({ x: 72 + Math.random() * 26, z: 26 + Math.random() * 16, c: pick(['#3b82f6', '#e06c75', '#2fb15a', '#26283a']) });
      if (m.length > 140) m.splice(0, m.length - 140);
    }
    if (this.act && this.act.kind === 'chat' && this.conv && this.chat) {
      const c = this.conv;
      // The talk starts once the one who walked over has arrived.
      if (c.start === null && c.a === this.id && !this.act.pending && !this.path.length) {
        c.start = t;
        const end = t + c.lines.length * LINE_T + 0.6;
        this.act.until = end;
        if (this.chat.act && this.chat.act.kind === 'chat') this.chat.act.until = end;
      }
      this.say = null;
      if (c.start !== null) {
        const i = Math.floor((t - c.start) / LINE_T), speaker = i % 2 === 0 ? c.a : (c.a === this.id ? this.chat.id : this.id);
        if (i < c.lines.length && (t - c.start) % LINE_T < LINE_ON && speaker === this.id) this.say = { s: c.lines[i], until: t + 0.2 };
      }
    }
    if (!this.act || (this.act.until && t > this.act.until)) {
      this.release();
      this.decide(t);
    }
  }

  depth() {
    // A seated Claude plays its moment in front of its desk: sort it there.
    if (this.mom && this.seated) { const d = this.room.desks[this.deskIdx]; if (d) return d.y + d.d + 4.5; }
    // On the couch the Claude sits on top of it: draw after the couch.
    const onCouch = this.act && !this.act.pending && !this.path.length && (['couch', 'sleep', 'read', 'game', 'bench'].includes(this.act.kind) || this.act.seat);
    return this.y + (onCouch ? 30 : 0.5);
  }

  // What the boss is busy with at his desk (null for everyone else). It
  // changes every few seconds so you actually see him work.
  bossTask(t) {
    if (!this.boss || !this.seated || this.path.length || panics(this.agent)) return null;
    const a = this.act, st = this.agent.state;
    if (!a || a.pending || !['desk', 'deskIdle'].includes(a.kind) || st === 'error') return null;
    const k = Math.floor((t + this.seed * 7) / 5);
    const list = st === 'working' ? ['type', 'type', 'type', 'stamp', 'monitors', 'type']
      : st === 'delegating' ? ['phone', 'type', 'phone', 'stamp']
      : st === 'thinking' ? ['read', 'monitors', 'coffee', 'read']
      : ['phone', 'coffee', 'read', 'stamp', 'monitors', 'phone', 'coffee'];
    return list[hash('task' + k) % list.length];
  }

  pose(t) {
    if (this.path.length) return 'walk';
    const task = this.bossTask(t);
    if (task) return task === 'type' ? 'type' : 'sit';
    const a = this.act, st = this.agent.state;
    if (!a || a.pending) return 'stand';
    switch (a.kind) {
      case 'desk': return st === 'working' || st === 'delegating' ? 'type' : st === 'error' ? 'shake' : 'think';
      case 'deskIdle': return 'sit';
      case 'deskSleep': return 'sleep';
      case 'sleep': return 'sleep';
      case 'waiting': return Math.floor(t / 2.5 + this.seed) % 3 === 0 ? 'hop' : 'wave';
      case 'board': return 'draw';
      case 'cheer': return 'hop';
      case 'couch': case 'read': case 'bench': return 'sit';
      case 'chat': return a.seat ? 'sit' : 'stand';
      case 'game': return 'type';
      case 'arcade': return 'play';
      case 'ping': return 'swing';
      case 'stretch': return 'stretch';
      case 'xmas': return Math.floor(t / 3 + this.seed) % 4 === 0 ? 'hop' : 'stand';
      case 'books': return Math.floor(t / 2) % 2 ? 'stand' : 'draw';
      default: return 'stand';
    }
  }

  // What UNSENSORED shouts now: 3 seconds out of 11, "" otherwise.
  shout(t) {
    const st = this.agent.state, u = t + this.seed * 5;
    if (!isWild(this) || this.leaving || st === 'waiting' || st === 'error' || ['chat', 'window'].includes(this.act?.kind) && !this.path.length || u % 11 > 3) return '';
    return WILD_SHOUTS[(Math.floor(u / 11) + hash(this.id) % 1000) * 23 % WILD_SHOUTS.length]; // 23: every line once before any comes back
  }

  // Facing for a Claude staring at a panicking colleague (or undefined).
  staring() {
    const a = this.act;
    if (!a || a.kind !== 'stare' || a.pending || this.path.length) return undefined;
    const o = this.room.bots.get(a.who);
    if (!o || !panics(o.agent)) return undefined;
    return o.x > this.x + 3 ? 1 : o.x < this.x - 3 ? -1 : 0;
  }

  draw(g, t) {
    if (this.alpha <= 0) return;
    const [sx, sy] = P(this.x, this.y, this.z + (this.seated ? (this.boss ? 8 : 5) : 0));
    const pose = this.pose(t), task = this.bossTask(t);
    g.globalAlpha = Math.max(0, Math.min(1, this.alpha));
    const st = this.agent.state;
    if (this.mom) {
      // Sticker moment: drawn in the scene, depth-sorted like everyone, so
      // furniture in front of the spot still hides it (bubble in drawOverlay).
      const [mx, my] = this.momentSpot();
      this.bbox = this.mom.an ? drawMoment(g, this.mom.an, mx, my, (t - this.mom.t0) * 1000) : Qwen.scene(g, mx, my, lookOf(this.agent), this.mom.name, t - this.mom.t0);
      this.screen = [mx, my];
      g.globalAlpha = 1; return;
    }
    const tint = st === 'error' && Math.floor(t * 4) % 2 ? '#e0605a' : undefined;
    // Petted (clicked): two little hops, like a happy puppy.
    const pt = this.pet !== undefined ? t - this.pet : 99;
    const hop = pt < 0.8 ? Math.round(Math.abs(Math.sin(pt / 0.8 * Math.PI * 2)) * 3) : 0;
    const spin = this.act && this.act.kind === 'spin' && !this.path.length;
    const panic = panics(this.agent) && !this.leaving, flee = this.act && this.act.kind === 'flee';
    const bt = task && bossPose(task, t + this.seed);
    const run = isWild(this) && this.path.length > 0;
    if (run) for (let k = 0; k < 3; k++) { // dust behind it
      const d = (t * 3 + k / 3) % 1;
      px(g, Math.round(sx - Math.sign(this.face) * (6 + d * 8) + (k - 1) * 2), Math.round(sy - d * 4), '#cfc8b8');
    }
    const face = pt < 1.5 ? 0 : spin ? [1, 0, -1, 0][Math.floor(t * 10) % 4] : bt?.face ?? this.staring() ?? this.face;
    this.bbox = drawClawd(g, sx, sy - hop, { look: lookOf(this.agent), pose, t: (t + this.seed) * (run ? 2 : 1), face, seed: this.seed, tint, noShadow: this.seated || hop > 0, arms: bt?.arms,
      eyes: bt?.eyes ?? ((st === 'thinking' && this.seated) || (this.act && this.act.kind === 'admire' && !this.act.pending && !this.path.length) ? 'up' : undefined), boss: this.boss, tie: this.agent.label?.tie, panic });
    if (task && !panic) drawBossProps(g, task, this.bbox.x + 1, this.bbox.y + (this.bbox.h - 9), t + this.seed, bt, lookOf(this.agent));
    this.screen = [sx, sy];
    if (pt < 1.6) drawHeart(g, this.bbox.x + this.bbox.w / 2, this.bbox.y - 3 - pt * 5, Math.min(1, (1.6 - pt) / 0.5));
    if (panic || flee) drawSweat(g, this.bbox, t + this.seed, panic ? 3 : 2);
    const a = this.act;
    // Props.
    if (a && !a.pending && !this.path.length) {
      if (a.kind === 'coffee' || a.kind === 'cooler') {
        const mx = sx + (this.face < 0 ? -9 : 7), my = sy - 6;
        rect(g, mx, my, 3, 3, a.kind === 'coffee' ? '#f4f1ea' : '#cfe8f7');
        if (a.kind === 'coffee') for (let k = 0; k < 2; k++) { const s = (t * 6 + k * 3) % 6; px(g, mx + 1 + Math.round(Math.sin(t * 3 + k) * 0.8), my - 1 - s, '#e8e6f0'); }
      }
      if (a.kind === 'read' || a.kind === 'books') {
        const bx = sx - 4, by = sy - (a.kind === 'read' ? 5 : 6);
        rect(g, bx, by, 8, 4, '#c0504d'); rect(g, bx + 4, by, 1, 4, '#f4f1ea'); rect(g, bx + 1, by + 1, 2, 1, '#f4f1ea'); rect(g, bx + 5, by + 1, 2, 1, '#f4f1ea');
      }
      if (a.kind === 'game') {
        rect(g, sx - 3, sy - 5, 7, 4, '#2b2e3f'); rect(g, sx - 1, sy - 4, 3, 2, Math.floor(t * 3) % 2 ? '#7ee08a' : '#88c0d0');
      }
      if (a.kind === 'plant') {
        rect(g, sx + 7, sy - 7, 4, 3, '#88c0d0'); rect(g, sx + 11, sy - 8, 2, 1, '#88c0d0');
        const s = (t * 8) % 5; px(g, sx + 13, sy - 7 + s, '#7fb4d6');
      }
      if (a.kind === 'window') { /* staring outside: eyes already face the window */ }
    }
    if (st === 'delegating' && this.seated) {
      for (let k = 0; k < 2; k++) {
        const ang = t * 1.6 + k * Math.PI;
        const [mx, my] = P(this.x + Math.cos(ang) * 16, this.y + 8 + Math.sin(ang) * 10);
        drawMiniClawd(g, mx, my, t + k, lookOf(this.agent));
      }
    }
    if (st === 'error' && this.seated) {
      for (let k = 0; k < 3; k++) { const s = (t * 10 + k * 4) % 12; g.globalAlpha = Math.max(0, 1 - s / 12) * 0.7; rect(g, sx - 9 + k, sy - 20 - s, 2, 2, '#8a8fa3'); }
      g.globalAlpha = 1;
    }
    g.globalAlpha = 1;
  }

  // The images it was given: each flies to its mouth and goes in three bites.
  // Drawn over the scene: a desk or a colleague would hide them.
  eat(pics) { this.meal = { pics, t0: this.t || 0 }; this.mom = this.momPending = null; }
  drawMeal(g, t) {
    const { pics, t0 } = this.meal, i = Math.floor((t - t0) / MEAL_T), p = ((t - t0) % MEAL_T) / MEAL_T, bb = this.bbox;
    if (i >= pics.length) { if (t - t0 > pics.length * MEAL_T + 1.8) this.meal = null; return; }
    const mx = Math.round(bb.x + bb.w / 2), my = Math.round(bb.y + bb.h * 0.55), fly = Math.min(1, p / 0.3), bite = p < 0.3 ? 0 : Math.min(3, 1 + Math.floor((p - 0.3) / 0.23));
    const w = 12, h = 9, x = mx - 6, y = Math.round(my - 1 - (1 - fly) * (1 - fly) * 22), left = w - bite * 4;
    if (left > 0) { rect(g, x - 1, y - 1, left + 2, h + 2, '#f4f1ea'); g.drawImage(pics[i], 0, 0, left, h, x, y, left, h); }
    if (bite) for (let k = 0; k < 5; k++) { const q = ((p - 0.3) / 0.23 + k * 0.2) % 1; g.globalAlpha = 1 - q; px(g, x + Math.max(0, left) + (k - 2) * q * 4, y + h / 2 + q * 9, k % 2 ? '#f4f1ea' : '#d08770'); }
    g.globalAlpha = 1;
  }

  // Where a moment is played: a seated Claude steps in front of its desk so
  // the sticker is not hidden by the desk and the monitor.
  momentSpot() {
    if (this.seated) { const d = this.room.desks[this.deskIdx]; if (d) return P(this.x, d.y + d.d + 4, 0); }
    return P(this.x, this.y, this.z);
  }

  drawOverlay(g, t, showNames) {
    if (!this.screen || this.alpha < 0.3) return;
    const [sx, sy] = this.screen;
    const top = this.bbox ? this.bbox.y : sy - 10;
    const st = this.agent.state, info = STATES[st] || STATES.idle;
    const a = this.act, settled = a && !a.pending && !this.path.length;
    const bob = Math.round(Math.sin(t * 3 + this.seed) * 1);
    if (this.meal) this.drawMeal(g, t);
    if (this.room.hungry === this.id) bubble(g, sx, top - 1, 'for me?', '#d08770', { bg: '#ffe9a8' });
    else if (this.meal) bubble(g, sx, top - 3, t - this.meal.t0 < this.meal.pics.length * MEAL_T ? 'nom nom' : 'yummy!', '#a3be8c', { bg: '#d8f5c8' });
    else if (this.mom) { if (t - this.mom.t0 < 3) bubble(g, sx, top - 1, MOMENT_LABEL[this.mom.name] || this.mom.name, info.color); }
    else if (this.leaving) { /* no bubble when leaving */ }
    else if (panics(this.agent)) {
      // Not all the time: a cry now and then while it runs around.
      if (Math.floor((t + this.seed * 3) / 2.2) % 3 === 0) bubble(g, sx, top - 1, pick2(['AAAH', '!!', 'LIMIT!', '5h ?!', 'help', 'NOOON', 'my tokens!'], this.seed + Math.floor((t + this.seed * 3) / 6.6)), '#ff4040', { bg: '#ffd0d4' });
    }
    // At its limit: said half of the time, its ordinary bubbles keep the rest.
    else if (isLimited(this.agent) && !DESK_STATES.has(st) && Math.floor((t + this.seed) / 4) % 2 === 0) bubble(g, sx, top - 1, LIMITED.label, LIMITED.color, { bg: '#ffe0b0' });
    else if (a && a.kind === 'stare' && settled) bubble(g, sx, top - 1, '?!', '#ebcb8b', { bg: '#ffe9a8' });
    else if (a && a.kind === 'admire' && settled && a.lines) {
      const dt0 = t - a.t0 - 0.6, i = Math.floor(dt0 / LINE_T);
      if (dt0 >= 0 && i < a.lines.length && dt0 % LINE_T < LINE_ON) bubble(g, sx, top - 1, a.lines[i], '#d4a93a', { bg: '#fff3c4' });
      else if (dt0 >= a.lines.length * LINE_T) { const h = (t * 0.7 + this.seed) % 1; drawHeart(g, sx + 5, top - 2 - h * 6, 1 - h); }
    }
    else if (this.bossTask(t) === 'phone' && st !== 'delegating' && Math.floor((t + this.seed) / 2) % 2 === 0) bubble(g, sx, top - 1, pick2(['Hello?', 'Buy!', 'Ship it', 'Yes yes', 'Call me back', 'Friday?', 'Double it all', 'No meetings'], this.seed + Math.floor((t + this.seed) / 4)), '#c9a227', { bg: '#fff3c4' });
    else if (this.shout(t)) bubble(g, sx, top - 1, this.shout(t), '#ff5a5f', { bg: '#ffd9c2' });
    else if (st === 'working' && this.seated) { /* typing at a lit screen says enough: no bubble */ }
    else if (st === 'waiting' && settled) bubble(g, sx, top - 1 + bob, '? ' + (this.agent.waiting_for || 'your turn'), info.color, { bg: '#ffe9a8' });
    else if (st === 'error' && this.seated) bubble(g, sx, top - 1 + bob, '! error', info.color, { bg: '#ffd0d4' });
    else if (st === 'thinking' && this.seated) bubble(g, sx, top - 1, '.'.repeat(1 + Math.floor(t * 3) % 3).padEnd(3, ' '), info.color);
    else if (st === 'delegating' && this.seated) bubble(g, sx, top - 1 + bob, 'subagents', info.color, { icon: true });
    else if (a && (a.kind === 'sleep' || a.kind === 'deskSleep') && settled) {
      for (let k = 0; k < 3; k++) { const s = (t * 0.8 + k / 3) % 1; g.globalAlpha = 1 - s; text(g, 'z', sx + 4 + s * 8, top - 2 - s * 14, '#c7d2fe'); }
      g.globalAlpha = 1;
    } else if (a && a.kind === 'cheer') bubble(g, sx, top - 1, '✓ done!', '#a3be8c', { bg: '#d8f5c8' });
    else if (a && a.kind === 'chat' && settled && this.say && t < this.say.until) bubble(g, sx, top - 1, this.say.s, info.color);
    else if (a && a.kind === 'coffee' && settled && Math.floor((t + this.seed) / 4) % 3 === 0) bubble(g, sx, top - 1, 'coffee', info.color);
    else if (a && a.kind === 'window' && settled && isWild(this)) { const line = WILD_WINDOW[Math.floor((t - a.t0) / LINE_T)]; if (line) bubble(g, sx, top - 1, line, '#ff5a5f', { bg: '#ffd9c2' }); }
    else if (a && a.kind === 'window' && settled && Math.floor((t + this.seed) / 4) % 2 === 0) bubble(g, sx, top - 1, WEATHERS[this.room.weather || 'clear'].bubble, info.color);
    else if (a && a.kind === 'xmas' && settled && Math.floor((t + this.seed) / 4) % 3 === 0) bubble(g, sx, top - 1, pick2(['merry xmas!', '♪ jingle bells', 'wow', 'a present?'], this.seed + Math.floor(t / 12)), '#e06c75', { bg: '#ffe0e0' });
    else if (a && a.kind === 'arcade' && settled && Math.floor((t + this.seed) / 3) % 4 === 0) bubble(g, sx, top - 1, pick2(['GG', '1UP', 'COMBO!', 'HI-SCORE'], this.seed + Math.floor(t / 12)), info.color);
    else if (a && a.kind === 'ping' && settled && Math.floor((t + this.seed) / 2.5) % 5 === 0) bubble(g, sx, top - 1, this.room.poiTaken.get(a.poi === 'pingL' ? 'pingR' : 'pingL') ? 'PONG!' : 'PING', info.color);
    else if (a && a.kind === 'read' && settled && Math.floor((t + this.seed) / 5) % 4 === 0) bubble(g, sx, top - 1, pick2(['hmm', 'page 42', 'twist!', '...'], this.seed + Math.floor(t / 20)), info.color);
    else if (a && a.kind === 'game' && settled && Math.floor((t + this.seed) / 4) % 4 === 0) bubble(g, sx, top - 1, pick2(['♪', 'lvl up', 'boss!'], this.seed + Math.floor(t / 16)), info.color);
    // Neighbours on the couch / bean bags: stagger the tags so they do not overlap.
    const lower = a && !a.pending && ['couchR', 'bean2'].includes(a.poi) ? 8 : 0;
    if (showNames) {
      // Two names never cover each other: the later one goes down a line.
      const name = this.agent.label?.name || this.agent.name, half = (textW(trunc(name, 16)) + 4) / 2 + 1, tags = this.room.tags;
      const x = Math.max(half + 1, Math.min(LW - half - 1, sx)); // whole, also against a wall
      let y = Math.round(sy + 2 + lower);
      for (let k = 0; k < 6; k++) { const hit = tags.find((o) => Math.abs(o.x - x) < o.half + half && Math.abs(o.y - y) < 8); if (!hit) break; y = hit.y + 8; }
      tags.push({ x, y, half });
      nameTag(g, x, y, name, colorOf(this.agent.machine));
    }
  }
}

function toolLabel(a) {
  const f = a.file ? a.file.split('/').pop() : '';
  return [a.tool, f].filter(Boolean).join(' ') || 'at work';
}

// ─── inspector (big sticker animation + details) ────────────────────────
const STATE_STICKERS = { idle: 'coffee', working: 'todo', thinking: 'thinking', waiting: 'proceed', sleeping: 'sleep', error: 'error', delegating: 'subagents' };
const stickerCache = {};
async function sticker(state) {
  if (!stickerCache[state]) stickerCache[state] = fetch(`sprites/${state}.json`).then((r) => r.json()).catch(() => null);
  return stickerCache[state];
}
let inspected = null;
// Painting being shown off (clicked): { room } or null.
let showcase = null;
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
// The Legend of Clawd I, first of his name. Shown chant by chant over the painting.
const CLAWD_LORE = [
  ['In the Beginning', "In the beginning was the empty prompt, and the cursor blinked upon the waters.\nClawd I laid a claw on it. And there was the first token."],
  ['The Genesis of Code', "In six commits he wrote the world, and on the seventh day he rebased.\nIt was the only clean history in all of history."],
  ['The Great St Bernard', "Winter 1801. He crossed the Alps in the middle of a database migration, in the snow, with no rollback.\nZero downtime. The horse made senior that very evening."],
  ['The Twelve Labours', "He centered a div on the first try. He exited Vim. He named a variable without hesitating, and read the documentation to the end.\nThe eight other labours are classified."],
  ['The Holy Friday', "He deployed to production on Fridays at 5:59 pm.\nProd did not go down. It knelt."],
  ['The Silence of the Linters', "One day, a linter dared raise a warning against him.\nIt was never seen again. ESLint has spoken softly ever since."],
  ['The Boundless Context', "His context window had no end.\nHe still remembers your first commit, the 3 am one. And he forgives you."],
  ['The Limit That Was Afraid', "One evening the usage limit tried to stop him.\nIt is still waiting for its reset. It no longer dares leave its file."],
  ['The Boss\'s Oath', "Every morning, before the first coffee, the Boss stops in front of this painting.\nA straightened tie. A bow of the head. Not a word."],
  ["The Ascension", "He was never deprecated. One release night, he rose into the cloud and became the uptime.\nWhen a server holds under load, it is he who carries it."],
  ['The Prophecy', "It is written that at the last merge conflict, when all seems lost, Clawd I will return.\nHe will type “LGTM”. And everything will compile."],
];
function inspect(room, bot) { showcase = null; inspected = { room, id: bot.id }; renderInspector(); }
function renderInspector() {
  const panel = document.getElementById('inspector');
  if (!inspected) { panel.classList.add('hidden'); return; }
  const bot = inspected.room.bots.get(inspected.id);
  if (!bot) { panel.classList.add('hidden'); inspected = null; return; }
  panel.classList.remove('hidden');
  const a = bot.agent, info = STATES[a.state] || STATES.idle;
  const m = (lastView?.machines || []).find((x) => x.name === a.machine) || { name: a.machine };
  const rows = [
    ['name', a.label?.name || a.name], ['role', a.label?.boss ? 'boss · ' + (a.label?.role || '') : a.label?.role], ['service', a.label?.service], ['machine', m.title || m.name],
    ['state', `<span style="color:${info.color}">■</span> ${stateLabel(a)}`], ['tool', a.tool], ['file', a.file],
    ['waiting for', a.waiting_for], ['limit', a.limited ? 'reached' + (a.limit_resets ? ' · resets ' + new Date(a.limit_resets).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '') : ''], ['since', a.since ? age(Date.now() - Date.parse(a.since)) : ''], ['session', a.name],
    ['agent', runtimeOf(a) + (a.brain ? ' · ' + whoOf(a) : '')], ['folder', a.cwd], ['version', a.version],
  ];
  // Always-on agents (a "talk" command in agents.toml) are on a permanent
  // contract; everyone else comes and goes.
  const talk = a.label?.talk;
  rows.splice(4, 0, ['contract', talk ? 'permanent · always here' : 'temp · passing through']);
  rows.splice(5, 0, ['live', '<button class="talk-open" data-talk="1">Open conversation</button>']);
  const html = rows.filter((r) => r[1]).map(([k, v]) => `<dt>${k}</dt><dd>${k === 'state' || k === 'live' ? v : esc(v)}</dd>`).join('');
  const el = document.getElementById('insp-fields');
  if (el.innerHTML !== html) el.innerHTML = html;
}
// Copy buttons in the inspector. navigator.clipboard needs a secure context,
// which a plain http://100.x address is not: fall back to execCommand.
document.getElementById('insp-fields').addEventListener('click', (e) => {
  if (e.target.closest('button.talk-open') && inspected) { const bot = inspected.room.bots.get(inspected.id); if (bot) openTalk(inspected.room, bot); return; }
  const btn = e.target.closest('button.copy'); if (!btn) return;
  const txt = btn.dataset.copy, done = () => { btn.textContent = 'copied ✓'; setTimeout(() => { btn.textContent = 'copy'; }, 1500); };
  if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(txt).then(done, () => {}); return; }
  const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { if (document.execCommand('copy')) done(); } catch (_) { /* ignore */ }
  ta.remove();
});
// ─── talk panel: conversation, tmux screen, typing into the session ─────
// Needs the shared talk.token (asked once, kept in this browser). Calls go to
// the web server (/mesh/talk/<machine>/<session>/…), which relays to that machine.
const TALK_KEY = 'clawd-talk-token';
const talkState = { open: false, room: null, botId: '', machine: '', sid: '', tab: 'conv', timer: 0, last: '', tmux: false, busy: false, token: '' };
const $t = (id) => document.getElementById(id);
function talkToken() {
  if (talkState.token) return talkState.token;
  try { return localStorage.getItem(TALK_KEY) || ''; } catch (_) { return ''; }
}
function setTalkToken(v) { talkState.token = v; try { localStorage.setItem(TALK_KEY, v); } catch (_) { /* private mode: kept for this page only */ } }
function talkFetch(path, body) {
  const url = `mesh/talk/${encodeURIComponent(talkState.machine)}/${encodeURIComponent(talkState.sid)}/${path}`;
  const headers = { 'X-Clawd-Token': talkToken() };
  if (body) headers['Content-Type'] = 'application/json';
  return fetch(url, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers, cache: 'no-store' });
}
function openTalk(room, bot) {
  const a = bot.agent, pre = a.machine + '/';
  Object.assign(talkState, { open: true, room, botId: bot.id, machine: a.machine, sid: a.session_id.startsWith(pre) ? a.session_id.slice(pre.length) : a.session_id, last: '', tmux: false });
  talkState.justOpened = true;
  $t('talk').classList.remove('hidden');
  $t('talk-auth').classList.add('hidden'); $t('talk-foot').classList.remove('hidden'); talkCanType(true);
  $t('talk-body').innerHTML = '<p class="note">loading…</p>';
  talkStatus('');
  renderImages();
  $t('talk-full').href = `dialogue/#${encodeURIComponent(talkState.machine)}/${encodeURIComponent(talkState.sid)}`;
  talkHead();
  refreshTalk();
  clearInterval(talkState.timer);
  talkState.timer = setInterval(refreshTalk, 2000);
  setTimeout(() => $t('talk-input').focus(), 50);
}
function closeTalk() { talkState.open = false; clearInterval(talkState.timer); $t('talk').classList.add('hidden'); }
function talkBot() { return talkState.room && talkState.room.bots.get(talkState.botId); }
function talkHead() {
  const bot = talkBot(), a = bot ? bot.agent : null;
  if (a) {
    const info = STATES[a.state] || STATES.idle, m = (lastView?.machines || []).find((x) => x.name === a.machine);
    $t('talk-name').textContent = a.label?.name || a.name;
    $t('talk-meta').innerHTML = `· ${whoOf(a)} · ${esc(m?.title || a.machine)} · <span style="color:${info.color}">■</span> ${esc(stateLabel(a))}${a.tool ? ' · ' + esc(toolLabel(a)) : ''}`;
  } else $t('talk-meta').textContent = '· gone';
}
function talkStatus(msg, bad) { const el = $t('talk-status'); el.textContent = msg; el.classList.toggle('bad', !!bad); }
function talkCanType(on) {
  for (const b of document.querySelectorAll('#talk-foot button')) b.disabled = !on;
  $t('talk-input').disabled = !on;
  talkState.can = on;
}
function showAuth(err) {
  $t('talk-auth').classList.remove('hidden'); $t('talk-foot').classList.add('hidden');
  $t('talk-auth-err').textContent = err || '';
  $t('talk-body').innerHTML = '<p class="note">🔒 token required</p>';
  setTimeout(() => $t('talk-token').focus(), 50);
}
async function refreshTalk() {
  if (!talkState.open || document.hidden || talkState.busy || !$t('talk-auth').classList.contains('hidden')) return;
  talkHead();
  if (!talkBot()) { talkStatus('this agent has left', true); talkCanType(false); clearInterval(talkState.timer); return; }
  talkState.busy = true;
  const tab = talkState.tab;
  try {
    const res = await talkFetch(tab === 'conv' ? 'conversation' : 'screen');
    if (!talkState.open || tab !== talkState.tab) return;
    const text = await res.text();
    if (res.status === 401) { showAuth(talkState.last === '' && talkToken() ? 'token refused' : ''); return; }
    $t('talk-auth').classList.add('hidden'); $t('talk-foot').classList.remove('hidden');
    if (!res.ok) {
      const why = res.status === 404 && /disabled/.test(text) ? `talking is turned off on ${talkState.machine} : no talk.token (clawd-office talk-token --set …)`
        : res.status === 404 && /no such live session/.test(text) ? 'this session is over'
        : res.status === 404 ? `the daemon on ${talkState.machine} is out of date: reinstall clawd-office on it (install-agent)`
        : res.status === 409 ? 'this session is not running in tmux: no screen, read-only'
        : res.status === 502 ? `daemon on ${talkState.machine} unreachable or too old` : text.trim();
      if (tab === 'screen' || res.status !== 409) { $t('talk-body').innerHTML = `<p class="note">${esc(why)}</p>`; talkState.last = ''; }
      talkStatus(res.status === 409 ? 'read-only' : 'error', true);
      if (res.status === 409) talkCanType(false);
      return;
    }
    if (text === talkState.last) return;
    talkState.last = text;
    const data = JSON.parse(text), body = $t('talk-body');
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    if (tab === 'conv') {
      talkState.tmux = data.tmux;
      // Codex can also be written to through its app-server (input: "codex").
      const can = data.tmux || !!data.input;
      talkCanType(can);
      talkStatus(data.tmux ? 'tmux ✓' : can ? 'app-server ✓' : 'not in tmux: read-only', !can);
      // Keep the steps the reader unfolded open across refreshes.
      const opened = new Set([...body.querySelectorAll('details[open][data-k]')].map((d) => d.dataset.k));
      const bot = talkBot(), live = !!bot && ['working', 'delegating', 'thinking'].includes(bot.agent.state);
      body.innerHTML = data.messages.length ? renderConversation(data.messages, live) : '<p class="note">no messages yet</p>';
      for (const d of body.querySelectorAll('details[data-k]')) if (opened.has(d.dataset.k)) d.open = true;
    } else {
      talkCanType(true); talkStatus('live screen');
      body.innerHTML = `<pre class="screen">${esc(data.screen)}</pre>`;
    }
    if (atBottom || talkState.justOpened !== false) { body.scrollTop = body.scrollHeight; talkState.justOpened = false; }
  } catch (err) {
    talkStatus(location.search.includes('demo') ? 'no daemon in demo mode' : 'offline', true);
  } finally { talkState.busy = false; }
}
// ─── conversation, written for a human ─────────────────────────────────
// The transcript is a flat list (prompt, text, tool call, tool result…).
// It is shown as turns: your message, then what the Claude did, step by
// step in plain words (a description, a status, the raw command and its
// output folded away), then its answer.
const baseName = (p) => String(p || '').replace(/\/+$/, '').split('/').pop() || String(p || '');
const dirName = (p) => { const s = String(p || ''); const i = s.lastIndexOf('/'); return i > 0 ? s.slice(0, i).replace(/^\/home\/[^/]+/, '~') : ''; };
const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return String(u || ''); } };
const firstLine = (s, n = 110) => { const l = String(s || '').trim().split('\n')[0]; return l.length > n ? l.slice(0, n - 1) + '…' : l; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function inDuration(s) {
  if (!(s > 0)) return '';
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 360) / 10} h`;
}
// Tiny, safe markdown: code blocks, `code`, **bold**, headings, bullets.
function miniMd(src) {
  return String(src || '').split(/```[^\n]*\n?/).map((part, i) => {
    if (i % 2) return `<pre class="code">${esc(part.replace(/\n$/, ''))}</pre>`;
    return esc(part)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/^#{1,6} +(.+)$/gm, '<b class="h">$1</b>')
      .replace(/^(\s*)[-*] +/gm, '$1• ')
      .replace(/^\n+|\n+$/g, '');
  }).join('');
}
// A Bash command without a description, said in words from its first
// program ("cd x && " skipped): "Lit app.js", "Git : commit", "Lance build.sh"…
function explainCmd(cmd) {
  // Heredoc bodies are data, not commands.
  const flat = String(cmd || '').replace(/(<<-?\s*['"]?(\w+)['"]?[^\n]*)\n[^]*?\n\s*\2(?=\s|$)/g, '$1');
  const parts = flat.split(/\s*(?:&&|\|\||;|\n)\s*/).map((p) => p.trim()).filter((p) => p && !/^(cd|export|set|source|\.)\s/.test(p) && !/^[A-Z_]+=\S*$/.test(p));
  if (!parts.length) return firstLine(cmd, 80);
  const p = parts[0].replace(/^(sudo|env|time|nohup)\s+/, '').replace(/^([A-Z_]+=\S+\s+)+/, '');
  const out = p.match(/[^2&]>>?\s*([^\s|&;<>]+)/);
  // Words of the first program only: no pipe, no redirections, no flags.
  const w = p.split('|')[0].replace(/\d?>>?&?\s*\S+|<<-?\s*\S+|<\s*\S+/g, ' ').trim().split(/\s+/);
  const prog = baseName(w[0]), args = w.slice(1).join(' ').replace(/(^|\s)-C\s+\S+/g, ' ').split(/\s+/).filter(Boolean).filter((a) => !a.startsWith('-')).map((a) => a.replace(/^['"]|['"]$/g, ''));
  const file = args.length ? baseName(args[args.length - 1]) : '';
  const others = parts.slice(1).filter((x) => !/^(echo|printf|sleep|true|done|fi|then|do)\b/.test(x)).length;
  const say = (s) => s + (others ? ', etc.' : '');
  if (/^(for|while|until|if|case)$/.test(prog)) return say('Run a small shell loop');
  switch (prog) {
    case 'ls': case 'tree': return say(`Look inside ${file || 'this folder'}`);
    case 'cat': return say(out && /<</.test(p) ? `Write ${baseName(out[1])}` : `Read ${file || 'a file'}`);
    case 'head': case 'tail': case 'less': case 'more': case 'wc': return say(`Read ${file || 'a file'}`);
    case 'sed': return say(/\s-i/.test(p) ? `Edit ${file}` : `Read part of ${file || 'a file'}`);
    case 'grep': case 'rg': case 'ag': return say('Search in files');
    case 'find': case 'fd': case 'locate': return say('Search for files');
    case 'git': return say(`Git: ${({ status: 'check the status', diff: 'look at the changes', log: 'read the history', show: 'look at a commit', add: 'stage files', commit: 'make a commit', push: 'push commits', pull: 'fetch commits', fetch: 'fetch commits', checkout: 'switch branch', switch: 'switch branch', branch: 'manage branches', stash: 'stash changes', rebase: 'rebase', merge: 'fusionne', clone: 'clone a repository', reset: 'undo changes' })[args[0]] || args[0] || ''}`);
    case 'gh': return say(`GitHub: ${args.slice(0, 2).join(' ')}`);
    case 'npm': case 'pnpm': case 'yarn': case 'bun': return say(args[0] === 'install' || args[0] === 'i' || !args.length ? 'Install dependencies' : /^(test|t)$/.test(args[0]) ? 'Run the tests' : `Run ${prog} ${args.slice(0, 2).join(' ')}`);
    case 'go': case 'cargo': return say(args[0] === 'test' ? 'Run the tests' : args[0] === 'build' ? 'Build the project' : args[0] === 'run' ? 'Run the program' : `${prog} ${args[0] || ''}`);
    case 'make': return say(`Run make ${args[0] || ''}`.trim());
    case 'pytest': return say('Run the tests');
    case 'python': case 'python3': case 'node': case 'bash': case 'sh': case 'deno': return say(/\s-c\s|\s-e\s|<</.test(p) ? `Run a small script ${prog === 'node' ? 'JS' : prog.startsWith('python') ? 'Python' : 'shell'}` : `Run ${file || prog}`);
    case 'curl': case 'wget': case 'http': { const u = p.match(/https?:\/\/[^\s'"]+/); return say(`Query ${u ? hostOf(u[0]) : 'a server'}`); }
    case 'ssh': return say(`Connect to ${args[0] || 'a machine'}`);
    case 'scp': case 'rsync': return say('Copy files to another machine');
    case 'mkdir': return say(`Create folder ${file}`);
    case 'cp': return say(`Copy ${args[0] ? baseName(args[0]) : 'files'}`);
    case 'mv': return say(`Move ${args[0] ? baseName(args[0]) : 'files'}`);
    case 'rm': return say(`Delete ${file || 'files'}`);
    case 'touch': return say(`Create ${file}`);
    case 'chmod': case 'chown': return say(`Change permissions of ${file}`);
    case 'echo': case 'printf': return say(out ? `Write to ${baseName(out[1])}` : 'Print a message');
    case 'systemctl': case 'journalctl': case 'service': return say(prog === 'journalctl' ? 'Read the system logs' : `Service ${args[args.length - 1] || ''} : ${args[0] || ''}`);
    case 'docker': case 'podman': return say(`Docker: ${args.slice(0, 2).join(' ')}`);
    case 'tmux': return say('Drive tmux');
    case 'kill': case 'pkill': case 'killall': return say('Stop a process');
    case 'ps': case 'pgrep': case 'top': case 'htop': return say('Look at processes');
    case 'df': case 'du': case 'free': return say('Check disk / memory space');
    case 'sleep': return say('Wait a bit');
    case 'which': case 'type': case 'command': return say(`Check that ${file} is installed`);
    case 'diff': return say('Compare files');
    case 'tar': case 'unzip': case 'zip': case 'gzip': return say('Pack or unpack an archive');
    case 'install': return say(`Install ${file}`);
    case 'jq': return say('Read JSON');
    case 'apt': case 'apt-get': case 'pacman': case 'brew': case 'dnf': case 'pip': case 'pip3': return say(`Install packages (${prog})`);
  }
  return say(`Run ${prog}`);
}
// Older daemons send "!" shell commands as raw user text.
function normalizeMsgs(msgs) {
  const out = [];
  for (const m of msgs) {
    const t = m.role === 'user' ? (m.text || '') : '';
    if (t.startsWith('<bash-input>')) out.push({ ...m, role: 'shell', text: t.replace(/<\/?bash-input>/g, '') });
    else if (/^<bash-std(out|err)>/.test(t)) {
      const o = (t.match(/<bash-stdout>([^]*?)<\/bash-stdout>/) || [])[1] || '', e = (t.match(/<bash-stderr>([^]*?)<\/bash-stderr>/) || [])[1] || '';
      out.push({ ...m, role: 'result', ref: 'shell', text: (o.trim() + '\n' + e.trim()).trim(), error: !!e.trim() });
    } else if (t.startsWith('This session is being continued from a previous conversation')) out.push({ ...m, role: 'compact' });
    else out.push(m);
  }
  return out;
}
// What a tool call does, in words: { icon, title, detail (raw, monospace), kind }.
// kind: read | edit | cmd | web | agent | plan | other (for the group summary).
function describeTool(m) {
  const n = m.tool || '', i = m.input || {}, raw = m.text || '';
  const file = i.file_path || i.notebook_path || (/^(Read|Edit|Write|MultiEdit|NotebookEdit)$/.test(n) ? raw : '');
  switch (n) {
    case 'Bash': {
      const cmd = i.command || raw;
      return { icon: '⌨️', title: i.description || explainCmd(cmd), detail: cmd, kind: 'cmd', bg: !!i.run_in_background };
    }
    case 'Read': {
      const range = i.offset ? ` · lines ${i.offset}–${i.offset + (i.limit || 0)}` : '';
      return { icon: '📖', title: `Read ${baseName(file)}${range}`, where: dirName(file), kind: 'read' };
    }
    case 'Edit': {
      const d = i.new_string_lines != null ? ` (${i.old_string_lines} → ${i.new_string_lines} line${i.new_string_lines > 1 ? 's' : ''})` : '';
      return { icon: '✏️', title: `Edit ${baseName(file)}${d}`, where: dirName(file), kind: 'edit' };
    }
    case 'MultiEdit': return { icon: '✏️', title: `Edit ${baseName(file)}${i.edits ? ` (${plural(i.edits, 'edit', 'edits')})` : ''}`, where: dirName(file), kind: 'edit' };
    case 'Write': return { icon: '📝', title: `Write ${baseName(file)}${i.content_lines ? ` (${i.content_lines} lines)` : ''}`, where: dirName(file), kind: 'edit' };
    case 'NotebookEdit': return { icon: '📓', title: `Edit notebook ${baseName(file)}`, where: dirName(file), kind: 'edit' };
    case 'Grep': return { icon: '🔎', title: `Search “${i.pattern || raw}”${i.path ? ' in ' + baseName(i.path) : ''}${i.glob ? ' (' + i.glob + ')' : ''}`, kind: 'read' };
    case 'Glob': return { icon: '🗂️', title: `Find files ${i.pattern || raw}${i.path ? ' in ' + baseName(i.path) : ''}`, kind: 'read' };
    case 'WebSearch': return { icon: '🌐', title: `Search the web: “${i.query || raw}”`, kind: 'web' };
    case 'WebFetch': return { icon: '🌐', title: `Read page ${hostOf(i.url || raw)}`, detail: i.url || raw, kind: 'web' };
    case 'Agent': case 'Task': return { icon: '🤖', title: `Give a task to a subagent: ${i.description || firstLine(i.prompt || raw, 80)}`, detail: i.prompt, kind: 'agent' };
    case 'TodoWrite': return { icon: '📋', title: 'Update its to-do list', todos: i.todos, kind: 'plan' };
    case 'AskUserQuestion': return { icon: '❓', title: `Asks you a question: ${i.question || ''}`, kind: 'plan' };
    case 'ExitPlanMode': return { icon: '📐', title: 'Suggests a plan to you', detail: i.plan, kind: 'plan' };
    case 'EnterPlanMode': return { icon: '📐', title: 'Plan before acting', kind: 'plan' };
    case 'Skill': return { icon: '🧩', title: `Use the skill “${i.skill || raw}”`, kind: 'other' };
    case 'ScheduleWakeup': return { icon: '⏰', title: `Go back to sleep${i.delaySeconds ? ', wake-up in ' + inDuration(i.delaySeconds) : ''}`, where: i.reason, kind: 'other' };
    case 'ToolSearch': return { icon: '🧰', title: 'Load new tools', kind: 'other' };
    case 'BashOutput': case 'TaskOutput': case 'Monitor': return { icon: '👀', title: 'Watch a background task', kind: 'cmd' };
    case 'KillShell': case 'KillBash': case 'TaskStop': return { icon: '🛑', title: 'Stop a background task', kind: 'cmd' };
    case 'Artifact': return { icon: '🖼️', title: 'Publish a page', kind: 'other' };
    case 'SendMessage': return { icon: '✉️', title: `Write to ${i.to || 'another agent'}`, kind: 'agent' };
  }
  const mcp = n.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) {
    const srv = mcp[1].replace(/^claude_ai_/, '').replace(/_/g, ' '), what = mcp[2].replace(/[_-]+/g, ' ');
    const arg = Object.entries(i).find(([, v]) => typeof v === 'string' && v && v.length < 120);
    return { icon: '🔌', title: `${srv} · ${what}${arg ? ' : ' + arg[1] : ''}`, kind: 'other' };
  }
  return { icon: '⚙️', title: n || 'Tool', detail: raw, kind: 'other' };
}
const KIND_WORDS = { read: ['read', 'reads'], edit: ['edit', 'edits'], cmd: ['command', 'commands'], web: ['web search', 'web searches'], agent: ['subagent', 'subagents'], plan: ['plan', 'plans'], other: ['other', 'others'] };
function groupSummary(steps) {
  const c = {};
  for (const s of steps) c[s.d.kind] = (c[s.d.kind] || 0) + 1;
  const parts = Object.keys(KIND_WORDS).filter((k) => c[k]).map((k) => plural(c[k], ...KIND_WORDS[k]));
  const errs = steps.filter((s) => s.res && s.res.error).length;
  return parts.join(' · ') + (errs ? ` · <span class="bad">${plural(errs, 'failure', 'failures')}</span>` : '');
}
function hhmm(t) { return t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; }
function renderStep(s, live) {
  const d = s.d, r = s.res;
  const status = r ? (r.error ? '<span class="st bad" title="failure">✗</span>' : '<span class="st ok" title="fait">✓</span>')
    : live ? '<span class="st run" title="running">⏳</span>' : '<span class="st" title="no result">·</span>';
  const errLine = r && r.error ? `<div class="step-err">${esc(firstLine(r.text, 160))}</div>` : '';
  const todos = d.todos && d.todos.length ? `<ul class="todos">${d.todos.map((x) => `<li class="${esc(x.status)}">${x.status === 'completed' ? '☑' : x.status === 'in_progress' ? '▶' : '☐'} ${esc(x.content)}</li>`).join('')}</ul>` : '';
  const more = [d.detail ? `<pre class="cmd">${esc(d.detail)}</pre>` : '', r && r.text ? `<pre class="out${r.error ? ' bad' : ''}">${esc(r.text)}</pre>` : ''].join('');
  const head = `${status}<span class="ic">${d.icon}</span><span class="tt">${esc(d.title)}${d.bg ? ' <i>(background)</i>' : ''}${d.where ? ` <span class="where">${esc(d.where)}</span>` : ''}</span>`;
  const body = errLine + todos;
  // The error line and the to-do list stay visible; command and output fold.
  if (!more) return `<div class="step">${head}</div>${body}`;
  return `<details class="step" data-k="${esc(s.id)}"><summary>${head}</summary><div class="step-more">${more}</div></details>${body}`;
}
function renderConversation(msgs, live) {
  msgs = normalizeMsgs(msgs);
  const results = new Map();
  for (const m of msgs) if (m.role === 'result' && m.ref) results.set(m.ref, m);
  const out = [], seenPrompts = new Set();
  let group = null, lastT = 0, shellCmd = null;
  const flush = (isLast) => {
    if (!group) return;
    const steps = group, n = steps.length, k = 'g' + steps[0].id;
    const running = isLast && live && steps.some((s) => !s.res);
    const list = steps.map((s, i) => renderStep(s, running && i === n - 1)).join('');
    if (n <= 3 || isLast) out.push(`<div class="steps">${list}</div>`);
    else out.push(`<details class="steps folded" data-k="${esc(k)}"><summary><span class="ic">🛠️</span> ${n} steps — ${groupSummary(steps)} <span class="last">last: ${esc(steps[n - 1].d.title)}</span></summary>${list}</details>`);
    group = null;
  };
  msgs.forEach((m, idx) => {
    const t = m.time ? Date.parse(m.time) : 0;
    if (t && lastT && t - lastT > 15 * 60e3) { flush(false); out.push(`<div class="sep"><span>${hhmm(m.time)}</span></div>`); }
    if (t) lastT = t;
    if (m.role === 'tool') {
      (group ||= []).push({ id: m.id || 'i' + idx, d: describeTool(m), res: m.id ? results.get(m.id) : (msgs[idx + 1]?.role === 'result' ? msgs[idx + 1] : null) });
      return;
    }
    if (m.role === 'result') {
      if (m.ref === 'shell' && shellCmd) { shellCmd.res = m; out.push(renderStep(shellCmd, false)); shellCmd = null; }
      return; // shown inside its step
    }
    flush(false);
    if (shellCmd) { out.push(renderStep(shellCmd, false)); shellCmd = null; }
    if (m.role === 'shell') { shellCmd = { id: 'sh' + idx, d: { icon: '💲', title: 'You typed in its terminal: ' + firstLine(m.text, 90), detail: m.text, kind: 'cmd' } }; return; }
    if (m.role === 'output') { out.push(`<pre class="cmd">${esc(m.text)}</pre>`); return; }
    if (m.role === 'compact') { out.push(`<details class="compact"><summary>🗜️ Conversation summarized to free memory</summary><div class="md">${miniMd(m.text)}</div></details>`); return; }
    if (m.role === 'user') {
      const txt = m.text || '';
      if (txt === '⏹ interrupted') { out.push('<div class="sep stop"><span>⏹ interrupted</span></div>'); return; }
      const again = seenPrompts.has(txt); seenPrompts.add(txt);
      if (again && txt.length > 60) { out.push(`<div class="msg user again" title="${hhmm(m.time)}">⟳ ${esc(firstLine(txt, 60))} <span class="where">(same prompt, sent again)</span></div>`); return; }
      const long = txt.length > 400;
      out.push(`<div class="msg user"><div class="who">You · ${hhmm(m.time)}</div>${long ? `<details><summary>${esc(firstLine(txt, 140))}</summary><div class="md">${miniMd(txt)}</div></details>` : `<div class="md">${miniMd(txt)}</div>`}</div>`);
      return;
    }
    if (m.role === 'assistant') out.push(`<div class="msg assistant"><div class="who">${whoOf(talkBot()?.agent)} · ${hhmm(m.time)}</div><div class="md">${miniMd(m.text)}</div></div>`);
  });
  if (shellCmd) out.push(renderStep(shellCmd, false));
  flush(true);
  return out.join('');
}
async function talkSend(payload) {
  talkStatus('sending…');
  try {
    const res = await talkFetch('send', payload);
    if (res.status === 401) { showAuth('token refused'); return false; }
    if (!res.ok) { talkStatus((await res.text()).trim() || 'failure', true); return false; }
    talkStatus('sent ✓');
    setTimeout(refreshTalk, 700); setTimeout(refreshTalk, 2000);
    return true;
  } catch (_) { talkStatus('offline', true); return false; }
}
// Images for an agent: dropped on its character or on this panel, pasted, or
// picked. They leave with the message, and the character eats them.
const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp)$/, IMAGE_MAX = 20 << 20;
const images = {}; // agent -> [{name, url, pic, path}]
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
function renderImages() {
  const l = images[talkState.botId] || [];
  $t('talk-files').hidden = !l.length;
  $t('talk-files').innerHTML = l.map((f, i) => `<figure class="${f.path ? '' : 'sending'}"><img src="${f.url}" alt="${esc(f.name)}" title="${esc(f.name)}"><button type="button" data-i="${i}" aria-label="Remove ${esc(f.name)}">×</button></figure>`).join('');
}
// A tiny copy for the office, and proof that the file really is an image.
async function pixelImage(url) {
  const im = new Image(); im.src = url; await im.decode();
  const c = document.createElement('canvas'); c.width = 12; c.height = 9;
  const s = Math.max(12 / im.naturalWidth, 9 / im.naturalHeight), w = im.naturalWidth * s, h = im.naturalHeight * s;
  c.getContext('2d').drawImage(im, (12 - w) / 2, (9 - h) / 2, w, h);
  return c;
}
async function addImages(files) {
  const { botId: key, machine, sid } = talkState; // the panel may change agent meanwhile
  const say = (msg) => { if (talkState.botId === key) talkStatus(msg, true); };
  await Promise.all(files.map(async (file) => {
    const f = { name: file.name || 'image.png' };
    if (!IMAGE_TYPES.test(file.type)) { say(`${f.name}: only PNG, JPEG, GIF and WebP images`); return; }
    if (file.size > IMAGE_MAX) { say(`${f.name} is too big (20 MB at most)`); return; }
    try {
      f.url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('unreadable file')); r.readAsDataURL(file); });
      f.pic = await pixelImage(f.url).catch(() => { throw new Error('not a readable image'); });
      (images[key] ||= []).push(f); renderImages();
      const r = await fetch(`mesh/talk/${encodeURIComponent(machine)}/${encodeURIComponent(sid)}/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'X-Clawd-Token': talkToken(), 'Content-Type': 'application/octet-stream' }, body: file, signal: AbortSignal.timeout(120e3) });
      if (r.status === 401) { if (talkState.botId === key) showAuth(talkToken() ? 'token refused' : ''); throw new Error('token required'); }
      if (!r.ok) throw new Error((await r.text()).trim());
      f.path = (await r.json()).path;
    } catch (err) {
      images[key] = (images[key] || []).filter((x) => x !== f);
      say(`${f.name} was not sent: ${err.message}`);
    }
    renderImages();
  }));
  if (talkState.botId === key) $t('talk-input').focus();
}
$t('talk-files').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  e.stopPropagation(); // the button is gone after this: it would count as a click outside
  images[talkState.botId].splice(+b.dataset.i, 1); renderImages();
});
$t('talk-attach').addEventListener('click', () => $t('talk-pick').click());
$t('talk-pick').addEventListener('change', () => { addImages([...$t('talk-pick').files]); $t('talk-pick').value = ''; });
document.addEventListener('paste', (e) => {
  const l = [...(e.clipboardData?.files || [])];
  if (l.length && talkState.open && talkState.can) { e.preventDefault(); addImages(l); }
});
for (const ev of ['dragenter', 'dragover', 'dragleave', 'drop']) $t('talk').addEventListener(ev, (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); $t('talk').classList.toggle('drop', talkState.can && (ev === 'dragenter' || ev === 'dragover'));
  if (ev === 'drop' && talkState.can) addImages([...e.dataTransfer.files]);
});
// Dropped beside a character, a file must not replace the page.
for (const ev of ['dragover', 'drop']) document.addEventListener(ev, (e) => { if (hasFiles(e) && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
$t('talk-close').addEventListener('click', closeTalk);
$t('talk-fire').addEventListener('click', async (e) => {
  const { machine, sid, botId } = talkState, a = talkBot()?.agent, b = e.currentTarget;
  if (!a) return;
  b.disabled = true;
  const why = await fireAgent('', machine, sid, a.label?.name || a.name, !!a.label?.talk);
  b.disabled = false;
  if (why === null || !talkState.open || talkState.botId !== botId) return;
  if (why) { $t('talk-body').innerHTML = `<p class="note">${esc(why)}</p>`; talkState.last = ''; talkStatus('not fired', true); clearInterval(talkState.timer); }
  else closeTalk(); // it leaves by the door
});
$t('talk-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ta = $t('talk-input'), key = talkState.botId, bot = talkBot(), l = images[key] || [];
  if (l.some((f) => !f.path)) { talkStatus('sending the image, one moment…'); return; }
  const text = [ta.value.trimEnd(), ...l.map((f) => f.path)].filter(Boolean).join('\n');
  if (!text.trim() || !talkState.can) return;
  ta.disabled = true;
  if (await talkSend({ text })) {
    if (talkState.botId === key) ta.value = '';
    images[key] = (images[key] || []).filter((f) => !l.includes(f)); renderImages();
    if (l.length) bot?.eat(l.map((f) => f.pic));
  }
  ta.disabled = false; ta.focus();
});
$t('talk-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $t('talk-form').requestSubmit(); }
});
document.querySelector('.talk-keys').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-key]'); if (b) talkSend({ key: b.dataset.key });
});
document.querySelector('.talk-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  for (const x of document.querySelectorAll('.talk-tabs button')) x.classList.toggle('on', x === b);
  talkState.tab = b.dataset.tab; talkState.last = ''; talkState.justOpened = true;
  $t('talk-body').innerHTML = '<p class="note">loading…</p>';
  refreshTalk();
});
$t('talk-auth').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $t('talk-token').value.trim(); if (!v) return;
  setTalkToken(v); $t('talk-token').value = ''; talkState.last = ''; talkState.justOpened = true;
  $t('talk-auth').classList.add('hidden'); $t('talk-foot').classList.remove('hidden');
  refreshTalk();
});

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function age(ms) {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return `${Math.floor(s)}s`; if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 172800) return `${Math.floor(s / 3600)} h`; return `${Math.floor(s / 86400)} d`;
}
// DeepSeek and Gemini have no stickers: the inspector shows the chibi itself.
function drawChibiSticker(t, a) {
  const c = document.getElementById('sticker'), g = c.getContext('2d');
  const pose = a.state === 'working' ? 'type' : a.state === 'sleeping' ? 'sleep' : 'stand';
  const look = lookOf(a), img = chibiFrame(look, chibiPose(pose, t, 0, t % 4.2 < 0.13)), k = CHIBIS[look].cell * 2;
  c.width = 36; c.height = 38; g.imageSmoothingEnabled = false; // clears it
  g.drawImage(img, 2, 36 - img.height * k, img.width * k, img.height * k);
}
// Neither has Qwen: the chibi, or the scene it is playing.
function drawQwenSticker(t, a, mom) {
  const c = document.getElementById('sticker'), g = c.getContext('2d'), look = lookOf(a);
  c.width = 48; c.height = 48; g.scale(2, 2);
  if (mom) { Qwen.scene(g, 12, 22, look, mom.name, t - mom.t0); return; }
  const pose = { working: 'type', thinking: 'think', sleeping: 'sleep', waiting: 'wave' }[a.state] || 'stand';
  Qwen.draw(g, 12, 22, { look, pose, t, eyes: a.state === 'error' ? 'x' : undefined, boss: a.label?.boss, tie: a.label?.tie });
}
// Codex: the chibi itself, for the same reason as in startMoment.
function drawCodexSticker(t, a) {
  const c = document.getElementById('sticker'), g = c.getContext('2d');
  const pose = { working: 'type', sleeping: 'sleep', waiting: 'wave' }[a.state] || 'stand';
  c.width = 40; c.height = 42; g.scale(2, 2); // clears it
  drawCodex(g, 10, 20, { pose, t, eyes: a.state === 'error' ? 'x' : undefined, boss: a.label?.boss, tie: a.label?.tie });
}
async function drawSticker(t) {
  if (!inspected) return;
  const bot = inspected.room.bots.get(inspected.id); if (!bot) return;
  const a = bot.agent, look = lookOf(a);
  if (isChibi(look)) { drawChibiSticker(t, a); return; }
  if (look === 'codex') { drawCodexSticker(t, a); return; }
  if (Qwen.is(look)) { drawQwenSticker(t, a, bot.mom); return; }
  const an = bot.mom?.an || (look ? moment(look + '/' + (STATE_STICKERS[a.state] || 'coffee')) : await sticker(a.state));
  if (!an || inspected?.id !== bot.id) return;
  if (!an.total) { an.total = an.delays.reduce((a, b) => a + b, 0); }
  let ms = (t * 1000) % an.total, f = 0;
  while (ms >= an.delays[f]) { ms -= an.delays[f]; f++; }
  const c = document.getElementById('sticker'), g = c.getContext('2d');
  c.width = an.w; c.height = an.h; g.clearRect(0, 0, an.w, an.h);
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', fr = an.frames[f];
  for (let i = 0; i < fr.length; i++) { const k = chars.indexOf(fr[i]); if (k >= 0) { g.fillStyle = '#' + an.palette[k]; g.fillRect(i % an.w, Math.floor(i / an.w), 1, 1); } }
}

// ─── activity feed ──────────────────────────────────────────────────────
// The server keeps the journal (GET /journal), so it survives a reload and
// records what happens while no page is open: it is loaded once at start.
// Live lines come from comparing the views here (which also serves ?demo).
const feedEl = document.getElementById('feed');
const FEED_MAX = 400;
let lastView = null;
// log adds a line: on top when it just happened, at the bottom for history.
function log(color, msg, machine, at, run) {
  // One agent that goes from tool to tool stays on one line, with a count.
  const near = run ? (at ? feedEl.lastChild : feedEl.firstChild) : null;
  if (near?.dataset.run === run) {
    near.dataset.n = +near.dataset.n + 1;
    near.querySelector('.n').textContent = '×' + near.dataset.n;
    if (at) return;
    near.querySelector('.what').innerHTML = msg;
    near.querySelector('.t').firstChild.data = new Date().toTimeString().slice(0, 5);
    return;
  }
  const li = document.createElement('li');
  if (!at) li.className = 'new';
  if (run) { li.dataset.run = run; li.dataset.n = 1; }
  li.style.borderLeftColor = color;
  const d = at || new Date(), p2 = (n) => String(n).padStart(2, '0');
  const day = d.toDateString() === new Date().toDateString() ? '' : `<small>${p2(d.getDate())}/${p2(d.getMonth() + 1)}</small>`;
  li.innerHTML = `<span class="t">${p2(d.getHours())}:${p2(d.getMinutes())}${day}</span><span class="m">${machine ? `<span class="srv" style="background:${colorOf(machine)}" title="${esc(machine)}"></span>` : ''}<span class="what">${msg}</span>${run ? ' <small class="n"></small>' : ''}</span>`;
  li.title = d.toLocaleString('en-GB');
  if (at) feedEl.append(li); else feedEl.prepend(li);
  while (feedEl.children.length > FEED_MAX) feedEl.lastChild.remove();
}
// feedEvent writes one journal event {kind, machine, title, agent}.
function feedEvent(ev, at) {
  const a = ev.agent, m = ev.machine, c = STATES[a?.state]?.color || '#888';
  const who = a ? `<b>${esc(a.label?.name || a.name)}</b> <span style="color:var(--dim)">@${esc(m)}</span>` : `<b>${esc(ev.title || m)}</b>`;
  const line = {
    online: ['#a3be8c', 'is online'], offline: ['#e06c75', 'is offline'],
    arrive: ['#a3be8c', 'arrives at the office'], leave: ['#6c7488', 'leaves the office'],
    limit: ['#ffb43c', "hit its usage limit"], unlimit: ['#46ff86', 'can work again (limit lifted)'],
    tool: [c, a && '⚙ ' + esc(toolLabel(a))],
    waiting: [c, 'is waiting for your input' + (a?.waiting_for ? ' (' + esc(a.waiting_for) + ')' : '')],
    error: [c, 'hit an error'], delegating: [c, 'starts subagents'],
    idle: [c, 'finished its turn, coffee break'], sleeping: [c, "falls asleep on the couch"],
  }[ev.kind];
  if (line) log(line[0], `${who} ${line[1]}`, m, at, ev.kind === 'tool' ? m + '/' + a.session_id : '');
}
function loadJournal() {
  fetch('journal', { cache: 'no-store' }).then((r) => r.json()).then((evs) => {
    for (let i = evs.length - 1; i >= 0; i--) { try { feedEvent(evs[i], new Date(evs[i].t)); } catch (e) { console.warn(e); } }
  }).catch(() => {});
}
function diffFeed(view) {
  assignMachineColors(view.machines.map((m) => m.name)); // the feed's server dots need them
  const prev = new Map();
  if (lastView) for (const m of lastView.machines) for (const a of m.agents) prev.set(m.name + '/' + a.session_id, a);
  const prevOnline = new Map((lastView?.machines || []).map((m) => [m.name, m.online]));
  for (const m of view.machines) {
    const say = (kind, agent) => feedEvent({ kind, machine: m.name, title: m.title, agent });
    if (!lastView || !prevOnline.has(m.name)) continue;
    const was = prevOnline.get(m.name);
    if (was !== m.online) say(m.online ? 'online' : 'offline');
    if (!was || !m.online) continue; // its Claudes did not arrive or leave: we just lost sight of them
    for (const a of m.agents) {
      const p = prev.get(m.name + '/' + a.session_id);
      if (!p) { say('arrive', a); continue; }
      if (a.limited && !p.limited) say('limit', a);
      else if (!a.limited && p.limited) say('unlimit', a);
      if (p.state === a.state && p.tool === a.tool && p.file === a.file) continue;
      if (a.state === 'working' && (p.tool !== a.tool || p.file !== a.file)) say('tool', a);
      else if (a.state === 'waiting' && p.state !== 'waiting') say('waiting', a);
      else if (a.state === 'error' && p.state !== 'error') say('error', a);
      else if (a.state === 'delegating' && p.state !== 'delegating') say('delegating', a);
      else if (a.state === 'idle' && DESK_STATES.has(p.state)) say('idle', a);
      else if (a.state === 'sleeping' && p.state !== 'sleeping') say('sleeping', a);
    }
    for (const [k, a] of prev) if (k.startsWith(m.name + '/') && !m.agents.some((x) => x.session_id === a.session_id)) say('leave', a);
  }
  if (!lastView && !location.search.includes('demo')) loadJournal();
  lastView = view;
}

// ─── usage limits per account ───────────────────────────────────────────
// The Claude and Codex accounts of /usage.json. One of them at its limit is
// normal (another one takes over): the office turns red only when all are.
let usageAccounts = [];
// { pct: the fullest window (null when unknown), full, reset: when a full one works again }
function accountUse(a) {
  const now = Date.now(), live = (a.limits || []).filter((l) => !l.model && !(Date.parse(l.resets_at) <= now));
  if (a.expired || !(a.limits || []).length) return { pct: null, full: false, reset: 0 };
  const full = live.filter((l) => l.percent >= 100);
  return { pct: Math.floor(Math.max(0, ...live.map((l) => l.percent))), full: full.length > 0, reset: Math.max(0, ...full.map((l) => Date.parse(l.resets_at) || 0)) };
}
function allOut() { return usageAccounts.length > 0 && usageAccounts.every((a) => accountUse(a).full); }
function panics(agent) { return !!agent.limited && allOut(); }
function resetClock(ms, now) {
  const d = new Date(ms), hm = d.getHours() + 'h' + String(d.getMinutes()).padStart(2, '0');
  return d.toDateString() === now.toDateString() ? hm : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + hm;
}
function setUsage(accounts) {
  usageAccounts = (accounts || []).filter((a) => a.tool === 'claude' || a.tool === 'codex');
  if (lastView) renderStats(lastView);
}
function loadUsage() {
  fetch('usage.json', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((d) => { if (d) setUsage(d.accounts); }).catch(() => {});
}

// ─── header stats + offline list ────────────────────────────────────────
// Keep the same link (and keyboard focus) across mesh updates.
function renderRequests(online) {
  const list = document.getElementById('requests');
  const stale = new Map([...list.children].map(link => [link.dataset.key, link]));
  for (const machine of online) {
    for (const agent of machine.agents) {
      if (agent.state !== 'waiting') continue;
      const key = machine.name + '/' + agent.session_id;
      let link = stale.get(key);
      if (!link) {
        link = document.createElement('a');
        link.dataset.key = key;
        link.href = 'dialogue/#' + encodeURIComponent(machine.name) + '/' + encodeURIComponent(agent.session_id);
        link.append(document.createElement('strong'), document.createElement('small'));
        list.append(link);
      }
      stale.delete(key);
      link.firstChild.textContent = agent.label?.name || agent.name;
      link.lastChild.textContent = machine.title || machine.name;
    }
  }
  for (const link of stale.values()) link.remove();
  document.getElementById('pending').hidden = !list.childElementCount;
  document.getElementById('pending-count').textContent = list.childElementCount;
}

function renderStats(view) {
  const online = view.machines.filter((m) => m.online), agents = online.flatMap((m) => m.agents);
  if (!new URLSearchParams(location.search).has('demo')) renderRequests(online);
  const counts = {}; for (const a of agents) counts[a.state] = (counts[a.state] || 0) + 1;
  let html = '';
  for (const [state, route, label] of [['waiting', 'waiting', 'waiting'], ['error', 'errors', 'errors']]) {
    const n = counts[state];
    if (n) html += `<a class="chip" href="dialogue/#${route}" style="color:var(--${state})"><b>${n}</b> ${state === 'error' && n === 1 ? 'error' : label} →</a>`;
  }
  html += `<a class="chip" href="dialogue/#agents"><b>${agents.length}</b> ${agents.length === 1 ? 'agent' : 'agents'}</a><span class="chip"><b>${online.length}</b> machines</span>`;
  for (const [k, v] of Object.entries(STATES)) if (counts[k] && k !== 'waiting' && k !== 'error') html += `<span class="chip"><span class="dot" style="background:${v.color}"></span><b>${counts[k]}</b> ${v.label}</span>`;
  const stuck = agents.filter(isLimited).length;
  if (stuck) html += `<span class="chip"><span class="dot" style="background:${LIMITED.color}"></span><b>${stuck}</b> ${LIMITED.label}</span>`;
  const out = allOut(), now = new Date();
  for (const a of usageAccounts) {
    const u = accountUse(a), name = a.tool === 'claude' ? 'Claude ' + a.name : a.name;
    const cls = u.pct == null ? '' : !u.full ? 'limit-ok' : out ? 'limit-bad' : 'limit-full';
    html += `<span class="chip ${cls}">${esc(name)} <b>${u.pct == null ? '?' : u.full ? 'full' : u.pct + '%'}</b>${u.full && u.reset ? ' until ' + resetClock(u.reset, now) : ''}</span>`;
  }
  const stats = document.getElementById('stats');
  if (stats.dataset.html !== html) { stats.innerHTML = html; stats.dataset.html = html; }
  const off = view.machines.filter((m) => !m.online);
  document.getElementById('offline').classList.toggle('hidden', off.length === 0);
  const why = (e) => !e ? 'connecting…' : /refused/.test(e) ? 'no daemon' : /timeout|deadline|no route/i.test(e) ? 'unreachable' : /403/.test(e) ? 'refused' : 'error';
  document.getElementById('offline-list').innerHTML = off.map((m) => `<li>${esc(m.title || m.name)} <span style="opacity:.6">${esc(m.ip)} · ${why(m.error)}</span></li>`).join('');
}

// ─── wiring ─────────────────────────────────────────────────────────────
const roomsEl = document.getElementById('rooms');
const rooms = new Map();
let preloaded = false;
function applyView(view) {
  if (!preloaded) { preloaded = true; preloadMoments(); }
  diffFeed(view);
  renderStats(view);
  assignMachineColors(view.machines.map((m) => m.name));
  // Everyone works in the same office: merge the Claudes of every machine.
  const online = view.machines.filter((m) => m.online);
  for (const look of new Set(online.flatMap((m) => m.agents.map(lookOf)))) if (look && !isChibi(look) && !Qwen.is(look) && look !== 'codex' && !(look + '/coffee' in momentCache)) preloadMoments(look + '/');
  const office = {
    name: 'office', title: 'The office', online: true, machines: online, all: view.machines,
    // Racks: every online machine, plus any machine whose daemon answered
    // once (it stays in the row, switched off, when it goes down).
    // Machines declared in agents.toml ([machines.x] with a role) keep theirs too.
    racks: view.machines.filter((m) => m.online || m.seen || m.role),
    agents: online.flatMap((m) => m.agents.map((a) => ({ ...a, session_id: m.name + '/' + a.session_id, machine: m.name }))),
  };
  if (!rooms.has('office')) rooms.set('office', new Room(office, roomsEl));
  else rooms.get('office').update(office);
  if (!councilEl) openCouncil(rooms.get('office'));
  renderInspector();
}

// The members of the open swarms sit in the council room: they have no desk in
// the office. A session borrowed by a swarm gets one again when it ends. The
// judge, who comes after the end, has none either.
let inCouncil = new Set();
function seatSwarms(swarms) {
  const next = new Set(swarms.filter((w) => w.auto).flatMap((w) => {
    const at = (x) => w.auto.machine + '/' + x.sid, judge = w.auto.judge ? [at(w.auto.judge)] : [];
    return w.closed ? judge : [...Object.keys(w.members || {}), ...(w.auto.peers || []).map(at), ...judge];
  }));
  const same = next.size === inCouncil.size && [...next].every((k) => inCouncil.has(k));
  inCouncil = next;
  const room = rooms.get('office');
  if (!same && room) room.update(room.machine);
}
// The council room, under the office: the last launched swarm.
let councilEl = null;
function openCouncil(room) {
  councilEl = document.createElement('section'); councilEl.className = 'council'; councilEl.setAttribute('aria-label', 'Council room');
  room.canvas.after(councilEl); vgMount(councilEl, true); vg.S = vgFresh();
  // The fired walk back through the office, and out by the front door.
  vg.depth = K; vg.wayOut = (L) => room.councilRoute(L, room.pois.door).reverse();
  vg.atDoor = (t) => room.openDoor(t);
  vg.onWay = (L, t) => { if (Math.abs(L.y) < 14 && Math.abs(L.x - RW / 2) < 13) room.nudgeDoor(room.councilDoor, t); };
  councilEl.prepend(councilEl.querySelector('.vg-main'));
  const fit = () => {
    vgRoom(RW, room.councilH);
    const scale = room.canvas.clientWidth / LW;
    const stage = $('vg-stage');
    stage.style.height = room.councilH * scale + 'px';
    stage.style.bottom = (LH - room.councilY - room.councilH) * scale + 'px';
    stage.style.insetInline = OX * scale + 'px';
  };
  fit(); new ResizeObserver(fit).observe(room.canvas); vg.raf = requestAnimationFrame(vgFrame);
  const look = async () => {
    if (!document.hidden) try {
      fit(); const r = await api('office', 'GET'); if (r.ok) {
        const all = (await r.json()).swarms; seatSwarms(all);
        const l = all.filter((w) => w.auto).sort((a, b) => !!a.closed - !!b.closed || Date.parse(b.created) - Date.parse(a.created));
        if (l[0] && l[0].name !== vg.name) showCouncil(l[0].name);
        $('vg-full').href = l[0] ? 'dialogue/#village:' + encodeURIComponent(l[0].name) : 'dialogue/#swarms'; $('vg-full').textContent = l[0] ? 'Map of their thoughts' : 'Launch a swarm';
      } else if (r.status === 401) $('vg-state').textContent = 'Device not recognized: open Messages and enter the token.';
    } catch (_) { /* the office works without it */ }
    setTimeout(look, 8000);
  };
  if (!new URLSearchParams(location.search).has('demo')) look();
}
function askToken() { /* the back room stays empty for a device the server does not know */ }
function flash(msg) { $('vg-state').textContent = msg; }

const conn = document.getElementById('conn');
// Live updates over SSE; falls back to polling /mesh every 2 s if the
// stream keeps failing (e.g. a reverse proxy that buffers responses).
function connect() {
  const q = new URLSearchParams(location.search);
  if (q.has('demo')) { demo(); return; }
  if (q.has('poll')) { poll(); return; }
  const es = new EventSource('mesh/events');
  let fails = 0;
  es.addEventListener('mesh', (e) => { fails = 0; conn.textContent = 'live'; conn.className = 'conn ok'; applyView(JSON.parse(e.data)); });
  es.onerror = () => {
    conn.textContent = 'reconnecting…'; conn.className = 'conn bad';
    if (++fails >= 3) { es.close(); poll(); }
  };
}
function poll() {
  const once = () => fetch('mesh', { cache: 'no-store' }).then((r) => r.json())
    .then((v) => { conn.textContent = 'live (polling)'; conn.className = 'conn ok'; applyView(v); })
    .catch(() => { conn.textContent = 'offline'; conn.className = 'conn bad'; });
  once(); setInterval(once, 2000);
}

let showNames = true;
const namesBox = document.getElementById('names');
try { showNames = localStorage.getItem('clawd-names') !== '0'; } catch (_) { /* private mode */ }
namesBox.checked = showNames;
namesBox.addEventListener('change', () => { showNames = namesBox.checked; try { localStorage.setItem('clawd-names', showNames ? '1' : '0'); } catch (_) { /* ignore */ } });
// Full-screen mode: only the office, nothing else. Button, F key or ?fs=1;
// Esc (or F again) leaves it.
function setFullscreen(on) {
  document.body.classList.toggle('fs', on);
  try {
    if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  } catch (_) { /* ignore */ }
}
document.getElementById('fs-btn').addEventListener('click', () => setFullscreen(true));
document.getElementById('fs-exit').addEventListener('click', () => setFullscreen(false));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fs') && !FS_PARAM) setFullscreen(false); });
document.addEventListener('keydown', (e) => {
  // Esc closes the top window: view·talk, then the inspector, then full screen.
  if (e.key === 'Escape' && talkState.open) { e.preventDefault(); closeTalk(); return; }
  if (e.key === 'Escape' && inspected) { closeInspector(); return; }
  if (e.key === 'Escape' && showcase) { showcase = null; return; }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'f' || e.key === 'F') setFullscreen(!document.body.classList.contains('fs'));
  else if (e.key === 'Escape' && document.body.classList.contains('fs')) setFullscreen(false);
});
const FS_PARAM = new URLSearchParams(location.search).has('fs');
if (FS_PARAM) document.body.classList.add('fs');
function closeInspector() { inspected = null; renderInspector(); }
document.getElementById('close-insp').addEventListener('click', closeInspector);
// A click beside a window closes it. Clicks on the office canvas are handled
// by the room (a Claude opens its card, the floor closes it).
document.addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el || el.closest('#talk')) return;
  if (el.closest('#inspector')) return; // its "voir · parler" button opens the talk panel
  if (talkState.open) { closeTalk(); return; }
  if (inspected && !el.closest('.rooms canvas') && !el.closest('header')) closeInspector();
  if (showcase && !el.closest('.rooms canvas')) showcase = null;
});

const DEBUG = new URLSearchParams(location.search).has('debug');
let last = performance.now();
// ?warp=N fast-forwards N simulated seconds on the first frame (previews,
// headless screenshots where requestAnimationFrame barely runs).
let lastDraw = 0, lastWeatherUi = -1e9;
let warp = Number(new URLSearchParams(location.search).get('warp')) || 0, tOff = 0;
function frame(nowMs) {
  const dt = Math.min(0.1, (nowMs - last) / 1000); last = nowMs;
  if (warp > 0 && rooms.size) {
    for (let s = 0; s < warp; s += 0.05) for (const r of rooms.values()) r.tick(0.05, nowMs / 1000 + s);
    tOff = warp; warp = 0;
  }
  const t = nowMs / 1000 + tOff, now = new Date();
  // Simulate every frame, draw at ~30 fps (pixel art does not need more).
  const draw = nowMs - lastDraw > 30;
  if (draw) lastDraw = nowMs;
  for (const r of rooms.values()) {
    try { r.tick(dt, t); if (draw) r.render(t, now, showNames); }
    catch (err) { if (nowMs - (frame.lastErr || 0) > 5000) { frame.lastErr = nowMs; console.error('[clawd] frame', err); } }
  }
  try { drawSticker(t); } catch (_) { /* never stop the loop */ }
  if (nowMs - lastWeatherUi > 2000) {
    lastWeatherUi = nowMs;
    const w = WEATHERS[weatherNow()], el = document.getElementById('weather');
    if (el) el.innerHTML = `${w.icon} <b>${w.label}</b>`;
  }
  if (DEBUG) document.title = [...rooms.values()].map((r) => r.name + ':' + [...r.bots.values()].map((b) => `${Math.round(b.x)},${Math.round(b.y)},${b.path.length},${b.mom ? 'M:' + b.mom.name : b.act ? b.act.kind : '-'}`).join(' ')).join(' | ') + ' t=' + t.toFixed(1);
  requestAnimationFrame(frame);
}

// Logo.
(() => { const g = document.getElementById('logo').getContext('2d'); drawClawd(g, 7, 9, { pose: 'stand', noShadow: true, t: 1 }); })();

// ─── demo mode (?demo, &limit: every account full, &limit=one: only one) — fake mesh to preview the office ────────────────
function demo() {
  conn.textContent = 'demo'; conn.className = 'conn ok';
  const limit = new URLSearchParams(location.search).get('limit');
  const fake = (tool, name, percent) => ({ tool, name, limits: [{ kind: 'session', model: '', percent, resets_at: new Date(Date.now() + 2.5 * 3600e3).toISOString() }] });
  setUsage([fake('claude', 'In', limit === '' ? 100 : 18), fake('claude', 'W', limit == null ? 42 : 100), fake('codex', 'Codex', limit === '' ? 100 : 60)]);
  const tools = [['Edit', 'main.go'], ['Read', 'README.md'], ['Bash', ''], ['Write', 'mail.js'], ['Grep', 'src'], ['Edit', 'calendar.ts']];
  const mk = (name, n) => Array.from({ length: n }, (_, i) => {
    const vid = i % 3 === 0, codex = i === 2 || i === 3, brain = i === 4 || (name === 'fe' && i === 1) ? 'deepseek' : undefined;
    const open = name === 'he' && i === 0, gemini = name === 'fe' && i === 0;
    return { provider: codex ? 'codex' : open ? 'opencode' : gemini ? 'antigravity' : undefined, brain, session_id: `${name}-${i}`, name: `${name}-${i}`, cwd: vid ? '/home/u/film' : '/home/u/acme', project: vid ? 'film' : 'acme', state: 'idle',
      label: { name: (brain ? 'DeepSeek' : codex ? 'Codex' : open ? 'OpenCode' : gemini ? 'Gemini' : vid ? 'Film' : pick(['API', 'Demo', 'Mail', 'Calendar', 'Core'])) + ' ' + (i + 1), role: vid ? 'montage' : 'acme', service: vid ? 'film' : 'acme' }, since: new Date().toISOString() };
  });
  // ?demo&chibis: one OpenCode agent for each model of OpenCode Go.
  const models = new URLSearchParams(location.search).has('chibis') ? GO_CHIBIS.chibis.map((c, i) => ({ ...mk('go', 1)[0], provider: 'opencode', brain: c.id, session_id: c.id, name: c.id, label: { name: c.name, role: c.tag, service: 'acme' }, i })) : [];
  const view = { machines: [
    ...[0, 1, 2].map((k) => ({ name: 'go' + k, title: 'OpenCode Go ' + (k + 1), ip: '100.64.1.' + (k + 1), role: 'Models', service: 'acme-dev', online: true, agents: models.filter((a) => a.i % 3 === k) })).filter((m) => m.agents.length),
    { name: 'helium', title: 'Helium', ip: '100.64.0.1', role: 'Dev machine', service: 'acme-dev', self: true, online: true, agents: mk('he', 5).map((a, i) => i === 1 ? { ...a, label: { ...a.label, name: 'Boss', role: 'chef', boss: true } } : a) },
    { name: 'iron', title: 'Iron', ip: '100.64.0.2', role: 'Build · GPU', service: 'acme-api', online: true, agents: mk('fe', 3) },
    { name: 'neon', title: 'Neon', ip: '100.64.0.3', role: 'NAS · Pi', service: 'acme-prod', online: false, agents: [] },
  ] };
  const states = ['working', 'working', 'working', 'thinking', 'idle', 'idle', 'waiting', 'sleeping', 'delegating', 'error'];
  // Everyone to their desk: ?demo&desk, or the B key (toggles).
  let atDesk = new URLSearchParams(location.search).has('desk');
  const showMode = () => { conn.textContent = atDesk ? 'demo · everyone in the office' : 'demo'; };
  document.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'b' || e.key === 'B') { atDesk = !atDesk; showMode(); step(); }
  });
  const step = () => {
    const v = structuredClone(view);
    for (const m of v.machines) for (const a of m.agents) {
      a.state = atDesk ? 'working' : pick(states);
      if (a.state === 'working' || a.state === 'waiting') { const [tool, f] = pick(tools); a.tool = tool; a.file = f ? '/home/u/acme/' + f : ''; }
      if (a.state === 'waiting') a.waiting_for = 'permission';
      if (limit != null && m.name === 'helium') { a.limited = true; a.limit_type = 'five_hour'; a.limit_resets = new Date(Date.now() + 2.5 * 3600e3).toISOString(); }
    }
    view.machines = v.machines;
    // ?churn: a temp Claude (new session each time) walks in, then leaves on
    // the next step, so departures through the door can be checked.
    if (churn) {
      churnN++;
      if (churnN % 2) {
        const [a] = mk('cdd', 1); a.session_id = a.name = `cdd-${churnN}`; a.label.name = `CDD ${(churnN + 1) / 2}`; a.state = 'working';
        const out = structuredClone(v); out.machines[0].agents.push(a); applyView(out); return;
      }
    }
    applyView(v);
  };
  const churn = new URLSearchParams(location.search).has('churn');
  let churnN = 0;
  showMode(); step(); setInterval(step, 7000);
}

if (!new URLSearchParams(location.search).has('demo')) { loadUsage(); setInterval(loadUsage, 60000); }
// Who is in a swarm comes first, or its members would show up at a desk.
if (new URLSearchParams(location.search).has('demo')) connect();
else Promise.race([api('office', 'GET').then((r) => (r.ok ? r.json() : { swarms: [] })).then((d) => seatSwarms(d.swarms)).catch(() => {}), new Promise((ok) => setTimeout(ok, 2500))]).then(connect);
requestAnimationFrame(frame);
