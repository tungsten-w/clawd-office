'use strict';
// The Écran tab: the agent's terminal itself, drawn by xterm.js. The server
// sends what its tmux pane shows, cell for cell; keys, mouse and pastes go
// back as raw bytes, so whatever works in the terminal works here (the /
// menu, Ctrl+R, Shift+Tab…). Daemons too old for that keep the plain view.
let term = null, termStream = null, termKey = '', termState = 'off'; // off, starting, live, legacy, gone
let frame = null, modes = '', pendingKeys = '', outBytes = '', outBusy = false, xtermLib = null;
const outPastes = [];
const TERM_FONT = '"JetBrains Mono", "Fira Code", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

function loadXterm() {
  xtermLib ||= Promise.all(['xterm', 'addon-unicode11', 'addon-webgl'].map((f) => import(`./xterm/${f}.mjs`))).catch((e) => { xtermLib = null; throw e; });
  return xtermLib;
}
const termOn = () => tab === 'screen' && !!current && conv?.input === 'tmux' && !document.hidden;
const termLive = (key) => key === current && termKey === key && tab === 'screen' && termState === 'live';

// Called whenever the tab, the agent or its state changes.
function syncTerm() {
  const on = termOn();
  if (termKey && (!on || termKey !== current)) stopTerm();
  if (on && !termKey) startTerm();
  const drawn = tab === 'screen' && (termState === 'live' || termState === 'starting' || termState === 'gone');
  $('term').hidden = !drawn; $('body').hidden = drawn;
  $('thread').classList.toggle('direct', drawn && !coarse && termState !== 'starting');
}
function stopTerm() {
  termStream?.close(); termStream = null; termKey = ''; termState = 'off';
  frame = null; pendingKeys = ''; outBytes = ''; outPastes.length = 0;
  term?.reset(); modes = '';
}
async function startTerm() {
  const key = termKey = current; termState = 'starting';
  try { if (!term) await makeTerm(); } catch (_) { if (key === termKey) legacyTerm(); return; }
  if (key !== termKey || termStream) return;
  const st = termStream = new Stream(`../mesh/talk/${path(key)}/term`, (ev, f) => {
    if (st !== termStream) return;
    if (ev === 'gone') { st.close(); termState = 'gone'; flash('Cette session est terminée.'); return; }
    if (ev !== 'frame') return;
    draw(f);
    if (termState === 'starting') {
      termState = 'live'; syncTerm(); fitTerm(); $('term').scrollTop = 1e6;
      if (!coarse && $('auth').hidden) term.focus();
      if (pendingKeys) { const k = pendingKeys; pendingKeys = ''; termType(k); }
    }
  }, (ok) => {
    if (ok || st !== termStream) return;
    // A daemon from before the live terminal does not know the route.
    if (/^404 page not found/.test(st.err?.message || '')) legacyTerm(); else convDown = true;
  });
}
function legacyTerm() {
  termStream?.close(); termStream = null; termState = 'legacy';
  syncTerm();
  if (pendingKeys) { $('input').value += pendingKeys; pendingKeys = ''; }
  renderScreen(); readScreen(); renderHead(); renderQuestion();
  if (!coarse) $('input').focus();
}
async function makeTerm() {
  const [{ Terminal }, { Unicode11Addon }, { WebglAddon }] = await loadXterm();
  if (term) return;
  const t = new Terminal({
    allowProposedApi: true, fontFamily: TERM_FONT, fontSize: 13, lineHeight: 1, scrollback: 5000, cursorBlink: false, macOptionIsMeta: true, rightClickSelectsWord: false,
    theme: { background: '#0b0c12', foreground: '#e6e6e6', cursor: '#e6e6e6', cursorAccent: '#0b0c12', selectionBackground: '#4b5a8a99' },
    linkHandler: { activate: (_, url) => { if (/^https?:\/\//i.test(url)) open(url, '_blank', 'noopener'); } },
  });
  t.loadAddon(new Unicode11Addon()); t.unicode.activeVersion = '11'; // emoji are two cells, as in tmux
  $('term').hidden = false;
  t.open($('term-in'));
  try { const gl = new WebglAddon(); gl.onContextLoss(() => gl.dispose()); t.loadAddon(gl); } catch (_) { /* the DOM renderer does it */ }
  t.onData(termType);
  t.attachCustomKeyEventHandler((e) => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && !e.altKey && k === 'v') return false; // the browser pastes
    if (e.ctrlKey && !e.altKey && k === 'c' && (e.shiftKey || t.hasSelection())) {
      if (e.type === 'keydown') { e.preventDefault(); document.execCommand('copy'); t.clearSelection(); }
      return false;
    }
    if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey) { // a new line in the prompt
      if (e.type === 'keydown') { e.preventDefault(); termType('\x1b\r'); }
      return false;
    }
    return true;
  });
  term = t;
}
// Handled by tmux, which knows whether the program wants pastes bracketed.
$('term').addEventListener('paste', (e) => {
  e.preventDefault(); e.stopPropagation();
  const s = e.clipboardData?.getData('text/plain'); if (s) termPaste(s);
}, true);
$('term').addEventListener('click', () => { if (term && getSelection().isCollapsed) term.focus(); });

const lines = (s) => s.split('\n');
// Writes rows from the top. Colours run on from one line to the next, so
// clearing a row must not touch them.
const rowsSeq = (ls) => ls.map((l, i) => `\x1b[${i + 1};1H\x1b7\x1b[0m\x1b[2K\x1b8${l}`).join('');
function draw(f) {
  let out = '\x1b[?2026h';
  if (f.reset) { term.reset(); modes = ''; }
  if (f.cols !== term.cols || f.rows !== term.rows) { term.resize(f.cols, f.rows); frame = f; fitTerm(); }
  const m = `\x1b[?7l\x1b[?1049${f.alt ? 'h' : 'l'}\x1b[?1${f.appcur ? 'h' : 'l'}\x1b[?1003l${f.mouse ? `\x1b[?${f.mouse}h` : ''}\x1b[?1006${f.sgr ? 'h' : 'l'}`;
  if (m !== modes) { out += m; modes = m; }
  if (f.push && !f.alt) {
    const p = lines(f.push); out += '\x1b[0m';
    for (let i = 0; i < p.length; i += f.rows) {
      const part = p.slice(i, i + f.rows);
      out += rowsSeq(part) + `\x1b7\x1b[0m\x1b[${f.rows};1H${'\n'.repeat(part.length)}\x1b8`;
    }
  }
  const ls = lines(f.screen); while (ls.length < f.rows) ls.push('');
  out += '\x1b[0m' + rowsSeq(ls.slice(0, f.rows)) + `\x1b[0m\x1b[${f.y + 1};${f.x + 1}H\x1b[?25${f.cursor ? 'h' : 'l'}\x1b[?2026l`;
  term.write(out);
  frame = f;
}
// The pane keeps its size (someone may have it open for real): the letters
// adapt. Below 9 px it scrolls instead.
function fitTerm() {
  if (!term || !frame || $('term').hidden) return;
  const box = $('term'), w = box.clientWidth - 12, h = box.clientHeight - 12, dpr = devicePixelRatio || 1;
  if (w < 50 || h < 50) return;
  const c = fitTerm.c ||= document.createElement('canvas').getContext('2d');
  let size = 18;
  for (; size > 9; size -= 0.5) {
    c.font = `${size}px ${TERM_FONT}`;
    const m = c.measureText('W');
    if (Math.ceil(m.width * dpr) / dpr * frame.cols <= w && Math.ceil((m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) * dpr) / dpr * frame.rows <= h) break;
  }
  if (term.options.fontSize !== size) term.options.fontSize = size;
}
new ResizeObserver(() => fitTerm()).observe($('term'));

function termType(data) {
  if (termState === 'starting') { pendingKeys += data; return; }
  if (termState !== 'live') return;
  outBytes += data; sendBytes();
}
function termPaste(text) { if (termState === 'live') { outPastes.push([outBytes, text]); outBytes = ''; sendBytes(); } }
// One request at a time keeps the order; what is typed meanwhile goes along
// in the next one. Nothing is replayed after a failure: the screen moved on.
async function sendBytes() {
  if (outBusy) return;
  outBusy = true;
  const key = termKey;
  try {
    while (key === termKey && (outBytes || outPastes.length)) {
      let body;
      if (outPastes.length && !outPastes[0][0]) body = { paste: outPastes.shift()[1] };
      else {
        let s = outPastes.length ? outPastes[0][0] : outBytes;
        const all = s.length <= 1000, now = all ? s : s.slice(0, 1000);
        if (outPastes.length) outPastes[0][0] = s.slice(now.length); else outBytes = s.slice(now.length);
        // Only the last of a run of mouse moves matters.
        body = { data: now.replace(/(?:\x1b\[<35;\d+;\d+M)+(?=\x1b\[<35;)/g, '') };
      }
      const r = await api(`../mesh/talk/${path(key)}/input`, 'POST', body);
      if (!r.ok) throw new Error((await r.text()).trim());
    }
  } catch (err) {
    if (key === termKey) { outBytes = ''; outPastes.length = 0; }
    flash(err.name === 'Error' ? err.message : 'Touches non envoyées : le serveur ne répond pas.');
  } finally { outBusy = false; }
  if (termState === 'live' && (outBytes || outPastes.length)) sendBytes();
}
