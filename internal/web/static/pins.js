'use strict';
// What the agents tell the user (dire, to “utilisateur”) stays on top of every
// page until they answer it or close it: internal/office/pins.go. Any page can
// load this file, it needs nothing else.
(() => {
  if (new URLSearchParams(location.search).has('demo')) return; // no agents there
  const root = new URL('.', document.currentScript.src).href;
  const shown = new Map(); // id -> element: one being answered is never redrawn
  const box = document.createElement('section'), title = document.createElement('h2'), list = document.createElement('ul');
  box.className = 'pins'; box.hidden = true; box.setAttribute('aria-label', 'Messages for you');
  title.setAttribute('role', 'status');
  box.append(title, list);

  function call(path, body) {
    let token = '';
    try { token = localStorage.getItem('clawd-talk-token') || ''; } catch (_) { /* private mode */ }
    return fetch(root + 'office/epingles' + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(12e3),
      headers: { 'X-Clawd-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    });
  }
  function el(tag, props, ...kids) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  }
  // The text comes from an agent: never as HTML. Its addresses can be opened.
  function linked(text) {
    return text.split(/(https?:\/\/[^\s<>"'`)\]]*[^\s<>"'`)\].,;:!?])/).map((t, i) => (i % 2 ? el('a', { href: t, textContent: t, target: '_blank', rel: 'noopener noreferrer' }) : t));
  }
  function ago(created) {
    const min = Math.floor((Date.now() - Date.parse(created)) / 60e3);
    return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} d ago`;
  }

  function item(p) {
    const when = el('span', { className: 'pin-when' }), bad = el('p', { className: 'pin-bad', hidden: true });
    bad.setAttribute('role', 'alert');
    const text = el('textarea', { rows: 2, maxLength: 3000, placeholder: p.swarm ? 'Your answer, read by the whole swarm. No password here.' : `Your answer to ${p.name}. No password here.` });
    text.setAttribute('aria-label', `Answer to ${p.name}`);
    const send = el('button', { type: 'submit', textContent: 'Send' });
    const form = el('form', { hidden: true }, text, send);
    const answer = el('button', { type: 'button', textContent: 'Answer' });
    const done = el('button', { type: 'button', textContent: 'Done' });
    done.setAttribute('aria-label', `Done, unpin the message of ${p.name}`);
    const li = el('li', {}, el('div', { className: 'pin-head' }, el('b', { textContent: p.name }), p.swarm ? ` in ${p.swarm} ` : ' ', when, el('span', { className: 'pin-do' }, answer, done)),
      el('p', { className: 'pin-text', tabIndex: 0 }, ...linked(p.text)), form, bad);
    li.age = () => { when.textContent = ago(p.created); };
    li.age();
    const close = async (texte) => {
      send.disabled = done.disabled = true; bad.hidden = true;
      try {
        const r = await call('/' + encodeURIComponent(p.id), { texte });
        if (!r.ok) throw new Error((await r.text()).trim());
        shown.delete(p.id); li.remove(); count();
      } catch (err) {
        bad.textContent = err instanceof TypeError || err.name === 'TimeoutError' ? 'The server is not answering. Your message is still here.' : err.message; bad.hidden = false;
      }
      send.disabled = done.disabled = false;
    };
    answer.addEventListener('click', () => { form.hidden = !form.hidden; if (!form.hidden) text.focus(); });
    done.addEventListener('click', () => close(''));
    form.addEventListener('submit', (e) => { e.preventDefault(); if (text.value.trim()) close(text.value); });
    text.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the office has one-letter shortcuts
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
      if (e.key === 'Escape') { form.hidden = true; answer.focus(); }
    });
    return li;
  }
  function count() {
    const n = shown.size;
    box.hidden = !n;
    const t = n === 1 ? 'An agent is talking to you' : `${n} messages from your agents`;
    if (n && title.textContent !== t) title.textContent = t; // read aloud only when it changes
    const page = document.title.replace(/^\(\d+\) /, ''), want = n ? `(${n}) ${page}` : page;
    if (document.title !== want) document.title = want;
  }
  async function poll() {
    if (!document.hidden || shown.size === 0) { // hidden: still, for the number in the tab
      try {
        const r = await call('');
        if (r.ok) {
          const pins = await r.json(), ids = new Set(pins.map((p) => p.id));
          for (const [id, li] of shown) if (!ids.has(id)) { li.remove(); shown.delete(id); }
          for (const p of pins) if (!shown.has(p.id)) { const li = item(p); shown.set(p.id, li); list.append(li); }
          for (const li of shown.values()) li.age();
          count();
        }
      } catch (_) { /* the page itself says that the server is gone */ }
    }
    setTimeout(poll, document.hidden ? 15e3 : 3e3);
  }

  // In the header of the page, which stays in sight; above the page when it
  // has none, or when full screen hides it.
  const head = document.querySelector('header.top');
  const place = () => {
    const home = !head || document.body.classList.contains('fs') ? document.body : head;
    if (box.parentNode === home) return;
    if (head) home.append(box); else home.prepend(box);
  };
  place();
  new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  poll();
})();
