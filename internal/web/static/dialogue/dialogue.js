'use strict';
// The dialogue page: every agent of the mesh on the left, one conversation
// on the right. Two live streams (mesh state, open conversation) reconnect on
// their own; a message is kept in this browser until the server has it, then
// in the server's outbox until its agent can take it.
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } },
};
const TOKEN_KEY = 'clawd-talk-token'; // shared with the office page, stored raw
let memToken = '';
const token = () => { try { return memToken || localStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return memToken; } };
function setToken(v) { memToken = v; try { localStorage.setItem(TOKEN_KEY, v); } catch (_) { /* kept for this page */ } }

const STATE = {
  waiting: ['attend ta réponse', '--waiting'], working: ['travaille', '--working'], thinking: ['réfléchit', '--thinking'],
  delegating: ['délègue', '--delegating'], error: ['erreur', '--error'], idle: ['disponible', '--idle'], sleeping: ['inactif', '--sleeping'],
};
const BUSY = new Set(['working', 'thinking', 'delegating']);
const coarse = matchMedia('(pointer: coarse)').matches;

// ─── live stream over fetch (EventSource cannot carry the token) ────────
class Stream {
  constructor(url, on, onStatus) { Object.assign(this, { url, on, onStatus, fails: 0, last: 0, closed: false }); this.run(); }
  async run() {
    while (!this.closed) {
      this.ctl = new AbortController();
      this.last = Date.now();
      // Both servers write at least every 15 s: silence means a dead link.
      const dog = setInterval(() => { if (Date.now() - this.last > 35e3) this.ctl.abort(); }, 5e3);
      try {
        const res = await fetch(this.url, { headers: { 'X-Clawd-Token': token() }, cache: 'no-store', signal: this.ctl.signal });
        if (res.status === 401) { this.close(); askToken(token() ? 'Jeton refusé.' : ''); return; }
        if (!res.ok) throw new Error((await res.text()).trim());
        const rd = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await rd.read();
          if (done) break;
          this.last = Date.now(); buf += value;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
            const name = /^event: (.*)$/m.exec(ev), data = /^data: (.*)$/m.exec(ev);
            if (!data || this.closed) continue;
            if (this.fails >= 0) { this.fails = 0; this.onStatus(true); }
            this.on(name ? name[1] : 'message', JSON.parse(data[1]));
          }
        }
      } catch (err) { this.err = err; } finally { clearInterval(dog); }
      if (this.closed) return;
      this.onStatus(false);
      // One fast retry, then 1 s, 2 s, 4 s… up to 15 s, spread by ±20 %.
      const base = this.fails++ === 0 ? 250 : Math.min(15e3, 1e3 * 2 ** (this.fails - 2));
      await new Promise((ok) => { this.skip = ok; setTimeout(ok, base * (0.8 + Math.random() * 0.4)); });
    }
  }
  // The network or the page is back: do not wait for the timer.
  wake() { if (Date.now() - this.last > 20e3) this.ctl?.abort(); this.fails = 0; this.skip?.(); }
  close() { this.closed = true; this.ctl?.abort(); this.skip?.(); }
}

// ─── agents ─────────────────────────────────────────────────────────────
let agents = new Map(); // "machine/sid" -> agent
let remembered = store.get('dialogue-agents', {}); // machine -> agents last seen, for when it is offline
const seen = store.get('dialogue-seen', {});
let current = '', conv = null, link = null, serverBox = [], tab = 'conv', convStream = null, meshReady = false;
const drafts = store.get('dialogue-drafts', {});
let localBox = store.get('dialogue-unsent', []); // not accepted by the server yet

let lastMesh = null;
function onMesh(view) {
  meshReady = true; lastMesh = view;
  assignMachineColors(view.machines.map((m) => m.name));
  const next = new Map();
  for (const m of view.machines) {
    if (m.online) remembered[m.name] = m.agents.map((a) => ({ session_id: a.session_id, provider: a.provider, cwd: a.cwd, since: a.since, label: a.label, name: a.name }));
    for (const a of m.online ? m.agents : remembered[m.name] || []) {
      const k = m.name + '/' + a.session_id;
      next.set(k, { ...a, key: k, machine: m.name, title: m.title || m.name, offline: !m.online });
      if (seen[k] === undefined) seen[k] = Date.parse(a.since) || Date.now();
    }
  }
  // /clear and /resume give the same terminal another session: follow it.
  const was = agents.get(current);
  agents = next;
  if (was?.pid && !next.has(current)) {
    const now = [...next.values()].find((a) => !a.offline && a.machine === was.machine && a.pid === was.pid);
    if (now) { const t = tab; location.replace('#' + now.key); route(); tab = t; renderTabs(); }
  }
  for (const k of Object.keys(seen)) if (!next.has(k) && Date.now() - seen[k] > 30 * 864e5) delete seen[k];
  store.set('dialogue-agents', remembered);
  if (!current && !location.hash && !matchMedia('(max-width: 760px)').matches) {
    const last = store.get('dialogue-last', '');
    if (agents.has(last)) { history.replaceState(null, '', '#' + last); route(); }
  }
  markSeen(); renderList(); renderHead(); renderQuestion();
  if (current && conv) renderBody();
}
const badge = (machine) => `<span class="sym" style="--c:${colorOf(machine)}" role="img" aria-label="${esc(machine)}" title="${esc(machine)}">${esc(element(machine).symbol)}</span>`;
const nameOf = (a) => a.label?.name || a.name;
function unread(a) { return !a.offline && a.key !== current && !BUSY.has(a.state) && Date.parse(a.since) > (seen[a.key] || 0); }
function markSeen() {
  const a = agents.get(current);
  if (a && !document.hidden) seen[current] = Math.max(Date.now(), Date.parse(a.since) || 0);
  store.set('dialogue-seen', seen);
}
function ago(t) {
  const s = Math.max(0, (Date.now() - Date.parse(t)) / 1e3);
  return !(s >= 0) ? '' : s < 60 ? 'maintenant' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 172800 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} j`;
}
function clawd(a) {
  const c = a.provider === 'codex' ? '#7f9cf5' : '#d77757';
  return `<svg class="clawd" viewBox="0 0 15 9" shape-rendering="crispEdges" aria-hidden="true"><path fill="${c}" d="M2 0h11v3h2v2h-2v2h-1v2h-1V7h-1v2H9V7H6v2H5V7H4v2H3V7H2V5H0V3h2z"/><path fill="#1a1a1a" d="M5 1h1v2H5zM9 1h1v2H9z"/></svg>`;
}
// The boss first, then whoever needs an answer, then one group per machine
// (ours first, the ones that are off last).
const RANK = { waiting: 0, working: 1, thinking: 1, delegating: 1, error: 2, idle: 3, sleeping: 4 };
const isBoss = (a) => !!a.label?.boss;
function groupAgents(all) {
  const time = (a) => Date.parse(a.since) || 0;
  all = [...all].sort((x, y) => (RANK[x.state] ?? 3) - (RANK[y.state] ?? 3) || time(y) - time(x) || x.key.localeCompare(y.key));
  const count = (l) => `<em>${l.length}</em>`;
  const waits = (a) => !isBoss(a) && !a.offline && a.state === 'waiting';
  const out = [['Chef', all.filter(isBoss)]];
  const asking = all.filter(waits); out.push([`Attend ta réponse ${count(asking)}`, asking]);
  const rest = all.filter((a) => !isBoss(a) && !waits(a));
  const self = lastMesh?.machines.find((m) => m.self)?.name;
  const names = [...new Set(rest.map((a) => a.machine))].sort((x, y) => (y === self) - (x === self) || x.localeCompare(y, 'fr'));
  for (const off of [false, true]) for (const n of names) {
    const l = rest.filter((a) => a.machine === n && !!a.offline === off);
    if (l.length) out.push([`${badge(n)} ${off ? 'hors ligne ' : ''}${count(l)}`, l]);
  }
  return out.filter(([, l]) => l.length);
}
function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const all = [...agents.values()];
  const shown = all.filter((a) => !q || [nameOf(a), a.machine, a.title, a.label?.role, a.cwd].join(' ').toLowerCase().includes(q));
  let html = '';
  for (const [title, g] of groupAgents(shown)) {
    html += `<h2>${title}</h2>`;
    for (const a of g) {
      const [label, color] = a.offline ? ['hors ligne', '--sleeping'] : STATE[a.state] || STATE.idle;
      const wait = localBox.filter((m) => m.key === a.key).length;
      const role = isBoss(a) ? '' : a.label?.role && a.label.role !== nameOf(a) ? ' · ' + esc(a.label.role) : '';
      html += `<a href="#${esc(a.key)}" class="agent${isBoss(a) ? ' boss' : ''}${a.key === current ? ' on' : ''}${unread(a) ? ' unread' : ''}"${a.key === current ? ' aria-current="page"' : ''}>${clawd(a)}
        <span class="l1"><b>${esc(nameOf(a))}</b>${isBoss(a) ? '<span class="chef">Chef</span>' : ''}<time>${ago(a.since)}</time></span>
        <span class="l2">${badge(a.machine)} <i style="background:var(${color})"></i>${label}${role}${wait ? ` · ${wait} à envoyer` : ''}</span></a>`;
    }
  }
  if (!html) html = `<p class="none">${!meshReady ? 'Chargement…' : q ? 'Aucun agent ne correspond.' : 'Aucune session Claude Code ou Codex ouverte.'}</p>`;
  if ($('agents').dataset.html !== html) {
    const f = document.activeElement?.closest?.('.agent')?.getAttribute('href');
    $('agents').innerHTML = html; $('agents').dataset.html = html;
    if (f) [...document.querySelectorAll('.agent')].find((x) => x.getAttribute('href') === f)?.focus();
  }
  const n = all.filter(unread).length;
  document.title = (n ? `(${n}) ` : '') + (current && agents.get(current) ? nameOf(agents.get(current)) + ' · ' : '') + 'Dialogue';
}

// ─── one conversation ───────────────────────────────────────────────────
const parts = (k) => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)]; };
const path = (k) => parts(k).map(encodeURIComponent).join('/');
function api(url, method, body) {
  return fetch(url, { method, headers: { 'X-Clawd-Token': token(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(12e3) })
    .then((r) => { if (r.status === 401) askToken(token() ? 'Jeton refusé.' : ''); return r; });
}
function route() {
  let k = ''; try { k = decodeURIComponent(location.hash.slice(1)); } catch (_) { /* not one of ours */ }
  if (k === current && $('team').hidden && $('village').hidden) return;
  current = /^[^/]+\/[^/]+$/.test(k) ? k : '';
  closeMenu(); backWhenDone = null; renderFiles();
  conv = null; link = null; serverBox = []; atEnd = true;
  const team = k === 'equipe', village = /^village:(.+)$/.exec(k)?.[1] || ''; showTeam(team); showVillage(village);
  document.body.classList.toggle('open', !!current || team || !!village); document.body.classList.toggle('wide', !!village);
  $('empty').hidden = !!current || team || !!village; $('thread').hidden = !current;
  $('body').innerHTML = '<p class="note">Chargement…</p>'; delete $('body').dataset.html;
  if (current) {
    store.set('dialogue-last', current);
    $('input').value = drafts[current] || ''; grow();
    if (!coarse) $('input').focus();
  }
  listen(); markSeen(); renderList(); renderTabs();
}
function listen() {
  convStream?.close(); convStream = null;
  if (!current || document.hidden) return;
  const k = current;
  convStream = new Stream(`../chat/${path(k)}/events`, (ev, data) => {
    if (k !== current) return;
    if (ev === 'conv') { conv = data; commandDone(); }
    if (ev === 'link') link = data;
    if (ev === 'outbox') { serverBox = data; const got = new Set(data.map((m) => m.id)); dropLocal((m) => got.has(m.id)); }
    renderHead(); renderBody(); renderHeld(); renderQuestion(); if (ev === 'conv') { syncTerm(); renderScreen(); }
  }, (ok) => { if (!ok && k === current) { convDown = true; renderHead(); } else convDown = false; });
}
let toastTimer = 0, convDown = false, atEnd = true, flashTimer = 0;

function renderHead() {
  if (!current) return;
  const a = agents.get(current), [machine] = parts(current);
  $('name').textContent = a ? nameOf(a) : 'Session terminée';
  const st = !a ? '' : a.offline ? 'hors ligne' : (STATE[a.state] || STATE.idle)[0];
  const tool = a && !a.offline && a.tool ? ` (${a.tool}${a.file ? ' ' + baseName(a.file) : ''})` : '';
  $('origin').innerHTML = badge(machine);
  $('meta').textContent = a ? ` ${a.provider === 'codex' ? 'Codex' : 'Claude'} · ${st}${tool}` : '';
  const input = conv?.input;
  $('stop').hidden = !(a && !a.offline && BUSY.has(a.state) && input);
  let n = '';
  if (meshReady && !a) n = 'Cette session est terminée. Tu peux relire la conversation ouverte, mais plus lui écrire.';
  else if (a?.offline) n = `${a.title} ne répond pas. Tes messages partiront à son retour.`;
  else if (link && !link.ok) n = link.why === 'offline' ? `${a ? a.title : machine} ne répond pas, nouvel essai en cours…` : link.why;
  else if (a?.limited) n = `Limite d'usage atteinte${a.limit_resets ? `, retour à ${hhmm(a.limit_resets)}` : ''}.`;
  if (!flashTimer) { $('notice').textContent = n; $('notice').hidden = !n; }
  // Unknown yet (null) or offline: writing is allowed, the outbox keeps it.
  const ro = (meshReady && !a) || (conv && input === '' && !a?.offline);
  $('form').hidden = !!ro;
  renderTools(!!ro);
  $('readonly').hidden = !(ro && a);
  $('input').placeholder = !a ? 'Message' : tab === 'screen' && input === 'tmux' && !coarse ? 'Tape ici : Entrée envoie. Vide, les touches vont à son terminal' : `Écrire à ${nameOf(a)}`;
  if (ro && a) {
    const sid = a.session_id;
    const html = a.provider === 'codex'
      ? '<p>Lecture seule : ce Codex n\'est relié ni à tmux ni à l\'app-server. Ouvre-le dans tmux pour pouvoir lui écrire d\'ici.</p>'
      : `<p>Lecture seule : cette session ne tourne pas dans tmux. Quitte-la sur ${esc(a.title)}, puis reprends-la ainsi :</p><code>cd ${esc(a.cwd)} && tmux new -s ${esc(a.session_id.slice(0, 8))} claude --resume ${esc(sid)}</code>`;
    if ($('readonly').dataset.html !== html) { $('readonly').innerHTML = html; $('readonly').dataset.html = html; }
  }
}

const sameText = (a, b) => { const n = (s) => [...String(s || '').split(/\s+/).filter(Boolean).join(' ')].slice(0, 200).join(''); return n(a) === n(b); };
const WHY = { offline: 'Machine hors ligne, partira à son retour', starting: 'En attente de la session', question: 'Il a une question ouverte : réponds-y d\'abord', limit: 'Limite d\'usage atteinte, partira à la remise à zéro' };
function outHtml(m) {
  const st = m.local ? (m.error ? 'refusé' : 'à envoyer') : { queued: 'en attente', sending: 'envoi…', sent: 'envoyé', failed: 'non envoyé', unsure: 'peut-être reçu' }[m.status];
  const bad = m.error || m.status === 'failed' || m.status === 'unsure';
  const why = m.local ? (m.error || 'Gardé dans ce navigateur, envoi dès que le serveur répond')
    : m.status === 'unsure' ? 'La réponse de la machine s\'est perdue. Regarde son écran avant de renvoyer.' : m.status === 'queued' || m.status === 'failed' ? WHY[m.why] || m.why || '' : '';
  const b = (act, label) => `<button data-act="${act}" data-id="${esc(m.id)}">${label}</button>`;
  const acts = m.local ? (m.error ? b('drop', 'Retirer') : '') : m.status === 'queued' ? (['question', 'limit'].includes(m.why) ? b('force', 'Envoyer quand même') : '') + b('drop', 'Annuler')
    : m.status === 'failed' || m.status === 'unsure' ? b('retry', 'Renvoyer') + b('drop', 'Retirer') : '';
  return `<div class="msg user out${bad ? ' failed' : ''}${m.status === 'sent' ? '' : ' pending'}"><div class="who">Toi · ${hhmm(m.created)} · ${st}</div><div class="md">${miniMd(m.text)}</div>${why ? `<div class="why">${esc(why)}</div>` : ''}${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
}
function renderBody() {
  if (tab !== 'conv' || !current) return;
  const a = agents.get(current), msgs = conv?.messages || [];
  const box = [...serverBox, ...localBox.filter((m) => m.key === current && !serverBox.some((s) => s.id === m.id)).map((m) => ({ ...m, local: true }))];
  // A sent message is shown by the transcript once it is there.
  const used = new Set(), rest = [];
  for (const m of box) {
    const i = m.status === 'sent' ? msgs.findIndex((t, j) => !used.has(j) && t.role === 'user' && Date.parse(t.time) > Date.parse(m.created) - 30e3 && sameText(t.text, m.text)) : -1;
    if (i >= 0) used.add(i); else rest.push(m);
  }
  const all = msgs.slice();
  for (const m of rest) {
    const item = { role: 'out', time: m.sent || m.created, html: outHtml(m) };
    let i = all.length;
    if (m.status === 'sent') while (i > 0 && Date.parse(all[i - 1].time) > Date.parse(item.time)) i--;
    all.splice(i, 0, item);
  }
  if (!conv && !rest.length) return;
  const live = !!a && BUSY.has(a.state);
  let html = all.length ? renderConversation(all, live, a?.provider === 'codex' ? 'Codex' : 'Claude') : '<p class="note">Pas encore de messages.</p>';
  if (live) html += `<p class="live">${esc((STATE[a.state] || STATE.idle)[0])}…</p>`;
  const el = $('body');
  if (el.dataset.html === html) return;
  const picked = getSelection();
  if (!picked.isCollapsed && el.contains(picked.anchorNode)) return; // do not break a selection
  const opened = new Set([...el.querySelectorAll('details[open][data-k]')].map((d) => d.dataset.k));
  const top = el.scrollTop;
  el.innerHTML = html; el.dataset.html = html;
  for (const d of el.querySelectorAll('details[data-k]')) if (opened.has(d.dataset.k)) d.open = true;
  if (atEnd) el.scrollTop = el.scrollHeight; else { el.scrollTop = top; $('down').hidden = false; }
}
$('body').addEventListener('scroll', () => {
  const el = $('body');
  atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  if (atEnd) $('down').hidden = true;
}, { passive: true });
$('down').addEventListener('click', () => { $('body').scrollTop = $('body').scrollHeight; });
for (const el of ['body', 'held']) $(el).addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const { act, id } = b.dataset;
  if (localBox.some((m) => m.id === id)) { dropLocal((m) => m.id === id); renderBody(); renderHeld(); renderList(); return; }
  b.disabled = true;
  try {
    const r = await api(`../chat/${path(current)}/messages/${id}`, act === 'drop' ? 'DELETE' : 'POST', act === 'drop' ? undefined : { force: act === 'force' });
    if (!r.ok) flash((await r.text()).trim());
  } catch (_) { flash('Le serveur ne répond pas, réessaie.'); }
  b.disabled = false;
});
function flash(msg, ms = 4e3) {
  if ($('thread').hidden) { $('toast').textContent = msg; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, ms); return; }
  $('notice').textContent = msg; $('notice').hidden = false; clearTimeout(flashTimer); flashTimer = setTimeout(() => { flashTimer = 0; renderHead(); }, ms); }

// On the screen tab, only the messages that have not left are shown.
function renderHeld() {
  const wait = !current || tab !== 'screen' ? [] : [...serverBox.filter((m) => m.status !== 'sent' && (m.status !== 'queued' || m.why)), ...localBox.filter((m) => m.key === current && (m.error || Date.now() - Date.parse(m.created) > 2e3)).map((m) => ({ ...m, local: true }))];
  const html = wait.map(outHtml).join('');
  $('held').hidden = !html;
  if ($('held').dataset.html !== html) { $('held').innerHTML = html; $('held').dataset.html = html; }
}

// ─── sending ────────────────────────────────────────────────────────────
// randomUUID needs https; getRandomValues does not.
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
function dropLocal(test) { const n = localBox.length; localBox = localBox.filter((m) => !test(m)); if (localBox.length !== n) store.set('dialogue-unsent', localBox); }
let flushing = false;
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    const down = new Set();
    for (const m of [...localBox]) {
      if (m.error || down.has(m.key) || !localBox.some((x) => x.id === m.id)) continue;
      let r;
      try { r = await api(`../chat/${path(m.key)}/messages`, 'POST', { id: m.id, text: m.text, force: !!m.force && Date.now() - Date.parse(m.created) < 15e3 }); } catch (_) { break; }
      if (r.ok) {
        // Shown as queued until the stream says more.
        if (m.key === current && !serverBox.some((x) => x.id === m.id)) serverBox = [...serverBox, { ...m, status: 'queued', why: '' }];
        dropLocal((x) => x.id === m.id);
      } else if (r.status === 401) break;
      else if (r.status >= 500 || r.status === 429) down.add(m.key);
      else { const why = (await r.text()).trim(); localBox = localBox.map((x) => x.id === m.id ? { ...x, error: why } : x); store.set('dialogue-unsent', localBox); }
    }
  } finally { flushing = false; }
  renderBody(); renderHeld(); renderList();
}
setInterval(() => { if (localBox.some((m) => !m.error)) flush(); }, 5e3);

function grow() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, innerHeight * 0.4) + 'px'; }
$('input').addEventListener('input', () => { grow(); if ($('input').value) drafts[current] = $('input').value; else delete drafts[current]; store.set('dialogue-drafts', drafts); });
$('input').addEventListener('keydown', (e) => {
  if (menuKey(e)) return;
  // On the screen tab, an empty box is the terminal's keyboard.
  const plain = !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey;
  if (tab === 'screen' && termState === 'starting' && plain) {
    // Hit while the terminal opens: kept for it, in order.
    const k = e.key.length === 1 ? e.key : { Enter: '\r', Escape: '\x1b', Backspace: '\x7f', Tab: '\t', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B' }[e.key];
    if (k) { e.preventDefault(); pendingKeys += k; return; }
  }
  if (tab === 'screen' && conv?.input === 'tmux' && !$('input').value && !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey) {
    let k = TERM_KEYS[e.key];
    if (e.key === 'Tab' && e.shiftKey) k = 'BTab';
    if (!k && asking() && /^[1-5yn]$/.test(e.key)) k = e.key;
    if (k) { e.preventDefault(); sendKey(k); return; }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) { e.preventDefault(); $('form').requestSubmit(); }
});
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (uploading) { flash('Envoi du fichier en cours, un instant…'); return; }
  const text = withFiles(current, $('input').value);
  if (text.trim() && current) submit(current, text);
  if (!coarse) $('input').focus();
});
function submit(key, text) {
  // On the screen tab an open question is in plain sight: the text answers it.
  const force = key === current && tab === 'screen' && asking();
  localBox = [...localBox, { id: newId(), key, text, force, created: new Date().toISOString() }];
  store.set('dialogue-unsent', localBox);
  delete drafts[key]; store.set('dialogue-drafts', drafts);
  if (key === current) { $('input').value = ''; closeMenu(); grow(); atEnd = true; renderBody(); renderHeld(); }
  flush();
  for (const ms of [500, 1000, 1600]) setTimeout(readScreen, ms);
  if (key === current) followCommand(text);
}

// ─── screen, open question, keys ────────────────────────────────────────
// Keys act on what is on screen now, so they are never queued.
const TERM_KEYS = { Enter: 'Enter', Escape: 'Escape', Tab: 'Tab', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Backspace: 'BSpace' };
let screen = '', screenFor = '', screenBusy = false;
// One at a time: keys must arrive in the order they were hit.
let keyLine = Promise.resolve(), keyTimer = 0;
function sendKey(k) { const to = current; keyLine = keyLine.then(() => pressKey(to, k)); return keyLine; }
async function pressKey(to, k) {
  if (to !== current) return; // meant for the agent that was on screen
  try {
    const r = await api(`../mesh/talk/${path(to)}/send`, 'POST', { key: k });
    if (!r.ok) flash((await r.text()).trim());
  } catch (_) { flash('Touche non envoyée : le serveur ne répond pas.'); }
  clearTimeout(keyTimer); keyTimer = setTimeout(readScreen, 150);
}
const asking = () => { const a = agents.get(current); return !!a && !a.offline && a.state === 'waiting'; };
async function readScreen() {
  if (screenBusy || document.hidden || !current || conv?.input !== 'tmux' || !(tab === 'screen' ? termState === 'legacy' : asking())) return;
  screenBusy = true;
  const k = current;
  try {
    const r = await api(`../mesh/talk/${path(k)}/screen`, 'GET');
    if (k === current && r.ok) { screen = (await r.json()).screen; screenFor = k; }
  } catch (_) { /* the notice already tells the link is down */ } finally { screenBusy = false; }
  renderScreen(); renderQuestion();
}
setInterval(() => { if (tab === 'screen' || ++screenTick % 2) readScreen(); }, 750);
let screenTick = 0;
function renderScreen() {
  if (tab !== 'screen' || (conv?.input === 'tmux' && termState !== 'legacy')) return;
  const el = $('body');
  const html = !conv ? '<p class="note">Chargement…</p>' : conv.input === 'tmux' ? (screenFor === current ? `<p class="old">Vue simplifiée : clawd-office est trop ancien sur ${esc(agents.get(current)?.title || parts(current)[0])}. Mets-le à jour pour avoir le vrai terminal et le menu /.</p><pre class="screen">${esc(screen)}</pre>` : '<p class="note">Chargement…</p>')
    : '<p class="note">Pas d\'écran : cette session ne tourne pas dans tmux.</p>';
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; if (atEnd) el.scrollTop = el.scrollHeight; }
}
function renderQuestion() {
  const on = !!current && asking() && tab === 'conv' && !!conv;
  $('question').hidden = !on;
  $('keys').hidden = !(tab === 'screen' && conv?.input === 'tmux') || $('thread').classList.contains('direct');
  if (!on) return;
  if (conv.input !== 'tmux') { $('q-screen').hidden = true; $('q-options').innerHTML = '<span>Réponds dans son terminal : cette demande ne peut pas être traitée d\'ici.</span>'; return; }
  if (screenFor !== current) { $('q-screen').hidden = true; $('q-options').innerHTML = '<span>Lecture de son écran…</span>'; readScreen(); return; }
  const lines = screen.split('\n').filter((l) => l.trim());
  $('q-screen').hidden = false;
  const text = lines.slice(-24).join('\n');
  if ($('q-screen').textContent !== text) { $('q-screen').textContent = text; $('q-screen').scrollTop = $('q-screen').scrollHeight; }
  // The choices are the last run "1. … 2. …" on screen.
  let opts = [];
  for (const l of lines.slice(-24)) {
    const m = /^[\s│|]*[❯›>]?\s*([1-5])\.\s+(.+?)[\s│|]*$/.exec(l);
    if (m && +m[1] === 1) opts = [m]; else if (m && opts.length === +m[1] - 1) opts.push(m);
  }
  const html = opts.map((m) => `<button data-key="${m[1]}">${m[1]}. ${esc(m[2].replace(/^\[.\]\s*/, ''))}</button>`).join('')
    + (opts.length ? '' : '<button data-key="Up">↑</button><button data-key="Down">↓</button><button data-key="Enter">Entrée</button>') + '<button data-key="Escape">Échap</button>';
  if ($('q-options').dataset.html !== html) { $('q-options').innerHTML = html; $('q-options').dataset.html = html; }
}
for (const id of ['keys', 'q-options']) $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.key) sendKey(b.dataset.key); else if (termState === 'live') termType(b.dataset.raw); else { $('input').value += b.dataset.raw; $('input').focus(); } });
$('stop').addEventListener('click', () => sendKey('Escape'));
function renderTabs() {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', b.dataset.tab === tab);
  atEnd = true; $('down').hidden = true; delete $('body').dataset.html;
  syncTerm();
  if (tab === 'screen') { renderScreen(); readScreen(); } else { $('body').innerHTML = '<p class="note">Chargement…</p>'; renderBody(); }
  renderHead(); renderHeld(); renderQuestion();
  if (coarse || $('form').hidden) return;
  if (termState === 'live') term.focus(); else $('input').focus();
}
$('body').addEventListener('click', () => { if (tab === 'screen' && !coarse && getSelection().isCollapsed) $('input').focus(); });
document.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (!b) return; backWhenDone = null; if (b.dataset.tab !== tab) { tab = b.dataset.tab; renderTabs(); } else if (termState === 'live' && !coarse) term.focus(); });

// ─── token, wake-ups, start ─────────────────────────────────────────────
function askToken(err) {
  $('auth-err').textContent = err;
  if ($('auth').hidden) { $('auth').hidden = false; $('token').focus(); }
}
$('auth').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('token').value.trim(); if (!v) return;
  setToken(v); $('token').value = ''; $('auth').hidden = true; warmVoice();
  listen(); flush();
});
$('back').addEventListener('click', () => { location.hash = ''; });
$('search').addEventListener('input', renderList);
addEventListener('hashchange', route);
const mesh = new Stream('../mesh/events', (ev, v) => { if (ev === 'mesh') onMesh(v); }, (ok) => {
  $('conn').textContent = ok ? 'en direct' : 'reconnexion…'; $('conn').className = 'conn ' + (ok ? 'ok' : 'bad');
  if (ok) flush();
});
function wake() { mesh.wake(); if (convStream && !convStream.closed) convStream.wake(); else listen(); flush(); readScreen(); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { convStream?.close(); convStream = null; syncTerm(); } else { syncTerm(); wake(); markSeen(); renderList(); }
});
addEventListener('online', wake);
addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
setInterval(renderList, 30e3);
addEventListener('load', () => {
  route();
  if (!coarse) setTimeout(() => loadXterm().catch(() => {}), 1500);
});
renderList();
