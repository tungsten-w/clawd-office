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
      if (r.ok) { teamData = await r.json(); teamBad = ''; } else teamBad = r.status === 401 ? 'Jeton demandé.' : (await r.text()).trim();
    } catch (_) { teamBad = 'Le serveur ne répond pas.'; }
    renderTeam();
  }
  clearTimeout(teamTimer);
  if (teamOn) teamTimer = setTimeout(pollTeam, 3000);
}
document.addEventListener('visibilitychange', () => { if (teamOn && !document.hidden) pollTeam(); });

const teamAgent = (key, name) => (agents.has(key) ? `<a href="#${esc(key)}">${esc(name)}</a>` : esc(name));
const teamBadge = (key) => (key ? badge(parts(key)[0]) : '');
function teamWho(d) {
  if (!d.agents.length) return '<p class="none">Aucun agent en ligne.</p>';
  const by = new Map();
  for (const a of d.agents) { if (!by.has(a.project)) by.set(a.project, []); by.get(a.project).push(a); }
  const busy = (a) => !['idle', 'sleeping'].includes(a.state);
  return [...by].sort((x, y) => y[1].filter(busy).length - x[1].filter(busy).length || x[0].localeCompare(y[0], 'fr')).map(([project, l]) => `<div class="t-card"><h3>${esc(project)}</h3>${l.sort((x, y) => busy(y) - busy(x)).map((a) => {
    const [label, color] = STATE[a.state] || STATE.idle, w = a.work, said = w?.text || w?.asked;
    return `<div class="t-row">${badge(a.machine)}<div><b>${teamAgent(a.key, a.name)}</b> <span class="t-dim"><i style="background:var(${color})"></i>${label}</span>
      <p${w?.text ? '' : ' class="t-dim"'}>${said ? (w.text ? '' : 'Demande : ') + esc(said) : 'N\'a rien annoncé'}</p>${w?.files ? `<p class="t-files">${w.files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</p>` : ''}
      ${a.clash ? `<p class="t-clash">Doublon possible :<br>${esc(a.clash.trim()).replace(/\n/g, '<br>')}</p>` : ''}</div></div>`;
  }).join('')}</div>`).join('');
}
function teamSwarm(w) {
  const done = w.tasks.filter((t) => t.done).length, closed = !!w.closed, finished = new Set(w.tasks.filter((t) => t.done).map((t) => t.id));
  return `<details class="t-card" data-id="${esc(w.name + w.created)}"${closed ? '' : ' open'}><summary><b>${esc(w.name)}</b> <span class="t-dim">${closed ? 'fermé · ' : ''}${done}/${w.tasks.length} tâches</span><progress max="${w.tasks.length || 1}" value="${done}"></progress></summary>
    <p>${esc(w.goal)}</p><p class="t-dim">Mené par ${esc(w.lead_name)} · ${Object.entries(w.members).map(([k, n]) => teamBadge(k) + ' ' + esc(n)).join(', ')}</p>
    <ol>${w.tasks.map((t) => { const wait = (t.after || []).filter((i) => !finished.has(i));
    return `<li class="${t.done ? 'done' : t.by ? 'taken' : ''}">${esc(t.text)} <span class="t-dim">${t.done ? '✓ ' + esc(t.by_name) : t.by ? '⚙ ' + esc(t.by_name) : wait.length ? 'attend ' + wait.join(', ') : 'libre'}</span>${t.result ? `<p class="t-dim">${esc(t.result)}</p>` : ''}</li>`; }).join('')}</ol></details>`;
}
function teamMessage(m) {
  const left = m.for.length - (m.read || []).length;
  return `<div class="t-msg${m.from ? '' : ' me'}"><div class="t-dim">${teamBadge(m.from)} <b>${m.from ? teamAgent(m.from, m.from_name) : 'Toi'}</b> → ${esc(m.to_name)} · ${new Date(m.created).toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit' })} · ${left ? (m.for.length > 1 ? `lu par ${m.for.length - left}/${m.for.length}` : 'pas encore lu') : 'lu'}</div>${esc(m.text)}</div>`;
}
function renderTeam() {
  if (!teamOn) return;
  const d = teamData, box = $('team-body');
  let html = teamBad ? `<p class="bad">${esc(teamBad)}</p>` : '';
  if (!d) html ||= '<p class="none">Chargement…</p>';
  else {
    const swarms = [...d.swarms].sort((a, b) => !!a.closed - !!b.closed || Date.parse(b.created) - Date.parse(a.created));
    html += `<h2>Qui fait quoi</h2><div class="t-grid">${teamWho(d)}</div>
      <h2>Essaims</h2>${swarms.length ? swarms.map(teamSwarm).join('') : '<p class="none">Aucun essaim. Demande à un agent : « crée un essaim pour… et invite… ».</p>'}
      <h2>Messages</h2>${d.messages.length ? `<div class="t-msgs">${[...d.messages].reverse().map(teamMessage).join('')}</div>` : '<p class="none">Aucun message pour l\'instant.</p>'}`;
    const to = $('team-to'), opts = [['tous', 'Tous'], ...d.swarms.filter((w) => !w.closed).map((w) => ['essaim:' + w.name, 'Essaim ' + w.name]), ...[...new Set(d.agents.map((a) => a.project))].map((p) => ['projet:' + p, 'Projet ' + p]), ...d.agents.map((a) => [a.key, a.name])];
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
    if (r.ok) { $('team-text').value = ''; pollTeam(); } else flash('Pas envoyé : ' + (await r.text()).trim(), 9e3);
  } catch (_) { flash('Pas envoyé : le serveur ne répond pas.', 9e3); } finally { btn.disabled = false; }
});
