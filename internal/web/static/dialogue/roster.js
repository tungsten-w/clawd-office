'use strict';
const openSwarm = (() => {
  const dialog = $('roster'), groups = $('roster-groups'), lead = $('roster-lead');
  const error = $('roster-error'), submit = $('roster-go'), refresh = $('roster-refresh');
  const providers = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' };
  const selected = new Set();
  let pool = [], taken = [], pending = false, revision = 0;

  const total = $('l-count'), rows = $('l-seats'), turns = $('l-max');
  // New agents: a slider for each type of agent, on one model. "＋" adds a
  // line of the same type, for another model.
  const MOST = 60, FIRST = { claude: 'claude:opus', codex: 'codex:', opencode: 'opencode:auto' };
  let models = SEAT_CLAUDE, listed = false, failed = false;
  // The machine where the swarm runs: its models and its shared folder are there.
  const place = $('l-machine'), placeNote = $('l-machine-note');
  const online = () => (lastMesh?.machines || []).filter(m => m.online);
  const isServer = () => !place.value || !!online().find(m => m.name === place.value)?.self;
  let asking = 0, blocked = false;
  function drawPlaces() {
    const list = online(), was = place.value;
    place.replaceChildren(...list.map(m => new Option(m.title || m.name, m.name)));
    place.value = list.some(m => m.name === was) ? was : list.find(m => m.self)?.name || list[0]?.name || '';
  }
  place.onchange = () => {
    error.textContent = '';
    models = SEAT_CLAUDE; listed = false;
    loadModels(); loadOffers();
  };
  // Where each agent comes from: s.from[k] is the machine of the k-th agent of
  // a line, '' for the one of the swarm. offers is what each machine can run.
  const cards = $('l-cards'), late = $('l-late');
  const offers = new Map();
  let drawn = '', touched = '', round = 0;
  const homeName = () => place.value || online().find(m => m.self)?.name || 'the server';
  // Chosen, or given by settle() when the machine of the swarm cannot run it.
  const chosen = (s, k) => (s.from?.[k] && s.from[k] !== place.value ? s.from[k] : '');
  const originOf = (s, k) => chosen(s, k) || s.auto?.[k] || '';
  // Some machine has not said yet what it can run.
  const waiting = () => online().some(m => !offers.has(m.name));
  const elsewhere = () => online().filter(m => m.name !== place.value && offers.get(m.name)?.models).map(m => [m.name, offers.get(m.name).models]);
  // The models of the machine of the swarm, then those that only others have.
  const everything = () => seatUnion(models, elsewhere());
  // Why it cannot stay with the swarm, '' if it can or if nobody knows yet.
  const homeless = s => (!listed || seatOn(models, s.v) ? '' : models.some(m => m.provider === s.p) ? 'not this model' : 'no ' + providers[s.p]);
  // Why this machine cannot run this line, '' if it can.
  function cannot(s, m) {
    const o = offers.get(m);
    if (!o) return 'checking…';
    if (!o.models) return o.old ? 'update OFFICE there' : 'not answering';
    const { provider, model } = seatOf(s.v), l = o.models.filter(x => x.provider === provider);
    return !l.length ? 'no ' + providers[provider] : model === 'auto' || l.some(x => x.id === model) ? '' : 'not this model';
  }
  function team() {
    const n = {};
    return seats.flatMap(s => Array.from({ length: has(s.p) ? s.n : 0 }, (_, k) => ({ s, k, n: n[s.p] = (n[s.p] || 0) + 1 })));
  }
  // Who cannot stay with the swarm goes to a machine that has its model, the
  // one with the fewest agents. It gives how many have no machine at all.
  function settle() {
    const list = team(), load = new Map();
    let lost = 0;
    for (const s of seats) s.auto = [];
    for (const { s, k } of list) if (chosen(s, k) && offers.has(s.from[k]) && cannot(s, s.from[k])) s.from[k] = '';
    for (const { s, k } of list) { const m = chosen(s, k); if (m) load.set(m, (load.get(m) || 0) + 1); }
    for (const { s, k } of list) {
      if (chosen(s, k) || !homeless(s)) continue;
      const can = online().map(m => m.name).filter(m => m !== place.value && !cannot(s, m));
      if (!can.length) { lost++; continue; }
      const m = can.reduce((a, b) => ((load.get(b) || 0) < (load.get(a) || 0) ? b : a));
      s.auto[k] = m; load.set(m, (load.get(m) || 0) + 1);
    }
    return lost;
  }
  function drawOrigins() {
    const list = team(), others = online().filter(m => m.name !== place.value), home = homeName(), all = everything();
    const key = JSON.stringify([home, list.map(({ s, k, n }) => [s.v, n, chosen(s, k), originOf(s, k), homeless(s)]), others.map(m => [m.name, list.map(({ s }) => cannot(s, m.name))]), all.length]);
    if (key === drawn) return;
    drawn = key;
    $('l-origins').hidden = !list.length || !others.length;
    const focus = document.activeElement?.closest?.('.o-card')?.dataset.i;
    cards.replaceChildren(...list.map(({ s, k, n }, i) => {
      const from = originOf(s, k), at = from || home, el = element(at), card = document.createElement('label');
      const why = homeless(s), model = all.find(m => m.provider + ':' + m.id === s.v), who = providers[s.p] + ' ' + n;
      card.className = 'o-card' + (from ? '' : ' same') + (touched === 'all' || touched === String(i) ? ' o-new' : '');
      card.dataset.i = i;
      card.style.setProperty('--c', colorOf(at));
      card.innerHTML = `<span class="o-tile" aria-hidden="true"><i>${el.number || ''}</i><b>${esc(el.symbol)}</b></span>
        <span class="o-text"><b>${esc(who)}</b><span class="o-from">${esc(at)}</span></span>${lookCanvas(lookOf({ provider: s.p, brain: model?.brain }))}`;
      card.title = who + ' · ' + (model?.name || (s.v.endsWith(':auto') ? 'automatic model' : seatOf(s.v).model)) + ' · ' + at + (!from ? ' (default)' : chosen(s, k) ? '' : ' (' + why + ' on ' + home + ')');
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Machine of ' + who);
      select.add(new Option('Same as the swarm · ' + home + (why ? ' · ' + why : ''), ''));
      select.options[0].disabled = !!why;
      for (const m of others) {
        const no = cannot(s, m.name), o = new Option((m.title || m.name) + (no ? ' · ' + no : ''), m.name);
        o.disabled = !!no;
        select.add(o);
      }
      select.value = from;
      select.onchange = () => { (s.from ||= [])[k] = select.value; touched = String(i); update(); };
      card.append(select);
      return card;
    }));
    touched = '';
    drawLooks(cards);
    if (focus !== undefined) cards.querySelector(`[data-i="${focus}"] select`)?.focus({ preventScroll: true });
    const count = new Map();
    for (const { s, k } of list) { const m = originOf(s, k) || home; count.set(m, (count.get(m) || 0) + 1); }
    const moved = list.filter(({ s, k }) => originOf(s, k)).length;
    $('l-tally').classList.toggle('changed', !!moved);
    $('l-tally').innerHTML = !moved ? 'all on ' + esc(home) : `<span>${moved} elsewhere</span>` + [...count].map(([m, c]) => `<span>${badge(m)} ${c}</span>`).join('');
    $('l-spread').disabled = !others.some(m => list.some(({ s }) => !cannot(s, m.name)));
    $('l-gather').textContent = 'All on ' + home;
    $('l-gather').disabled = !list.some(({ s, k }) => chosen(s, k));
    const old = others.filter(m => offers.get(m.name)?.old).map(m => m.name);
    late.hidden = !old.length;
    late.querySelector('summary').textContent = old.length === 1 ? old[0] + ' needs an update to lend agents' : old.length + ' machines need an update to lend agents';
    late.querySelector('div').innerHTML = old.length ? updateCard(old.join(', '), 'swarms') : '';
  }
  $('l-spread').onclick = () => {
    const names = [place.value, ...online().map(m => m.name).filter(m => m !== place.value)];
    let at = 0;
    for (const { s, k } of team()) {
      // The next machine that has its model.
      for (let i = 0; i < names.length; i++) {
        const m = names[(at + i) % names.length];
        if (m === place.value ? !homeless(s) : !cannot(s, m)) { (s.from ||= [])[k] = m === place.value ? '' : m; at += i + 1; break; }
      }
    }
    touched = 'all'; update();
  };
  $('l-gather').onclick = () => { for (const s of seats) s.from = []; touched = 'all'; update(); };
  // What the other machines can run. The one of the swarm: loadModels.
  function loadOffers() {
    const mine = ++round;
    for (const m of online()) {
      if (m.name === place.value) continue;
      let old = false;
      seatModels('../', m.self ? '' : m.name, status => { old = status === 501; }).then(l => {
        if (mine === round) { offers.set(m.name, { models: l, old }); drawModels(); update(); }
      });
    }
  }
  const start = () => ['claude', 'codex', 'opencode'].map(p => ({ p, v: FIRST[p], n: 2 }));
  let seats = start();
  const has = p => !listed || waiting() || everything().some(m => m.provider === p);
  const fresh = () => seats.reduce((n, s) => n + (has(s.p) ? s.n : 0), 0);
  // − 2 +, and the number can be typed.
  function stepper(what, set) {
    const box = document.createElement('span');
    box.className = 'step';
    box.innerHTML = '<button type="button">−</button><input type="number" min="0" inputmode="numeric"><button type="button">+</button>';
    const [less, input, more] = box.children;
    less.setAttribute('aria-label', 'One less ' + what);
    more.setAttribute('aria-label', 'One more ' + what);
    input.setAttribute('aria-label', 'Number of ' + what + ' agents');
    const go = n => set(Math.max(0, Math.min(Math.trunc(n) || 0, +input.max)));
    less.onclick = () => go(+box.dataset.n - 1);
    more.onclick = () => go(+box.dataset.n + 1);
    input.onchange = () => { go(+input.value); input.value = box.dataset.n; };
    input.onfocus = () => input.select();
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } };
    box.show = (n, max) => {
      box.dataset.n = n; input.max = max;
      if (document.activeElement !== input || +input.value !== n) input.value = n;
      less.disabled = n <= 0; more.disabled = n >= max;
    };
    return box;
  }
  const icon = p => `<span class="a-icon">${lookCanvas(lookOf({ provider: p }))}</span><b>${providers[p]}</b>`;
  function drawSeats() {
    rows.replaceChildren(...seats.map((s, i) => {
      const box = document.createElement('div'), name = providers[s.p], again = seats.findIndex(x => x.p === s.p) !== i;
      box.className = 'a-row';
      box.dataset.p = s.p;
      box.innerHTML = icon(s.p) + `<select aria-label="${name} model"></select><small class="a-note" hidden></small>`;
      box.querySelector('select').onchange = e => {
        if (e.target.value !== '+') { s.v = e.target.value; s.picked = true; drawModels(); update(); return; }
        let at = i + 1; while (seats[at]?.p === s.p) at++;
        seats.splice(at, 0, { p: s.p, v: unused(s.p), picked: true, n: Math.max(0, Math.min(1, MOST - selected.size - fresh())) });
        drawSeats(); update();
      };
      box.append(stepper(name, n => {
        s.n = n;
        if (!n && again) { seats.splice(seats.indexOf(s), 1); drawSeats(); } // a second model at zero: its line goes
        update();
      }));
      return box;
    }));
    drawModels();
    drawLooks(rows);
  }
  const unused = p => seatValues(everything()).find(v => v.startsWith(p + ':') && !seats.some(s => s.v === v));
  function drawModels() {
    const all = everything();
    for (const [i, box] of [...rows.children].entries()) {
      const s = seats[i], model = box.querySelector('select'), l = all.filter(m => m.provider === s.p);
      // Without a choice of the user, a model of the machine of the swarm.
      const mine = l.find(m => !m.on);
      if (listed && !s.picked && mine && !seatOn(models, s.v)) s.v = s.p + ':' + mine.id;
      const there = has(s.p), picked = seatOf(s.v).model;
      const wait = !listed && s.p !== 'claude' || waiting() && there && (!l.length || picked && !seatOn(l, s.v));
      const sig = JSON.stringify([wait, there, failed, s.v, l.map(m => [m.id, m.name, m.on])]);
      if (sig === box.dataset.sig) continue; // a list that is open stays open
      if (wait || !there) model.replaceChildren(new Option(!wait ? 'Not on any machine' : failed ? 'Not loaded: Refresh' : 'Loading…', s.v));
      else {
        seatOptions(model, l, s.v);
        s.v = model.value;
        if (unused(s.p)) model.add(new Option('＋ Another model…', '+'));
      }
      model.disabled = wait || !there;
      model.title = model.selectedOptions[0]?.text || '';
      box.querySelector('.step').hidden = !there;
      box.dataset.sig = JSON.stringify([wait, there, failed, s.v, l.map(m => [m.id, m.name, m.on])]);
    }
  }
  async function loadModels() {
    const seq = ++asking, where = isServer() ? '' : place.value;
    failed = blocked = false; placeNote.replaceChildren(); drawModels(); update();
    const l = await seatModels('../', where, (status, why) => {
      if (seq !== asking || !where) return;
      blocked = true; // it could not start there either
      if (status === 501) placeNote.innerHTML = updateCard(where, 'swarms');
      else placeNote.textContent = why || where + ' is not answering: press Refresh, or choose another machine.';
    });
    if (seq !== asking) return; // another machine was chosen since
    if (l && !(listed && JSON.stringify(l) === JSON.stringify(models))) models = l;
    listed ||= !!l;
    failed = !l;
    if (l && place.value) offers.set(place.value, { models: l });
    drawModels(); update();
  }
  const rightsNote = () => {
    $('l-rights-note').textContent = $('l-rights').value === 'auto'
      ? 'They run commands on their own, without asking you. Codex and OpenCode write only in the shared folder of the swarm.'
      : 'No terminal, except for Codex, which reads files with it (no network).';
  };
  $('l-rights').onchange = rightsNote; rightsNote();
  function update() {
    const before = lead.value;
    const picks = [...selected].map(k => pool.find(a => a.key === k)).filter(Boolean); // the first chosen coordinates
    lead.replaceChildren(...picks.map(a => new Option(providers[a.provider] + ' · ' + a.name + ' · ' + a.machine, a.key)));
    if (selected.has(before)) lead.value = before;
    if (!picks.length) lead.add(new Option('Automatic', ''));
    lead.disabled = !picks.length;
    $('roster-total').textContent = picks.length ? picks.length + ' of ' + pool.length + ' chosen' : (pool.length || 'none') + ' free';
    $('roster-total').classList.toggle('changed', !!picks.length);
    const n = total.value = picks.length + fresh();
    const valid = n >= 2 && n <= MOST;
    const unlisted = !listed && seats.some(s => s.n && s.p !== 'claude');
    const lost = settle();
    $('swarm-size').textContent = n + (n === 1 ? ' agent' : ' agents');
    $('l-breakdown').textContent = !valid ? 'A swarm needs 2 to ' + MOST + ' agents.'
      : unlisted ? 'To start now, set Codex and OpenCode to 0.' : lost ? (waiting() ? 'Looking for a machine for ' : 'No machine for ') + lost + (lost === 1 ? ' agent.' : ' agents.') : n === MOST ? MOST + ' agents is the most.' : '';
    for (const [i, box] of [...rows.children].entries()) {
      const k = has(seats[i].p) ? seats[i].n : 0;
      box.querySelector('.step').show(k, MOST - picks.length - fresh() + k);
      // Placed elsewhere by itself: said here, because Origins is folded.
      const s = seats[i], note = box.querySelector('.a-note'), to = [...new Set((s.auto || []).filter(Boolean))];
      note.hidden = !to.length;
      note.textContent = to.length ? homeless(s).replace(/^n/, 'N') + ' on ' + homeName() + ': placed on ' + to.join(', ') : '';
    }
    if (valid) {
      if (!turnsTouched) turns.value = Math.max(120, Math.min(n * 30, Math.max(n * 15, 150)));
      else if (+turns.value < n * 4) turns.value = n * 4;
    }
    launchNote();
    drawOrigins();
    submit.disabled = pending || (refresh.disabled && selected.size > 0) || !valid || unlisted || !!lost || blocked || (!isServer() && !listed);
    $('roster-lead-field').hidden = !picks.length;
    for (const c of groups.querySelectorAll('[type=checkbox]')) {
      c.checked = selected.has(c.value);
      c.disabled = !!c.dataset.why || !c.checked && +total.value >= MOST;
    }
  }

  // Every open session, by name. One that cannot come says why.
  function render() {
    const focus = document.activeElement?.closest?.('.member')?.querySelector('input').value;
    groups.replaceChildren();
    if (!pool.length && !taken.length) {
      const none = document.createElement('p');
      none.textContent = 'No open session right now.';
      groups.append(none);
    }
    for (const a of [...pool, ...taken]) {
      const label = document.createElement('label'), about = [a.why || a.later, a.machine, a.project].filter(Boolean).join(' · ');
      label.className = 'member';
      label.dataset.p = a.provider;
      label.title = a.name + ' · ' + about;
      label.innerHTML = `<input type="checkbox"><span class="a-icon">${lookCanvas(lookOf(a))}</span><span class="m-text"><b></b><small></small></span>`;
      const check = label.firstChild;
      check.value = a.key;
      check.dataset.why = a.why || '';
      label.querySelector('b').textContent = a.name;
      label.querySelector('small').textContent = about;
      check.onchange = () => {
        if (check.checked) selected.add(a.key); else selected.delete(a.key);
        update();
      };
      groups.append(label);
    }
    drawLooks(groups);
    update();
    if (focus) [...groups.querySelectorAll('input')].find(c => c.value === focus)?.focus({ preventScroll: true });
  }
  // Why the server would refuse this session (available, in roster.go).
  function whyNot(a, swarms) {
    const w = swarms.find(w => !w.closed && w.auto && w.members?.[a.key]);
    return w ? 'in ' + w.name : a.state === 'error' ? 'stopped on an error' : 'usage limit';
  }

  async function load() {
    const seq = ++revision;
    refresh.disabled = true; update();
    try {
      const r = await api('../office', 'GET');
      if (!r.ok) throw new Error(r.status === 401 ? 'Connect to the Office first.' : 'Cannot load the open sessions.');
      const data = await r.json();
      if (seq !== revision) return;
      // The members that an engine runs are not sessions of the user.
      const swarms = data.swarms || [], hired = new Set(swarms.flatMap(w => (w.auto?.peers || []).filter(p => !p.deployed).map(p => p.key)));
      const all = data.agents.map(a => ({...a, provider:a.provider || 'claude'})).filter(a => providers[a.provider] && !hired.has(a.key));
      const home = lastMesh?.machines?.find(m => m.self)?.name;
      all.sort((a, b) => (b.machine === home) - (a.machine === home) || a.name.localeCompare(b.name));
      pool = all.filter(a => a.available).map(a => ({...a, later:['idle', 'sleeping'].includes(a.state) ? '' : 'busy, joins when free'}));
      taken = all.filter(a => !a.available).map(a => ({...a, why:whyNot(a, swarms)}));
      for (const key of selected) if (!pool.some(a => a.key === key)) {
        selected.delete(key);
        error.textContent = 'An agent is no longer available. Review your selection.';
      }
      render();

    } catch (e) {
      if (seq === revision) { pool = []; taken = []; selected.clear(); render(); error.textContent = e.message; }
    } finally { if (seq === revision) { refresh.disabled = false; update(); } }
  }
  // One line for each model and machine.
  function asked() {
    const by = new Map();
    for (const { s, k } of team()) {
      const machine = originOf(s, k), key = seats.indexOf(s) + '/' + machine;
      if (!by.has(key)) by.set(key, { ...seatOf(s.v), count: 0, machine });
      by.get(key).count++;
    }
    return [...by.values()];
  }
  let turnsTouched = false;
  $('l-max').oninput = () => { turnsTouched = true; };
  drawSeats();
  function open() {
    error.textContent = '';
    const was = place.value;
    drawPlaces();
    if (place.value !== was) { models = SEAT_CLAUDE; listed = false; }
    for (const b of dialog.querySelectorAll('.fold')) fold(b, false);
    dialog.showModal(); drawLooks(dialog);
    dialog.querySelector('.roster-body').scrollTop = 0;
    load(); loadModels(); loadOffers();
    (coarse ? dialog : $('l-goal')).focus({preventScroll:true}); // on a phone the keyboard would hide the rest
  }
  $('swarm-open').onclick = open;
  function fold(b, on) {
    $(b.getAttribute('aria-controls')).hidden = !on;
    b.setAttribute('aria-expanded', on);
  }
  dialog.addEventListener('click', e => {
    const b = e.target.closest('.tip');
    if (!b) { // the whole header folds and unfolds
      const f = e.target.closest('.s-head')?.querySelector('.fold');
      if (f) { fold(f, f.getAttribute('aria-expanded') !== 'true'); drawLooks(dialog); }
      return;
    }
    const text = $(b.getAttribute('aria-controls'));
    text.hidden = !text.hidden;
    b.setAttribute('aria-expanded', !text.hidden);
  });
  dialog.querySelector('.roster-body').addEventListener('scroll', () => drawLooks(dialog), { passive: true });
  refresh.onclick = () => { error.textContent = ''; load(); loadModels(); loadOffers(); };
  $('team-link').onclick = $('roster-close').onclick = () => dialog.close();
  dialog.oncancel = e => { if (pending) e.preventDefault(); };
  $('roster-form').onsubmit = async e => {
    e.preventDefault();
    if (submit.disabled || pending) return;
    const name = $('l-name').value.trim(), goal = $('l-goal').value.trim();
    if (!goal) { error.textContent = 'Enter a goal.'; return; }
    const keys = lead.value ? [lead.value, ...[...selected].filter(k => k !== lead.value)] : [];
    const body = {
      machine: isServer() ? '' : place.value, keys, sieges: asked(), but:goal, essaim:name, criteres:$('l-criteria').value, nombre:+$('l-count').value,
      ensemble:0, tours:+$('l-max').value, modele:$('l-model').value, droits:$('l-rights').value
    };
    let nameTaken = false;
    pending = true;
    dialog.querySelector('form').inert = true;
    submit.disabled = true;
    error.textContent = '';
    try {
      const r = await api('../office/essaims', 'POST', body);
      if (!r.ok) {
        error.textContent = (await r.text()).trim();
        if (r.status === 409) await load();
        nameTaken = /already taken/.test(error.textContent);
        return;
      }
      selected.clear();
      $('l-goal').value = $('l-name').value = $('l-criteria').value = '';
      nameTouched = false;
      dialog.close();
      location.hash = 'village:' + encodeURIComponent(name);
      turnsTouched = false;
      seats = start(); drawSeats();
      flash('Swarm ' + name + ' created' + (body.machine ? ' on ' + body.machine : '') + ' · ' + body.nombre + ' agents');
    } catch (_) { error.textContent = 'Check Team before retrying. The server did not respond.'; }
    finally { pending = false; dialog.querySelector('form').inert = false; update(); if (nameTaken) { $('l-name').focus(); $('l-name').select(); } }
  };
  return open;
})();
