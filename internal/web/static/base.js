'use strict';
// Shared by the dialogue page and the office: token, storage, requests, live
// streams. The page defines askToken.
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } },
};
const TOKEN_KEY = 'clawd-talk-token'; // shared with the office page, stored raw
let memToken = '';
const token = () => { try { return memToken || localStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return memToken; } };
function setToken(v) { memToken = v; try { localStorage.setItem(TOKEN_KEY, v); } catch (_) { /* kept for this page */ } }

const coarse = matchMedia('(pointer: coarse)').matches;

// ─── live stream over fetch (EventSource cannot carry the token) ────────
class Stream {
  constructor(url, on, onStatus) { Object.assign(this, { url, on, onStatus, fails: 0, last: 0, closed: false }); this.run(); }
  async run() {
    while (!this.closed) {
      this.ctl = new AbortController();
      this.last = Date.now();
      // Both servers write at least every 15 s: silence means a dead link.
      const dog = setInterval(() => { if (Date.now() - this.last > 35e3) this.ctl.abort(); }, 5e3);
      try {
        const res = await fetch(this.url, { headers: { 'X-Clawd-Token': token() }, cache: 'no-store', signal: this.ctl.signal });
        if (res.status === 401) { this.close(); askToken(token() ? 'Token refused.' : ''); return; }
        if (!res.ok) throw new Error((await res.text()).trim());
        const rd = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await rd.read();
          if (done) break;
          this.last = Date.now(); buf += value;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
            const name = /^event: (.*)$/m.exec(ev), data = /^data: (.*)$/m.exec(ev);
            if (!data || this.closed) continue;
            if (this.fails >= 0) { this.fails = 0; this.onStatus(true); }
            this.on(name ? name[1] : 'message', JSON.parse(data[1]));
          }
        }
      } catch (err) { this.err = err; } finally { clearInterval(dog); }
      if (this.closed) return;
      this.onStatus(false);
      // One fast retry, then 1 s, 2 s, 4 s… up to 15 s, spread by ±20 %.
      const base = this.fails++ === 0 ? 250 : Math.min(15e3, 1e3 * 2 ** (this.fails - 2));
      await new Promise((ok) => { this.skip = ok; setTimeout(ok, base * (0.8 + Math.random() * 0.4)); });
    }
  }
  // The network or the page is back: do not wait for the timer.
  wake() { if (Date.now() - this.last > 20e3) this.ctl?.abort(); this.fails = 0; this.skip?.(); }
  close() { this.closed = true; this.ctl?.abort(); this.skip?.(); }
}

function api(url, method, body) {
  return fetch(url, { method, headers: { 'X-Clawd-Token': token(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(12e3) })
    .then((r) => { if (r.status === 401) askToken(token() ? 'Token refused.' : ''); return r; });
}
// Ends the session of an agent for good, and takes it out of its swarm. Gives
// '' when done, else what to tell the user; null when they changed their mind.
async function fireAgent(root, machine, sid, name, permanent) {
  // A member of a swarm may also go back to its desk: the user chooses.
  try {
    const r = await api(root + 'office', 'GET'), key = machine + '/' + sid;
    const w = r.ok && (await r.json()).swarms?.find((w) => w.auto && !w.closed && (w.members || {})[key]);
    if (w) { manageStaff(w.name, null, '', key); return null; }
  } catch (_) { /* asked below */ }
  if (!confirm(`Fire ${name}?\n\nIt stops now, even in the middle of a task. You can call it back later, from Former agents.${permanent ? ' It is a permanent agent: its machine may start it again.' : ''}`)) return null;
  try {
    let r = await api(root + 'office/virer', 'POST', { cle: machine + '/' + sid });
    if (!r.ok) return (await r.text()).trim();
    if (!(await r.json()).session) return '';
    r = await api(`${root}mesh/talk/${encodeURIComponent(machine)}/${encodeURIComponent(sid)}/fire`, 'POST');
    const why = r.ok ? '' : (await r.text()).trim();
    if (r.ok || /no such live session/.test(why)) return '';
    return r.status === 404 && /page not found/.test(why) ? `clawd-office is too old on ${machine}. Run this there once: curl -fsS http://${location.hostname}:${location.protocol === 'https:' ? 7878 : location.port || 80}/get/install.sh | sh` : why;
  } catch (_) { return 'The server is not answering.'; }
}
// How the server records what became of a proposal, in words for people.
const STATUS = { 'adoptée': 'adopted', 'rejetée': 'rejected', 'remplacée': 'replaced' };
