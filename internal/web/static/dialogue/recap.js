'use strict';
// After a swarm: what happened, the problems and what was done about them
// (#recap:ID, or a name), and the list of all the swarms (#history). The
// server finds the problems (internal/office/problems.go).
const RC_STATES = { running: ['At work', '--working'], ended: ['End voted', '--idle'], closed: ['Closed by its lead', '--idle'], stopped: ['Stopped', '--error'] };
const RC_STATUS = { open: ['Open', '--error'], partly: ['Partly', '--waiting'], solved: ['Solved', '--idle'] };
const rc = { view: '', ref: '', data: null, bad: '', rows: null, timer: 0, seq: 0, from: '', html: '' };

const rcTag = ([label, color]) => `<span class="rc-tag" style="--s:var(${color})">${label}</span>`;
const rcDate = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const rcHour = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function rcLast(ms) {
  const m = Math.max(1, Math.round(ms / 6e4)), h = Math.floor(m / 60);
  return h >= 48 ? `${Math.floor(h / 24)} d ${h % 24} h` : h ? `${h} h ${m % 60} min` : `${m} min`;
}
const rcCount = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// A long text is cut; a click shows all of it.
function rcLong(text, id, n = 260) {
  const t = String(text || '').trim();
  if (t.length <= n) return `<p class="rc-text">${esc(t)}</p>`;
  return `<details class="rc-long" data-id="${esc(id)}"><summary><span class="rc-cut">${esc(t.slice(0, n).replace(/\s+\S*$/, ''))}… <u>Show all</u></span><span class="rc-less"><u>Show less</u></span></summary><p class="rc-text">${esc(t)}</p></details>`;
}

// ─── routes ─────────────────────────────────────────────────────────────
function showRecap(ref, history, village) {
  const view = ref ? 'recap' : history ? 'history' : '', was = rc.view;
  $('recap').hidden = !view; $('rc-tools').hidden = !history;
  if (history) $('history-open').setAttribute('aria-current', 'page'); else $('history-open').removeAttribute('aria-current');
  if (view !== rc.view || ref !== rc.ref) {
    if (ref) rc.from = was === 'history' ? 'history' : was === 'recap' ? rc.from : '';
    if (ref && !rcIs(ref)) rc.data = null;
    Object.assign(rc, { view, ref, bad: '', html: '' });
    $('rc-body').innerHTML = ''; $('rc-body').scrollTop = 0; clearTimeout(rc.timer); rc.seq++;
    if (view) { rcRender(); rcLoad(); }
  }
  rcTabs(village);
}
const rcIs = (ref) => !!rc.data && (rc.data.id === ref || rc.data.swarm.name === ref);
// Which swarm the list shows as open.
const rcOn = (name) => location.hash === '#village:' + encodeURIComponent(name) || location.hash === '#village:' + name || rc.view === 'recap' && (rc.data ? rc.data.swarm.name : rc.ref) === name;
function rcTabs(village) {
  const name = village || (rc.view === 'recap' && rc.data?.swarm.name) || '', el = $('sw-tabs');
  el.hidden = !village && rc.view !== 'recap';
  if (el.hidden) return;
  const ref = village ? (rc.data?.map && rc.data.swarm.name === village ? rc.data.id : village) : rc.ref, map = village || rc.data?.map;
  const html = `<a href="#recap:${encodeURIComponent(ref)}"${village ? '' : ' aria-current="page"'}>Recap</a>${map ? `<a href="#village:${encodeURIComponent(name)}"${village ? ' aria-current="page"' : ''}>Map</a>`
    : `<span${rc.data ? ' title="The map is only kept for a week, for the swarms you launched"' : ''}>Map${rc.data ? ' <small>no longer kept</small>' : ''}</span>`}`;
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
async function rcLoad() {
  clearTimeout(rc.timer);
  const seq = ++rc.seq, { view } = rc;
  if (!document.hidden) {
    try {
      const r = await api(view === 'recap' ? `../office/historique/${encodeURIComponent(rc.ref)}` : `../office/historique?q=${encodeURIComponent($('rc-search').value.trim())}`, 'GET');
      const text = await r.text();
      if (seq !== rc.seq) return;
      if (!r.ok) rc.bad = r.status === 401 ? 'Token required.' : text.trim();
      else { rc.bad = ''; if (view === 'recap') rc.data = JSON.parse(text); else rc.rows = JSON.parse(text); }
    } catch (_) { if (seq !== rc.seq) return; rc.bad = 'The server is not answering.'; }
    rcRender();
    if (view === 'recap') { rcTabs(''); renderList(); }
  }
  // A swarm that is over changes once more: when it is judged.
  const w = rc.data?.swarm, still = view === 'history' || rc.bad || !w?.closed || w.auto?.judge && !w.auto.judge.at;
  if (still) rc.timer = setTimeout(rcLoad, view === 'recap' && !w?.closed ? 5e3 : 15e3);
}
document.addEventListener('visibilitychange', () => { if (rc.view && !document.hidden) rcLoad(); });

function rcRender() {
  const list = rc.view === 'history', d = rc.data, box = $('rc-body');
  $('rc-name').textContent = list ? 'History' : d?.swarm.name || 'Swarm';
  $('rc-sub').textContent = list ? 'All the swarms, their problems and the solutions' : d ? `Recap · ${rcDate(d.swarm.created)}` : '';
  const bad = rc.bad ? `<p class="bad" role="alert">${esc(rc.bad)}</p>` : '';
  const html = bad + (list ? (rc.rows ? rcHistory(rc.rows) : bad ? '' : '<p class="none">Loading…</p>') : d ? rcRecap(d) : bad ? '' : '<p class="none">Loading…</p>');
  if (html === rc.html) return;
  // Drawn again while someone reads: what is open, the focus and the place stay.
  const at = (e) => e?.closest?.('[data-id]')?.dataset.id, f = box.contains(document.activeElement) ? at(document.activeElement) : '';
  const opened = new Map([...box.querySelectorAll('details')].map((e) => [e.dataset.id, e.open])), y = box.scrollTop;
  box.innerHTML = html; rc.html = html;
  for (const e of box.querySelectorAll('details')) if (opened.has(e.dataset.id)) e.open = opened.get(e.dataset.id);
  if (f) { const e = [...box.querySelectorAll('[data-id]')].find((x) => x.dataset.id === f); (e?.querySelector(':scope > summary') || e)?.focus({ preventScroll: true }); }
  box.scrollTop = y;
}

// ─── the history ────────────────────────────────────────────────────────
function rcHistory(rows) {
  const want = $('rc-state').value, l = rows.filter((r) => !want || r.state === want);
  if (!l.length) return `<p class="none">${want || $('rc-search').value.trim() ? 'No swarm matches.' : 'No swarm yet.'}</p>`;
  return `<ul class="rc-list">${l.map((r) => `<li><a class="t-card" data-id="${esc(r.id)}" href="#recap:${encodeURIComponent(r.id)}"><span class="rc-top"><b>${esc(r.name)}</b>${rcTag(RC_STATES[r.state] || RC_STATES.closed)}<time class="t-dim">${rcDate(r.created)}</time></span>
    <span class="rc-goal">${esc(r.goal)}</span>
    <span class="t-dim">${[[r.open, 'open', '--error'], [r.partly, 'partly', '--waiting'], [r.solved, 'solved', '--idle']].filter(([n]) => n).map(([n, l, c]) => `<b class="rc-n" style="--s:var(${c})">${+n} ${l}</b>`).join(' · ') || 'No problem recorded'}</span></a></li>`).join('')}</ul>`;
}
let rcTyping = 0;
$('rc-search').addEventListener('input', () => { clearTimeout(rcTyping); rcTyping = setTimeout(() => { if (rc.view === 'history') rcLoad(); }, 200); });
$('rc-state').addEventListener('change', rcRender);
$('rc-back').addEventListener('click', () => { location.hash = rc.view === 'recap' && rc.from ? rc.from : 'swarms'; });

// ─── one swarm ──────────────────────────────────────────────────────────
function rcRecap(d) {
  const w = d.swarm, a = w.auto, tasks = w.tasks || [], props = w.proposals || [], done = tasks.filter((t) => t.done).length;
  const end = props.find((p) => p.end && p.status === 'adoptée'), last = end || props.filter((p) => p.report?.length).pop();
  const checks = new Map((last?.report || []).map((c) => [c.critere, c])), crit = a?.criteria || [];
  const nums = [...new Set([...crit.map((_, i) => i + 1), ...checks.keys()])].sort((x, y) => x - y);
  const met = end ? nums.filter((n) => checks.get(n)?.etat === 'atteint').length : null;
  const people = a ? [...(a.peers || []), ...(a.former || [])].map((p) => p.name) : Object.values(w.members || {});
  const fact = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const goal = String(w.goal || '').trim();
  const work = d.problems.filter((p) => p.kind !== 'harness'), harness = d.problems.filter((p) => p.kind === 'harness'), n = (s) => work.filter((p) => p.status === s).length;
  return `<section>${rcTag(RC_STATES[d.state] || RC_STATES.closed)}
    ${goal.length > 260 || goal.includes('\n') ? `<details class="rc-long" data-id="goal"><summary><span>${esc(d.goal)} <u class="rc-cut">Show the whole goal</u><u class="rc-less">Show less</u></span></summary><p class="rc-text">${esc(goal)}</p></details>` : `<p class="rc-text">${esc(goal)}</p>`}
    <dl class="rc-facts">${fact('Started', rcDate(w.created))}${fact('Lasted', rcLast((w.closed ? Date.parse(w.closed) : Date.now()) - Date.parse(w.created)) + (w.closed ? '' : ' so far'))}
      ${fact('Tasks done', tasks.length ? `${done}/${tasks.length}` : 'None')}${fact('Criteria met', met !== null && nums.length ? `${met}/${nums.length}` : nums.length ? `Not voted <small>(${nums.length})</small>` : 'None set')}
      ${a ? fact('Turns', +a.turns || 0) + fact('Cost', `≈ $${(+a.cost || 0).toFixed(2)}`) : ''}${fact('Members', `<span title="${esc(people.join(', '))}">${people.length}</span>`)}</dl>
    ${people.length ? `<p class="t-dim">${people.map(esc).join(', ')}</p>` : ''}</section>
  <h2>Result</h2>${end ? rcLong(end.text, 'end', 600) : a?.judge?.summary ? `<p class="t-dim">No end was voted. The judge's summary:</p>${rcLong(a.judge.summary, 'end', 600)}` : `<p class="none">${w.closed ? 'No conclusion recorded' : 'No conclusion recorded yet'}</p>`}
    ${nums.length ? `${last && !end ? `<p class="t-dim">As claimed in proposal ${+last.id}, which was not adopted:</p>` : ''}<ul class="rc-checks">${nums.map((i) => { const c = checks.get(i), [icon, label, color] = { atteint: ['✓', 'Met', '--idle'], partiel: ['◐', 'Partly', '--waiting'], non: ['✗', 'Not met', '--error'] }[c?.etat] || ['–', 'Not assessed', '--dim'];
      return `<li style="--s:var(${color})"><span class="rc-mark">${icon} ${label}</span><div><b>${esc(crit[i - 1] || 'Criterion ' + i)}</b>${c?.preuve ? rcLong(c.preuve, 'check-' + i, 200) : ''}</div></li>`; }).join('')}</ul>` : ''}
  <h2>What happened</h2><ol class="rc-line">${rcTimeline(w, end).map((e) => `<li><time>${rcHour(e.t)}</time><span>${e.icon}</span><div>${e.html}</div></li>`).join('')}</ol>
  <h2>Problems → Solutions</h2>${work.length ? `<p class="t-dim">${n('open')} open · ${n('partly')} partly solved · ${n('solved')} solved</p>${work.map((p) => rcProblem(w, p)).join('')}` : '<p class="none">No problem recorded.</p>'}
  ${harness.length ? `<details class="rc-group" data-id="harness"><summary><b>🔧 Harness problems</b> <span class="t-dim">${harness.length}, about the tools, not the work</span></summary>${harness.map((p) => rcProblem(w, p)).join('')}</details>` : ''}
  ${tasks.length ? `<details class="rc-group" data-id="tasks"><summary><b>Tasks</b> <span class="t-dim">${done}/${tasks.length} done</span></summary>${tasks.map((t) => rcTask(t)).join('')}</details>` : '<h2>Tasks</h2><p class="none">No task.</p>'}`;
}
const rcTask = (t) => `<div class="t-card"><p><b>${+t.id}.</b> ${esc(t.text)}</p><p class="t-dim">${t.done ? `✓ Done by ${esc(t.by_name)}, ${rcHour(t.done)}` : t.by ? `Taken by ${esc(t.by_name)}` : 'Not done'}</p>${t.result ? rcLong(t.result, 'task-' + t.id) : t.done ? '<p class="t-dim">No result recorded</p>' : ''}</div>`;

// The key moments: the tasks finished between two of them make one line.
function rcTimeline(w, end) {
  const a = w.auto, out = [{ t: w.created, icon: '🐝', html: a ? 'The swarm was launched' : `Opened by ${esc(w.lead_name)}` }];
  if (a?.tracks?.length && a.opened) out.push({ t: a.opened, icon: '✉️', html: `${rcCount(a.tracks.length, 'track')} opened: the debate starts` });
  for (const p of w.proposals || []) if (p.settled && p !== end) out.push({ t: p.settled, icon: '🗳️', html: `${p.end ? 'End' : 'Plan'} of ${esc(p.by_name)} ${STATUS[p.status] || esc(p.status)} <span class="t-dim">proposal ${+p.id}${p.tasks?.length ? ', ' + rcCount(p.tasks.length, 'task') : ''}</span>` });
  if (w.closed) out.push({ t: w.closed, icon: '🏁', html: end ? 'The end was voted' : a ? 'Stopped before an end was voted' : 'Closed' });
  if (a?.judge?.at) out.push({ t: a.judge.at, icon: '⚖️', html: 'The judge gave the points' });
  for (const t of w.tasks || []) if (t.done) out.push({ t: t.done, task: t.id });
  out.sort((x, y) => Date.parse(x.t) - Date.parse(y.t));
  const rows = [];
  for (const e of out) {
    const l = rows[rows.length - 1];
    if (!e.task) rows.push(e); else if (l?.tasks) { l.tasks.push(e.task); l.t = e.t; } else rows.push({ t: e.t, icon: '✓', tasks: [e.task] });
  }
  for (const r of rows) if (r.tasks) r.html = `${rcCount(r.tasks.length, 'task')} done <span class="t-dim">${r.tasks.length > 1 ? 'numbers' : 'number'} ${r.tasks.join(', ')}</span>`;
  return rows;
}
const RC_MOVES = { refute: 'refutes', contre: 'makes a counter-proposal', concede: 'concedes', accepte: 'is convinced', maintient: 'stands firm', esquive: 'says it was dodged', replique: 'replies' };
function rcProblem(w, p) {
  const id = [p.kind, p.objection || p.proposal || 0, p.criterion || 0, p.kind === 'harness' ? p.text : ''].join('-');
  const o = p.objection && (w.auto?.objections || []).find((x) => x.id === p.objection), t = p.task && (w.tasks || []).find((x) => x.id === p.task);
  const track = p.track && (w.auto?.tracks || []).find((x) => x.id === p.track), prop = (n) => n && (w.proposals || []).find((x) => x.id === n);
  const linked = (x, title) => (x ? `<h4>${title}</h4>${`<p class="t-dim">By ${esc(x.by_name)}${x.status !== undefined ? ', ' + (STATUS[x.status] || 'being voted') : ''}</p>`}<p class="rc-text">${esc(x.text)}</p>` : '');
  const by = p.by ? `<span class="t-dim">${p.kind === 'criterion' ? 'Reported by' : p.kind === 'vote' ? 'Raised by' : p.kind === 'harness' ? 'Met by' : 'Raised by'} ${esc(p.by)}${o ? ' to ' + esc(o.to_name) : ''}${p.times > 1 ? `, ${+p.times} times` : ''}</span>` : '';
  return `<details class="t-card rc-p" data-id="${esc(id)}" style="--s:var(${(RC_STATUS[p.status] || RC_STATUS.open)[1]})"><summary>
      <span class="rc-top">${rcTag(RC_STATUS[p.status] || RC_STATUS.open)}${by}</span>
      <span class="rc-pair"><span><small>Problem</small><span class="rc-clip">${esc(p.text)}</span></span>
      <span><small>Solution${p.solution && p.solution_by ? ' by ' + esc(p.solution_by) : ''}</small><span class="rc-clip${p.solution ? '' : ' t-dim'}">${p.solution ? esc(p.solution) : 'No solution recorded'}</span></span></span>
    </summary><div class="rc-more">${p.note ? `<p>${esc(p.note)}</p>` : ''}
      ${p.criterion && p.kind !== 'criterion' && w.auto?.criteria?.[p.criterion - 1] ? `<h4>Criterion ${+p.criterion}</h4><p class="rc-text">${esc(w.auto.criteria[p.criterion - 1])}</p>` : ''}
      ${o?.replies?.length ? `<h4>What they said</h4>${o.replies.map((r) => `<div class="t-msg"><div class="t-dim"><b>${esc(r.by_name)}</b> ${RC_MOVES[r.position] || esc(r.position)} · ${rcHour(r.at)}</div>${esc(r.text)}${r.change ? `\n<b>What changes:</b> ${esc(r.change)}` : ''}</div>`).join('')}` : ''}
      ${t ? `<h4>Task concerned</h4>${rcTask(t)}` : ''}${linked(track, `Track ${+p.track} concerned`)}${linked(prop(p.proposal), `Proposal ${+p.proposal}`)}${p.next !== p.proposal ? linked(prop(p.next), `Proposal ${+p.next}, adopted next`) : ''}</div></details>`;
}
