'use strict';
// Token usage of every AI, from /usage.json (pushed by the Noctalia plugin,
// see its office-export for the format). One period at a time: #day, #week,
// #month or #year. Days, weeks and totals are cut like in the plugin's panel.
// The layout (headline numbers, value or tokens, composition, activity by hour,
// pace) follows the Statistics page of haloHive, github.com/luniiya/haloHive
// (MIT License, Copyright (c) 2026 Happy Coder Contributors).
const TOOLS = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' };
const WINDOWS = { session: ['Session (5 h)', 5 * 3600000], weekly_all: ['Week', 7 * 86400000] };
// Token types, dearest first, with their column in data.detail.
const KINDS = [['Output', 4], ['Input', 3], ['Cache write', 6], ['Cache read', 5]];
const PERIODS = { day: 'Today', week: 'This week', month: 'This month', year: 'This year' };
const root = document.getElementById('usage'), fresh = document.getElementById('fresh');
let data = null, failed = false, byIP = {}, unit = 'tokens';
try { if (localStorage.getItem('clawd-usage-unit') === 'cost') unit = 'cost'; } catch (_) { /* private mode */ }

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  const { color: c, ...rest } = props || {};
  for (const [k, v] of Object.entries(rest)) if (k in e) e[k] = v; else e.setAttribute(k, v);
  if (c) e.style.setProperty('--c', c); // after style, which replaces everything
  e.append(...kids.filter((k) => k != null && k !== false));
  return e;
}
const color = (tool) => `var(--${tool})`;
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sum = (rows, i) => rows.reduce((s, r) => s + (r[i] || 0), 0);

function tokens(n) {
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (n >= size) return (n / size).toFixed(n / size < 100 ? 1 : 0) + unit;
  return String(Math.round(n));
}
function money(usd) {
  if (usd == null) return '';
  const eur = data.usd_eur_rate > 0, v = eur ? usd * data.usd_eur_rate : usd;
  return new Intl.NumberFormat('en', { style: 'currency', currency: eur ? 'EUR' : 'USD', maximumFractionDigits: v < 100 ? 2 : 0 }).format(v);
}
function percent(x) {
  if (x > 0 && x < 0.001) return '<0.1%';
  if (x < 1 && x >= 0.9995) return '>99.9%';
  return (x * 100).toFixed(x > 0 && x < 1 ? 1 : 0) + '%';
}
const share = (part, all) => all > 0 ? part / all : 0;
function span(ms) {
  const m = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}
function clock(t) {
  const time = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return iso(t) === iso(new Date()) ? time : `${t.toLocaleDateString('en', { weekday: 'short' })} ${time}`;
}
const machine = (name) => byIP[data.hosts[name]] || name;

// First day of the period, and its columns: { label, has(date), title }.
function period(range) {
  const now = new Date(), today = addDays(now, 0);
  const from = { day: today, week: addDays(today, -((today.getDay() + 6) % 7)),
    month: new Date(now.getFullYear(), now.getMonth(), 1), year: new Date(now.getFullYear(), 0, 1) }[range];
  const cols = [];
  if (range === 'year') {
    for (let m = 0; m < 12; m++) {
      const d = new Date(now.getFullYear(), m, 1), key = iso(d).slice(0, 7);
      cols.push({ label: d.toLocaleDateString('en', { month: 'short' }), title: d.toLocaleDateString('en', { month: 'long' }), has: (day) => day.startsWith(key), now: m === now.getMonth() });
    }
  } else if (range !== 'day') {
    const n = range === 'week' ? 7 : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    for (let i = 0; i < n; i++) {
      const d = addDays(from, i), key = iso(d);
      cols.push({ label: range === 'week' ? d.toLocaleDateString('en', { weekday: 'short' }) : String(d.getDate()), skip: range === 'month' && i % 5 !== 0,
        title: d.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' }), has: (day) => day === key, now: key === iso(now) });
    }
  }
  return { from: iso(from), to: iso(today), cols };
}

function limits() {
  return el('div', { className: 'grid' }, ...data.accounts.map((a) => {
    const box = el('section', { className: 'box account', color: color(a.tool) }, el('h2', { className: 'key' }, a.tool === 'claude' ? `Claude ${a.name}` : a.name, el('small', {}, a.plan)));
    for (const l of a.limits) {
      const [label, length] = WINDOWS[l.kind] || ['Limit', 7 * 86400000];
      const reset = new Date(l.resets_at), left = reset - Date.now(), over = left <= 0, unknown = over || a.expired;
      const pct = unknown ? 0 : l.percent, full = pct >= 100;
      const elapsed = Math.min(100, Math.max(0, 100 - left / length * 100)), ahead = pct - elapsed;
      const pace = full ? ['red', 'Limit reached'] : ahead >= 5 ? ['ahead', 'Ahead of pace: may run out before the reset'] : ahead <= -5 ? ['spare', 'Room to spare'] : ['dim', 'On pace'];
      box.append(el('div', { className: 'meter' + (full ? ' full' : '') },
        el('p', {}, l.model || label, el('b', { className: 'num' + (full ? ' red' : '') }, unknown ? '—' : `${Math.round(pct)}%`)),
        el('div', { className: 'bar' }, el('i', { style: `width:${Math.min(100, pct)}%` }), unknown || isNaN(reset) ? null : el('u', { title: 'Where an even use would be now', style: `left:${elapsed}%` })),
        isNaN(reset) ? null : el('small', {}, over ? 'has reset since the last update' : `resets ${clock(reset)}, in ${span(left)}`),
        unknown || isNaN(reset) ? null : el('small', { className: pace[0] }, pace[1])));
    }
    if (a.expired) box.append(el('p', { className: 'red' }, 'Login expired: limits unknown'));
    if ('free_limit' in a) {
      const f = a.free_limit, reset = f && new Date(f.resets_at), on = f && !f.lifted && reset > Date.now();
      box.append(el('p', { className: on ? 'red' : '' }, on ? `Free limit reached. Resets ${clock(reset)}, in ${span(reset - Date.now())}` : 'Free limit not reached'),
        el('small', {}, f && !on ? `Last reached ${new Date(f.hit_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} on ${machine(f.machine)}` : on ? `On ${machine(f.machine)}` : 'OpenCode gives no percentage'));
    } else if (!a.limits.length) box.append(el('small', {}, 'No limit reported'));
    return box;
  }));
}

// Round axis values from 0 to the first one that holds max.
function ticks(max) {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw) * power;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
function chart(range, cols, days) {
  const names = Object.keys(TOOLS), cost = unit === 'cost', show = cost ? money : tokens;
  let bars;
  if (range === 'day') { // the last 24 hours
    const last = Math.floor(Date.now() / 3600000);
    bars = Array.from({ length: 24 }, (_, i) => {
      const hour = last - 23 + i, h = pad(new Date(hour * 3600000).getHours()), rows = data.hours.filter((r) => r[0] === hour);
      return { label: h, title: `${h}:00`, skip: i % 3 !== 2, now: i === 23, tokens: sum(rows, 2), cost: sum(rows, 4), values: names.map((t) => sum(rows.filter((r) => r[1] === t), cost ? 4 : 2)) };
    });
  } else bars = cols.map((c) => { const rows = days.filter((r) => c.has(r[0])); return { ...c, tokens: sum(rows, 3), cost: sum(rows, 4), values: names.map((t) => sum(rows.filter((r) => data.series[r[1]].tool === t), cost ? 4 : 3)) }; });
  const axis = ticks(Math.max(...bars.map((b) => b.values.reduce((x, y) => x + y)))), top = axis[axis.length - 1];
  const hint = range === 'day' ? 'Last 24 hours. Point at a column for its detail.' : 'Point at a column for its detail.';
  const detail = el('p', { className: 'detail dim num', role: 'status' }, hint);
  return [el('div', { className: 'plot' }, el('div', { className: 'axis num', 'aria-hidden': 'true' }, ...axis.map((v) => el('span', { style: `bottom:${v / top * 100}%` }, show(v)))),
    el('div', { className: 'chart' }, ...bars.map((b) => {
      const parts = names.map((t, i) => b.values[i] ? `${TOOLS[t]} ${show(b.values[i])}` : '').filter(Boolean);
      const text = `${b.title}: ${b.tokens ? `${tokens(b.tokens)} tokens, ${money(b.cost)}${parts.length ? ` (${parts.join(', ')})` : ''}` : 'nothing'}`;
      const on = () => { detail.textContent = text; }, off = () => { detail.textContent = hint; };
      return el('div', { className: 'col' + (b.now ? ' now' : '') + (b.skip ? ' skip' : ''), tabIndex: 0, role: 'img', 'aria-label': text, onmouseenter: on, onfocus: on, onmouseleave: off, onblur: off },
        ...names.map((t, i) => b.values[i] ? el('span', { color: color(t), style: `height:${b.values[i] / top * 200}px` }) : null).reverse(), el('em', {}, b.label));
    }))), detail];
}

function split(parts, tall) { // parts: [name, colour, value]
  const all = sum(parts, 2);
  return el('div', { className: 'split' + (tall ? ' tall' : ''), role: 'img', 'aria-label': parts.map((p) => `${p[0]} ${percent(share(p[2], all))}`).join(', ') },
    ...parts.filter((p) => p[2] > 0).map((p) => el('span', { color: p[1], style: `flex-grow:${p[2]}`, title: `${p[0]} ${percent(share(p[2], all))}` })));
}
function figures(days, detail, active) {
  const read = sum(detail, 5), prompt = sum(detail, 3) + read + sum(detail, 6);
  const byTool = (i, rows, tool) => Object.keys(TOOLS).map((t) => [TOOLS[t], color(t), sum(rows.filter((r) => tool(r) === t), i)]);
  const box = (title, value, ...foot) => el('section', { className: 'box figure' }, el('h2', {}, title), el('b', { className: 'num' }, value), ...foot);
  return el('div', { className: 'grid figures' },
    box('API-equivalent spend', money(sum(days, 4)), split(byTool(4, days, (r) => data.series[r[1]].tool)), el('small', {}, 'What this usage would cost at public API prices')),
    box('Total tokens', tokens(sum(days, 3)), split(byTool(3, days, (r) => data.series[r[1]].tool)), el('small', {}, `${tokens(sum(detail, 4))} written by the models`)),
    box('Cache savings', money(sum(detail, 9)), el('small', {}, `${percent(share(read, prompt))} of the prompts came from the cache`)),
    box('Activity', sum(detail, 7).toLocaleString('en'), el('small', {}, `requests, over ${active} active day${active === 1 ? '' : 's'}`)));
}
function composition(detail) {
  const parts = KINDS.map(([name, col], i) => [name, `var(--kind-${i})`, sum(detail, col)]), all = sum(parts, 2);
  return el('section', { className: 'box' }, el('h2', {}, 'Token composition'), all ? split(parts, true) : el('small', {}, 'Nothing in this period'),
    all ? el('table', {}, ...parts.map(([name, c, n]) => el('tr', {}, el('td', {}, el('span', { className: 'key', color: c }, name)), el('td', { className: 'num' }, tokens(n)), el('td', { className: 'num dim' }, percent(share(n, all)))))) : null);
}
// Requests by weekday and local hour. The root keeps one busy hour from flattening the rest.
function heat(hours) {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => [0, 0]));
  for (const [h, , n, requests] of hours) { const d = new Date(h * 3600000), c = cells[(d.getDay() + 6) % 7][d.getHours()]; c[0] += requests; c[1] += n; }
  const max = Math.max(1, ...cells.flat().map((c) => c[0]));
  const hint = 'Requests, in your time zone. Point at a square for its detail.', detail = el('p', { className: 'detail dim num', role: 'status' }, hint);
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return el('section', { className: 'box' }, el('h2', {}, 'Activity by hour'), el('div', { className: 'heat', onmouseleave: () => { detail.textContent = hint; } },
    ...cells.flatMap((row, d) => [el('small', {}, names[d]), ...row.map(([requests, n], h) => {
      const text = `${names[d]} ${pad(h)}:00: ${requests.toLocaleString('en')} requests, ${tokens(n)} tokens`;
      return el('i', { 'data-level': String(requests ? Math.ceil(Math.sqrt(requests / max) * 5) : 0), title: text, onmouseenter: () => { detail.textContent = text; } });
    })]), el('small', {}), ...Array.from({ length: 24 }, (_, h) => el('small', { className: 'hour' }, h % 6 ? '' : pad(h)))), detail);
}

// rows: [name, colour, tokens, cost]
function ranking(title, rows) {
  rows = rows.filter((r) => r[2] > 0).sort((a, b) => b[2] - a[2]);
  const all = sum(rows, 2) || 1;
  return el('section', { className: 'box' }, el('h2', {}, title), rows.length ? el('table', {}, ...rows.map(([name, c, n, cost]) => el('tr', { color: c },
    el('td', {}, name, el('div', { className: 'bar' }, el('i', { style: `width:${n / all * 100}%` }))),
    el('td', { className: 'num' }, tokens(n)), el('td', { className: 'num dim' }, money(cost))))) : el('small', {}, 'Nothing in this period'));
}
function group(rows, key, of) { // key(row) → id, of(row) → [name, colour, tokens, cost]
  const out = new Map();
  for (const r of rows) {
    const [name, c, n, cost] = of(r), id = key(r), g = out.get(id);
    if (g) { g[2] += n; if (cost != null) g[3] = (g[3] || 0) + cost; } else out.set(id, [name, c, n, cost]);
  }
  return [...out.values()];
}

function summary() {
  const spans = Object.keys(PERIODS).map((r) => period(r));
  const cells = (rows) => spans.map((p) => {
    const inside = rows.filter((r) => r[0] >= p.from && r[0] <= p.to);
    return el('td', { className: 'num' }, tokens(sum(inside, 3)), el('br'), el('small', {}, money(sum(inside, 4))));
  });
  return el('section', { className: 'box wide' }, el('h2', {}, 'All periods'), el('table', {},
    el('tr', {}, el('th', {}), ...Object.values(PERIODS).map((p) => el('th', {}, p))),
    ...Object.entries(TOOLS).map(([t, name]) => el('tr', {}, el('td', {}, el('span', { className: 'key', color: color(t) }, name)), ...cells(data.days.filter((r) => data.series[r[1]].tool === t)))),
    el('tr', {}, el('td', {}, el('b', {}, 'Total')), ...cells(data.days))));
}

function render() {
  const range = PERIODS[location.hash.slice(1)] ? location.hash.slice(1) : 'day';
  for (const a of document.querySelectorAll('#ranges a')) if (a.hash === '#' + range) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  if (!data) {
    fresh.textContent = failed ? 'no data' : 'loading…';
    root.replaceChildren(el('section', { className: 'box' }, failed ? 'No usage received yet. It comes from the Noctalia plugin AI Usage: set its “clawd-office server” setting.' : 'Loading…'));
    return;
  }
  const age = Date.now() - new Date(data.generated_at), old = failed || age > 45 * 60000;
  fresh.textContent = `updated ${span(age)} ago`;
  fresh.className = 'conn ' + (old ? 'bad' : 'ok');
  const { from, to, cols } = period(range), inside = (r) => r[0] >= from && r[0] <= to;
  const days = data.days.filter(inside), detail = data.detail.filter(inside);
  const hours = data.hours.filter((r) => { const d = iso(new Date(r[0] * 3600000)); return d >= from && d <= to; });
  assignMachineColors(new Set(data.days.map((r) => machine(r[2]))));
  const first = data.detail.find((r) => r[1] === 'claude')?.[0], partial = days.some((r) => r[0] < first);
  const pick = (id, name) => el('button', { type: 'button', className: unit === id ? 'on' : '', 'aria-pressed': String(unit === id), onclick: () => {
    unit = id; try { localStorage.setItem('clawd-usage-unit', id); } catch (_) { /* kept for this page */ } render();
  } }, name);
  root.replaceChildren(limits(), figures(days, detail, new Set(days.filter((r) => r[3]).map((r) => r[0])).size),
    partial ? el('small', {}, `Claude Code deletes its transcripts after 30 days: savings, requests, models, composition and hours only count Claude since ${first}. Spend and tokens are complete since ${data.days[0][0]}.`) : '',
    el('section', { className: 'box' }, el('header', { className: 'over' }, el('h2', {}, `${PERIODS[range]}, over time`),
      el('span', { className: 'legend' }, ...Object.entries(TOOLS).map(([t, name]) => el('span', { className: 'key', color: color(t) }, name))),
      el('div', { className: 'modes', role: 'group', 'aria-label': 'Unit' }, pick('cost', 'API value'), pick('tokens', 'Tokens'))), ...chart(range, cols, days)),
    el('div', { className: 'grid' },
      ranking('By account', group(days, (r) => r[1], (r) => { const s = data.series[r[1]]; return [s.tool === 'claude' ? `Claude ${s.name}` : s.name, color(s.tool), r[3], r[4]]; })),
      ranking('By machine', group(days, (r) => r[2], (r) => [machine(r[2]), colorOf(machine(r[2])), r[3], r[4]])),
      ranking('By model', group(detail, (r) => r[1] + r[2], (r) => [r[2], color(r[1]), r[3] + r[4] + r[5] + r[6], r[8]]))),
    el('div', { className: 'grid two' }, composition(detail), heat(hours)),
    summary());
}

async function load() {
  try {
    const res = await fetch('/usage.json');
    if (!res.ok) throw new Error(res.status);
    const next = await res.json();
    if (next.version !== 1) throw new Error('version');
    data = next; failed = false;
  } catch (_) { failed = true; }
  if (!document.activeElement?.closest('.chart') && !document.querySelector('.col:hover, .heat:hover')) render();
}
addEventListener('hashchange', render);
fetch('/mesh').then((r) => r.json()).then((m) => { for (const x of m.machines) byIP[x.ip] = x.name; if (data) render(); }).catch(() => {});
load(); setInterval(load, 60000);
