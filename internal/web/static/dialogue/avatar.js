'use strict';
// The living portraits of the dialogue page: each agent plays what it is
// really doing (its state and its tool), beside a small prop. drawClawd does
// the characters; this file picks the scene and draws the props.
const AV_W = 30, AV_H = 22, AV_FLOOR = 20, AV_FPS = 10;
const avCalm = matchMedia('(prefers-reduced-motion: reduce)');

const LIMIT_KIND = { five_hour: '5-hour limit', seven_day: 'weekly limit', primary: '5-hour limit', secondary: 'weekly limit' };
function limitReset(a) {
  const d = new Date(a.limit_resets || NaN);
  if (isNaN(d)) return '';
  const hour = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? hour : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }) + ' ' + hour;
}
function limitTag(a) {
  if (!isLimited(a)) return '';
  const at = limitReset(a), kind = LIMIT_KIND[a.limit_type] || 'usage limit';
  return `<span class="limit" title="${esc(kind[0].toUpperCase() + kind.slice(1))} reached${at ? ', back at ' + esc(at) : ''}">Limit${at ? ' · ' + esc(at) : ''}</span>`;
}

// ─── what it is doing ───────────────────────────────────────────────────
const TOOL_SCENES = [
  [/^(Edit|MultiEdit|Write|NotebookEdit)$/, 'edit', 'editing', 'writing code'],
  [/^(Bash|BashOutput|PowerShell|Monitor|KillShell)$/, 'shell', '', 'running a command'],
  [/^Read/, 'read', 'reading', 'reading'],
  [/^(Grep|Glob|LS|ToolSearch|LSP)$/, 'search', '', 'searching'],
  [/^Web|chrome|browser|playwright/i, 'web', '', 'on the web'],
  [/^(Todo|Task[A-Z]|EnterPlan|ExitPlan)/, 'list', '', 'planning'],
];
// { scene, text }: the scene to play, and the same thing in words.
function activityOf(a) {
  if (!a) return { scene: 'idle', text: '' };
  if (a.offline) return { scene: 'offline', text: 'offline' };
  if (a.done) return { scene: 'idle', text: 'finished' };
  const said = (STATE[a.state] || STATE.idle)[0];
  let scene = STATE[a.state] ? a.state : 'idle', text = said;
  if (a.state === 'working') {
    const hit = TOOL_SCENES.find(([re]) => re.test(a.tool || ''));
    const mcp = /^mcp__(.+?)__/.exec(a.tool || '');
    scene = hit ? hit[1] : 'tool';
    text = hit ? (a.file && hit[2] ? `${hit[2]} ${baseName(a.file)}` : hit[3]) : mcp ? 'using ' + mcp[1].replace(/^(claude_ai|plugin)_/, '').replace(/[_-]+/g, ' ') : a.tool ? 'using ' + a.tool : said;
  } else if (a.state === 'idle' && unread(a)) { scene = 'done'; text = 'done'; }
  // Stopped by its limit: the scene shows it, the words give both.
  if (isLimited(a)) { scene = 'limit'; text += ' · ' + LIMITED.label; }
  return { scene, text };
}

// ─── props, on the right of the character ───────────────────────────────
const avBeat = (t, f, n = 2) => Math.floor(t * f) % n;
const CODE = ['#93b7ff', '#dab0ee', '#59ffda', '#f2c14e'];
function avScreen(g, back) {
  rect(g, 18, 9, 11, 8, '#3a3e55'); rect(g, 19, 10, 9, 6, back);
  rect(g, 17, 17, 13, 1, '#c6cada'); rect(g, 17, 18, 13, 1, '#7d829a');
}
function avBook(g, t) {
  rect(g, 17, 12, 12, 7, '#a8483f'); rect(g, 18, 11, 5, 7, '#f7f2df'); rect(g, 23, 11, 5, 7, '#fffdf2'); rect(g, 23, 11, 0.5, 7, '#cfc6a8');
  for (let k = 0; k < 3; k++) { fine(g, 19, 12.5 + k * 1.5, 3, 0.5, '#9aa0b4'); fine(g, 24, 12.5 + k * 1.5, 3, 0.5, '#9aa0b4'); }
  const p = t % 2.6; // a page turns
  if (p < 0.45) rect(g, 18 + Math.floor(p * 15), 10, 4, 7, '#ffffff');
}
function avGlobe(g, t) {
  const rows = [[2, 4], [1, 6], [0, 8], [0, 8], [0, 8], [0, 8], [1, 6], [2, 4]];
  const land = ['..##....##......', '.####..####..#..', '.###....####.##.', '..##.....###.###', '...#......##..##', '..##......#.....', '..#.............', '....##....###...'];
  rows.forEach(([x, w], j) => { for (let i = 0; i < w; i++) rect(g, 19 + x + i, 8 + j, 1, 1, land[j][(x + i + Math.floor(t * 5)) % 16] === '#' ? '#6cc07a' : '#4f8be0'); });
  rect(g, 20, 9, 1, 1, '#d5e6ff'); rect(g, 22, 16, 2, 2, '#8d92a8'); rect(g, 20, 18, 6, 1, '#6b7088');
}
function avLens(g, t) {
  rect(g, 18, 8, 9, 11, '#f7f2df'); for (let k = 0; k < 4; k++) rect(g, 19, 10 + k * 2, k % 2 ? 5 : 7, 1, '#b9bccb');
  const x = 18 + Math.round((Math.sin(t * 2.2) + 1) * 2), y = 9 + avBeat(t, 0.7, 3) * 2;
  g.globalAlpha *= 0.75; rect(g, x + 1, y + 1, 4, 3, '#bfe6ff'); g.globalAlpha /= 0.75;
  rect(g, x + 1, y, 4, 1, '#2b2e3f'); rect(g, x + 1, y + 4, 4, 1, '#2b2e3f'); rect(g, x, y + 1, 1, 3, '#2b2e3f'); rect(g, x + 5, y + 1, 1, 3, '#2b2e3f');
  rect(g, x + 5, y + 5, 2, 1, '#8d6544'); rect(g, x + 6, y + 6, 2, 1, '#8d6544');
}
function avGear(g, t) {
  const turn = avBeat(t, 5), c = '#aeb4c8', x = 23, y = 13;
  rect(g, x - 3, y - 3, 7, 7, c);
  for (const [dx, dy] of turn ? [[-4, -4], [4, -4], [-4, 4], [4, 4]] : [[0, -5], [0, 4], [-5, 0], [4, 0]]) rect(g, x + dx - (turn ? 0 : 1) + (dy === 0 ? 1 : 0), y + dy - (dx && !turn ? 1 : 0), turn ? 1 : dx ? 2 : 3, turn ? 1 : dx ? 3 : 2, c);
  rect(g, x - 1, y - 1, 3, 3, '#3a3e55'); rect(g, x, y, 1, 1, '#f0a35e');
}
function avList(g, t) {
  rect(g, 18, 8, 10, 11, '#8d6544'); rect(g, 19, 9, 8, 9, '#f7f2df'); rect(g, 21, 7, 4, 2, '#aeb4c8');
  const n = avBeat(t, 1.2, 4);
  for (let k = 0; k < 3; k++) { rect(g, 20, 11 + k * 2, 1, 1, k < n ? '#4fae5c' : '#c4c2b4'); rect(g, 22, 11 + k * 2, 4, 1, k < n ? '#b9bccb' : '#5b5f76'); }
}
// The sand runs out, the glass turns over, and again.
function avHourglass(g, t) {
  const W = '#8d6544', S = '#f2c14e', p = (t % 6) / 6;
  if (p > 0.92) { // on its side
    rect(g, 18, 11, 1, 7, W); rect(g, 28, 11, 1, 7, W); rect(g, 19, 12, 4, 5, '#cfe3ee'); rect(g, 24, 12, 4, 5, '#cfe3ee'); rect(g, 23, 14, 1, 1, S); rect(g, 19, 13, 3, 3, S);
    return;
  }
  rect(g, 20, 8, 7, 1, W); rect(g, 20, 18, 7, 1, W);
  const widths = [5, 5, 3, 1, 1, 1, 3, 5, 5], q = Math.floor(p / 0.92 * 4);
  widths.forEach((w, j) => {
    const sand = j < 4 ? j >= q : j === 4 || (j > 4 && 8 - j < q);
    rect(g, 23 - (w - 1) / 2, 9 + j, w, 1, sand ? S : '#cfe3ee');
  });
  if (q < 4) rect(g, 23, 13 + avBeat(t, 6, 4), 1, 1, S);
}
function avBubble(g, y, bg, mark) {
  g.save(); g.translate(-1, 0);
  rect(g, 19, y, 10, 8, '#1b1d29'); rect(g, 18, y + 1, 12, 6, '#1b1d29');
  rect(g, 19, y + 1, 10, 6, bg); rect(g, 19, y + 7, 2, 1, bg); rect(g, 18, y + 8, 2, 1, '#1b1d29');
  mark(y); g.restore();
}

// ─── the scenes ─────────────────────────────────────────────────────────
// Each gives the pose (see drawClawd); front draws the prop over it.
const RESTS = ['coffee', 'look', 'coffee', 'stretch', 'look', 'wink'];
const SCENES = {
  edit: () => ({ pose: 'type', face: 1, front(g, t) {
    avScreen(g, '#142438');
    for (let i = 0; i < 3; i++) { const n = Math.floor(t * 1.4) + i; rect(g, 20 + n % 2, 10.5 + i * 2, i === 2 ? 1 + avBeat(t, 8.4, 6) : 3 + (n * 7) % 5, 1, CODE[n % 4]); }
  } }),
  shell: () => ({ pose: 'type', face: 1, front(g, t) {
    avScreen(g, '#0b0f12');
    rect(g, 20, 11, 1, 1, '#8dfc9b'); rect(g, 22, 11, avBeat(t, 6, 5) + 1, 1, '#e8e6f0');
    rect(g, 20, 13, 3 + avBeat(t, 2, 4), 1, '#6c7488'); if (avBeat(t, 2.4)) rect(g, 20, 15, 2, 1, '#8dfc9b');
  } }),
  read: (t) => ({ pose: 'sit', face: avBeat(t, 0.8) ? 1 : 0, front: avBook }),
  search: (t) => ({ pose: 'sit', face: 1, arms: [3, avBeat(t, 2) ? 1 : 2], front: avLens }),
  web: () => ({ pose: 'type', face: 1, front: avGlobe }),
  list: () => ({ pose: 'draw', face: 1, front: avList }),
  tool: () => ({ pose: 'swing', face: 1, front: avGear }),
  working: () => SCENES.tool(),
  thinking: (t) => ({ pose: 'think', eyes: 'up', face: avBeat(t, 0.5) ? 1 : -1, front(g, u) {
    avBubble(g, 2, '#f4f1ea', (y) => { for (let k = 0; k < 3; k++) rect(g, 20 + k * 3, y + 3 - (avBeat(u, 5, 5) === k ? 1 : 0), 2, 2, '#9a5fb5'); });
  } }),
  delegating: (t) => ({ pose: 'wave', face: 1, front(g, u, look) {
    for (let k = 0; k < 2; k++) drawMiniClawd(g, 21 + k * 5, AV_FLOOR - 1 - k * 6 - avBeat(u + k * 0.3, 3), u + k, look);
  } }),
  waiting: () => ({ pose: 'wave', front(g, t) {
    avBubble(g, 2 + avBeat(t, 2), '#ffe08a', (y) => text(g, '?', 23, y + 2, '#5b3b00'));
  } }),
  error: (t) => ({ pose: t % 2 < 0.5 ? 'shake' : 'sit', eyes: 'x', tint: avBeat(t, 3) ? '#e0605a' : undefined, front(g, u) {
    for (let k = 0; k < 3; k++) { const s = (u * 5 + k * 4) % 12; g.globalAlpha = 0.7 * (1 - s / 12); rect(g, 8 + k * 3, 9 - s, 2, 2, '#8a8fa3'); }
    g.globalAlpha = 1;
    avBubble(g, 4, '#ffb3b8', (y) => { rect(g, 23, y + 2, 2, 2, '#8f1d28'); rect(g, 23, y + 5, 2, 1, '#8f1d28'); });
  } }),
  done: (t) => ({ pose: t % 3 < 0.7 ? 'hop' : 'stand', arms: t % 3 < 0.7 ? undefined : [3, 1], front(g) {
    avBubble(g, 3, '#c9f2b8', (y) => { for (const [x, v] of [[21, 4], [22, 5], [23, 4], [24, 3], [25, 2]]) rect(g, x, y + v - 1, 1, 2, '#2f7a3a'); });
  } }),
  sleeping: () => ({ pose: 'sleep', front(g, t) {
    for (let k = 0; k < 3; k++) { const s = (t * 0.4 + k / 3) % 1; g.globalAlpha = 1 - s; text(g, 'z', 18 + s * 8, 11 - s * 11, '#a9b6f0'); }
    g.globalAlpha = 1;
  } }),
  limit: (t) => ({ pose: 'sit', eyes: t % 5 < 3.6 ? 'closed' : 'up', arms: [4, 4], front(g, u) {
    avHourglass(g, u);
    const s = (u * 0.7) % 1; g.globalAlpha = 1 - s; rect(g, 4, 10 + s * 6, 1, 2, '#7cc4f0'); g.globalAlpha = 1;
  } }),
  // Its turn is over: it rests, in its own way for a few seconds each time.
  idle(t, seed) {
    const p = t % 7;
    switch (RESTS[(Math.floor(t / 7) + seed) % RESTS.length]) {
      case 'coffee': {
        const sip = p > 2 && p < 3.4;
        return { pose: 'stand', eyes: sip ? 'closed' : undefined, arms: [3, sip ? 1 : 3], front(g, u) {
          const x = sip ? 17 : 19, y = sip ? 13 : 15;
          rect(g, x, y, 4, 4, '#f4f1ea'); rect(g, x, y, 4, 1, '#7a4a2b'); rect(g, x + 4, y + 1, 1, 2, '#f4f1ea');
          for (let k = 0; k < 2; k++) { const s = (u * 0.6 + k / 2) % 1; g.globalAlpha = 0.8 * (1 - s); fine(g, x + 1 + k + Math.sin(u * 3 + k) * 0.6, y - 1 - s * 5, 0.5, 1, '#aab0c8'); }
          g.globalAlpha = 1;
        } };
      }
      case 'look': return { pose: 'stand', face: [0, 1, 1, 0, -1, -1, 0][Math.floor(p)] };
      case 'stretch': return { pose: p < 3 ? 'stretch' : 'stand' };
      default: return { pose: p < 1.4 ? 'wave' : 'stand' };
    }
  },
  offline: () => ({ pose: 'sleep' }),
};
function drawScene(g, a, t) {
  const { scene } = activityOf(a), look = lookOf(a), seed = hash(a.key) % 97, still = avCalm.matches || scene === 'offline';
  if (still) t = 1; else t += seed;
  const s = SCENES[scene](t, seed), r = ROBOTS[look];
  // Some hold something at their left: they stand a little further.
  const x = 9 + Math.min(3, r?.left || 0);
  g.clearRect(0, 0, AV_W, AV_H);
  drawClawd(g, x, AV_FLOOR, { ...s, look, t, seed, boss: isBoss(a), tie: a.label?.tie });
  s.front?.(g, t, look);
}

// ─── the canvases ───────────────────────────────────────────────────────
function portrait(a, k = 2) { // k: screen pixels for one of the drawing
  const { scene } = activityOf(a);
  return `<canvas class="clawd${k === 3 ? ' big' : ''}" width="${AV_W * 4}" height="${AV_H * 4}" style="width:${AV_W * k}px;height:${AV_H * k}px" role="img" aria-label="${esc(whoOf(a))}" data-key="${esc(a.key)}" data-scene="${scene}"></canvas>`;
}
function drawPortraits(root = document) {
  const t = performance.now() / 1e3;
  for (const c of root.querySelectorAll('canvas.clawd')) {
    const a = agents.get(c.dataset.key);
    if (!a || !c.offsetParent) continue;
    const at = c.getBoundingClientRect();
    if (at.bottom < 0 || at.top > innerHeight) continue; // scrolled away
    const g = c.getContext('2d');
    g.setTransform(4, 0, 0, 4, 0, 0); g.globalAlpha = 1;
    drawScene(g, a, t);
    const { scene } = activityOf(a);
    if (c.dataset.scene !== scene) c.dataset.scene = scene;
  }
}
// The characters to choose from, in the box that starts a session: no agent
// behind them. The chosen one says hello.
const LOOK_W = 26, LOOK_H = 25;
const lookCanvas = (look) => `<canvas class="look" width="${LOOK_W * 4}" height="${LOOK_H * 4}" data-look="${esc(look)}" aria-hidden="true"></canvas>`;
function drawLooks(root = document) {
  for (const c of root.querySelectorAll('canvas.look')) {
    if (!c.offsetParent) continue;
    const at = c.getBoundingClientRect(), look = c.dataset.look, on = c.closest('[aria-checked=true]');
    if (at.bottom < 0 || at.top > innerHeight) continue;
    const g = c.getContext('2d'), t = avCalm.matches ? 1 : performance.now() / 1e3 + hash(look) % 97;
    g.setTransform(4, 0, 0, 4, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, LOOK_W, LOOK_H);
    drawClawd(g, LOOK_W / 2, LOOK_H - 1, { pose: on && !avCalm.matches ? 'wave' : 'stand', look, t });
  }
}
let avLast = 0;
function avFrame(now) {
  requestAnimationFrame(avFrame); // stops by itself when the page is hidden
  if (avCalm.matches || now - avLast < 1e3 / AV_FPS) return;
  avLast = now; drawPortraits(); drawLooks();
}
requestAnimationFrame(avFrame);
