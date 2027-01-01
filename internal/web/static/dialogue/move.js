'use strict';
// "Move to…": a Claude or a Codex goes on on another machine, with its whole
// conversation. The server closes it here, checks and opens it there, and
// brings it back if that fails (internal/office/move.go).
const movable = (a) => !!a && !a.sub && !a.offline && !a.done && !a.swarm && ['', 'claude', 'codex'].includes(a.provider || '');
const MOVE_STEPS = { checking: 'Checking both machines…', closing: 'Closing it here…', copying: 'Taking its conversation along…', opening: 'Opening it there…' };
// A folder of its home is looked for in the home of the other machine.
const moveHome = (cwd) => String(cwd || '').replace(/^(\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/, '~');

function moveAgent(a) {
  const others = (lastMesh?.machines || []).filter((m) => m.online && m.name !== a.machine), name = nameOf(a);
  const d = document.createElement('dialog');
  d.className = 'staff move'; d.setAttribute('aria-labelledby', 'move-t');
  d.innerHTML = `<form>
    <h2 id="move-t">Move ${esc(name)}</h2>
    <p>It closes on <b>${esc(a.machine)}</b> and goes on on the machine you choose. It remembers everything.</p>
    <label>Machine<select name="to" required>${others.map((m) => `<option value="${esc(m.name)}">${esc(m.title || m.name)}</option>`).join('')}</select></label>
    <label>Folder there<input name="dir" required autocomplete="off" autocapitalize="off" spellcheck="false" list="move-dirs"><datalist id="move-dirs"></datalist></label>
    <p class="move-at" aria-live="polite"></p>
    <ul>
      <li>Only its conversation travels. The files of the project stay on ${esc(a.machine)}.</li>
      <li>Your logins never travel: it uses the account of the other machine.</li>
      <li>All that was said or shown in this conversation, passwords included, will also be on the other machine.</li>
    </ul>
    <p class="move-step" role="status"></p><p class="staff-error" role="alert"></p>
    <footer><button type="button">Cancel</button><button type="submit" disabled>Move</button></footer>
  </form>`;
  document.body.append(d);
  const el = (s) => d.querySelector(s), to = el('[name=to]'), dir = el('[name=dir]'), go = el('[type=submit]'), no = el('[type=button]'), err = el('.staff-error');
  let seq = 0, timer = 0, busy = false;
  const at = (path) => api(`../mesh/talk/${encodeURIComponent(to.value)}/${path}`, 'GET');
  // Is it possible there? Said before anything is closed.
  const look = async (first) => {
    const n = ++seq, m = to.value; go.disabled = true; go.textContent = m ? 'Move to ' + m : 'Move'; err.textContent = ''; el('.move-at').textContent = '';
    if (!m) { err.textContent = 'No other machine is online.'; return; }
    try {
      if (first) {
        const r = await at('move'); if (n !== seq) return;
        if (r.status === 404 || r.status === 405) { err.textContent = `clawd-office is too old on ${m}. Run this there once: curl -fsS http://${location.hostname}:7878/get/install.sh | sh`; return; }
        if (!r.ok) throw new Error((await r.text()).trim());
        const want = a.provider || 'claude', has = (await r.json()).agents; if (n !== seq) return;
        if (!has.includes(want)) { err.textContent = `${want === 'codex' ? 'Codex' : 'Claude Code'} is not installed on ${m}.`; return; }
      }
      const r = await at('new/folder?path=' + encodeURIComponent(dir.value.trim())); if (n !== seq) return;
      const f = r.ok ? await r.json() : null; if (n !== seq) return;
      if (!f?.exists) {
        if (first && dir.value !== '~') { el('.move-at').textContent = ''; dir.value = '~'; look(true); return; }
        el('.move-at').textContent = `This folder does not exist on ${m}.`; return;
      }
      el('#move-dirs').replaceChildren(...f.dirs.slice(0, 100).map((x) => new Option('', f.path.replace(/\/$/, '') + '/' + x)));
      el('.move-at').textContent = `${f.path}${f.trusted?.[a.provider || 'claude'] ? '' : ' · it may ask whether you trust this folder: the answer is yours'}`;
      go.disabled = busy;
    } catch (e) { if (n === seq) err.textContent = e.message || `${m} is not answering.`; }
  };
  const ready = () => { dir.value = moveHome(a.cwd) || '~'; look(true); };
  to.onchange = ready;
  dir.oninput = () => { seq++; go.disabled = true; clearTimeout(timer); timer = setTimeout(() => look(false), 250); };
  no.onclick = () => d.close();
  d.onclose = () => d.remove();
  el('form').onsubmit = async (e) => {
    e.preventDefault(); if (busy || go.disabled) return;
    busy = go.disabled = to.disabled = dir.disabled = true; err.textContent = ''; no.textContent = 'Close (it goes on)';
    const say = (t) => { el('.move-step').textContent = t; };
    let m = null;
    try {
      const r = await api('../office/moves', 'POST', { key: a.key, to: to.value, dir: dir.value.trim() });
      if (!r.ok) throw new Error((await r.text()).trim());
      m = await r.json();
      for (let down = 0; m.step !== 'done' && m.step !== 'failed';) {
        say(MOVE_STEPS[m.step] || m.step);
        await new Promise((ok) => setTimeout(ok, 1000));
        try {
          const g = await api('../office/moves/' + m.id, 'GET');
          if (g.status === 404) throw new Error((await g.text()).trim());
          if (g.ok) { m = await g.json(); down = 0; }
        } catch (x) { if (!(x instanceof TypeError) || ++down > 20) throw x; }
      }
      say('');
      if (m.step === 'failed') throw new Error(m.why + (m.back ? ` · ${name} is still on ${m.from}.` : ''));
      const open = d.isConnected; d.close();
      flash(`${name} moved to ${m.to}.${m.trust ? ' It asks whether you trust its folder.' : ''}`, 9e3);
      if (open) { // the box of a new session follows it, with its questions
        $('nouveau').classList.add('comeback'); $('nouveau').hidden = false;
        $('new-t').textContent = `Opening ${name} on ${m.to}`;
        await watch(m.to, m.tmux, parts(a.key)[1]);
      }
    } catch (x) {
      say('');
      if (d.isConnected) err.textContent = x.message; else flash(x.message, 20e3);
    }
    busy = to.disabled = dir.disabled = false; no.textContent = 'Cancel';
    if (d.isConnected) go.disabled = !agents.has(a.key);
  };
  d.showModal(); ready();
}
$('move').addEventListener('click', () => { const a = agents.get(current); if (movable(a)) moveAgent(a); });
