'use strict';
// Clawd's room, at the top of Messages: four pictures of the same place (see
// docs/clawd-room), mixed by the hour, with what moves drawn over them.
const ROOM_LIGHT = [[0, 'night'], [6.5, 'night'], [7.5, 'dawn'], [9, 'day'], [17, 'day'], [19, 'dusk'], [21, 'night'], [24, 'night']];
// The room's light on Clawd, who is not in the pictures.
const ROOM_TINT = { night: ['#1a1650', 0.38], dawn: ['#ff9ec7', 0.16], day: ['#ffffff', 0], dusk: ['#a03a6a', 0.24] };
const ROOM_PANES = [[152, 61], [216, 64], [283, 61]];
// The two lights around an hour, and how far it is from the first to the second.
function roomLight(h) {
  const i = Math.max(1, ROOM_LIGHT.findIndex(([at]) => at > h)), [from, a] = ROOM_LIGHT[i - 1], [to, b] = ROOM_LIGHT[i];
  return { a, b, k: a === b ? 0 : (h - from) / (to - from) };
}
function roomSky(g, h, t) {
  g.save(); g.beginPath();
  for (const [x, w] of ROOM_PANES) g.rect(x, 16, w, 20);
  g.clip();
  const day = h >= 7 && h < 19, p = day ? (h - 7) / 12 : ((h + 5) % 24) / 12;
  const x = Math.round(158 + p * 180), y = Math.round(28 - Math.sin(p * Math.PI) * 5), c = day ? '#ffe08a' : '#eef0ff';
  rect(g, x - 3, y - 5, 6, 10, c); rect(g, x - 5, y - 3, 10, 6, c); rect(g, x - 4, y - 4, 8, 8, c);
  if (!day) { rect(g, x - 2, y - 2, 2, 2, '#b9a6ff'); rect(g, x + 1, y + 1, 1, 1, '#b9a6ff'); }
  else for (let k = 0; k < 3; k++) {
    const cx = Math.round((t * 1.5 + k * 75) % 230) + 130, cy = 20 + k * 5 % 12;
    g.globalAlpha = 0.85; rect(g, cx, cy + 2, 20, 3, '#ffffff'); rect(g, cx + 4, cy, 9, 2, '#ffffff'); g.globalAlpha = 1;
  }
  g.restore();
}
function drawRoom() {
  const room = $('room');
  if (document.hidden || !room.offsetParent) return;
  const now = new Date(), h = timeOfDay(now), { a, b, k } = roomLight(h), t = avCalm.matches ? 1 : performance.now() / 1e3;
  const phase = k < 0.5 ? a : b, [under, over] = room.querySelectorAll('img');
  for (const [img, name] of [[under, a], [over, b]]) if (img.dataset.light !== name) { img.dataset.light = name; img.src = `room-${name}.png`; }
  over.style.opacity = k;
  room.dataset.light = phase;
  room.style.setProperty('--night', (a === 'night' ? 1 - k : 0) + (b === 'night' ? k : 0));
  $('room-time').textContent = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  const g = room.querySelector('canvas').getContext('2d');
  g.setTransform(2, 0, 0, 2, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, 480, 160);
  // It works when the team works; otherwise it lives by the clock.
  const busy = [...agents.values()].some((x) => x.state === 'working' && !x.offline);
  const s = SCENES[busy ? 'edit' : phase === 'night' ? 'sleeping' : 'idle'](t, 0);
  g.save(); g.beginPath(); g.rect(0, 0, 480, 122); g.clip(); // it sits behind the desk
  g.translate(236, 50); g.scale(4, 4);
  drawClawd(g, 9, 20, { ...s, t, seed: 0, noShadow: true });
  g.globalCompositeOperation = 'source-atop';
  for (const [name, amount] of [[a, 1 - k], [b, k]]) { const [c, o] = ROOM_TINT[name]; g.globalAlpha = o * amount; rect(g, 0, 0, 30, 22, c); }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  s.front?.(g, t); // after the tint: its screen glows
  g.restore();
  roomSky(g, h, t);
}
// A phone shows the list and not the home: the room goes above the list.
const roomPhone = matchMedia('(max-width: 760px)');
function placeRoom() { if (roomPhone.matches) $('agents').before($('room')); else $('empty').prepend($('room')); }
roomPhone.addEventListener('change', placeRoom);
placeRoom();
setInterval(drawRoom, 100);
