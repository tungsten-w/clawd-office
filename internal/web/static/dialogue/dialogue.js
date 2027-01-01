'use strict';
// The dialogue page: every agent of the mesh on the left, one conversation
// on the right. Two live streams (mesh state, open conversation) reconnect on
// their own; a message is kept in this browser until the server has it, then
// in the server's outbox until its agent can take it.
const STATE = {
  waiting: ['needs your answer', '--waiting'], working: ['working', '--working'], thinking: ['thinking', '--thinking'],
  delegating: ['delegating', '--delegating'], error: ['error', '--error'], idle: ['idle', '--idle'], sleeping: ['asleep', '--sleeping'],
};
const BUSY = new Set(['working', 'thinking', 'delegating']);

// ─── agents ─────────────────────────────────────────────────────────────
let agents = new Map(); // "machine/sid" -> agent
let remembered = store.get('dialogue-agents', {}); // machine -> agents last seen, for when it is offline
const seen = store.get('dialogue-seen', {});
let current = '', conv = null, link = null, serverBox = [], tab = 'conv', convStream = null, meshReady = false;
const drafts = store.get('dialogue-drafts', {});
let localBox = store.get('dialogue-unsent', []); // not accepted by the server yet

let lastMesh = null;
function onMesh(view) {
  const initial = !meshReady;
  meshReady = true; lastMesh = view;
  assignMachineColors(view.machines.map((m) => m.name));
  const next = new Map();
  for (const m of view.machines) {
    if (m.online) remembered[m.name] = m.agents.map((a) => ({ session_id: a.session_id, project: a.project, provider: a.provider, brain: a.brain, limited: a.limited, limit_resets: a.limit_resets, limit_type: a.limit_type, cwd: a.cwd, since: a.since, label: a.label, name: a.name }));
    for (const a of m.online ? m.agents : remembered[m.name] || []) {
      const k = m.name + '/' + a.session_id;
      next.set(k, { ...a, key: k, machine: m.name, title: m.title || m.name, offline: !m.online });
      if (seen[k] === undefined) seen[k] = Date.parse(a.since) || Date.now();
      addSubs(next, next.get(k));
    }
  }
  nameMembers(next);
  // /clear and /resume give the same terminal another session: follow it.
  const was = agents.get(current);
  agents = next;
  if (was?.pid && !next.has(current)) {
    const now = [...next.values()].find((a) => !a.offline && a.machine === was.machine && a.pid === was.pid);
    if (now) { const t = tab; location.replace('#' + now.key); route(); tab = t; renderTabs(); }
  }
  for (const k of Object.keys(seen)) if (!next.has(k) && Date.now() - seen[k] > 30 * 864e5) delete seen[k];
  store.set('dialogue-agents', remembered);
  if (initial && !current && !location.hash && !matchMedia('(max-width: 760px)').matches) {
    const last = store.get('dialogue-last', '');
    if (agents.has(last)) { history.replaceState(null, '', '#' + last); route(); }
  }
  markSeen(); renderList(); renderHead(); renderQuestion();
  if (initial) shortcut();
  if (current && conv) renderBody();
  if ([...agents.values()].some((a) => !a.offline && !titled.has(a.key))) { for (const k of agents.keys()) titled.add(k); pollTitles(); } // someone new
}
const titled = new Set();
const badge = (machine) => `<span class="sym" style="--c:${colorOf(machine)}" role="img" aria-label="${esc(machine)}" title="${esc(machine)}">${esc(element(machine).symbol)}</span>`;
const nameOf = (a) => a.label?.name || a.name;
function unread(a) { return !a.sub && !a.offline && a.key !== current && !BUSY.has(a.state) && Date.parse(a.since) > (seen[a.key] || 0); }
function markSeen() {
  const a = agents.get(current);
  if (a && !a.sub && !document.hidden) seen[current] = Math.max(Date.now(), Date.parse(a.since) || 0);
  store.set('dialogue-seen', seen);
}
function ago(t) {
  const s = Math.max(0, (Date.now() - Date.parse(t)) / 1e3);
  return !(s >= 0) ? '' : s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 172800 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
}
// The boss first, then whoever needs an answer, then one group per machine
// (ours first, the ones that are off last). A whole branch goes together.
const RANK = { waiting: 0, working: 1, thinking: 1, delegating: 1, error: 2, idle: 3, sleeping: 4 };
const isBoss = (a) => !!a.label?.boss;
function groupAgents(roots) {
  const count = (l) => `<em>${l.length}</em>`;
  const out = [];
  const asks = roots.filter((n) => n.waits); out.push([`Needs your answer ${count(asks)}`, asks]);
  out.push(['Boss', roots.filter(n => isBoss(n.a) && !n.waits)]);
  const rest = roots.filter((n) => !isBoss(n.a) && !n.waits);
  const self = lastMesh?.machines.find((m) => m.self)?.name;
  const names = [...new Set(rest.map((n) => n.a.machine))].sort((x, y) => (y === self) - (x === self) || x.localeCompare(y, 'en'));
  for (const off of [false, true]) for (const name of names) {
    const l = rest.filter((n) => n.a.machine === name && !!n.a.offline === off);
    if (l.length) out.push([`${badge(name)} ${off ? 'offline ' : ''}${count(l)}`, l]);
  }
  return out.filter(([, l]) => l.length);
}
function renderList() {
  renderDirectory(); renderHome();
  const q = $('search').value.trim().toLowerCase();
  const all = [...agents.values()];
  const match = (a) => !q || [nameOf(a), subjectOf(a), a.swarm, a.machine, a.title, a.label?.role, a.cwd].join(' ').toLowerCase().includes(q);
  const groups = groupAgents(treeOf(all, match)), rows = [];
  for (const [title, g] of groups) {
    rows.push({ title });
    for (const { n, a, lines, fold, open, text } of g.flatMap((root) => branch(root, !!q))) {
      if (fold) { rows.push({ fold, open, text, lines }); continue; }
      if (a.hive) {
        rows.push({ a, lines, cls: `agent hive${rcOn(a.swarm) ? ' on' : ''}`, color: '--delegating', l1: `<b title="${esc(a.swarm)}">${esc(a.swarm)}</b>`, l2: `${badge(a.machine)}<span class="does">swarm · ${n.kids.length} here now</span>` });
        continue;
      }
      const color = a.offline ? '--sleeping' : (STATE[a.state] || STATE.idle)[1];
      const wait = localBox.filter((m) => m.key === a.key).length;
      const more = subline(a) || (!isBoss(a) && a.label?.role !== nameOf(a) && a.label?.role) || '', role = more ? ' · ' + esc(more) : '';
      rows.push({ a, lines, cls: `agent${lines.length ? ' kid' : ''}${a.sub ? ' sub' : ''}${a.done ? ' over' : ''}${a.state === 'waiting' && !a.offline ? ' asks' : ''}${isBoss(a) ? ' boss' : ''}${a.key === current ? ' on' : ''}${unread(a) ? ' unread' : ''}${a.offline ? ' off' : ''}${isLimited(a) ? ' limited' : ''}${BUSY.has(a.state) && !a.offline && !isLimited(a) ? ' busy' : ''}`, color: isLimited(a) ? '--error' : color,
        l1: `<b title="${esc(headline(a))}">${esc(headline(a))}</b>${isBoss(a) ? '<span class="chef">Boss</span>' : ''}${kidsTag(n)}<time>${ago(a.since)}</time>`,
        l2: `${lines.length ? '' : badge(a.machine)}${limitTag(a)}<span class="does">${esc(activityOf(a).text)}${role}${wait ? ` · ${wait} to send` : ''}</span>` });
    }
  }
  // The rows stay in place while the same agents are listed in the same order:
  // a click is not lost and the portraits do not blink.
  const el = $('agents'), shape = rows.length ? rows.map((x) => x.a ? x.lines.length + x.a.key : x.fold ? 'fold ' + x.fold : '#' + x.title).join('\n') : `none ${meshReady} ${!!q}`;
  if (el.dataset.shape !== shape) {
    const f = document.activeElement?.closest?.('.agent')?.getAttribute('href');
    el.innerHTML = rows.map((x) => x.a ? `<a href="#${esc(x.a.hive ? 'recap:' + x.a.swarm : x.a.key)}">${x.a.hive ? '<span class="clawd bee"><svg aria-hidden="true" width="36" height="28" viewBox="0 0 9 7" shape-rendering="crispEdges"><path fill="#dfe9f5" d="M3 0h2v2H3Zm3 0h1v2H6Z"/><path fill="#f2c14e" d="M1 2h7v4H1Z"/><path fill="#23242f" d="M3 2h1v4H3Zm2 0h1v4H5Zm2 1h1v1H7ZM0 3h1v2H0Z"/></svg></span>' : portrait(x.a, x.a.sub ? 1 : x.lines.length ? 1.5 : 2)}<span class="l1"></span><span class="l2"></span><span class="hooks"></span></a>`
      : x.fold ? `<button type="button" class="fold" data-fold="${esc(x.fold)}"><span></span><span class="hooks"></span></button>` : `<h2>${x.title}</h2>`).join('')
      || `<p class="none">${!meshReady ? 'Loading…' : q ? 'No matching agent.' : 'No Claude Code, Codex or OpenCode session is open.'}</p>`;
    el.dataset.shape = shape;
    if (f) [...el.querySelectorAll('a')].find((x) => x.getAttribute('href') === f)?.focus();
  }
  rows.forEach((x, i) => {
    if (!x.a && !x.fold) return;
    const row = el.children[i], put = (n, html) => { if (n.dataset.html !== html) { n.innerHTML = html; n.dataset.html = html; } };
    row.style.setProperty('--d', x.lines.length);
    if (x.fold) { put(row.children[0], esc(x.text)); put(row.children[1], hooks(x.lines)); row.setAttribute('aria-expanded', x.open); return; }
    put(row.children[3], hooks(x.lines));
    if (row.className !== x.cls) row.className = x.cls;
    row.style.setProperty('--s', `var(${x.color})`);
    if (x.a.key === current) row.setAttribute('aria-current', 'page'); else row.removeAttribute('aria-current');
    put(row.children[1], x.l1); put(row.children[2], x.l2);
  });
  drawPortraits(el);
  const n = all.filter(unread).length;
  document.title = (n ? `(${n}) ` : '') + (current && agents.get(current) ? headline(agents.get(current)) + ' · ' : '') + 'Dialogue';
}

// ─── one conversation ───────────────────────────────────────────────────
const parts = (k) => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)]; };
const path = (k) => parts(k).map(encodeURIComponent).join('/');
function route() {
  let k = ''; try { k = decodeURIComponent(location.hash.slice(1)); } catch (_) { /* not one of ours */ }
  if (k === current && $('directory').hidden && $('team').hidden && $('village').hidden && $('recap').hidden && $('former').hidden) return;
  const former = /^former(?::(.+))?$/.exec(k);
  current = !former && /^[^/]+\/[^/]+$/.test(k) ? k : '';
  closeMenu(); backWhenDone = null; renderFiles();
  conv = null; link = null; serverBox = []; atEnd = true;
  const team = ['swarms','messages','equipe'].includes(k) ? k : '', village = /^village:(.+)$/.exec(k)?.[1] || ''; showTeam(team); showCouncil(village);
  const recap = /^recap:(.+)$/.exec(k)?.[1] || '', history = k === 'history'; showRecap(recap, history, village); showFormer(former);
  const directory = ['agents', 'waiting', 'errors'].includes(k);
  $('directory').hidden = !directory;
  if (!directory) $('find-agent').value = '';
  const active = directory || former || k === 'equipe' ? 'agents' : village || recap || history || k === 'swarms' ? 'swarms' : 'dialogue';
  for (const a of document.querySelectorAll('.primary a, #directory a')) {
    if (a.id === 'mode-' + active || (directory && a.hash === '#' + k)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.body.classList.toggle('overview', !!(directory || former || history || recap || k === 'swarms'));
  const page = directory || !!team || !!village || !!recap || history || !!former;
  document.body.classList.toggle('open', !!current || page); document.body.classList.toggle('wide', !!village);
  $('empty').hidden = !!current || page; $('thread').hidden = !current;
  $('body').innerHTML = '<p class="note">Loading…</p>'; delete $('body').dataset.html;
  if (current) {
    store.set('dialogue-last', current);
    $('input').value = drafts[current] || ''; grow();
    if (!coarse) $('input').focus();
  }
  listen(); markSeen(); renderList(); renderTabs(); shortcut();
}
// #new, #new-local and #new-swarm (palette.js, the menu) open their form, once the machines are known.
function shortcut() {
  if (!meshReady) return;
  if (location.hash === '#new') { history.replaceState(null, '', '#'); $('new').click(); }
  if (location.hash === '#new-local') { history.replaceState(null, '', '#'); openNew(true); }
  if (location.hash === '#new-swarm') { location.replace('#swarms'); $('swarm-open').click(); }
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
  $('name').textContent = $('name').title = a ? headline(a) : 'Session over';
  const face = a ? portrait(a, 3) : '';
  if ($('face').dataset.key !== (a?.key || '')) { $('face').innerHTML = face; $('face').dataset.key = a?.key || ''; }
  $('face').style.setProperty('--s', `var(${!a || a.offline ? '--sleeping' : isLimited(a) ? '--error' : (STATE[a.state] || STATE.idle)[1]})`);
  drawPortraits($('face'));
  $('origin').innerHTML = badge(machine) + (a ? limitTag(a) + upLink(a) : '');
  $('meta').textContent = a ? ` ${whoOf(a)} · ${activityOf(a).text}${subline(a) ? ' · ' + subline(a) : ''}` : '';
  const input = conv?.input;
  $('fire').hidden = !a || a.sub || a.offline;
  $('move').hidden = !movable(a);
  $('stop').hidden = !(a && !a.offline && BUSY.has(a.state) && input);
  let n = '';
  if (meshReady && !a) n = 'This session is over. You can still read the open conversation, but not write to it.';
  else if (a?.offline) n = `${a.title} is not answering. Your messages will leave when it is back.`;
  else if (link && !link.ok) n = link.why === 'offline' ? `${a ? a.title : machine} is not answering, trying again…` : link.why;
  else if (isLimited(a)) n = `Usage limit reached${a.limit_resets ? `, back at ${limitReset(a)}. Your messages will leave then` : ''}.`;
  if (!flashTimer) { $('notice').textContent = n; $('notice').hidden = !n; }
  // Unknown yet (null) or offline: writing is allowed, the outbox keeps it.
  const ro = (meshReady && !a) || a?.sub || (conv && input === '' && !a?.offline);
  $('form').hidden = !!ro;
  renderTools(!!ro);
  renderTape();
  renderAccount();
  $('readonly').hidden = !(ro && a);
  $('input').placeholder = !a ? 'Message' : tab === 'screen' && input === 'tmux' && !coarse ? 'Type here: Enter sends. When empty, keys go to its terminal' : `Write to ${nameOf(a)}`;
  if (ro && a) {
    const sid = a.session_id;
    const html = a.sub ? `<p>Read-only: this subagent answers only to the session that started it.</p>`
      : a.provider === 'codex'
      ? '<p>Read-only: this Codex is connected neither to tmux nor to the app-server. Open it in tmux to write to it from here.</p>'
      : a.provider === 'opencode'
      ? `<p>Read-only: this OpenCode session is not running in tmux. Run it in tmux to write to it from here:</p><code>cd ${esc(a.cwd)} && tmux new -s ${esc(a.session_id.slice(0, 8))} opencode -s ${esc(sid)}</code>`
      : a.provider === 'antigravity'
      ? `<p>Read-only: this Gemini is not running in tmux. Quit it on ${esc(a.title)}, then resume it like this:</p><code>cd ${esc(a.cwd)} && tmux new -s ${esc(sid.slice(0, 12))} agy --conversation ${esc(sid.replace(/^agy-/, ''))}</code>`
      : `<p>Read-only: this session is not running in tmux. Quit it on ${esc(a.title)}, then resume it like this:</p><code>cd ${esc(a.cwd)} && tmux new -s ${esc(a.session_id.slice(0, 8))} claude --resume ${esc(sid)}</code>`;
    if ($('readonly').dataset.html !== html) { $('readonly').innerHTML = html; $('readonly').dataset.html = html; }
  }
}

// An uploaded image is a path when sent, and [Image #n] once the agent has it.
// A recording is a path too, then "🎤 Voice message" (claudestate.VoiceShown).
const IMAGE_REF = /\[Image #\d+\]|🎤 Voice message|\/\S*\/uploads\/[0-9a-f]{8}-\S+\.(?:png|jpe?g|gif|webp|webm|m4a|ogg)/gi;
const voiceShown = (s) => s.replace(/^\/\S*\/uploads\/[0-9a-f]{8}-voice\.(?:webm|m4a|ogg)$/gm, '🎤 Voice message');
const sameText = (a, b) => { const n = (s) => [...String(s || '').replace(IMAGE_REF, ' ').split(/\s+/).filter(Boolean).join(' ')].slice(0, 200).join(''); return n(a) === n(b); };
const WHY = { offline: 'Machine offline, will leave when it is back', starting: 'Waiting for the session', question: 'It has an open question: answer it first', limit: 'Usage limit reached, will leave at the reset' };
function outHtml(m) {
  const st = m.local ? (m.error ? 'refused' : 'to send') : { queued: 'waiting', sending: 'sending…', sent: 'sent', failed: 'not sent', unsure: 'maybe received' }[m.status];
  const bad = m.error || m.status === 'failed' || m.status === 'unsure';
  const why = m.local ? (m.error || 'Kept in this browser, sent as soon as the server answers')
    : m.status === 'unsure' ? 'The machine\'s answer was lost. Look at its screen before sending again.' : m.status === 'queued' || m.status === 'failed' ? WHY[m.why] || m.why || '' : '';
  const b = (act, label) => `<button data-act="${act}" data-id="${esc(m.id)}">${label}</button>`;
  const acts = m.local ? (m.error ? b('drop', 'Remove') : '') : m.status === 'queued' ? (['question', 'limit'].includes(m.why) ? b('force', 'Send anyway') : '') + b('drop', 'Cancel')
    : m.status === 'failed' || m.status === 'unsure' ? b('retry', 'Send again') + b('drop', 'Remove') : '';
  return `<div class="msg user out${bad ? ' failed' : ''}${m.status === 'sent' ? '' : ' pending'}"><div class="who">You · ${hhmm(m.created)} · ${st}</div><div class="md">${miniMd(voiceShown(m.text))}</div>${why ? `<div class="why">${esc(why)}</div>` : ''}${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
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
  let html = all.length ? renderConversation(all, live, whoOf(a), a?.sub && agents.has(upOf(a)) ? headline(agents.get(upOf(a))) : 'You') : '<p class="note">No messages yet.</p>';
  if (live) html += `<p class="live"><i></i><i></i><i></i>${esc(activityOf(a).text)}</p>`;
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
  } catch (_) { flash('The server is not answering, try again.'); }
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
  if (tape?.key === current) { sendTape(); return; } // the text goes with the voice
  if (uploading) { flash('Sending the file, one moment…'); return; }
  const text = withFiles(current, $('input').value);
  if (text.trim() && current) submit(current, text);
  if (!coarse) $('input').focus();
});
function submit(key, text, spoken) {
  // On the screen tab an open question is in plain sight: the text answers it.
  const force = !spoken && key === current && tab === 'screen' && asking();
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
  } catch (_) { flash('Key not sent: the server is not answering.'); }
  clearTimeout(keyTimer); keyTimer = setTimeout(readScreen, 150);
}
const asking = () => { const a = agents.get(current); return !!a && !a.offline && a.state === 'waiting'; };
async function readScreen() {
  if (screenBusy || document.hidden || !current || conv?.input !== 'tmux' || !(tab === 'screen' ? termState === 'legacy' : asking())) return;
  screenBusy = true;
  const k = current;
  try {
    const r = await api(`../mesh/talk/${path(k)}/screen`, 'GET');
    if (k === current && $('directory').hidden && r.ok) { screen = (await r.json()).screen; screenFor = k; }
  } catch (_) { /* the notice already tells the link is down */ } finally { screenBusy = false; }
  renderScreen(); renderQuestion();
}
setInterval(() => { if (tab === 'screen' || ++screenTick % 2) readScreen(); }, 750);
let screenTick = 0;
function renderScreen() {
  if (tab !== 'screen' || (conv?.input === 'tmux' && termState !== 'legacy')) return;
  const el = $('body');
  const html = !conv ? '<p class="note">Loading…</p>' : conv.input === 'tmux' ? (screenFor === current ? `<p class="old">Simplified view: clawd-office is too old on ${esc(agents.get(current)?.title || parts(current)[0])}. Update it to get the real terminal and the / menu.</p><pre class="screen">${esc(screen)}</pre>` : '<p class="note">Loading…</p>')
    : '<p class="note">No screen: this session is not running in tmux.</p>';
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; if (atEnd) el.scrollTop = el.scrollHeight; }
}
function renderQuestion() {
  const on = !!current && asking() && tab === 'conv' && !!conv;
  $('question').hidden = !on;
  $('keys').hidden = !(tab === 'screen' && conv?.input === 'tmux') || $('thread').classList.contains('direct');
  if (!on) return;
  if (conv.input !== 'tmux') { $('q-screen').hidden = true; $('q-options').innerHTML = '<span>Answer in its terminal: this request cannot be handled from here.</span>'; return; }
  if (screenFor !== current) { $('q-screen').hidden = true; $('q-options').innerHTML = '<span>Reading its screen…</span>'; readScreen(); return; }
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
    + (opts.length ? '' : '<button data-key="Up">↑</button><button data-key="Down">↓</button><button data-key="Enter">Enter</button>') + '<button data-key="Escape">Esc</button>';
  if ($('q-options').dataset.html !== html) { $('q-options').innerHTML = html; $('q-options').dataset.html = html; }
}
for (const id of ['keys', 'q-options']) $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.key) sendKey(b.dataset.key); else if (termState === 'live') termType(b.dataset.raw); else { $('input').value += b.dataset.raw; $('input').focus(); } });
$('stop').addEventListener('click', () => sendKey('Escape'));
$('fire').addEventListener('click', async (e) => {
  const b = e.currentTarget, a = agents.get(current); if (!a) return;
  b.disabled = true;
  const why = await fireAgent('../', ...parts(current), headline(a), !!a.label?.talk);
  b.disabled = false;
  if (why === '') location.hash = '#former'; // where it can be called back
  if (why !== null) flash(why || `${headline(a)} is fired. You can call it back from here.`, why ? 15e3 : 6e3);
});
function renderTabs() {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', b.dataset.tab === tab);
  atEnd = true; $('down').hidden = true; delete $('body').dataset.html;
  syncTerm();
  if (tab === 'screen') { renderScreen(); readScreen(); } else { $('body').innerHTML = '<p class="note">Loading…</p>'; renderBody(); }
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
  if (vg.name) { const n = vg.name; showCouncil(''); showCouncil(n); } // its stream was refused
  listen(); flush(); pollAccounts();
});
$('back').addEventListener('click', () => { location.hash = ''; });
$('search').addEventListener('input', renderList);
document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.defaultPrevented) return;
  const field = [$('search'), $('find-agent')].find(el => el.getClientRects().length);
  if (!field) return;
  if (event.target !== field || event.key !== 'Enter') return;
  const matches = document.querySelectorAll(field.id === 'search' ? '#agents a.agent' : '#directory-body .directory-agent');
  if (matches.length === 1) matches[0].click();
  else matches[0]?.focus();
});
// An agent of the list can be dropped on a swarm that runs (council.js).
$('agents').addEventListener('dragstart', (e) => {
  const key = decodeURIComponent(e.target.closest?.('a.agent')?.getAttribute('href')?.slice(1) || ''), a = agents.get(key);
  if (a && !a.sub && !a.offline && !a.done) staffDrag(e, key, nameOf(a));
});
addEventListener('hashchange', route);
const mesh = new Stream('../mesh/events', (ev, v) => { if (ev === 'mesh') onMesh(v); }, (ok) => {
  $('conn').textContent = ok ? 'live' : 'reconnecting…'; $('conn').className = 'conn ' + (ok ? 'ok' : 'bad');
  if (ok) flush();
});
function wake() { mesh.wake(); if (convStream && !convStream.closed) convStream.wake(); else listen(); flush(); readScreen(); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { convStream?.close(); convStream = null; syncTerm(); } else { syncTerm(); wake(); markSeen(); renderList(); }
});
addEventListener('online', wake);
addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
setInterval(() => { renderList(); renderHead(); }, 30e3); // the ages, and the limits that end
addEventListener('load', () => {
  route();
  if (!coarse) setTimeout(() => loadXterm().catch(() => {}), 1500);
});
renderList();
