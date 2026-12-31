'use strict';
// What each session is about, in a few words: the title its own program gave
// it. It comes from the conversation, so it needs the token and is asked to
// each machine apart from the open state of the mesh.
const titles = new Map(); // "machine/sid" -> title
const oldDaemons = new Map(); // machine -> when it last said it has no titles
const asked = new Map(); // "machine/sid" -> { since, text }, for those machines
let titlesBusy = false;

const subjectOf = (a) => titles.get(a.key) || '';
// Someone given a name in agents.toml keeps it as headline. For the others the
// name is only a folder and four letters: the subject says more.
const hasOwnName = (a) => !!a.label?.name && a.label.name !== a.name;
const headline = (a) => (!hasOwnName(a) && subjectOf(a)) || nameOf(a);
// The other half: the name under a subject, the subject under a name.
const subline = (a) => (hasOwnName(a) ? subjectOf(a) : subjectOf(a) ? nameOf(a) : '');

// A machine whose clawd-office is older has no titles: the last request of the
// user stands in.
function requestOf(messages) {
  for (const m of [...(messages || [])].reverse()) {
    if (m.role !== 'user' || /^\s*[</]|^\s*\[clawd-office/.test(m.text || '')) continue;
    const s = m.text.replace(IMAGE_REF, ' ').replace(/\s+/g, ' ').trim();
    if (s) return [...s].length > 70 ? [...s].slice(0, 69).join('').trim() + '…' : s;
  }
  return '';
}
// Not api(): a device without the token still sees the list, it must not be
// asked for the token only for the titles.
const titleGet = (url) => fetch(url, { headers: { 'X-Clawd-Token': token() }, cache: 'no-store', signal: AbortSignal.timeout(12e3) });
async function askTitles(machine, list) {
  const at = `../mesh/talk/${encodeURIComponent(machine)}/`;
  if (Date.now() - (oldDaemons.get(machine) || 0) > 10 * 60e3) {
    const r = await titleGet(at + 'titles');
    if (r.ok) {
      const got = await r.json(); oldDaemons.delete(machine);
      for (const a of list) if (got[a.session_id]) titles.set(a.key, got[a.session_id]); else titles.delete(a.key);
      return;
    }
    if (r.status !== 404) return;
    oldDaemons.set(machine, Date.now());
  }
  for (const a of list) {
    if (a.sub || asked.get(a.key) === a.since) continue;
    const r = await titleGet(at + encodeURIComponent(a.session_id) + '/conversation');
    if (!r.ok) continue;
    asked.set(a.key, a.since);
    const text = requestOf((await r.json()).messages);
    if (text) titles.set(a.key, text);
  }
}
async function pollTitles() {
  if (titlesBusy || document.hidden || !$('auth').hidden) return;
  titlesBusy = true;
  try {
    const by = new Map();
    for (const a of agents.values()) if (!a.offline) by.set(a.machine, [...(by.get(a.machine) || []), a]);
    const before = JSON.stringify([...titles]);
    await Promise.allSettled([pollSwarms(), ...[...by].map(([m, list]) => askTitles(m, list))]);
    for (const k of titles.keys()) if (!agents.has(k)) { titles.delete(k); asked.delete(k); }
    if (JSON.stringify([...titles]) !== before) { renderList(); renderHead(); }
  } finally { titlesBusy = false; }
}
setInterval(pollTitles, 8e3);
document.addEventListener('visibilitychange', pollTitles);
