// Draws the sheet of the OpenCode Go chibis from internal/sprites/data/go/chibis.json:
//   node tools/chibisheet/sheet.mjs [out.png]
// Needs ImageMagick and a font (SHEET_FONT, a .ttf file).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const { colours, faces, deco, chibis } = JSON.parse(readFileSync(new URL('../../internal/sprites/data/go/chibis.json', import.meta.url)));
const out = process.argv[2] || 'docs/opencode-go-chibis.png';
const font = process.env.SHEET_FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf';
const codex = { name: 'Codex', tag: 'the base', shell: '#f4fbff', rim: '#a4c7fc', feet: '#5284ec', visor: '#17274b', led: '#59ffda', deco: [] };
faces.bars ||= ['.........', '..L...L..', '..L...L..', '.........'];
// S shell, R rim, V visor, L light, F feet: codexHead of pixels.js.
const BODY = ['....SSSSSSS....', '...SSSSSSSSS...', '..SRVVVVVVVRS..', 'SSSVVVVVVVVVSSS', 'RRSVVVVVVVVVSRR', '..SRVVVVVVVRS..', '...RRRLLLRRR...', '....RR...RR....', '...FFF...FFF...'];
function pixels(c) {
  const pal = { ...colours, S: c.shell, R: c.rim, V: c.visor, L: c.led, F: c.feet }, rows = [...BODY];
  if (c.mute) rows[6] = rows[6].replaceAll('L', 'R');
  faces[c.face || 'bars'].forEach((f, i) => { rows[2 + i] = [...rows[2 + i]].map((k, x) => k === 'V' && f[x - 3] !== '.' ? f[x - 3] : k).join(''); });
  rows.splice(7, 0, ...Array(c.long || 0).fill('....SSSSSSS....'));
  const grid = new Map();
  const put = (x0, y0, lines) => lines.forEach((l, y) => [...l].forEach((k, x) => { if (k !== '.') grid.set(`${x0 + x},${y0 + y - rows.length}`, pal[k]); }));
  if (c.deco.includes('cape')) deco.cape.forEach((p) => put(...p));
  put(0, 0, rows);
  for (const d of c.deco) if (d !== 'cape') deco[d].forEach((p) => put(...p));
  return [...grid].map(([k, col]) => [...k.split(',').map(Number), col]);
}
const W = 2160, M = 60, GAP = 16, COLS = 6, TOP = 210, CH = 306, CW = (W - 2 * M - GAP * (COLS - 1)) / COLS;
const H = TOP + Math.ceil((chibis.length + 1) / COLS) * (CH + GAP) + 70;
const buf = Buffer.alloc(W * H * 3);
const rect = (x, y, w, h, col) => {
  const c = [1, 3, 5].map((i) => parseInt(col.slice(i, i + 2), 16));
  x = Math.round(x); y = Math.round(y);
  for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) buf.set(c, (j * W + i) * 3);
};
const text = [];
const say = (x, y, size, col, s) => text.push('-pointsize', String(size), '-fill', col, '-gravity', 'NorthWest', '-annotate', `+${Math.round(x)}+${Math.round(y)}`, s);
const draw = (c, cx, feet, s) => {
  rect(cx - 5.5 * s, feet - s, 11 * s, 2 * s, '#12131f');
  for (const [x, y, col] of pixels(c)) rect(cx + (x - 7.5) * s, feet + y * s, s, s, col);
};
rect(0, 0, W, H, '#14151f');
rect(0, 0, W, 170, '#1a1c2e'); rect(0, 170, W, 4, '#2c2f4a');
say(M, 34, 54, '#ffffff', 'OPENCODE GO CHIBIS');
say(M, 108, 26, '#9aa3c7', `${chibis.length} models, all adapted from the first Codex: same silhouette as Clawd.`);
[0, 6, 12, 18, 22, 25].forEach((i, n) => draw(chibis[i], 1440 + n * 126, 160, 5));
[...chibis, codex].forEach((c, i) => {
  const x = M + (i % COLS) * (CW + GAP), y = TOP + Math.floor(i / COLS) * (CH + GAP);
  rect(x, y, CW, CH, '#2c2f4a'); rect(x + 2, y + 2, CW - 4, CH - 4, '#1c1e31');
  rect(x + 2, y + CH - 8, CW - 4, 6, c.shell);
  draw(c, x + CW / 2, y + 204, 12);
  say(x + 18, y + 226, 21, '#ffffff', c.name);
  say(x + 18, y + 258, 17, '#9aa3c7', c.tag);
});
say(M, H - 48, 18, '#6f779c', 'Clawd belongs to Anthropic. Unofficial fan work, not affiliated with the model makers.');
execFileSync('magick', ['-size', `${W}x${H}`, '-depth', '8', 'rgb:-', '-font', font, ...text, '-strip', out], { input: buf });
