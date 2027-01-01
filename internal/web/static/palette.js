'use strict';
// Ctrl+K on every page: reach any agent, page or action by typing a few
// letters. Like pins.js, it needs nothing from the page that loads it.
(() => {
  const root = new URL('.', document.currentScript.src).href, at = (p) => root + p;
  const STATES = { waiting: 'needs your answer', error: 'error', working: 'working', thinking: 'thinking', delegating: 'delegating', idle: 'idle', sleeping: 'asleep' };
  const ORDER = Object.keys(STATES);
  const PAGES = [
    ['New session', 'Start an agent', 'dialogue/#new'], ['Local AI', 'Start a model of your machines: UNSENSORED, Qwen4', 'dialogue/#new-local'], ['New swarm', 'Start a team on a goal', 'dialogue/#new-swarm'],
    ['Office', 'Page', ''], ['Agents', 'Page', 'dialogue/#agents'], ['Messages', 'Page', 'dialogue/#'], ['Swarms', 'Page', 'dialogue/#swarms'], ['Usage', 'Page', 'usage/'],
    ['Team messages', 'Write to several agents', 'dialogue/#messages'], ['Team activity', 'Who does what', 'dialogue/#equipe'],
    ['Former agents', 'Read or call back', 'dialogue/#former'], ['Swarm history', 'Past swarms', 'dialogue/#history'], ['Performance', 'Points per turn', 'performance/'],
  ].map(([name, more, url]) => ({ name, more, url: at(url), find: name + ' ' + more }));
  const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  const input = el('input', { type: 'text', placeholder: 'Agent, page or action', autocomplete: 'off', spellcheck: false });
  const list = el('ul', { id: 'pal-list' }), box = el('dialog', { className: 'palette' }, input, list);
  for (const [k, v] of Object.entries({ role: 'combobox', 'aria-label': 'Go to', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list' })) input.setAttribute(k, v);
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Results'); box.setAttribute('aria-label', 'Go to');
  document.body.append(box);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const open = el('button', { type: 'button', className: 'pal-open', title: 'Go to an agent, a page or an action' }, el('span', { textContent: 'Go to' }), el('kbd', { textContent: mac ? '⌘ K' : 'Ctrl K' }));
  document.querySelector('.primary').after(open);

  let agents = [], rows = [], on = 0, moved = false; // moved: the arrows chose a row, a refresh keeps it
  const get = (path) => {
    let token = ''; try { token = localStorage.getItem('clawd-talk-token') || ''; } catch (_) { /* private mode */ }
    return fetch(at(path), { headers: { 'X-Clawd-Token': token }, cache: 'no-store', signal: AbortSignal.timeout(8e3) }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  };
  async function load() {
    let machines;
    try { machines = (await get('mesh')).machines.filter((m) => m.online); } catch (_) { return; } // the pages still answer
    const old = new Map(agents.map((a) => [a.url, a.title]));
    agents = machines.flatMap((m) => m.agents.map((a) => {
      const url = at('dialogue/#' + m.name + '/' + a.session_id);
      return { url, sid: a.session_id, machine: m.name, own: a.label?.name || a.name, state: a.state, since: a.since, extra: [a.project, a.cwd, a.label?.role].join(' '), title: old.get(url) || '' };
    })).sort((a, b) => (ORDER.indexOf(a.state) - ORDER.indexOf(b.state)) || Date.parse(b.since) - Date.parse(a.since));
    draw();
    // What each session is about: private, so a machine may refuse.
    await Promise.allSettled(machines.map(async (m) => {
      const titles = await get(`mesh/talk/${encodeURIComponent(m.name)}/titles`);
      for (const a of agents) if (a.machine === m.name) a.title = titles[a.sid] || '';
    }));
    draw();
  }
  function draw() {
    if (!box.open) return;
    const words = plain(input.value).split(/\s+/).filter(Boolean), was = moved && rows[on]?.url;
    const hit = (s) => words.every((w) => plain(s).includes(w));
    const people = agents.map((a) => ({ url: a.url, state: a.state, name: a.title || a.own, more: [a.title && a.own, a.machine, STATES[a.state] || a.state].filter(Boolean).join(' · '), find: [a.title, a.own, a.machine, a.extra].join(' ') }));
    const first = (r) => (words.length && plain(r.name).startsWith(words[0]) ? 0 : 1);
    rows = [...people, ...PAGES].filter((r) => hit(r.find));
    if (words.length) rows.sort((a, b) => first(a) - first(b));
    on = Math.max(0, rows.findIndex((r) => r.url === was));
    list.replaceChildren(...rows.map((r, i) => {
      const li = el('li', { id: 'pal-' + i }, el('b', { textContent: r.name }), el('span', { textContent: r.more }));
      if (r.state) li.style.setProperty('--s', `var(--${r.state})`);
      li.setAttribute('role', 'option'); li.onclick = () => go(r);
      return li;
    }));
    if (!rows.length) list.append(el('li', { className: 'pal-none', textContent: 'Nothing with that name' }));
    mark();
  }
  function mark() {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', i === on && !!rows.length));
    if (rows.length) { input.setAttribute('aria-activedescendant', 'pal-' + on); list.children[on].scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  }
  function go(r) { box.close(); location.href = r.url; }
  function show() { if (box.open) { box.close(); return; } if (document.querySelector('dialog[open]')) return; input.value = ''; moved = false; box.showModal(); draw(); load(); }

  open.onclick = show;
  input.addEventListener('input', () => { moved = false; draw(); });
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the pages have one-letter shortcuts
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.close(); return; }
    if (e.isComposing || !rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moved = true; on = (on + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; mark(); }
    if (e.key === 'Enter') { e.preventDefault(); go(rows[on]); }
  });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || e.key.toLowerCase() !== 'k' || e.target.closest?.('.xterm')) return; // a shell has its own Ctrl+K
    e.preventDefault(); show();
  });
})();
