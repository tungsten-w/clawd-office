'use strict';
// The message box, as in Claude Code: / for commands, @ for files, images
// pasted or dropped, permission mode and model; and starting a session.

// Built-in commands worth a menu entry: [name, what it does, argument, does
// it open something on the screen]. Any other one can still be typed.
const BUILTIN = [
  ['compact', 'Summarize the conversation to free memory', '[consignes]'], ['context', 'Show what fills its memory'],
  ['clear', 'Start over with an empty conversation'], ['model', 'Change model', '', 1], ['effort', 'Set the thinking effort', '', 1], ['fast', 'Turn fast mode on or off', '', 1], ['plan', 'Plan before acting', '[description]'],
  ['usage', 'Cost, limits and activity', '', 1], ['status', 'Session and account status', '', 1], ['resume', 'Resume an earlier conversation', '', 1], ['rewind', 'Go back (conversation and code)', '', 1],
  ['code-review', 'Review the changes for bugs', '[niveau]'], ['security-review', 'Look for security holes in the changes'], ['simplify', 'Clean up the changed code', '[cible]'], ['diff', 'Show the current changes', '', 1],
  ['init', 'Write the project\'s CLAUDE.md'], ['memory', 'Edit the memory files', '', 1], ['permissions', 'Tool permission rules', '', 1], ['add-dir', 'Give access to another folder', '<dossier>'],
  ['btw', 'Side question, kept out of the history', '<question>', 1], ['goal', 'Work until a condition is met', '[condition]'], ['loop', 'Repeat a prompt at intervals', '[interval] [prompt]'], ['tasks', 'Background tasks', '', 1],
  ['skills', 'List the skills', '', 1], ['agents', 'Subagents', '', 1], ['mcp', 'MCP servers', '', 1], ['plugin', 'Plugins', '', 1], ['hooks', 'Hooks', '', 1], ['reload-skills', 'Reload the skills'],
  ['config', 'Settings', '', 1], ['theme', 'Terminal colors', '', 1], ['output-style', 'Response style', '', 1], ['rename', 'Rename the session', '[nom]'], ['branch', 'Continue in a copy of the conversation', '[nom]'], ['recap', 'Summarize the session in one line'],
  ['export', 'Export the conversation', '[fichier]', 1], ['doctor', 'Check the installation', '', 1], ['help', 'Help', '', 1], ['exit', 'Close the session'],
].map(([name, desc, hint, screen]) => ({ name, desc, hint, screen: !!screen }));

const extra = new Map(); // agent -> its skills and custom commands
async function loadCommands(key) {
  if (extra.has(key) && Date.now() - extra.get(key).at < 60e3) return;
  extra.set(key, { at: Date.now(), list: extra.get(key)?.list || [] });
  try {
    const r = await api(`../mesh/talk/${path(key)}/commands`, 'GET');
    if (r.ok) { extra.get(key).list = (await r.json()).commands; if (key === current && menu.kind === '/') updateMenu(); }
  } catch (_) { /* the built-in ones remain */ }
}

// ─── menu ───────────────────────────────────────────────────────────────
const menu = { kind: '', items: [], at: 0, from: 0 };
const isClaude = () => { const a = agents.get(current); return !!a && runsClaude(a); };
function closeMenu() { menu.kind = ''; menu.items = []; menu.seq = 0; $('pop').hidden = true; }
function openMenu(kind, items, at = 0) {
  Object.assign(menu, { kind, items, at });
  $('pop').hidden = !items.length;
  $('menu').innerHTML = items.map((x, i) => `<button type="button" role="option" tabindex="-1" data-i="${i}" aria-selected="${i === at}"${x.desc ? '' : ' class="one"'}><b>${esc(x.label)}</b>${x.desc ? `<span title="${esc(x.desc)}">${esc(x.desc)}</span>` : ''}</button>`).join('');
  $('menu').scrollTop = 0;
}
function moveMenu(d) {
  const n = menu.items.length; menu.at = (menu.at + d + n) % n;
  [...$('menu').children].forEach((b, i) => { b.setAttribute('aria-selected', i === menu.at); if (i === menu.at) b.scrollIntoView({ block: 'nearest' }); });
}
let fileTimer = 0, fileSeq = 0;
function updateMenu() {
  const t = $('input'), before = t.value.slice(0, t.selectionStart);
  const cmd = isClaude() && /^\/([\w:-]*)$/.exec(before), at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (cmd) {
    loadCommands(current);
    const q = cmd[1].toLowerCase(), known = new Set(BUILTIN.map((c) => c.name));
    const all = [...BUILTIN, ...(extra.get(current)?.list || []).filter((c) => !known.has(c.name))];
    const rank = (c) => { const n = c.name.toLowerCase(); return n.startsWith(q) ? 0 : n.split(/[:-]/).some((w) => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : 3; };
    openMenu('/', all.map((c) => [rank(c), c]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0])
      .map(([, c]) => ({ label: '/' + c.name + (c.hint ? ' ' + c.hint : ''), desc: c.desc, cmd: c })));
    return;
  }
  if (at && conv?.input) {
    const seq = ++fileSeq, key = current;
    clearTimeout(fileTimer);
    fileTimer = setTimeout(async () => {
      try {
        const r = await api(`../mesh/talk/${path(key)}/files?q=${encodeURIComponent(at[1])}`, 'GET');
        if (!r.ok || seq !== fileSeq || key !== current) return;
        menu.from = before.length - at[1].length;
        openMenu('@', (await r.json()).files.map((f) => ({ label: f, file: f })));
      } catch (_) { /* no menu */ }
    }, 120);
    if (menu.kind !== '@') closeMenu();
    return;
  }
  fileSeq++; closeMenu();
}
$('input').addEventListener('input', updateMenu);
$('input').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('input')) closeMenu(); }, 200));
function setInput(v, caret = v.length) { const t = $('input'); t.value = v; t.setSelectionRange(caret, caret); t.dispatchEvent(new Event('input')); t.focus(); }
// run: Enter or a click launches a command that needs nothing more; Tab
// only completes it.
function choose(i, run) {
  const x = menu.items[i]; if (!x) return;
  if (x.act) { closeMenu(); x.act(); return; }
  if (x.file) {
    const t = $('input'), end = t.selectionStart, left = t.value.slice(0, menu.from) + x.file + ' ';
    setInput(left + t.value.slice(end), left.length); closeMenu(); return;
  }
  if (run && !x.cmd.hint) { closeMenu(); $('input').value = '/' + x.cmd.name; $('form').requestSubmit(); return; }
  setInput('/' + x.cmd.name + ' '); closeMenu();
}
// Returns true when the menu took the key.
function menuKey(e) {
  if (!menu.items.length || $('pop').hidden || e.isComposing) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') moveMenu(e.key === 'ArrowDown' ? 1 : -1);
  else if (e.key === 'Escape') closeMenu();
  else if (e.key === 'Tab' && !e.shiftKey) choose(menu.at, false);
  else if (e.key === 'Enter' && !e.shiftKey) choose(menu.at, true);
  else return false;
  e.preventDefault(); return true;
}
$('menu').addEventListener('pointerdown', (e) => e.preventDefault()); // keep the caret
$('menu').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) choose(+b.dataset.i, true); });
$('slash').addEventListener('click', () => { if (menu.kind === '/') closeMenu(); else setInput('/'); });

// Commands that open something need the terminal; once it is closed and its
// answer recorded, the conversation comes back.
let backWhenDone = null;
function followCommand(text) {
  const m = /^\/([\w:-]+)\s*$/.exec(text);
  if (tab !== 'conv' || conv?.input !== 'tmux' || !m || !BUILTIN.some((c) => c.name === m[1] && c.screen)) return;
  backWhenDone = { key: current, last: conv.messages.at(-1)?.time || '', at: Date.now() };
  tab = 'screen'; renderTabs();
}
function commandDone() {
  const b = backWhenDone; if (!b || b.key !== current || tab !== 'screen') return;
  if (!conv.messages.some((m) => m.role === 'output' && Date.parse(m.time) > (Date.parse(b.last) || 0))) return;
  backWhenDone = null; tab = 'conv'; renderTabs();
}

// ─── mode, model ────────────────────────────────────────────────────────
const MODES = {
  default: ['Ask before acting', 'It asks before editing or running anything'], acceptEdits: ['Edits accepted', 'It edits files without asking'],
  plan: ['Plan', 'It reads and suggests a plan, without changing anything'], auto: ['Auto', 'It acts on its own, an automatic check blocks risky actions'],
  bypassPermissions: ['Never asks', 'Nothing is refused'], dontAsk: ['Refuse by default', 'Anything not already allowed is refused'],
};
const modelName = (id) => { const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}` : id; };
function currentModel() {
  for (const m of [...(conv?.messages || [])].reverse()) {
    if (m.role === 'output') { const s = /(?:set|kept|switched) model (?:to|as) [`"]?([^`"\n(]+?)[`"]?(?: \(|\s*$| and | for )/im.exec(m.text); if (s) return s[1].trim(); }
    if (m.model && m.model !== '<synthetic>') return modelName(m.model);
  }
  return '';
}
function renderTools(ro) {
  const direct = $('thread').classList.contains('direct'), claude = isClaude();
  $('tools').hidden = ro || !current || (tab === 'screen' && direct);
  $('slash').hidden = !claude || !conv?.input;
  const m = claude && conv?.mode && !asking() ? conv.mode : '';
  $('mode').hidden = !m; $('mode').className = m ? 'm-' + m : ''; $('mode').textContent = m ? `${(MODES[m] || [m])[0]} ▾` : '';
  const model = claude && conv?.input === 'tmux' ? currentModel() || 'Model' : '';
  $('model').hidden = !model; $('model').textContent = model + ' ▾';
}
$('mode').addEventListener('click', () => {
  if (menu.kind === 'mode') { closeMenu(); return; }
  const list = Object.keys(MODES).filter((m) => (m !== 'bypassPermissions' && m !== 'dontAsk') || m === conv.mode);
  openMenu('mode', list.map((m) => ({ label: MODES[m][0], desc: MODES[m][1], act: () => setMode(m) })), list.indexOf(conv.mode));
  $('input').focus();
});
async function setMode(mode) {
  const key = current; $('mode').disabled = true;
  try {
    const r = await api(`../mesh/talk/${path(key)}/send`, 'POST', { mode });
    if (!r.ok) flash((await r.text()).trim()); else if (key === current && conv) { conv.mode = mode; renderHead(); }
  } catch (_) { flash('Mode not changed: the server is not answering.'); }
  $('mode').disabled = false;
}
// Its own picker says what the choice applies to (this session or the default).
$('model').addEventListener('click', () => submit(current, '/model'));

// ─── attachments ────────────────────────────────────────────────────────
const attached = {}; // agent -> [{name, path, url}]
let uploading = 0;
function renderFiles() {
  const l = attached[current] || [];
  $('files').hidden = !l.length;
  $('files').innerHTML = l.map((f, i) => `<figure>${f.url ? `<img src="${f.url}" alt="">` : '📄'}<figcaption>${esc(f.name)}${f.path ? '' : ' · sending…'}</figcaption><button type="button" data-i="${i}" aria-label="Remove ${esc(f.name)}">×</button></figure>`).join('');
}
$('files').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { attached[current].splice(+b.dataset.i, 1); renderFiles(); } });
function withFiles(key, text) {
  const l = (attached[key] || []).filter((f) => f.path); delete attached[key]; renderFiles();
  return l.length ? [text.trimEnd(), ...l.map((f) => f.path)].filter(Boolean).join('\n') : text;
}
async function addFiles(files) {
  const key = current; if (!key || $('form').hidden) return;
  for (const file of files) {
    if (file.size > 20 << 20) { flash(`${file.name} is too big (20 MB at most).`); continue; }
    const direct = termLive(key) && !coarse, f = { name: file.name || 'image.png', url: '' };
    if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) f.url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(file); });
    if (!direct) { (attached[key] ||= []).push(f); renderFiles(); }
    uploading++;
    try {
      const r = await fetch(`../mesh/talk/${path(key)}/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'X-Clawd-Token': token(), 'Content-Type': 'application/octet-stream' }, body: file, signal: AbortSignal.timeout(120e3) });
      if (!r.ok) throw new Error(r.status === 404 ? 'clawd-office is too old on this machine' : (await r.text()).trim());
      f.path = (await r.json()).path;
      if (direct && termLive(key)) termPaste(f.path + ' ');
    } catch (err) {
      attached[key] = (attached[key] || []).filter((x) => x !== f);
      flash(`${f.name} was not sent: ${err.message}`, 8e3);
    }
    uploading--; renderFiles();
  }
}
$('attach').addEventListener('click', () => $('pick').click());
$('pick').addEventListener('change', () => { addFiles([...$('pick').files]); $('pick').value = ''; });
$('thread').addEventListener('paste', (e) => { const l = [...(e.clipboardData?.files || [])]; if (l.length) { e.preventDefault(); e.stopPropagation(); addFiles(l); } }, true);
for (const ev of ['dragenter', 'dragover', 'dragleave', 'drop']) $('thread').addEventListener(ev, (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault(); $('thread').classList.toggle('drop', ev === 'dragenter' || ev === 'dragover');
  if (ev === 'drop') addFiles([...e.dataTransfer.files]);
});

// ─── new session ────────────────────────────────────────────────────────
// A machine, an agent, a folder, a first request. Whatever the agent asks
// before its conversation opens is shown and answered here: nobody should
// need its terminal.
const NAMES = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', qwen4: 'Qwen4 (local)', unsensored: 'UNSENSORED', agy: 'Gemini' };
// Their characters: Qwen4 and UNSENSORED are models, they have their own.
const AGENT_LOOK = { claude: '', codex: 'codex', opencode: 'opencode', qwen4: 'qwen4-35b-a3b', unsensored: 'gemma3-12b-abliterated', agy: 'gemini' };
// The models that run on a machine of the user have their own menu, Local AI.
const LOCAL = ['unsensored', 'qwen4'];
// Their conversation, the only thing the office can see, opens with it.
const NEEDS_ASK = new Set(['codex', 'agy']);
const fresh = { agent: 'claude', model: '', models: null, dirs: [], folder: null, seq: 0, timer: 0, old: false };
let starting = ''; // tmux name of the session being followed
const startUrl = (m, tmux) => `../mesh/talk/${encodeURIComponent(m)}/new/${encodeURIComponent(tmux)}/start`;
const why = (err, m) => (err.name === 'Error' ? err.message : `${m} is not answering.`);
const folderOf = (p) => p.replace(/\/+$/, '').replace(/[^/]*$/, '') || '/';

const askTrust = (m, w) => `<div class="new-ask"><p><b>Trust this folder?</b><br><code>${esc(w.cwd)}</code><br>Its files can make the agent run code without asking. Say yes only if you know where it comes from.</p>
  ${act(m, w, { trust: true }, 'Trust and start')}${act(m, w, { trust: false }, 'Do not start', 1)}</div>`;
const act = (m, w, body, label, plain) => `<button type="button"${plain ? ' class="plain"' : ''} data-start="${esc(w.tmux)}" data-on="${esc(m)}" data-body="${esc(JSON.stringify(body))}">${label}</button>`;
const KEYS = [['↑', 'Up'], ['↓', 'Down'], ['Enter', 'Enter'], ['Esc', 'Escape'], ['1', '1'], ['2', '2'], ['3', '3']];
const showScreen = (m, w) => `<div class="new-ask"><p>${w.state === 'failed' ? `<b>${esc(NAMES[w.agent] || 'Claude Code')} stopped as soon as it started.</b> Its last words:`
  : `${esc(NAMES[w.agent] || 'Claude Code')} is getting ready on ${esc(m)}. If it asks something, answer with these keys.`}</p><pre>${esc(w.screen || '…')}</pre>
  ${w.state === 'failed' ? '' : KEYS.map(([l, key]) => act(m, w, { key }, l, 1)).join('')}${act(m, w, { stop: true }, w.state === 'failed' ? 'Close it' : 'Stop it', 1)}</div>`;
// An old clawd-office there: the line to paste once, see internal/web/dist.go.
const updateCard = (m, what = fresh.old ? 'Codex and OpenCode' : 'sessions') => `<div class="new-ask"><p><b>OFFICE is too old on ${esc(m)}</b> to start ${what}. Paste this once in a terminal there; its sessions keep running:</p>
  <pre>curl -fsS http://${esc(location.hostname)}:${location.protocol === 'https:' ? 7878 : esc(location.port || 80)}/get/install.sh | sh</pre></div>`;
const waitCard = (m, w) => (w.state === 'trust' ? askTrust(m, w).replace('Trust this folder?', 'A session started earlier still waits. Trust its folder?').replace('<button type="button"', '<button type="button" class="plain"') : `<div class="new-ask"><p>${esc(NAMES[w.agent] || 'Claude Code')} ${w.state === 'failed' ? 'could not start' : 'is still starting'} in <code>${esc(w.cwd)}</code></p>
  <button type="button" data-follow="${esc(w.tmux)}" data-on="${esc(m)}">Show it</button>${act(m, w, { stop: true }, 'Stop it', 1)}</div>`);

$('new-wait').addEventListener('click', async (e) => {
  const f = e.target.closest('[data-follow]');
  if (f) { watch(f.dataset.on, f.dataset.follow); return; }
  const b = e.target.closest('[data-start]'); if (!b) return;
  const { start: tmux, on: m } = b.dataset, body = JSON.parse(b.dataset.body), box = b.closest('.new-ask');
  $('new-err').textContent = '';
  if (!body.key) for (const x of box.querySelectorAll('button')) x.disabled = true;
  try {
    const r = await api(startUrl(m, tmux), 'POST', body);
    if (!r.ok) throw new Error((await r.text()).trim());
    if (body.key) return;
    box.remove();
    if (body.trust && starting !== tmux) watch(m, tmux);
  } catch (err) {
    $('new-err').textContent = why(err, m);
    for (const x of box.querySelectorAll('button')) x.disabled = false;
  }
});

// follow waits until the session is in the office and returns its key, ""
// if the box was closed meanwhile (the session goes on without us).
async function follow(m, tmux, sid) {
  const since = Date.now(), agent = NAMES[tmux.split('-')[0]];
  let shown = '', ready = 0, asked = 0;
  for (;;) {
    if (sid && agents.has(m + '/' + sid)) return m + '/' + sid;
    await new Promise((ok) => setTimeout(ok, 700));
    if (starting !== tmux) return '';
    let w;
    try { const r = await api(startUrl(m, tmux), 'GET'); if (r.ok) w = await r.json(); else if (r.status === 401) return ''; } catch (_) { /* again */ }
    if (starting !== tmux) return '';
    if (!w) continue;
    if (w.session_id) sid = w.session_id;
    if (w.state === 'gone') throw new Error(shown === 'ask' ? 'Not started.' : `${agent} closed before its conversation opened.`);
    if (w.state === 'ready') { // the list follows within seconds
      ready ||= Date.now(); $('new-wait').innerHTML = ''; shown = '';
      if (Date.now() - ready > 20e3) throw new Error(`${agent} has started on ${m}, but this page does not show it yet. Reload the page.`);
      continue;
    }
    const s = Math.round((Date.now() - since) / 1e3);
    $('new-go').textContent = w.state === 'trust' ? 'Waiting for your answer…' : `Starting… ${s} s`;
    let html = '', now = '';
    if (w.state === 'trust') { asked ||= Date.now(); now = 'ask'; if (fresh.trusted === tmux && Date.now() - asked < 12e3) continue; html = askTrust(m, w); }
    else if (w.state === 'failed' || s >= 4) { now = 'screen'; html = showScreen(m, w); }
    // Same buttons, new picture: a click must not lose its button.
    if (now === 'screen' && shown === now && w.state !== 'failed') { const p = $('new-wait').querySelector('pre'); if (p) { p.textContent = w.screen || '…'; continue; } }
    if (now === 'ask' && shown === now) continue;
    $('new-wait').innerHTML = html; shown = now;
    if (w.state === 'failed') throw new Error(`${agent} did not start.`);
  }
}
async function watch(m, tmux, sid) {
  starting = tmux; $('new-go').disabled = true; $('new-go').textContent = 'Starting…'; $('new-err').textContent = ''; $('new-wait').innerHTML = '';
  $('new-no').textContent = 'Close (it goes on)';
  try {
    const key = await follow(m, tmux, sid);
    if (key) { $('nouveau').hidden = true; location.hash = key; }
  } catch (err) { if (starting === tmux) $('new-err').textContent = why(err, m); }
  if (starting === tmux) { starting = ''; $('new-no').textContent = 'Cancel'; renderGo(); }
}

function renderAgents(all) {
  const list = fresh.local ? LOCAL.map((id) => all.find((a) => a.id === id) || { id, name: NAMES[id], late: true }) : all.filter((a) => !LOCAL.includes(a.id));
  if (!list.some((a) => a.ok && a.id === fresh.agent)) fresh.agent = list.find((a) => a.ok)?.id || '';
  $('new-agents').innerHTML = list.map((a) => `<button type="button" role="radio" data-agent="${a.id}" aria-checked="${a.id === fresh.agent}"${a.ok ? '' : ' disabled'}>${lookCanvas(AGENT_LOOK[a.id] || '')}<span>${esc(a.name)}</span>${a.ok ? '' : `<small>${fresh.old || a.late ? 'update OFFICE there' : 'not installed'}</small>`}</button>`).join('');
  drawLooks($('new-agents'));
  renderModels();
}
// OpenCode runs on many models: the ones of the chosen machine, each with its
// character. The first choice leaves it to OpenCode.
function renderModels() {
  const box = $('new-models');
  box.hidden = fresh.agent !== 'opencode';
  if (box.hidden) return;
  if (!fresh.models) { box.innerHTML = '<p>Looking for its models…</p>'; loadModels(); return; }
  const { list, note } = fresh.models;
  if (!list.some((m) => m.id === fresh.model)) fresh.model = '';
  const size = (n) => (n >= 1e6 ? Math.round(n / 1e5) / 10 + 'M' : Math.round(n / 1e3) + 'k');
  const tile = (m, look, small) => `<button type="button" role="radio" data-model="${esc(m.id)}" title="${esc(m.id || 'The model chosen in OpenCode')}" aria-checked="${m.id === fresh.model}">${lookCanvas(look)}<span>${esc(m.name)}</span><small>${esc(small)}</small></button>`;
  box.innerHTML = tile({ id: '', name: 'Automatic' }, 'opencode', 'OpenCode chooses')
    + list.map((m) => tile({ id: m.id, name: m.free ? m.name.replace(/\s*\(?free\)?$/i, '') : m.name }, lookOf({ provider: 'opencode', brain: m.brain }),
      [m.id.split('/')[0] === 'opencode' ? '' : m.id.split('/')[0], m.free ? 'free' : '', m.context ? size(m.context) : ''].filter(Boolean).join(' · '))).join('')
    + (note ? `<p>${esc(note)}</p>` : '');
  drawLooks(box);
}
async function loadModels(tries = 0) {
  const m = $('new-machine').value, seq = tries ? fresh.modelSeq : (fresh.modelSeq = (fresh.modelSeq || 0) + 1);
  let got = null, late = true;
  try {
    const r = await api(`../mesh/talk/${encodeURIComponent(m)}/new/models`, 'GET');
    if (r.ok) { const d = await r.json(); late = !d.known && !d.models.length; got = { list: d.models, note: late ? 'OpenCode has not given its list of models.' : '' }; }
    else if (r.status === 404 || r.status === 405) { late = false; got = { list: [], note: `Update OFFICE on ${m} to choose a model.` }; }
  } catch (_) { /* again */ }
  if (seq !== fresh.modelSeq || m !== $('new-machine').value || $('nouveau').hidden) return;
  if (late && tries < 3) { setTimeout(() => { if (seq === fresh.modelSeq) loadModels(tries + 1); }, 1500); return; }
  fresh.models = got || { list: [], note: `${m} did not give its models.` };
  renderModels(); renderGo();
}
$('new-models').addEventListener('click', (e) => {
  const b = e.target.closest('[data-model]'); if (!b) return;
  fresh.model = b.dataset.model;
  for (const x of $('new-models').querySelectorAll('[data-model]')) x.setAttribute('aria-checked', x === b);
  renderGo();
});
const chosenModel = () => (fresh.agent === 'opencode' && fresh.model && fresh.models?.list.find((m) => m.id === fresh.model)?.name) || '';
$('new-agents').addEventListener('click', (e) => {
  const b = e.target.closest('[data-agent]'); if (!b) return;
  fresh.agent = b.dataset.agent;
  for (const x of $('new-agents').children) x.setAttribute('aria-checked', x === b);
  renderModels(); renderGo();
});
// The button says all that it does: creating the folder, trusting it.
function plan() {
  const f = fresh.folder, create = !!f && !f.exists;
  return { create, trust: !!f && (create || f.trusted?.[fresh.agent] === false) };
}
function renderGo() {
  if (starting) return;
  const { create, trust } = plan(), n = (NAMES[fresh.agent] || '') + (chosenModel() && ' on ' + chosenModel());
  $('new-first').textContent = NEEDS_ASK.has(fresh.agent) ? 'First request' : 'First request (optional)';
  $('new-prompt').required = NEEDS_ASK.has(fresh.agent);
  $('new-go').textContent = create ? `Create this folder and start ${n}` : trust ? `Trust this folder and start ${n}` : `Start ${n}`;
  $('new-go').disabled = !n || !!fresh.busy;
  $('new-note').hidden = !create && !trust;
  $('new-note').textContent = create ? `${fresh.folder.path} does not exist yet.` : trust ? `${n} does not know this folder. Its files can make it run code without asking: go on only if you know where they come from.` : '';
}
// The list under the folder: the last ones used, then what can be opened from here.
async function renderFolder(typed) {
  const m = $('new-machine').value, v = $('new-dir').value.trim(), seq = ++fresh.seq;
  const get = async (p) => { const r = await api(`../mesh/talk/${encodeURIComponent(m)}/new/folder?path=${encodeURIComponent(p)}`, 'GET'); return r.ok ? r.json() : null; };
  fresh.folder = null; fresh.busy = !fresh.old;
  if (fresh.old) { $('new-list').innerHTML = folderList('Used before', fresh.dirs.map((d) => [d, d])); renderGo(); return; }
  renderGo();
  let f = null, up = null, part = '';
  try {
    f = v ? await get(v) : null;
    if (f && !f.exists) { up = await get(folderOf(v)); part = v.replace(/\/+$/, '').split('/').pop().toLowerCase(); }
  } catch (_) { if (seq === fresh.seq) $('new-err').textContent = `${m} is not answering.`; }
  if (seq !== fresh.seq) return;
  fresh.busy = false; fresh.folder = f;
  const at = f?.exists ? f : up?.exists ? up : null, base = at ? at.path.replace(/\/$/, '') + '/' : '';
  const used = fresh.dirs.filter((d) => !typed || d.toLowerCase().includes(v.toLowerCase().replace(/^~/, '')));
  $('new-list').innerHTML = folderList('Used before', used.slice(0, typed ? 4 : 8).filter((d) => d !== at?.path).map((d) => [d, d]))
    + (at ? folderList('In ' + at.path, [...(at.path === '/' ? [] : [[folderOf(at.path), '↑ up']]), ...at.dirs.filter((d) => d.toLowerCase().startsWith(part)).map((d) => [base + d, d])]) : '');
  if (!f && v) $('new-err').textContent = 'Write the whole path of the folder, from / or ~.'; else if (typed) $('new-err').textContent = '';
  renderGo();
}
const folderList = (title, l) => (l.length ? `<b>${esc(title)}</b>` + l.map(([p, label]) => `<button type="button" data-dir="${esc(p)}">${esc(label)}</button>`).join('') : '');
$('new-list').addEventListener('click', (e) => { const b = e.target.closest('[data-dir]'); if (b) { $('new-dir').value = b.dataset.dir; $('new-list').scrollTop = 0; renderFolder(); } });
$('new-dir').addEventListener('input', () => { fresh.busy = !fresh.old; fresh.seq++; renderGo(); clearTimeout(fresh.timer); fresh.timer = setTimeout(() => renderFolder(true), 200); });

const asksAgain = (r) => r.status === 502 || r.status === 504;
async function newDirs(tries = 0) {
  const m = $('new-machine').value;
  const again = () => { // a busy machine answers late
    if (m !== $('new-machine').value || $('nouveau').hidden) return;
    if (tries < 4) newDirs(tries + 1); else { $('new-go').textContent = 'Start'; $('new-err').textContent = `${m} is not answering.`; }
  };
  fresh.old = false; fresh.models = null; fresh.modelSeq = (fresh.modelSeq || 0) + 1; $('new-models').hidden = true; fresh.seq++; fresh.folder = null; fresh.busy = true;
  $('new-err').textContent = ''; $('new-list').innerHTML = ''; $('new-agents').innerHTML = ''; $('new-note').hidden = true; if (!starting) $('new-wait').innerHTML = ''; $('new-go').disabled = true;
  $('new-go').textContent = `Asking ${m}…`;
  try {
    const r = await api(`../mesh/talk/${encodeURIComponent(m)}/new`, 'GET');
    if (asksAgain(r)) { again(); return; }
    if (m !== $('new-machine').value) return;
    if (!r.ok) { $('new-go').textContent = 'Start'; if (r.status !== 401) { if (r.status === 404) $('new-wait').innerHTML = updateCard(m); else $('new-err').textContent = (await r.text()).trim(); } return; }
    const d = await r.json();
    if (m !== $('new-machine').value) return;
    fresh.old = !d.agents; fresh.dirs = d.dirs || [];
    renderAgents(d.agents || Object.entries(NAMES).map(([id, name]) => ({ id, name, ok: id === 'claude' })));
    if (!starting) $('new-wait').innerHTML = (fresh.local && !d.agents?.some((a) => a.id === 'unsensored') ? updateCard(m, NAMES.unsensored) : fresh.old ? updateCard(m) : '') + (d.waiting || []).map((w) => waitCard(m, w)).join('');
    $('new-dir').value = fresh.dirs[0] || '~';
    await renderFolder();
  } catch (_) { again(); }
}
// localOn finds a machine that has a local model, rather UNSENSORED.
async function localOn(ms) {
  const has = await Promise.all(ms.map(async (m) => {
    try { const r = await api(`../mesh/talk/${encodeURIComponent(m.name)}/new`, 'GET'); return r.ok ? (await r.json()).agents || [] : []; } catch (_) { return []; }
  }));
  for (const id of LOCAL) { const i = has.findIndex((l) => l.some((a) => a.id === id && a.ok)); if (i >= 0) return ms[i].name; }
  return '';
}
async function openNew(local) {
  fresh.local = local;
  $('nouveau').classList.remove('comeback'); $('new-t').textContent = local ? 'Local AI' : 'New session';
  const ms = (lastMesh?.machines || []).filter((m) => m.online);
  const here = current ? parts(current)[0] : ms.find((m) => m.self)?.name;
  $('new-machine').innerHTML = ms.map((m) => `<option value="${esc(m.name)}"${m.name === here ? ' selected' : ''}>${esc(m.title || m.name)}</option>`).join('');
  $('nouveau').hidden = false; $('new-prompt').value = ''; $('new-no').textContent = 'Cancel'; newDirs(); $('new-prompt').focus();
  if (!local) return;
  const was = $('new-machine').value, seq = fresh.openSeq = (fresh.openSeq || 0) + 1, at = await localOn(ms);
  if (!at || at === was || seq !== fresh.openSeq || !fresh.local || starting || $('nouveau').hidden || $('new-machine').value !== was) return;
  $('new-machine').value = at; newDirs();
}
$('new').addEventListener('click', () => openNew(false));
$('mode-local').addEventListener('click', (e) => { e.preventDefault(); openNew(true); });
$('new-machine').addEventListener('change', () => newDirs());
const closeNew = () => { starting = ''; $('nouveau').hidden = true; };
$('new-no').addEventListener('click', closeNew);
$('nouveau').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeNew();
  else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('new-go').disabled) { e.preventDefault(); $('nouveau').requestSubmit(); }
});
$('nouveau').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (starting || fresh.busy || $('nouveau').classList.contains('comeback')) return;
  const m = $('new-machine').value, { create, trust } = plan();
  $('new-go').disabled = true; $('new-err').textContent = ''; $('new-note').hidden = true;
  try {
    const r = await api(`../mesh/talk/${encodeURIComponent(m)}/new`, 'POST', { agent: fresh.agent, model: chosenModel() ? fresh.model : '', cwd: $('new-dir').value.trim(), prompt: $('new-prompt').value, create, trust });
    if (!r.ok) throw new Error((await r.text()).trim());
    const { session_id: sid, tmux } = await r.json();
    fresh.trusted = trust ? tmux : '';
    if ($('nouveau').hidden) { flash(`${NAMES[fresh.agent]} is starting: it will appear in the list.`, 6e3); return; }
    await watch(m, tmux, sid);
  } catch (err) { renderGo(); $('new-err').textContent = why(err, m); }
});
