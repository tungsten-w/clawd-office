'use strict';
// The Claude account of each machine, and the button that changes it. The
// daemons say which accounts they have (a profile name and a short id, never
// an e-mail); agents.toml of the web server gives the names shown.
const accounts = new Map(); // machine -> { accounts, names, switch } or { error }
const accFailed = new Map(); // machine -> { to, name, error }: the last switch asked here
const accWaiting = new Map(); // machine -> name of the account it is going to
const ACC_ERROR = {
  busy: 'Claude Code or the Noctalia plugin is using the logins at the moment. Nothing changed: try again.',
  login_needed: 'The login has to be done again. Nothing changed.',
  no_profile: 'This machine no longer knows that account. Nothing changed.',
  unknown_account: 'Nobody knows whose login is in use, so it would be lost: run /login there first. Nothing changed.',
  write_failed: 'The files could not be written. Nothing changed.',
};
const machineOf = (name) => lastMesh?.machines.find((m) => m.name === name);
const titleOf = (name) => machineOf(name)?.title || name;
const claudesOn = (name) => [...agents.values()].filter((a) => a.machine === name && !a.offline && runsClaude(a));
const isShortId = (k) => /^[0-9a-f]{8}$/.test(k);

const accNames = (machine) => ({ ...accounts.get(machine)?.names, ...accounts.get(lastMesh?.machines.find((m) => m.self)?.name)?.names });
// Here it may have no profile: the same account on another machine names it.
function accName(machine, a) {
  const names = accNames(machine);
  const same = a.id ? [...accounts.values()].flatMap((s) => s.accounts || []).filter((x) => x.id === a.id && x.profile).map((x) => x.profile) : [];
  const known = [a.profile, a.id, ...same].find((k) => k && names[k]);
  return known ? names[known] : a.profile || same[0] || `account ${a.id}`;
}
// All the accounts of a machine, the ones that still need a login last.
function accRows(machine) {
  const names = accNames(machine), out = [];
  const has = (n) => out.some((x) => x.name === n);
  const list = (accounts.get(machine)?.accounts || []).map((a) => ({ ...a, name: accName(machine, a) }));
  for (const a of list) if (a.id) out.push(a);
  for (const a of list) if (!a.id && !has(a.name)) out.push(a);
  for (const [k, name] of Object.entries(names)) if (!isShortId(k) && !has(name)) out.push({ profile: k, name });
  for (const a of out) a.login = a.profile || Object.keys(names).find((k) => !isShortId(k) && names[k] === a.name) || '';
  return out.sort((x, y) => !!y.active - !!x.active || !!y.ready - !!x.ready);
}
const loginHtml = (machine, a) => `<div class="acc-login"><p><b>${esc(a.name)}</b> is not connected on ${esc(titleOf(machine))}, or its login has to be done again. Run this there, and open the link in a <b>private window</b>: otherwise the browser takes the account already open.</p><code>CLAUDE_CONFIG_DIR=~/.ccs/instances/${esc(a.login || 'NAME')} claude auth login</code></div>`;

function accState(machine) {
  const s = accounts.get(machine), rows = accRows(machine);
  const going = accWaiting.get(machine) || (s?.switch?.running && rows.find((a) => a.profile === s.switch.to || a.id === s.switch.to)?.name);
  return { s, rows, going, active: rows.find((a) => a.active), others: rows.filter((a) => !a.active), failed: accFailed.get(machine) };
}
const accFailure = (f) => `<p class="acc-err" role="alert">Not switched to ${esc(f.name)}. ${esc(ACC_ERROR[f.error] || f.error)}</p>`;
const accButton = (machine, a) => `<button type="button" class="plain acc-go" data-machine="${esc(machine)}" data-to="${esc(a.profile || a.id)}">Switch to ${esc(a.name)}</button>`;

function put(el, html) { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } }

// Under the head of a conversation.
function renderAccount() {
  const a = agents.get(current), el = $('account');
  const { s, rows, going, active, others, failed } = a ? accState(a.machine) : {};
  el.hidden = !a || a.offline || !runsClaude(a) || !(s?.old || (s?.accounts && rows.length));
  if (el.hidden) return;
  if (s.old) { put(el, `<span>Claude account: <small>clawd-office is too old on ${esc(titleOf(a.machine))} to say</small></span><button type="button" class="acc-more">Update it to switch…</button>`); return; }
  const n = claudesOn(a.machine).length;
  const about = `<span>Claude account: <b>${active ? esc(active.name) : 'none'}</b> <small>shared by ${n > 1 ? `the ${n} Claude sessions` : 'every Claude session'} on ${esc(titleOf(a.machine))}</small></span>`;
  put(el, going ? `${about}<span class="acc-wait" role="status">Switching to ${esc(going)}…</span>`
    : about + others.map((x) => x.ready ? accButton(a.machine, x) : `<button type="button" class="acc-more">Connect ${esc(x.name)}…</button>`).join('') + (failed ? accFailure(failed) : ''));
}
// All the machines.
function renderAccounts() {
  if ($('accounts').hidden) return;
  put($('acc-list'), (lastMesh?.machines || []).map((m) => {
    const { s, rows, going, active, others, failed } = accState(m.name), n = claudesOn(m.name).length;
    let body;
    if (!m.online) body = '<p class="t-dim">offline</p>';
    else if (!s) body = '<p class="t-dim">asking…</p>';
    else if (s.old) {
      body = '<div class="acc-line"><span><small>account unknown</small></span><button type="button" class="plain acc-go" disabled>Switch</button></div>'
        + `<div class="acc-login"><p>clawd-office is too old on ${esc(m.title || m.name)}. Run this there once, the sessions keep running:</p><code>curl -fsS http://${esc(location.hostname)}:${location.protocol === 'https:' ? 7878 : esc(location.port || 80)}/get/install.sh | sh</code></div>`;
    } else if (s.error) body = `<p class="t-dim">${esc(s.error)}</p>`;
    else if (!rows.length) body = '<p class="t-dim">No Claude account.</p>';
    else {
      body = `<div class="acc-line"><span><b>${active ? esc(active.name) : 'signed out'}</b> <small>${n} Claude session${n === 1 ? '' : 's'}</small></span>`
        + (going ? `<span class="acc-wait" role="status">Switching to ${esc(going)}…</span>` : others.map((x) => x.ready ? accButton(m.name, x) : `<button type="button" class="plain acc-go" disabled title="Connect it first, see below">Switch to ${esc(x.name)}</button>`).join('')) + '</div>'
        + (failed && !going ? accFailure(failed) : '') + rows.filter((x) => !x.ready).map((x) => loginHtml(m.name, x)).join('');
    }
    return `<section><h3>${badge(m.name)} ${esc(m.title || m.name)}</h3>${body}</section>`;
  }).join(''));
}

// Not api(): the list is asked in the background, it must not open the token box.
async function askAccounts(machine) {
  let got;
  try {
    const r = await titleGet(`../mesh/talk/${encodeURIComponent(machine)}/accounts`);
    if (r.ok) got = await r.json();
    else {
      const why = (await r.text()).trim();
      got = r.status === 404 && /^404 page/.test(why) ? { old: true, error: 'old' } : { error: why };
    }
  } catch (_) { got = accounts.get(machine)?.accounts ? accounts.get(machine) : { error: 'not answering' }; }
  accounts.set(machine, got);
  return got;
}
let accBusy = false;
async function pollAccounts() {
  if (accBusy || document.hidden || !lastMesh || !$('auth').hidden) return;
  accBusy = true;
  try { await Promise.allSettled(lastMesh.machines.filter((m) => m.online).map((m) => askAccounts(m.name))); } finally { accBusy = false; }
  renderHead(); renderAccounts();
}

async function switchAccount(machine, to) {
  const row = accRows(machine).find((a) => (a.profile || a.id) === to);
  if (!row || accWaiting.has(machine)) return;
  const fail = (error) => accFailed.set(machine, { to, name: row.name, error });
  const show = () => { renderHead(); renderAccounts(); };
  accFailed.delete(machine); accWaiting.set(machine, row.name); show();
  try {
    const r = await api(`../mesh/talk/${encodeURIComponent(machine)}/accounts/use`, 'POST', { to });
    if (!r.ok) { fail((await r.text()).trim()); return; }
    const mine = Date.parse((await r.json()).at);
    for (const end = Date.now() + 100e3; ;) {
      await new Promise((ok) => setTimeout(ok, 500));
      const s = (await askAccounts(machine)).switch;
      if (s && !s.running && Date.parse(s.at) >= mine) {
        if (s.error) fail(ACC_ERROR[s.error] ? s.error : 'It stopped halfway or never started: check the account in use before trying again.');
        else flash(`${titleOf(machine)} now uses ${row.name}.`);
        return;
      }
      if (Date.now() > end) { fail('No news from the machine: check the account in use before trying again.'); return; }
    }
  } catch (_) {
    fail('The server is not answering: check the account in use before trying again.');
  } finally { accWaiting.delete(machine); show(); }
}

// It concerns every session of the machine: ask when others are at work.
let accAsked = null;
function wantSwitch(machine, to, from) {
  const row = accRows(machine).find((a) => (a.profile || a.id) === to);
  if (!row) return;
  const others = claudesOn(machine).filter((a) => a.key !== from && (BUSY.has(a.state) || a.state === 'waiting'));
  if (!others.length) { switchAccount(machine, to); return; }
  accAsked = { machine, to };
  $('sure-t').textContent = `Switch ${titleOf(machine)} to ${row.name}?`;
  $('sure-p').textContent = `The account changes for all the Claude sessions of ${titleOf(machine)}. ${others.length === 1 ? 'This one is' : `These ${others.length} are`} in the middle of something${from ? ', besides the one you are reading' : ''}:`;
  $('sure-who').innerHTML = others.map((a) => `<li>${esc(headline(a))} <small>${esc(activityOf(a).text)}</small></li>`).join('');
  $('sure-go').textContent = `Switch them all to ${row.name}`;
  $('acc-sure').hidden = false; $('sure-no').focus();
}
$('sure-no').addEventListener('click', () => { $('acc-sure').hidden = true; });
$('sure-go').addEventListener('click', () => { $('acc-sure').hidden = true; if (accAsked) switchAccount(accAsked.machine, accAsked.to); accAsked = null; });
$('acc-sure').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); $('acc-sure').hidden = true; } });

function openAccounts() { $('accounts').hidden = false; renderAccounts(); $('acc-no').focus(); pollAccounts(); }
const closeAccounts = () => { $('accounts').hidden = true; };
$('acc-open').addEventListener('click', openAccounts);
$('acc-no').addEventListener('click', closeAccounts);
$('accounts').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAccounts(); });
for (const id of ['account', 'acc-list']) $(id).addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.classList.contains('acc-more')) openAccounts();
  else if (b.dataset.to) wantSwitch(b.dataset.machine, b.dataset.to, id === 'account' ? current : '');
});

let accTick = 0;
setInterval(() => { // often at first and while the box is open: a login may just have been done
  if (!accounts.size || !$('accounts').hidden || ++accTick % 6 === 0) pollAccounts();
}, 5e3);
document.addEventListener('visibilitychange', () => pollAccounts());
setTimeout(pollAccounts, 1200);
