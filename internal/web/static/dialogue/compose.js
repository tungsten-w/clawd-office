'use strict';
// The message box, as in Claude Code: / for commands, @ for files, images
// pasted or dropped, permission mode and model; and starting a session.

// Built-in commands worth a menu entry: [name, what it does, argument, does
// it open something on the screen]. Any other one can still be typed.
const BUILTIN = [
  ['compact', 'Résume la conversation pour libérer de la mémoire', '[consignes]'], ['context', 'Montre ce qui remplit sa mémoire'],
  ['clear', 'Repart d\'une conversation vide'], ['model', 'Change de modèle', '', 1], ['effort', 'Règle l\'effort de réflexion', '', 1], ['fast', 'Active ou coupe le mode rapide', '', 1], ['plan', 'Prépare un plan avant d\'agir', '[description]'],
  ['usage', 'Coût, limites et activité', '', 1], ['status', 'État de la session et du compte', '', 1], ['resume', 'Reprend une ancienne conversation', '', 1], ['rewind', 'Revient en arrière (conversation et code)', '', 1],
  ['code-review', 'Relit les changements à la recherche de bugs', '[niveau]'], ['security-review', 'Cherche des failles dans les changements'], ['simplify', 'Nettoie le code changé', '[cible]'], ['diff', 'Montre les changements en cours', '', 1],
  ['init', 'Écrit le CLAUDE.md du projet'], ['memory', 'Modifie les fichiers de mémoire', '', 1], ['permissions', 'Règles d\'autorisation des outils', '', 1], ['add-dir', 'Donne accès à un autre dossier', '<dossier>'],
  ['btw', 'Question en passant, hors historique', '<question>', 1], ['goal', 'Travaille jusqu\'à ce qu\'une condition soit remplie', '[condition]'], ['loop', 'Relance une consigne régulièrement', '[intervalle] [consigne]'], ['tasks', 'Tâches en arrière-plan', '', 1],
  ['skills', 'Liste les savoir-faire', '', 1], ['agents', 'Sous-agents', '', 1], ['mcp', 'Serveurs MCP', '', 1], ['plugin', 'Extensions', '', 1], ['hooks', 'Automatismes', '', 1], ['reload-skills', 'Relit les savoir-faire'],
  ['config', 'Réglages', '', 1], ['theme', 'Couleurs du terminal', '', 1], ['output-style', 'Style des réponses', '', 1], ['rename', 'Renomme la session', '[nom]'], ['branch', 'Continue dans une copie de la conversation', '[nom]'], ['recap', 'Résume la session en une ligne'],
  ['export', 'Exporte la conversation', '[fichier]', 1], ['doctor', 'Vérifie l\'installation', '', 1], ['help', 'Aide', '', 1], ['exit', 'Ferme la session'],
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
const isClaude = () => { const a = agents.get(current); return !!a && a.provider !== 'codex'; };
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
  default: ['Demande avant d\'agir', 'Il demande avant de modifier ou de lancer quelque chose'], acceptEdits: ['Modifs acceptées', 'Il modifie les fichiers sans demander'],
  plan: ['Plan', 'Il lit et propose un plan, sans rien modifier'], auto: ['Auto', 'Il agit seul, un contrôle automatique bloque le risqué'],
  bypassPermissions: ['Sans aucune demande', 'Rien ne lui est refusé'], dontAsk: ['Refus par défaut', 'Ce qui n\'est pas déjà autorisé est refusé'],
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
  const model = claude && conv?.input === 'tmux' ? currentModel() || 'Modèle' : '';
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
  } catch (_) { flash('Mode non changé : le serveur ne répond pas.'); }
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
  $('files').innerHTML = l.map((f, i) => `<figure>${f.url ? `<img src="${f.url}" alt="">` : '📄'}<figcaption>${esc(f.name)}${f.path ? '' : ' · envoi…'}</figcaption><button type="button" data-i="${i}" aria-label="Retirer ${esc(f.name)}">×</button></figure>`).join('');
}
$('files').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { attached[current].splice(+b.dataset.i, 1); renderFiles(); } });
function withFiles(key, text) {
  const l = (attached[key] || []).filter((f) => f.path); delete attached[key]; renderFiles();
  return l.length ? [text.trimEnd(), ...l.map((f) => f.path)].filter(Boolean).join('\n') : text;
}
async function addFiles(files) {
  const key = current; if (!key || $('form').hidden) return;
  for (const file of files) {
    if (file.size > 20 << 20) { flash(`${file.name} est trop gros (20 Mo au plus).`); continue; }
    const direct = termLive(key) && !coarse, f = { name: file.name || 'image.png', url: '' };
    if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) f.url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(file); });
    if (!direct) { (attached[key] ||= []).push(f); renderFiles(); }
    uploading++;
    try {
      const r = await fetch(`../mesh/talk/${path(key)}/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'X-Clawd-Token': token(), 'Content-Type': 'application/octet-stream' }, body: file, signal: AbortSignal.timeout(120e3) });
      if (!r.ok) throw new Error(r.status === 404 ? 'clawd-office est trop ancien sur cette machine' : (await r.text()).trim());
      f.path = (await r.json()).path;
      if (direct && termLive(key)) termPaste(f.path + ' ');
    } catch (err) {
      attached[key] = (attached[key] || []).filter((x) => x !== f);
      flash(`${f.name} n'est pas parti : ${err.message}`, 8e3);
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
async function newDirs() {
  const m = $('new-machine').value; $('new-err').textContent = ''; $('new-dirs').innerHTML = ''; $('new-go').disabled = true;
  try {
    const r = await api(`../mesh/talk/${encodeURIComponent(m)}/new`, 'GET');
    if (m !== $('new-machine').value) return;
    if (!r.ok) { if (r.status !== 401) $('new-err').textContent = r.status === 404 ? `clawd-office est trop ancien sur ${m} : mets-le à jour pour y lancer une session.` : (await r.text()).trim(); return; }
    const { dirs } = await r.json();
    $('new-dirs').innerHTML = dirs.map((d) => `<option value="${esc(d)}">`).join('');
    $('new-dir').value = dirs[0] || '~'; $('new-go').disabled = false;
  } catch (_) { $('new-err').textContent = `${m} ne répond pas.`; }
}
$('new').addEventListener('click', () => {
  const ms = (lastMesh?.machines || []).filter((m) => m.online);
  const here = current ? parts(current)[0] : ms.find((m) => m.self)?.name;
  $('new-machine').innerHTML = ms.map((m) => `<option value="${esc(m.name)}"${m.name === here ? ' selected' : ''}>${esc(m.title || m.name)}</option>`).join('');
  $('nouveau').hidden = false; $('new-prompt').value = ''; newDirs(); $('new-dir').focus();
});
$('new-machine').addEventListener('change', newDirs);
$('new-no').addEventListener('click', () => { $('nouveau').hidden = true; });
$('nouveau').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('nouveau').hidden = true; });
$('nouveau').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = $('new-machine').value; $('new-go').disabled = true; $('new-err').textContent = '';
  try {
    const r = await api(`../mesh/talk/${encodeURIComponent(m)}/new`, 'POST', { cwd: $('new-dir').value.trim(), prompt: $('new-prompt').value });
    if (!r.ok) throw new Error((await r.text()).trim());
    const { session_id: sid, tmux } = await r.json(), key = m + '/' + sid;
    $('new-go').textContent = 'Démarrage…';
    for (let i = 0; i < 240 && !agents.has(key); i++) await new Promise((ok) => setTimeout(ok, 250));
    if (!agents.has(key)) throw new Error(`Claude est lancé mais attend peut-être ton accord pour ce dossier. Sur ${m} : tmux attach -t ${tmux}`);
    $('nouveau').hidden = true; location.hash = key;
  } catch (err) { $('new-err').textContent = err.name === 'Error' ? err.message : `${m} ne répond pas.`; }
  $('new-go').textContent = 'Lancer Claude Code'; $('new-go').disabled = false;
});
