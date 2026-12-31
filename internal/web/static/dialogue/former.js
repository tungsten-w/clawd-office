'use strict';
// The agents that are gone, fired or closed (#former), what each of them did
// and the way to call it back (#former:machine/session). Each machine knows
// its own, see internal/talk/former.go.
const fm = { open: false, key: '', list: new Map(), bad: new Map(), one: null, err: '', seq: 0, timer: 0, html: '', busy: false, drafts: {}, top: 0 };

const fmName = (f) => f.title || f.name || f.cwd.split('/').pop();
const fmAs = (f) => ({ provider: f.agent === 'claude' ? '' : f.agent === 'codex' ? 'codex' : f.agent === 'agy' ? 'antigravity' : 'opencode', brain: f.brain, name: f.name || NAMES[f.agent] });
const fmTag = (f) => (f.fired ? rcTag(['Fired', '--error']) : rcTag(['Closed', '--sleeping']));
const fmGone = (f) => f.fired || f.last;
const fmWhere = (f) => `${f.name ? esc(f.name) + (f.swarm ? ', swarm ' + esc(f.swarm) : '') + ' · ' : ''}${esc(NAMES[f.agent] || f.agent)}${f.model ? ' · ' + esc(f.model) : ''}`;

function showFormer(m) {
  const key = m?.[1] || '', was = fm.open && fm.key === key;
  if (fm.open && !fm.key && !was) fm.top = $('fm-body').scrollTop; // the place in the list
  fm.open = !!m; fm.key = key;
  $('former').hidden = !m; $('former').classList.toggle('one', !!key); $('fm-tools').hidden = !!key;
  if (m) $('former-open').setAttribute('aria-current', 'page'); else $('former-open').removeAttribute('aria-current');
  if (!m) { clearTimeout(fm.timer); fm.seq++; return; }
  if (was) return;
  Object.assign(fm, { one: null, err: '', html: '' });
  $('fm-body').innerHTML = ''; $('fm-body').scrollTop = 0;
  fmRender(); fmLoad();
  if (!key) $('fm-body').scrollTop = fm.top;
}

const fmUrl = (k, what) => { const [m, sid] = parts(k); return `../mesh/talk/${encodeURIComponent(m)}/former/${encodeURIComponent(sid)}/${what}`; };
async function fmLoad() {
  clearTimeout(fm.timer);
  const seq = ++fm.seq, { key } = fm;
  if (key) {
    try {
      const r = await fetch(fmUrl(key, 'history'), { headers: { 'X-Clawd-Token': token() }, cache: 'no-store', signal: AbortSignal.timeout(30e3) }); // a long transcript takes a while
      const text = await r.text();
      if (seq !== fm.seq) return;
      if (r.ok) fm.one = JSON.parse(text); else { fm.err = r.status === 401 ? 'Token required.' : text.trim(); if (r.status === 401) askToken(''); }
    } catch (_) { if (seq !== fm.seq) return; fm.err = `${parts(key)[0]} is not answering.`; }
    fmRender();
    return;
  }
  if (!lastMesh) { fm.timer = setTimeout(fmLoad, 300); return; } // the machines are not known yet
  // Each machine is shown as soon as it answers.
  await Promise.all(lastMesh.machines.filter((m) => m.online).map(async ({ name }) => {
    let bad = '';
    try {
      const r = await api(`../mesh/talk/${encodeURIComponent(name)}/former`, 'GET');
      const text = await r.text();
      if (seq !== fm.seq) return;
      if (r.ok) fm.list.set(name, JSON.parse(text));
      else bad = r.status === 404 && /page not found/.test(text) ? 'old' : r.status === 401 ? 'Token required.' : text.trim();
    } catch (_) { bad = `${name} is not answering.`; }
    if (seq !== fm.seq) return;
    if (bad) fm.bad.set(name, bad); else fm.bad.delete(name);
    fmRender();
  }));
  if (seq === fm.seq) fm.timer = setTimeout(() => { if (document.hidden) return; fmLoad(); }, 30e3);
}
document.addEventListener('visibilitychange', () => { if (fm.open && !fm.key && !document.hidden) fmLoad(); });

function fmRender() {
  if (!fm.open) return;
  const f = fm.one?.former, [machine] = parts(fm.key);
  $('fm-name').textContent = fm.key ? (f ? fmName(f) : 'Former agent') : 'Former agents';
  $('fm-sub').textContent = fm.key ? (f ? `${NAMES[f.agent] || f.agent} · ${machine} · ${f.cwd}` : machine) : 'Fired or closed: read what they did, call them back';
  const html = (fm.err ? `<p class="bad" role="alert">${esc(fm.err)}</p>` : '') + (fm.key ? (fm.one ? fmOne(fm.one, machine) : fm.err ? '' : '<p class="none">Reading what it did…</p>') : fmList());
  if (html === fm.html) return;
  const box = $('fm-body'), y = box.scrollTop, focus = document.activeElement?.closest?.('#fm-body [data-id]')?.dataset.id;
  box.innerHTML = html; fm.html = html; box.scrollTop = y;
  if (focus) [...box.querySelectorAll('[data-id]')].find((x) => x.dataset.id === focus)?.focus({ preventScroll: true });
  if ($('fm-prompt')) $('fm-prompt').value = fm.drafts[fm.key] || '';
  drawLooks(box);
}

function fmList() {
  const q = $('fm-search').value.trim().toLowerCase(), want = $('fm-state').value;
  const all = [...fm.list].flatMap(([m, l]) => l.map((f) => ({ ...f, machine: m, key: m + '/' + f.session_id })));
  const l = all.filter((f) => (!want || !!f.fired === (want === 'fired')) && (!q || [f.title, f.name, f.swarm, f.cwd, f.model, f.machine, NAMES[f.agent]].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => Date.parse(fmGone(b)) - Date.parse(fmGone(a)));
  const notes = [...fm.bad].map(([m, why]) => (why === 'old' ? `<div class="t-card fm-old"><b>clawd-office is too old on ${esc(m)}</b> to show its former agents. Paste this there once:<pre>curl -fsS http://${esc(location.hostname)}:${location.protocol === 'https:' ? 7878 : esc(location.port || 80)}/get/install.sh | sh</pre></div>` : `<p class="bad">${esc(m)}: ${esc(why)}</p>`)).join('');
  const rows = l.map((f) => `<li><a class="t-card fm-row" data-id="${esc(f.key)}" href="#former:${esc(f.key)}">${lookCanvas(lookOf(fmAs(f)))}<span class="fm-main"><span class="rc-top">${badge(f.machine)}<b>${esc(fmName(f))}</b>${fmTag(f)}<time class="t-dim">${rcDate(fmGone(f))}</time></span>
    <span class="t-dim">${fmWhere(f)} · ${esc(f.cwd)}</span></span></a></li>`).join('');
  return (rows ? `<ul class="rc-list">${rows}</ul>` : `<p class="none">${!fm.list.size && !fm.bad.size ? 'Loading…' : q || want ? 'No former agent matches.' : 'Nobody has left yet.'}</p>`) + notes;
}

function fmOne({ former: f, work: w }, machine) {
  const fact = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`, here = agents.has(fm.key);
  const comeback = here ? `<p>It is back. <a href="#${esc(fm.key)}">Open its conversation</a></p>`
    : f.why ? `<p class="bad">It cannot come back: ${esc(f.why)}</p>`
    : `<label for="fm-prompt">${f.asks ? 'What should it do now?' : 'What should it do now? (optional)'}</label>
      <textarea id="fm-prompt" data-id="prompt" rows="3"${f.asks ? ' required' : ''} placeholder="Continue where you stopped"></textarea>
      <button id="fm-go" data-id="go" type="submit"${fm.busy ? ' disabled' : ''}>Rehire</button>
      <span class="t-dim">It comes back with its whole conversation, in ${esc(f.cwd)}${f.swarm ? ', on its own: not in the swarm' : ''}.</span>`;
  return `<section><p class="rc-top">${fmTag(f)}<span class="t-dim">${rcDate(fmGone(f))} · ${fmWhere(f)}</span></p>
    <dl class="rc-facts">${w.started ? fact('Started', rcDate(w.started)) + fact('Last sign of work', rcDate(w.ended)) : ''}${fact('Requests', +w.asked)}${fact('Files changed', +w.changed)}${fact('Commands', +w.commands)}${fact('Tool calls', +w.tools)}</dl>
    ${w.partial ? '<p class="t-dim">Its conversation is very long: this counts only the end of it.</p>' : ''}</section>
  <form id="fm-form" class="t-card fm-form">${comeback}</form>
  <h2>What it was asked</h2>${w.requests.length ? `${w.asked > w.requests.length ? `<p class="t-dim">The last ${w.requests.length} of ${+w.asked}</p>` : ''}<ol class="fm-asks">${w.requests.map((r, i) => `<li><time>${rcHour(r.time)}</time><div>${rcLong(r.text, 'ask-' + i, 240)}</div></li>`).join('')}</ol>` : '<p class="none">No request found.</p>'}
  <h2>Its last answer</h2>${w.answer ? `<div class="t-card md">${miniMd(w.answer)}</div>` : '<p class="none">It gave none.</p>'}
  <h2>Files it changed</h2>${w.files.length ? `<ul class="fm-files">${w.files.map((x) => `<li><code>${esc(x.path)}</code>${x.times > 1 ? ` <span class="t-dim">${+x.times} times</span>` : ''}</li>`).join('')}</ul>${w.changed > w.files.length ? `<p class="t-dim">and ${w.changed - w.files.length} more</p>` : ''}` : '<p class="none">None through its editing tools.</p>'}
  <h2>Conversation</h2>${w.messages.length ? `<details><summary>Read the end of it (${rcCount(w.messages.length, 'line')})</summary><div class="talk-body fm-conv">${renderConversation(w.messages, false, whoOf(fmAs(f)))}</div></details>` : '<p class="none">Nothing left to read.</p>'}`;
}

$('fm-search').addEventListener('input', fmRender);
$('fm-state').addEventListener('change', fmRender);
$('fm-back').addEventListener('click', () => { location.hash = fm.key ? '#former' : '#agents'; });
$('fm-body').addEventListener('input', (e) => { if (e.target.id === 'fm-prompt') fm.drafts[fm.key] = e.target.value; });
$('fm-body').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (fm.busy || !fm.one) return;
  const { key } = fm, [m] = parts(key), f = fm.one.former, prompt = $('fm-prompt').value;
  fm.busy = true; $('fm-go').disabled = true;
  try {
    const r = await api(fmUrl(key, 'rehire'), 'POST', { prompt });
    if (!r.ok) throw new Error((await r.text()).trim());
    const { session_id: sid, tmux } = await r.json();
    delete fm.drafts[key];
    // The box of a new session follows it: questions, first words, failure.
    $('nouveau').classList.add('comeback'); $('nouveau').hidden = false;
    $('new-t').textContent = `Calling back “${fmName(f)}”`;
    $('new-no').focus();
    await watch(m, tmux, sid);
  } catch (err) { flash(why(err, m), 10e3); }
  fm.busy = false;
  if ($('fm-go')) $('fm-go').disabled = false;
});
