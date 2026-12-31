'use strict';
// The tree of the left bar: a session, under it what it started (its
// subagents, the sessions opened from its shell), and the members of a
// launched swarm under the name of the swarm. dialogue.js draws the rows.
let swarms = []; // launched by the user and still open: { name, members }
const treeOpen = store.get('dialogue-tree', {}); // key -> true: everything under it is listed
const KIDS = 8; // running ones listed before the rest is folded

// One entry per subagent, next to the sessions: it opens like one, read-only.
function addSubs(map, parent) {
  for (const s of parent.offline ? [] : parent.subs || []) {
    const key = parent.machine + '/' + s.id;
    map.set(key, { ...s, sub: true, key, session_id: s.id, name: s.type, label: { name: s.type }, machine: parent.machine, title: parent.title, cwd: parent.cwd, root: parent.key, parent: s.parent || '' });
  }
}
async function pollSwarms() {
  const r = await titleGet('../office');
  if (!r.ok) return;
  const before = JSON.stringify(swarms);
  swarms = (await r.json()).swarms.filter((w) => w.auto && !w.closed).map((w) => ({ name: w.name, members: w.members || {} }));
  if (JSON.stringify(swarms) !== before) { nameMembers(agents); renderList(); renderHead(); }
}
// In a swarm the members have a name of their own.
function nameMembers(map) {
  for (const w of swarms) for (const [k, name] of Object.entries(w.members)) {
    const a = map.get(k);
    if (a) { a.swarm = w.name; if (!hasOwnName(a)) a.label = { ...a.label, name }; }
  }
}
// The key of what an agent hangs from, '' at the top.
function upOf(a) {
  if (a.hive) return '';
  const at = a.parent && a.machine + '/' + a.parent;
  if (at && at !== a.key && agents.has(at)) return at;
  if (a.root && agents.has(a.root)) return a.root;
  return a.swarm && !a.offline ? 'swarm:' + a.swarm : '';
}
// Builds the tree of the agents that match, with what they hang from.
function treeOf(all, match) {
  const nodes = new Map(), roots = [];
  const node = (a) => {
    let n = nodes.get(a.key);
    if (n) return n;
    nodes.set(a.key, n = { a, kids: [] });
    const up = upOf(a);
    if (!up) roots.push(n);
    else node(agents.get(up) || { key: up, swarm: a.swarm, hive: true, machine: a.machine, label: { name: a.swarm }, state: 'idle', since: a.since }).kids.push(n);
    return n;
  };
  for (const a of all) if (match(a)) node(a);
  // A branch is as urgent and as recent as its most urgent leaf.
  const weigh = (n) => {
    n.kids.forEach(weigh);
    n.live = !n.a.done || n.kids.some((k) => k.live);
    n.rank = Math.min(n.a.hive ? 9 : n.a.done ? 5 : RANK[n.a.state] ?? 3, ...n.kids.map((k) => k.rank));
    n.waits = !n.a.offline && n.a.state === 'waiting' || n.kids.some((k) => k.waits);
    n.kids.sort(order);
  };
  roots.forEach(weigh);
  return roots.sort(order);
}
const order = (x, y) => y.live - x.live || x.rank - y.rank || (Date.parse(y.a.since) || 0) - (Date.parse(x.a.since) || 0) || x.a.key.localeCompare(y.a.key);
const holds = (n, key) => n.a.key === key || n.kids.some((k) => holds(k, key));

// The rows of a branch. lines: for each level above, whether it goes on below.
function branch(n, every, lines = [], out = []) {
  out.push({ n, a: n.a, lines });
  const open = every || treeOpen[n.a.key], live = n.kids.filter((k) => k.live);
  const shown = open ? n.kids : n.kids.filter((k) => (k.live && live.indexOf(k) < KIDS) || holds(k, current));
  // The server lists only the last finished ones, and counts them all.
  const ended = n.kids.filter((k) => !k.live), unlisted = Math.max(0, (n.a.subs_done || 0) - n.kids.filter((k) => k.a.sub && k.a.done).length);
  const hidden = n.kids.length - shown.length, foldable = !every && (hidden > 0 || (open && (ended.length > 0 || live.length > KIDS)));
  shown.forEach((k, i) => branch(k, every, [...lines, i < shown.length - 1 || foldable], out));
  if (foldable) {
    const running = live.filter((k) => !shown.includes(k)).length, over = ended.filter((k) => !shown.includes(k)).length + unlisted;
    const what = [running && `${running} more running`, over && `${over} finished`].filter(Boolean).join(' · ');
    out.push({ fold: n.a.key, open: !!open, text: open ? `Show less${unlisted ? ` (${unlisted} older not listed)` : ''}` : what, lines: [...lines, false] });
  }
  return out;
}
// The hooks: a line down for each branch that goes on, an elbow to the row.
const hooks = (lines) => lines.map((on, i) => {
  const last = i === lines.length - 1;
  return last || on ? `<i class="${last ? 'elbow' : ''}${on ? ' goes' : ''}" style="--i:${i}"></i>` : '';
}).join('');
// "3 subagents running", said on the row of the session itself.
function kidsTag(n) {
  const run = n.kids.filter((k) => k.live).length;
  return run ? `<span class="kids" title="${run} running under it">⤷ ${run}</span>` : '';
}
// In the open conversation: the way back to the session it belongs to.
function upLink(a) {
  const up = a && upOf(a), p = agents.get(up);
  if (p) return `<a class="up" href="#${esc(up)}" title="Open the session it belongs to">↰ ${esc(headline(p))}</a>`;
  return up ? `<a class="up" href="#village:${esc(a.swarm)}" title="See the swarm">↰ ${esc(a.swarm)}</a>` : '';
}
$('agents').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-fold]');
  if (!b) return;
  if (treeOpen[b.dataset.fold]) delete treeOpen[b.dataset.fold]; else treeOpen[b.dataset.fold] = true;
  store.set('dialogue-tree', treeOpen); renderList();
  [...$('agents').querySelectorAll('button[data-fold]')].find((x) => x.dataset.fold === b.dataset.fold)?.focus();
});
