'use strict';
// The team page: who does what, the swarms and what the agents tell each
// other through the MCP server of clawd-office.
let teamOn = false, teamTimer = 0, teamData = null, teamBad = '';

function showTeam(on) {
  $('team').hidden = !on;
  if (on) $('team-link').setAttribute('aria-current', 'page'); else $('team-link').removeAttribute('aria-current');
  if (on === teamOn) return;
  teamOn = on; clearTimeout(teamTimer);
  if (on) { renderTeam(); pollTeam(); }
}
async function pollTeam() {
  clearTimeout(teamTimer);
  if (!teamOn) return;
  if (!document.hidden) {
    try {
      const r = await api('../office', 'GET');
      if (r.ok) { teamData = await r.json(); teamBad = ''; } else teamBad = r.status === 401 ? 'Token required.' : (await r.text()).trim();
    } catch (_) { teamBad = 'The server is not answering.'; }
    renderTeam();
  }
  clearTimeout(teamTimer);
  if (teamOn) teamTimer = setTimeout(pollTeam, 3000);
}
document.addEventListener('visibilitychange', () => { if (teamOn && !document.hidden) pollTeam(); });

const teamAgent = (key, name) => (agents.has(key) ? `<a href="#${esc(key)}">${esc(name)}</a>` : esc(name));
const teamBadge = (key) => (key ? badge(parts(key)[0]) : '');
function teamWho(d) {
  if (!d.agents.length) return '<p class="none">No agent online.</p>';
  const by = new Map();
  for (const a of d.agents) { if (!by.has(a.project)) by.set(a.project, []); by.get(a.project).push(a); }
  const busy = (a) => !['idle', 'sleeping'].includes(a.state);
  return [...by].sort((x, y) => y[1].filter(busy).length - x[1].filter(busy).length || x[0].localeCompare(y[0], 'en')).map(([project, l]) => `<div class="t-card"><h3>${esc(project)}</h3>${l.sort((x, y) => busy(y) - busy(x)).map((a) => {
    const [label, color] = STATE[a.state] || STATE.idle, w = a.work, said = w?.text || w?.asked;
    return `<div class="t-row">${badge(a.machine)}<div><b>${teamAgent(a.key, a.name)}</b> <span class="t-dim"><i style="background:var(${color})"></i>${label}</span>
      <p${w?.text ? '' : ' class="t-dim"'}>${said ? (w.text ? '' : 'Request: ') + esc(said) : 'Nothing announced'}</p>${w?.files ? `<p class="t-files">${w.files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</p>` : ''}
      ${a.clash ? `<p class="t-clash">Possible duplicate:<br>${esc(a.clash.trim()).replace(/\n/g, '<br>')}</p>` : ''}</div></div>`;
  }).join('')}</div>`).join('');
}
function teamSwarm(w) {
  w.tasks ||= [];
  const done = w.tasks.filter((t) => t.done).length, closed = !!w.closed, finished = new Set(w.tasks.filter((t) => t.done).map((t) => t.id));
  const a = w.auto;
  return `<details class="t-card" data-id="${esc(w.name + w.created)}"${closed ? '' : ' open'}><summary><b>${esc(w.name)}</b> <span class="t-dim">${closed ? 'closed · ' : ''}${done}/${w.tasks.length} tasks</span><progress max="${w.tasks.length || 1}" value="${done}"></progress></summary>
    <p>${esc(w.goal)}</p>${a ? teamEngine(w) : ''}<p class="t-dim">${a ? 'No boss, all equal' : 'Led by ' + esc(w.lead_name)} · ${a ? a.peers.map((p) => `<span class="t-peer${p.running ? ' on' : ''}" title="${esc(p.angle)} · ${p.turns} turns">${esc(p.name)}</span>`).join(' ') : Object.entries(w.members).map(([k, n]) => teamBadge(k) + ' ' + esc(n)).join(', ')}</p>
    ${(w.proposals || []).map((p) => teamProposal(w, p)).join('')}
    <ol>${w.tasks.map((t) => { const wait = (t.after || []).filter((i) => !finished.has(i));
    return `<li class="${t.done ? 'done' : t.by ? 'taken' : ''}">${esc(t.text)} <span class="t-dim">${t.done ? '✓ ' + esc(t.by_name) : t.by ? '⚙ ' + esc(t.by_name) : wait.length ? 'waits for ' + wait.join(', ') : 'free'}</span>${t.result ? `<p class="t-dim">${esc(t.result)}</p>` : ''}</li>`; }).join('')}</ol>
    ${a ? teamDebate(w) : ''}</details>`;
}
// A launched swarm: how its engine is doing, the votes, the debate.
function teamEngine(w) {
  const a = w.auto, lost = !a.paused && !w.closed && Date.now() - Date.parse(a.beat) > 60e3, on = a.peers.filter((p) => p.running).length;
  const ended = (w.proposals || []).find((p) => p.end && p.status === 'adoptée');
  const st = w.closed ? (ended ? '✓ Finished, the end was voted' : 'Stopped by you') : a.paused ? 'Paused' : lost ? 'Engine stopped' : !a.planned ? 'Debating' : 'At work';
  const btn = (what, label) => `<button type="button" data-swarm="${esc(w.name)}" data-do="${what}">${label}</button>`;
  return `<p><b>${st}</b> <span class="t-dim">${w.closed ? '' : on + ' speaking · '}${a.turns}/${a.max} turns · ≈ ${a.cost.toFixed(2)} $ at API prices · ${esc(a.model)}</span></p>
    ${a.why && !w.closed ? `<p class="t-clash">${esc(a.why)}</p>` : ''}${ended ? `<p class="t-end">${esc(ended.text)}</p>` : ''}
    ${a.dir ? `<p class="t-dim">Folder: <code>${esc(a.dir)}</code></p>` : ''}
    <p class="t-btns"><a class="t-launch" href="#village:${encodeURIComponent(w.name)}">🧠 ${w.closed ? 'Replay, with the map' : 'Watch live, with the map'}</a> <a class="t-launch" href="../performance/#${encodeURIComponent(w.name)}">📊 ${w.closed ? 'Who was the most efficient' : 'Who is the most efficient'}</a></p>
    ${w.closed ? '' : `<p class="t-btns">${btn('effectif', '👋 Hire · 📦 Fire')}${a.paused || lost ? btn('reprendre', 'Resume') : btn('pause', 'Pause')}${btn('arreter', 'Stop')}</p>`}`;
}
function teamProposal(w, p) {
  const v = Object.values(p.votes), yes = v.filter((x) => x.yes).length, n = Object.keys(w.members).length; // how many are needed depends on the silent ones: the engine knows, the live page shows it
  const head = `<b>${p.end ? 'End proposed' : 'Plan proposed'} by ${esc(p.by_name)}</b> <span class="t-dim">${STATUS[p.status] || esc(p.status || 'being voted')} · ${yes} for, ${v.length - yes} against, ${n} members</span>`;
  const body = `<p>${esc(p.text)}</p>${v.filter((x) => !x.yes && x.why).map((x) => `<p class="t-dim">✗ ${esc(x.name)} : ${esc(x.why)}</p>`).join('')}`;
  return p.status ? `<details class="t-vote" data-id="${esc(w.name + '#' + p.id)}"><summary>${head}</summary>${body}</details>` : `<div class="t-vote">${head}${body}</div>`;
}
// Who comes back in the next swarm, who was put out, and what is broken in
// the harness (internal/office/judge.go).
function teamCareers(l) {
  if (!l.length) return '<p class="none">No points yet. When a swarm ends, a judge apart from it gives each member points: the last quarter leaves, the others go on to the next swarm.</p>';
  const s = [...l].sort((a, b) => !!a.out - !!b.out || b.level - a.level || b.points / b.swarms - a.points / a.swarms);
  return `<table class="t-points"><thead><tr><th>Agent</th><th>Average</th><th>Total</th><th>Swarms</th><th></th></tr></thead><tbody>${s.map((c) => `<tr class="${c.out ? 'out' : ''}" title="${esc(c.angle)}"><td>${esc(c.name)} ${'⭐'.repeat(Math.min(5, c.level))}</td><td>${Math.round(c.points / c.swarms)}</td><td>${+c.points}</td><td>${+c.swarms}</td><td>${c.out ? '📦 Fired' : 'In the next swarm'}</td></tr>`).join('')}</tbody></table>`;
}
const teamOpenTroubles = () => (teamData?.troubles || []).filter((t) => !t.solved);
function teamTroubles() {
  const l = teamOpenTroubles();
  if (!l.length) return '<p class="none">No known problem.</p>';
  return `<p class="t-dim">Found by the judge in the conversations. The next swarm is told how to get round them. Nothing is repaired by itself.</p>${l.map((t) => `<details class="t-card" data-id="harness-${+t.id}"><summary><b>${esc(t.text)}</b> <span class="t-dim">${+t.seen} swarm${t.seen > 1 ? 's' : ''}, last: ${esc(t.swarm)}</span></summary>
    ${t.proof ? `<p><b>Proof:</b> ${esc(t.proof)}</p>` : ''}${t.fix ? `<p><b>To repair it:</b> ${esc(t.fix)}</p>` : ''}${t.hint ? `<p><b>Meanwhile:</b> ${esc(t.hint)}</p>` : ''}<p class="t-btns"><button type="button" data-solved="${+t.id}">Solved</button></p></details>`).join('')}
    <p class="t-btns"><button type="button" id="l-repair">🔧 Prepare a swarm to repair them</button></p>`;
}
const inTime = (m, w) => Date.parse(m.created) >= Date.parse(w.created) && (!w.closed || Date.parse(m.created) <= Date.parse(w.closed));
function teamDebate(w) {
  const l = teamData.messages.filter((m) => m.to === 'essaim:' + w.name || (w.members[m.from] && (w.members[m.to] || (m.to === 'utilisateur' && inTime(m, w)))));
  return `<h4>Debate</h4>${l.length ? l.slice(-60).reverse().map((m) => `<div class="t-msg${m.from ? '' : ' me'}"><div class="t-dim"><b>${m.from ? esc(m.from_name) : 'You'}</b>${m.to.startsWith('essaim:') ? '' : ' → ' + esc(m.to_name)} · ${new Date(m.created).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</div>${esc(m.text)}</div>`).join('') : '<p class="t-dim">Nobody has spoken yet.</p>'}`;
}
function teamMessage(m) {
  const left = m.to === 'utilisateur' ? !m.read?.length : m.for.length - (m.read || []).length;
  return `<div class="t-msg${m.from ? '' : ' me'}"><div class="t-dim">${teamBadge(m.from)} <b>${m.from ? teamAgent(m.from, m.from_name) : 'You'}</b> → ${esc(m.to_name)} · ${new Date(m.created).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${left ? (m.for.length > 1 ? `read by ${m.for.length - left}/${m.for.length}` : 'not read yet') : 'lu'}</div>${esc(m.text)}</div>`;
}
function renderTeam() {
  if (!teamOn) return;
  const d = teamData, box = $('team-body');
  let html = teamBad ? `<p class="bad">${esc(teamBad)}</p>` : '';
  if (!d) html ||= '<p class="none">Loading…</p>';
  else {
    const auto = d.swarms.filter((w) => w.auto), talk = d.messages.filter((m) => !auto.some((w) => m.to === 'essaim:' + w.name || w.members[m.from]));
    const swarms = [...d.swarms].sort((a, b) => !!a.closed - !!b.closed || Date.parse(b.created) - Date.parse(a.created));
    html += `<h2>Who does what</h2><div class="t-grid">${teamWho(d)}</div>
      <h2>Swarms <button type="button" id="l-open" class="t-launch">🐝 Launch a swarm</button></h2>${swarms.length ? swarms.map(teamSwarm).join('') : '<p class="none">No swarm. Launch one with your goal.</p>'}
      <h2>Points</h2>${teamCareers(d.careers || [])}
      <h2>Harness problems</h2>${teamTroubles()}
      <h2>Messages</h2>${talk.length ? `<div class="t-msgs">${talk.reverse().map(teamMessage).join('')}</div>` : '<p class="none">No messages yet.</p>'}`;
    const to = $('team-to'), opts = [['tous', 'Everyone'], ...d.swarms.filter((w) => !w.closed).map((w) => ['essaim:' + w.name, 'Swarm ' + w.name]), ...[...new Set(d.agents.map((a) => a.project))].map((p) => ['projet:' + p, 'Project ' + p]), ...d.agents.map((a) => [a.key, a.name])];
    const o = opts.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('');
    if (to.dataset.html !== o) { const v = to.value; to.innerHTML = o; to.dataset.html = o; if (opts.some((x) => x[0] === v)) to.value = v; }
  }
  if (box.dataset.html === html) return;
  const shut = new Map([...box.querySelectorAll('details')].map((e) => [e.dataset.id, e.open])), y = box.scrollTop;
  box.innerHTML = html; box.dataset.html = html;
  for (const e of box.querySelectorAll('details')) if (shut.has(e.dataset.id)) e.open = shut.get(e.dataset.id);
  box.scrollTop = y;
}
$('team-back').addEventListener('click', () => { location.hash = ''; });
$('team-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) { e.preventDefault(); $('team-form').requestSubmit(); } });
$('team-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('team-text').value.trim(), btn = e.target.querySelector('[type=submit]');
  if (!text || btn.disabled) return;
  btn.disabled = true;
  try {
    const r = await api('../office/message', 'POST', { a: $('team-to').value, texte: text });
    if (r.ok) { $('team-text').value = ''; pollTeam(); } else flash('Not sent: ' + (await r.text()).trim(), 9e3);
  } catch (_) { flash('Not sent: the server is not answering.', 9e3); } finally { btn.disabled = false; }
});

// Buttons live in a part of the page that is drawn again and again.
$('team-body').addEventListener('click', async (e) => {
  if (e.target.id === 'l-open') { openLaunch(); return; }
  if (e.target.id === 'l-repair') {
    $('l-goal').value = 'Repair these problems of clawd-office, the harness of the swarms. Work on a copy of its repository in the shared folder, test, and deliver patches with how to apply them.\n' + teamOpenTroubles().map((t) => `- ${t.text}${t.fix ? ' Idea: ' + t.fix : ''}`).join('\n').slice(0, 3000);
    $('l-goal').dispatchEvent(new Event('input')); openLaunch(); return;
  }
  if (e.target.dataset.solved) {
    e.target.disabled = true;
    try { const r = await api(`../office/harnais/${e.target.dataset.solved}/resolu`, 'POST'); if (!r.ok) flash((await r.text()).trim(), 9e3); } catch (_) { flash('The server is not answering.', 9e3); }
    pollTeam(); return;
  }
  const b = e.target.closest('[data-do]'); if (!b) return;
  const { swarm, do: what } = b.dataset;
  if (what === 'effectif') return manageStaff(swarm, pollTeam);
  if (what === 'arreter' && !confirm(`Stop the swarm “ ${swarm} ” for good? The files already made stay.`)) return;
  b.disabled = true;
  try {
    const r = await api(`../office/essaims/${encodeURIComponent(swarm)}/${what}`, 'POST');
    if (!r.ok) flash((await r.text()).trim(), 9e3);
  } catch (_) { flash('The server is not answering.', 9e3); }
  b.disabled = false; pollTeam();
});
function openLaunch() { $('lancer').hidden = false; $('l-err').textContent = ''; launchNote(); $('l-goal').focus(); }
function launchNote() {
  const n = +$('l-count').value || 0;
  $('l-max').min = Math.max(2, n * 4); // minTurns in swarm.go
  const back = (teamData?.careers || []).filter((c) => !c.out).length;
  // Half: debateShare in internal/office/swarm.go.
  $('l-note').textContent = `${n} agents, each with its own memory; ${$('l-once').value || 1} speak at the same time to spare the machine. A turn is one agent called once. At most half of the turns go to the debate, the rest is kept to vote and to build. At ${$('l-max').value || 0} turns, the swarm pauses and asks you whether to go on. More turns, more loops, and more of your Claude plan used: start small to see.${back ? ` ${Math.min(back, n)} of them come from the swarms before, chosen by their points.` : ''} At the end, a judge gives points: the last quarter is fired.${n > 6 || $('l-model').value === 'opus' ? ' ⚠ This many agents, or Opus, can use up the 5-hour limit of a Pro plan in minutes; the swarm and your other Claudes then wait for the reset.' : ''}`;
}
let nameTouched = false;
$('l-name').addEventListener('input', () => { nameTouched = !!$('l-name').value; });
$('l-goal').addEventListener('input', () => {
  if (nameTouched) return;
  const skip = new Set('une des les pour avec dans sur concevoir créer faire construire imaginer the and for with that this design create make build imagine'.split(' '));
  $('l-name').value = ($('l-goal').value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{3,}/g) || []).filter((x) => !skip.has(x)).slice(0, 3).join('-').slice(0, 40);
});
$('l-count').addEventListener('input', () => { const n = +$('l-count').value || 2; $('l-max').value = Math.min(n * 30, Math.max(n * 15, 150)); }); // 15 each leaves a small swarm unfinished (MESURES.md)
$('lancer').addEventListener('input', launchNote);
$('l-no').addEventListener('click', () => { $('lancer').hidden = true; });
$('lancer').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('lancer').hidden = true; });
$('lancer').addEventListener('submit', async (e) => {
  e.preventDefault(); $('l-go').disabled = true; $('l-err').textContent = '';
  try {
    const r = await api('../office/essaims', 'POST', { but: $('l-goal').value, criteres: $('l-criteria').value, essaim: $('l-name').value, nombre: +$('l-count').value, ensemble: +$('l-once').value, tours: +$('l-max').value, modele: $('l-model').value, droits: $('l-rights').value });
    if (r.ok) { $('lancer').hidden = true; location.hash = 'village:' + encodeURIComponent($('l-name').value); $('l-goal').value = $('l-criteria').value = $('l-name').value = ''; nameTouched = false; } else $('l-err').textContent = (await r.text()).trim();
  } catch (_) { $('l-err').textContent = 'The server is not answering.'; } finally { $('l-go').disabled = false; }
});
