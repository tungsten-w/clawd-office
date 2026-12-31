'use strict';
// Who is the most efficient in a swarm, live, from GET /office/performance
// (internal/office/performance.go). The measure is points per turn: turns are
// handed out by the engine and are what a swarm runs out of.
const $ = (id) => document.getElementById(id);
const EARLY = 3; // turns before a ratio means something
const DOING = { cadre: 'framing the goal', piste: 'writing its track', replique: 'answering an objection', debat: 'debating', vote: 'voting', tache: 'on a task', critique: 'checking the result', relance: 'getting back to work' };
const KINDS = [['task', 'Tasks'], ['plan', 'Plans'], ['fix', 'Defects'], ['track', 'Tracks'], ['vote', 'Votes']];
const ONE = { task: 'a finished task', plan: 'an adopted plan', fix: 'a defect admitted', track: 'a track', vote: 'a vote' };
let data = null, was = '', picked = '', rows = new Map(), chart = null, timer = 0, seq = 0;

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) if (k in e) e[k] = v; else e.setAttribute(k, v);
  e.append(...kids.filter((k) => k != null));
  return e;
}
function svg(tag, attrs, text) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}
const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const wanted = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch (_) { return ''; } };

// ─── the numbers ────────────────────────────────────────────────────────
function rank(w) {
  const by = new Map(w.members.map((m) => [m.key, { ...m, points: 0, count: {}, steps: [] }]));
  for (const g of w.gains) {
    const m = by.get(g.key);
    if (!m) continue;
    m.points += g.points;
    m.count[g.kind] = (m.count[g.kind] || 0) + 1;
    m.steps.push({ t: g.t, y: m.points, g });
  }
  const all = [...by.values()];
  for (const m of all) { m.rate = m.turns ? m.points / m.turns : 0; m.early = m.turns < EARLY; }
  all.sort((a, b) => !!a.left - !!b.left || a.early - b.early || b.rate - a.rate || b.points - a.points || a.name.localeCompare(b.name));
  return all;
}
const leader = (all) => all.find((m) => !m.left && !m.early && m.points > 0);
function doing(m, w) {
  if (m.running) return (m.task && m.doing === 'tache' ? `on task ${m.task}` : DOING[m.doing] || 'at work') + (m.began ? ` for ${Math.max(1, Math.round((Date.now() - m.began) / 60e3))} min` : '');
  return m.resting ? 'usage limit reached' : m.left ? 'fired' : '';
}

// ─── drawing ────────────────────────────────────────────────────────────
function draw() {
  const w = data.swarm;
  $('all').hidden = !w; $('none').hidden = !!w;
  if (!w) { put('state', ''); put('none', data.swarms.length ? 'No swarm has this name. Choose one above.' : 'No swarm yet. Launch one from Swarms: its members show up here as soon as they play.'); return; }
  const all = rank(w), here = all.filter((m) => !m.left), top = leader(all);
  if (picked && !here.some((m) => m.key === picked)) picked = '';
  const played = here.reduce((n, m) => n + m.turns, 0), mean = played ? here.reduce((n, m) => n + m.points, 0) / played : 0;
  put('state', w.closed ? `ended on ${new Date(w.closed).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} at ${clock(w.closed)}` : w.lost ? 'its engine has stopped: Resume it from Swarms' : w.paused ? `paused${w.why ? ': ' + w.why : ''}` : 'running');
  put('hero-label', w.closed ? 'Most efficient' : 'Most efficient right now');
  put('hero', top ? top.name : 'Too early');
  put('hero-more', top ? `${top.rate.toFixed(2)} points per turn: ${plural(top.points, 'point')} in ${plural(top.turns, 'turn')}. The swarm averages ${mean.toFixed(2)}.` : `Nobody has scored over ${EARLY} turns yet.`);
  put('tasks', `${w.done} of ${w.tasks}`);
  put('turns', `${w.turns} of ${w.max}`);
  const on = here.filter((m) => m.running);
  $('now').parentNode.hidden = !!w.closed;
  put('now', `${on.length} of ${here.length}`);
  put('now-who', on.map((m) => m.name).join(', '));

  // bars
  const race = $('race'), most = Math.max(...here.map((m) => m.rate), 0.01);
  race.style.setProperty('--n', here.length);
  for (const [key, li] of rows) if (!here.some((m) => m.key === key)) { li.remove(); rows.delete(key); }
  here.forEach((m, i) => {
    let li = rows.get(m.key);
    if (!li) {
      const name = el('b'), sub = el('span'), bar = el('i'), num = el('span');
      const b = el('button', { type: 'button' }, el('span', { className: 'who' }, name, sub), el('span', { className: 'val' }, bar, num));
      li = el('li', {}, b);
      Object.assign(li, { b, name, sub, bar, num });
      b.addEventListener('click', () => { picked = picked === m.key ? '' : m.key; hide(); draw(); });
      const show = (x, y) => tip(li.about(), x, y);
      b.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
      b.addEventListener('pointerleave', hide);
      b.addEventListener('focus', () => { if (b.matches(':focus-visible')) { const r = bar.getBoundingClientRect(); show(r.left + 20, r.bottom); } });
      b.addEventListener('blur', hide);
      rows.set(m.key, li);
    }
    if (race.children[i] !== li) { // the keyboard follows the ranking; moving a node drops its focus
      const f = li.contains(document.activeElement);
      race.insertBefore(li, race.children[i] || null);
      if (f) li.b.focus();
    }
    li.style.setProperty('--i', i);
    li.className = (m === top ? 'lead' : '') + (m.early ? ' early' : '');
    li.b.setAttribute('aria-pressed', m.key === picked);
    li.name.textContent = m.name;
    const now = doing(m, w);
    li.sub.textContent = now || (m.early ? `only ${plural(m.turns, 'turn')}` : m.model);
    li.sub.className = m.running ? 'on' : '';
    li.bar.style.setProperty('--v', m.rate / most);
    li.num.textContent = m.rate.toFixed(2);
    li.about = () => [`${m.name}, ${m.model} on ${m.machine}`, [[String(m.points), `points in ${plural(m.turns, 'turn')}`], ...KINDS.filter(([k]) => m.count[k]).map(([k, label]) => [String(m.count[k]), label.toLowerCase()])]];
  });
  put('race-note', here.some((m) => m.early) ? `Members with fewer than ${EARLY} turns come last: it is too early to tell.` : '');

  // table: every value of the two charts
  const judged = all.some((m) => m.judge != null);
  $('table').replaceChildren(el('thead', {}, el('tr', {}, ...['Agent', 'Points per turn', 'Points', 'Turns', ...KINDS.map((k) => k[1]), ...(judged ? ['Judge, of 100'] : []), 'Model'].map((t) => el('th', { scope: 'col', textContent: t })))),
    el('tbody', {}, ...all.map((m) => el('tr', { className: m.left ? 'left' : '' }, ...[m.name + (m.left ? ' (fired)' : ''), m.rate.toFixed(2), m.points, m.turns, ...KINDS.map(([k]) => m.count[k] || 0), ...(judged ? [m.judge ?? ''] : []), m.model].map((t) => el('td', { textContent: t }))))));
  lines(w, here, here.find((m) => m.key === picked) || top);
}

function step(span, list) { return list.find((s) => span / s <= 6) || list.at(-1); }
function lines(w, all, main) {
  const box = $('lines'), W = Math.max(280, box.clientWidth), H = 280, L = 34, R = Math.min(110, W * .22), T = 10, B = 24;
  const from = w.created, to = Math.max(w.closed || Date.now(), from + 60e3), high = Math.max(5, ...all.map((m) => m.points));
  const ys = step(high, [1, 2, 5, 10, 20, 50, 100, 200, 500]), topY = Math.ceil(high / ys) * ys;
  const X = (t) => L + (Math.min(Math.max(t, from), to) - from) / (to - from) * (W - L - R), Y = (v) => H - B - v / topY * (H - T - B);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, tabindex: 0, role: 'img', 'aria-label': `Points of each member from ${clock(from)} to ${clock(to)}. ${main ? `${main.name} is highlighted, with ${main.points}.` : ''} Left and right arrows read the values; the table below has them too.` });
  for (let v = 0; v <= topY; v += ys) s.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), svg('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, v));
  const m60 = 60e3, xs = step((to - from) * (W < 600 ? 1.8 : 1), [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 7200].map((n) => n * m60)), zone = new Date(from).getTimezoneOffset() * m60;
  for (let t = Math.ceil((from - zone) / xs) * xs + zone; t <= to; t += xs) s.append(svg('text', { x: X(t), y: H - 6, 'text-anchor': 'middle' }, xs >= 1440 * m60 ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : clock(t)));
  const path = (m) => {
    let d = `M${X(from)} ${Y(0)}`;
    for (const p of m.steps) d += `H${X(p.t).toFixed(1)}V${Y(p.y).toFixed(1)}`;
    return d + `H${X(to)}`;
  };
  for (const m of all) if (m !== main) s.append(svg('path', { d: path(m) }));
  if (main) s.append(svg('path', { d: path(main), class: 'lead' }), svg('circle', { cx: X(to), cy: Y(main.points), r: 5 }), svg('text', { class: 'name', x: X(to) + 11, y: Y(main.points) + 4 }, `${main.name} ${main.points}`));
  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  s.append(cross);
  $('legend').replaceChildren(...(main ? [el('span', { style: '--c: var(--accent)', textContent: main.name })] : []), el('span', { style: '--c: var(--rest)', textContent: main ? 'the others' : 'members' }), document.createTextNode('Click a bar above to follow someone else.'));

  const moments = [from, ...new Set(all.flatMap((m) => m.steps.map((p) => p.t))), to].sort((a, b) => a - b);
  const old = chart;
  chart = {
    at: null,
    read(t, y) {
      this.at = t; this.y = y;
      cross.setAttribute('x1', X(t)); cross.setAttribute('x2', X(t)); cross.setAttribute('visibility', 'visible');
      const last = (m) => m.steps.findLast((p) => p.t <= t), r = s.getBoundingClientRect();
      const l = all.map((m) => [last(m)?.y || 0, m]).sort((a, b) => b[0] - a[0]);
      const news = all.flatMap((m) => m.steps.filter((p) => p.t === t).map((p) => `${m.name}: ${ONE[p.g.kind]}`));
      tip([clock(t) + (news.length ? ' · ' + news.slice(0, 3).join(', ') + (news.length > 3 ? '…' : '') : ''), [...l.slice(0, 12).map(([v, m]) => [String(v), m.name, m === main]), ...(l.length > 12 ? [['', `and ${l.length - 12} more`]] : [])]], r.left + X(t) * r.width / W, y ?? r.top + 20);
    },
    off() { this.at = null; cross.setAttribute('visibility', 'hidden'); hide(); },
  };
  s.addEventListener('pointermove', (e) => {
    const r = s.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width;
    chart.read(moments.reduce((a, b) => (Math.abs(X(b) - x) < Math.abs(X(a) - x) ? b : a)), e.clientY);
  });
  s.addEventListener('pointerleave', () => chart.off());
  s.addEventListener('blur', () => chart.off());
  s.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const i = chart.at == null ? (d > 0 ? -1 : moments.length) : moments.indexOf(chart.at);
    chart.read(moments[Math.min(Math.max(i + d, 0), moments.length - 1)]);
  });
  const focused = box.contains(document.activeElement);
  box.replaceChildren(s);
  if (focused) s.focus();
  if (old?.at != null) chart.read(moments.reduce((a, b) => (Math.abs(b - old.at) < Math.abs(a - old.at) ? b : a)), old.y); // new points do not close what one is reading
}

// ─── the tooltip: [title, [[value, label, strong]]] ─────────────────────
function tip([title, list], x, y) {
  const t = $('tip');
  t.replaceChildren(el('p', { textContent: title }), ...list.map(([v, label, lead]) => el('div', { className: lead ? 'lead' : '' }, el('b', { textContent: v }), el('span', { textContent: label }))));
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = Math.max(8, x + 16 + r.width > innerWidth - 8 ? x - 16 - r.width : x + 16) + 'px';
  t.style.top = Math.max(8, Math.min(y + 14, innerHeight - r.height - 8)) + 'px';
}
function hide() { $('tip').hidden = true; }

// ─── live ───────────────────────────────────────────────────────────────
const fresh = (ok, text) => { $('fresh').className = 'conn ' + (ok ? 'ok' : 'bad'); put('fresh', text); $('all').classList.toggle('stale', !ok); };
async function poll() {
  clearTimeout(timer);
  const mine = ++seq;
  if (!document.hidden) {
    try {
      let token = '';
      try { token = localStorage.getItem('clawd-talk-token') || ''; } catch (_) { /* private mode */ }
      const r = await fetch('../office/performance?essaim=' + encodeURIComponent(wanted()), { headers: { 'X-Clawd-Token': token }, cache: 'no-store', signal: AbortSignal.timeout(12e3) });
      if (mine !== seq) return;
      if (r.status === 401) {
        fresh(false, 'token needed'); $('none').hidden = false;
        $('none').replaceChildren('This device is not known yet. ', el('a', { href: '../dialogue/#', textContent: 'Open Messages' }), ', give it the token once, then come back here.');
      } else if (!r.ok) throw new Error();
      else {
        const text = await r.text();
        if (mine !== seq) return;
        data = JSON.parse(text);
        fresh(true, 'live');
        const list = $('swarm'), names = JSON.stringify(data.swarms);
        if (list.dataset.names !== names) {
          list.dataset.names = names;
          list.replaceChildren(...data.swarms.map((s) => el('option', { value: s.name, textContent: s.name + (s.closed ? '' : ' (running)') })));
        }
        list.value = data.swarm?.name ?? '';
        // Time passes on a running swarm even when nothing new happens.
        const now = text + (data.swarm?.closed ? '' : Math.floor(Date.now() / 10e3));
        if (now !== was) { was = now; draw(); }
      }
    } catch (_) { if (mine === seq) fresh(false, 'the server is not answering'); }
  }
  timer = setTimeout(poll, 2000);
}
$('swarm').addEventListener('change', (e) => { location.hash = encodeURIComponent(e.target.value); });
addEventListener('hashchange', () => { picked = ''; hide(); poll(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
let width = 0;
new ResizeObserver(([e]) => { if (data?.swarm && Math.abs(e.contentRect.width - width) > 1) { width = e.contentRect.width; draw(); } }).observe($('lines'));
poll();
