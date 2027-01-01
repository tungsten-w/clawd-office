'use strict';
// The agents by project, and the few to go back to when no conversation is open.
// The colour of a character, behind its portrait. UNSENSORED's shell is almost black: its red eyes instead.
const WHO_TINT = { '': BODY, gemini: GEMINI_PAL.Y, deepseek: DEEPSEEK_PAL.b };
const tintOf = (look) => WHO_TINT[look] || (ROBOTS[look]?.name === 'UNSENSORED' ? ROBOTS[look].led : ROBOTS[look]?.shell) || BODY;
function agentCard(a) {
  const model = whoOf(a), more = [a.title, a.brain && model !== runtimeOf(a) && model, subline(a)].filter(Boolean).join(' · '); // the portrait shows the program
  return `<a class="directory-agent${a.offline ? ' off' : ''}" style="--s:var(${a.offline ? '--sleeping' : isLimited(a) ? '--error' : (STATE[a.state] || STATE.idle)[1]});--who:${tintOf(lookOf(a))}" href="#${esc(a.key)}">${portrait(a)}<b>${esc(headline(a))}</b><time>${ago(a.since)}</time><span title="${esc(more)}"><em>${esc(a.offline ? 'offline' : activityOf(a).text)}</em> · ${esc(more)}</span></a>`;
}
const agentOrder = (x, y) => !!x.offline - !!y.offline || (RANK[x.state] ?? 4) - (RANK[y.state] ?? 4) || Date.parse(y.since) - Date.parse(x.since);
// The rows are only replaced when they change: focus and portraits stay.
function putCards(box, html) {
  if (box.dataset.html === html) return;
  const active = box.contains(document.activeElement) && document.activeElement.hash;
  box.innerHTML = html; box.dataset.html = html;
  if (active) [...box.querySelectorAll('a')].find(a => a.hash === active)?.focus();
  drawPortraits(box);
}
function renderHome() {
  if ($('empty').hidden) return;
  const l = [...agents.values()].filter((a) => !a.sub && !a.offline).sort(agentOrder).slice(0, 6);
  putCards($('home-agents'), l.map(agentCard).join('') || `<p class="none">${meshReady ? 'No session is open. Start one with New session.' : 'Connecting…'}</p>`);
}
$('add-agent').onclick = () => $('new').click();
$('find-agent').addEventListener('input', renderDirectory);
function renderDirectory() {
  if ($('directory').hidden) return;
  const filter = location.hash, groups = new Map();
  for (const [hash, state] of [['#waiting', 'waiting'], ['#errors', 'error']]) {
    $('directory').querySelector(`a[href="${hash}"] b`).textContent = [...agents.values()].filter((a) => !a.sub && !a.offline && a.state === state).length || '';
  }
  const search = $('find-agent').value.toLowerCase().trim();
  for (const a of agents.values()) {
    if (a.sub) continue; // shown below the parent in Messages
    if (filter === '#waiting' && (a.offline || a.state !== 'waiting')) continue;
    if (filter === '#errors' && (a.offline || a.state !== 'error')) continue;
    const project = a.project || baseName(a.cwd || '') || 'Other';
    const model = whoOf(a), runtime = runtimeOf(a);
    if (search && ![nameOf(a), subjectOf(a), project, a.machine, a.title, a.cwd, runtime, model, a.swarm].join(' ').toLowerCase().includes(search)) continue;
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(a);
  }
  const list = [...groups].sort(([x],[y]) => x.localeCompare(y)).map(([project, rows]) =>
    `<section class="t-card"><h3>${esc(project)}</h3>${rows.sort(agentOrder).map(agentCard).join('')}</section>`).join('');
  const none = search ? 'No matching agents.' : filter === '#waiting' ? 'Nobody is waiting for you.' : filter === '#errors' ? 'No agent is in error.' : 'No session is open.';
  putCards($('directory-body'), list ? `<div class="t-grid">${list}</div>` : `<p class="none">${meshReady ? none : 'Connecting…'}</p>`);
}
