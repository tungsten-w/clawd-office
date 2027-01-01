'use strict';
// The council: a launched swarm around its oval table, live or played again
// from its start. The office shows it in its back room; the dialogue page
// (#village:NAME) adds the map of all that was thought and said. The server
// sends what happened (internal/office/live.go); each event is applied to a
// state (vgApply), then acted on stage (vgAct), one after the other.
const MOODS = { calme: '😌', content: '😊', curieux: '🧐', inquiet: '😟', agace: '😠', fier: '😎', perplexe: '🤔', enthousiaste: '🤩', triste: '😢', furieux: '😡' };
const MOOD_NAMES = { calme: 'calm', content: 'pleased', curieux: 'curious', inquiet: 'worried', agace: 'annoyed', fier: 'proud', perplexe: 'puzzled', enthousiaste: 'excited', triste: 'sad', furieux: 'furious' };
const TONES = { accord: ['Agrees', '#a3be8c'], objection: ['Objection', '#e06c75'], question: ['Question', '#88c0d0'], idee: ['Idea', '#ebcb8b'], info: ['', '#c9c6d6'] };
// A duel: an objection of the register, its answers and how it ends.
const MOVES = { refute: ['🛡️', 'Refutes', '#e0a458'], contre: ['↪️', 'Counter-proposal', '#ebcb8b'], concede: ['🤝', 'Concedes', '#a3be8c'], accepte: ['🤝', 'Is convinced', '#a3be8c'], maintient: ['✊', 'Stands firm', '#e06c75'], esquive: ['👀', '“You dodged”', '#e06c75'], replique: ['⚔️', 'Strikes back', '#e06c75'] };
for (const [k, [, label, color]] of Object.entries(MOVES)) TONES[k] = [label, color];
const ENDS = { ouverte: 'waiting for an answer', repliquee: 'waiting for an answer', repondue: 'answered', concedee: 'conceded', retiree: 'withdrawn', maintenue: 'still contested', sans_reponse: 'left unanswered', hors_temps: 'out of time' };
const CHECKS = { atteint: ['✓', 'Met'], partiel: ['◐', 'Partly'], non: ['✗', 'Not met'] };
// Why the clerk voted for a member (internal/office/proxy.go).
const PROXY = { limit: 'at its usage limit', busy: 'in a long task', silent: 'did not answer', offline: 'on a machine that does not answer' };
const PHASES = { goal: ['Goal', 'framing the goal'], seal: ['Tracks', 'sealed tracks'], debate: ['Debate', 'they debate'], vote: ['Vote', 'voting'], work: ['Work', 'at work'], review: ['Review', 'goal reached?'], done: ['Done', 'finished'] };
const vgFair = (e) => e.position === 'concede' || e.position === 'accepte'; // changing one's mind, with what it changes
const vgCalm = matchMedia('(prefers-reduced-motion: reduce)');
const vg = { name: '', office: false, set: null, stream: null, etat: null, events: [], ids: new Set(), at: 0, S: null, bots: new Map(), bits: [], leavers: [], flying: [], wreck: null, hues: new Map(), gone: new Set(), bubbles: new Map(), play: true, live: true, speed: 1, until: 0, pick: '', dirty: true, raf: 0 };

// ─── what is known at a moment of the story ─────────────────────────────
const vgFresh = () => ({ who: new Map(), props: new Map(), tasks: new Map(), count: 0, rel: new Map(), log: [], closed: null, t: 0, frame: null, tracks: new Map(), opened: false, backs: new Map(), duels: new Map(), minds: [], flip: '', fired: new Map(), desk: new Set(), hired: new Set(), dents: new Map(), points: null, judged: '' });
const vgDent = (S, name) => S.dents.set(name, (S.dents.get(name) || 0) + 1); // a blow on the table
const vgStaffed = (e) => e.k === 'vire' || e.k === 'embauche';
// The entry of a duel. One born from a vote has no attack of its own: the
// vote against says it.
function vgDuelOf(S, e) {
  if (!S.duels.has(e.n)) {
    const target = ['refute', 'concede', 'contre'].includes(e.position), by = target ? e.a : e.q, to = target ? e.q : e.a;
    S.duels.set(e.n, { n: e.n, by, to, text: S.props.get(e.plan)?.against.get(by) || '', critere: e.critere, piste: e.piste, tache: e.tache, plan: e.plan, replies: [], end: '' });
  }
  return S.duels.get(e.n);
}
function vgWho(S, name) {
  if (!S.who.has(name)) S.who.set(name, { name, mood: '', awake: false, brain: 0, thoughts: [], act: null, acts: [], notes: [], votes: [], turns: 0 });
  return S.who.get(name);
}
const vgPair = (a, b) => [a, b].sort().join('|');
function vgRel(S, a, b, good) {
  if (!a || !b || a === b) return;
  const k = vgPair(a, b), r = S.rel.get(k) || { plus: 0, minus: 0 };
  if (good) r.plus++; else r.minus++;
  S.rel.set(k, r);
}
const vgKnown = (name) => [...(vg.etat?.membres || []), ...(vg.etat?.anciens || [])].find((m) => m.nom.toLowerCase() === String(name || '').trim().toLowerCase())?.nom || '';
function vgApply(S, e) {
  S.t = e.t;
  const m = e.q ? vgWho(S, e.q) : null;
  const log = (icon, text, tone) => { S.log.push({ t: e.t, who: e.q, icon, text, tone }); };
  if (m) m.awake = true;
  switch (e.k) {
    case 'reveil': m.turns++; m.act = null; break;
    case 'reflechit': m.brain = e.t; if (e.x) { m.thoughts.push({ t: e.t, text: e.x, deep: true }); log('🧠', e.x); } break;
    case 'embauche': S.hired.add(e.q); m.awake = false; S.log.push({ t: e.t, who: e.q, icon: '👋', text: 'is hired' }); break;
    case 'vire': S.fired.set(e.q, e.o ? e.t : 0); m.awake = false; m.act = null;
      if (e.bureau) { S.desk.add(e.q); S.log.push({ t: e.t, who: e.q, icon: '🪑', text: 'goes back to its desk, and forgets nothing' }); break; }
      S.log.push({ t: e.t, who: e.q, icon: '📦', text: 'is fired, and goes home in tears', tone: 'objection' }); break;
    case 'pense': m.thoughts.push({ t: e.t, text: e.x, mood: e.ton }); if (e.ton) m.mood = e.ton; if (e.ton === 'agace' || e.ton === 'furieux') vgDent(S, e.q); log('💭', e.x); break;
    case 'note': m.notes.push({ t: e.t, text: e.x }); log('📝', e.x); m.act = null; m.awake = false; break;
    case 'outil': m.act = { kind: e.ton, text: e.x, t: e.t }; m.acts.push(m.act); break;
    case 'dit': {
      const to = vgKnown(e.a || e.envers);
      if (m) { m.act = null; if (e.ton === 'objection') { vgRel(S, e.q, to, false); vgDent(S, e.q); } if (e.ton === 'accord') vgRel(S, e.q, to, true); }
      log(e.ton === 'objection' ? '⚡' : m ? '💬' : '📣', (to ? '→ ' + to + ' : ' : '') + e.x, e.ton); break;
    }
    case 'cadre': S.frame = { by: e.q, text: e.x, criteria: e.criteres || [] }; S.log.push({ t: e.t, who: e.q || '', icon: '🎯', text: 'frames the goal: ' + e.x }); break;
    case 'piste':
      if (e.scelle) { if (!S.tracks.has(e.n)) S.tracks.set(e.n, { n: e.n, by: e.q, sealed: true }); log('✉️', 'seals a track'); break; }
      S.tracks.set(e.n, { n: e.n, by: e.q, title: e.titre, text: e.x }); if (!S.backs.has(e.q)) S.backs.set(e.q, e.n); log('🧭', `track ${e.n}: ${e.titre}`); break;
    case 'ouvre': S.opened = true; S.log.push({ t: e.t, who: '', icon: '🔓', text: `The ${e.n} tracks are opened` }); break;
    case 'objecte': m.act = null; vgDent(S, e.q); vgDuelOf(S, e).text = e.x; vgRel(S, e.q, e.a, false); S.log.push({ t: e.t, who: e.q, icon: '⚡', text: `objects to ${e.a} (duel ${e.n}): ${e.x}`, tone: 'objection', duel: true }); break;
    case 'replique': {
      const d = vgDuelOf(S, e), mv = MOVES[e.position] || MOVES.refute; d.end = ''; d.replies.push(e); m.act = null;
      if (vgFair(e)) { vgRel(S, e.q, e.a, true); S.minds.push({ who: e.q, to: e.a, n: e.n, change: e.change }); }
      S.log.push({ t: e.t, who: e.q, icon: mv[0], text: `${mv[1]} (duel ${e.n}): ${e.x}${e.change ? ' What changes: ' + e.change : ''}`, tone: vgFair(e) ? 'accord' : '', duel: true }); break;
    }
    case 'clos': vgDuelOf(S, e).end = e.x; S.log.push({ t: e.t, who: '', icon: '🔔', text: `Duel ${e.n}, ${e.q} against ${e.a}: ${ENDS[e.x] || e.x}` }); break;
    case 'propose': m.act = null; if (e.piste) S.backs.set(e.q, e.piste); S.props.set(e.n, { n: e.n, by: e.q, text: e.x, end: e.fin, track: e.piste, against: new Map(), tasks: e.taches || [], votes: new Map([[e.q, { yes: true }]]), status: '' }); log('📜', (e.fin ? 'proposes to finish: ' : 'proposes a plan: ') + e.x); break;
    case 'vote': {
      const p = S.props.get(e.n); m.act = null; if (!p) break;
      S.flip = e.o && p.votes.get(e.q)?.yes === false ? e.q : ''; // against, then for
      if (!e.o) p.against.set(e.q, e.x || ''); else if (p.track) S.backs.set(e.q, p.track);
      p.votes.set(e.q, { yes: !!e.o, why: e.x, proxy: e.procuration }); if (!e.o && e.x) vgDent(S, e.q); vgRel(S, e.q, p.by, !!e.o);
      m.votes.push({ n: e.n, yes: !!e.o, why: e.x, proxy: e.procuration }); log(e.o ? '✅' : '❌', `${e.procuration ? `cannot vote (${PROXY[e.procuration] || e.procuration}); the clerk votes` : 'votes'} ${e.o ? 'for' : 'against'} proposal ${e.n}${e.x ? ': ' + e.x : ''}`, e.o ? '' : 'objection'); break;
    }
    case 'issue': { const p = S.props.get(e.n); if (!p) break; p.status = e.x; if (e.o && !p.end) S.count += p.tasks.length; S.log.push({ t: e.t, who: '', icon: '⚖️', text: `Proposal ${e.n} ${STATUS[e.x] || e.x}` }); break; }
    case 'prend': m.act = null; S.tasks.set(e.n, { by: e.q, text: e.x }); log('🔨', 'takes task ' + e.n + ': ' + e.x); break;
    case 'finit': m.act = null; S.tasks.set(e.n, { ...S.tasks.get(e.n), by: e.q, done: true, result: e.x }); log('🎉', 'finishes task ' + e.n + (e.x ? ': ' + e.x : '')); break;
    case 'panne': S.log.push({ t: e.t, who: e.q, icon: '🔧', text: 'reports a harness problem: ' + e.x, tone: 'objection' }); break;
    case 'juge': S.points = e.notes || []; S.judged = e.x; S.log.push({ t: e.t, who: '', icon: '👨‍⚖️', text: 'The judge gives the points. ' + (e.x || '') }); break;
    case 'ferme': S.closed = { ok: !!e.o }; S.log.push({ t: e.t, who: '', icon: '🏁', text: e.o ? 'Finished: the end is adopted' : 'Stopped by you' }); break;
  }
}
const vgOpen = (S) => [...S.props.values()].find((p) => !p.status);
const vgLoop = (S) => 1 + [...S.props.values()].filter((p) => p.status === 'rejetée' || p.status === 'adoptée' && !p.end).length; // each vote settled ends a loop
const vgDone = (S) => [...S.tasks.values()].filter((t) => t.done).length;
function vgPhase(S) {
  if (S.closed) return 'done';
  const p = vgOpen(S);
  if (p) return p.end ? 'review' : 'vote';
  if (vg.etat?.debat && !S.count) { if (!S.frame) return 'goal'; if (!S.opened) return 'seal'; }
  return !S.count ? 'debate' : vgDone(S) < S.count ? 'work' : 'review';
}
const vgCrit = (S, n) => (n ? `criterion ${n}${S.frame?.criteria[n - 1] ? ': ' + S.frame.criteria[n - 1] : ''}` : '');
const vgAim = (S, d) => (d.piste ? `track ${d.piste}${S.tracks.get(d.piste)?.title ? ' “' + S.tracks.get(d.piste).title + '”' : ''}` : d.tache ? 'task ' + d.tache : d.plan ? 'proposal ' + d.plan : 'what ' + d.to + ' says');
const vgBackers = (S, n) => [...S.backs].filter(([, k]) => k === n).map(([who]) => who);
// What is being argued about, and the two camps.
function vgCamps(S) {
  const d = [...S.duels.values()].reverse().find((x) => !x.end);
  if (d) return { title: `⚔️ Duel n° ${d.n}`, on: [vgAim(S, d), vgCrit(S, d.critere)].filter(Boolean).join(' · '), q: d.text, sides: [[d.by, 'attacks', [d.by]], [d.to, 'defends', [d.to]]] };
  const l = [...S.tracks.values()].filter((k) => !k.sealed).map((k) => ({ ...k, who: vgBackers(S, k.n), hits: [...S.duels.values()].filter((x) => x.piste === k.n).length })).sort((a, b) => b.who.length - a.who.length || b.hits - a.hits || a.n - b.n);
  if (l.length > 1) return { title: '🧭 Two leading tracks', on: '', q: 'Which way reaches the goal best?', sides: l.slice(0, 2).map((k) => [k.title, `track ${k.n}, by ${k.by}`, k.who]) };
  return null;
}

// ─── opening, the stream, the time ──────────────────────────────────────
function showCouncil(name) {
  if (!vg.office) $('village').hidden = !name;
  if (name === vg.name) return;
  document.querySelector('.vg-main').classList.remove('picked');
  vg.stream?.close(); cancelAnimationFrame(vg.raf); clearTimeout(vg.wait);
  Object.assign(vg, { name, stream: null, etat: null, events: [], ids: new Set(), at: 0, S: vgFresh(), bots: new Map(), bits: [], leavers: [], chairs: null, hues: new Map(), gone: new Set(), play: true, live: true, until: 0, pick: '', dirty: true, votes: 0, unfold: new Set(), speaker: '', duel: null, first: true, started: false, stamp: null });
  if (vg.office) document.querySelector('.council .vg-time').hidden = true;
  $('vg-staff').hidden = $('vg-vote').hidden = $('vg-pause').hidden = $('vg-stop').hidden = true;
  vgWipe(); vgClear(); vgCalmDown(); $('vg-side').innerHTML = ''; $('vg-side').dataset.html = ''; $('vg-again').hidden = true;
  if (!name) return;
  $('vg-name').textContent = name; $('vg-state').textContent = 'Connecting…'; if ($('vg-text')) $('vg-text').value = '';
  vg.stream = new Stream(`${vg.office ? '' : '../'}office/essaims/${encodeURIComponent(name)}/direct`, vgHear, (ok) => {
    vg.down = !ok; vg.dirty = true;
    if (!ok && !vg.etat) $('vg-state').textContent = 'No answer: ' + (vg.stream?.err?.message || 'the server is unreachable');
  });
  vg.last = 0; vg.raf = requestAnimationFrame(vgFrame);
}
function vgHear(ev, d) {
  vg.dirty = true;
  if (ev === 'etat') {
    vg.etat = d; vg.gone = new Set((d.anciens || []).filter((m) => m.vire && !m.bureau).map((m) => (m.machine || d.machine) + '/' + m.sid));
    if (vg.first) vgPeople();
    else {
      // The hiring event can arrive between two roster snapshots.
      const late = d.membres.filter(m => m.embauche && vg.S.hired.has(m.nom) && !vg.bots.has(m.nom) && !vg.S.fired.has(m.nom));
      if (late.length) {
        vgPeople();
        for (const m of late) vgWelcome(m.nom);
      }
    }
    return;
  }
  if (ev !== 'suite') return;
  const more = d.filter((e) => !vg.ids.has(e.id)); // all comes again after a cut
  for (const e of more) vg.ids.add(e.id);
  vg.events = [...vg.events.slice(0, vg.at), ...[...vg.events.slice(vg.at), ...more].sort((a, b) => a.t - b.t)];
  if (vg.first) { vg.first = false; vgSeek(vg.events.length); vg.play = !vg.etat?.fini; }
  else if (vg.live && more.some((e) => e.k === 'juge')) vg.play = true; // the story had ended: the points, then those who leave
  else if (vg.live && more.some(vgStaffed)) { // the user has just decided it: before the speeches in wait
    const next = vg.events.slice(vg.at);
    vg.events = [...vg.events.slice(0, vg.at), ...next.filter(vgStaffed), ...next.filter((e) => !vgStaffed(e))]; vg.until = 0;
  }
}
function vgSeek(i) {
  vg.at = Math.max(0, Math.min(vg.events.length, i)); vg.S = vgFresh();
  for (const e of vg.events.slice(0, vg.at)) vgApply(vg.S, e);
  vg.live = vg.at === vg.events.length; vg.until = 0; vg.speaker = ''; vg.duel = null; vg.stamp = null; vg.bits = []; vg.dirty = true;
  vgClear(); vgWipe(); vgCalmDown(); vg.leavers = []; vg.quake = 0; if ($('vg-homecut')) $('vg-homecut').hidden = true;
  if (vg.etat) { const had = new Set(vg.bots.values()); vgPeople(); for (const b of vg.bots.values()) if (!had.has(b)) b.arrival = null; }
  for (const b of vg.bots.values()) {
    vgWho(vg.S, b.name);
    b.joining = false; b.welcome = 0;
    b.sign = b.feel = b.slam = b.trip = null; b.scroll = b.mad = b.joy = b.bye = b.hurt = 0; b.seat = b.goal;
    if (b.arrival != null) continue;
    [b.x, b.y] = b.seat;
  }
}
function vgClear() { for (const b of vg.bubbles.values()) b.el.remove(); vg.bubbles.clear(); $('vg-cut').hidden = true; $('vg-cut').innerHTML = ''; $('vg-duel').hidden = true; }
function vgStep(now) {
  if (!vg.play) return;
  // During an entrance the actor is drawn by the office as a walker.
  // Wait for the participants before playing their speeches and votes.
  if (vg.office && vg.at < vg.events.length && !vgStaffed(vg.events[vg.at])) {
    for (const b of vg.bots.values()) if (b.arrival !== null) return;
  }
  while (vg.at < vg.events.length && now >= vg.until) {
    const e = vg.events[vg.at++]; vgApply(vg.S, e); vg.dirty = true;
    const late = vg.live ? Math.max(1, (vg.events.length - vg.at) / 6) : 1; // live: never far behind
    vg.pace = vg.speed * late;
    vg.until = now + vgAct(e) / vg.pace;
  }
  if (vg.at === vg.events.length) {
    vg.live = true;
    if (vgOver() && now >= vg.until) vgGoHome(); // closed without a last event
    if (vg.S.closed && now >= vg.until) {
      vg.play = false; vg.dirty = true;
      vg.speaker = ''; vg.duel = null; vgClear();
    }
  }
}

// ─── the actors ─────────────────────────────────────────────────────────
const vgHue = (i) => { // far apart, so that neighbours differ
  const h = ((i * 7) % 20) * 18 + 8 + Math.floor(i / 20) * 6, light = [0.56, 0.42, 0.68][Math.floor(i / 20) % 3], f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (light - 0.3 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
};
// The room, as wide as its host wants: a table that seats everybody.
function vgRoom(w, h) {
  if (vg.set?.w === w && vg.set.h === h) return;
  // Reserve space for the freestanding boards without enlarging the table.
  const inset = vg.office ? 16 : 0, floor = h - inset;
  vg.set = { w, h, x: w / 2, y: inset + floor * (vg.office ? 0.61 : 0.6), rx: Math.min(w / 2 - 38, floor * 1.15), ry: floor * (vg.office ? 0.185 : 0.2) }; vg.bg = null;
  if (vg.office) vg.set.emptySeats = Array.from({ length: 8 }, (_, i) => vgSeat(i, 8));
  vg.chairs = null;
  for (const b of vg.bots.values()) { b.seat = b.goal = vgSeat(b.i, vg.bots.size); b.arrival = b.trip = null; b.x = b.seat[0]; b.y = b.seat[1]; }
}
// A big team sits closer: chairs, people and laptops shrink together.
function vgCrowd() {
  if (!vg.set || vg.bots.size < 22) return 1;
  const X = vg.set.rx + 13, Y = vg.set.ry + 13; // Ramanujan, near enough
  const round = Math.PI * (3 * (X + Y) - Math.sqrt((3 * X + Y) * (X + 3 * Y)));
  return Math.max(0.5, Math.min(1, round / vg.bots.size / 23));
}
function vgShrink(g, x, y, k = vgCrowd()) { g.save(); g.translate(Math.round(x), Math.round(y)); g.scale(k, k); g.translate(-Math.round(x), -Math.round(y)); }
function vgSeat(i, n) { // evenly along the edge, not by angle: an oval would crowd its ends
  const { x, y, rx, ry } = vg.set, X = rx + 13, Y = ry + 13, at = (a) => [Math.cos(a) * X, Math.sin(a) * Y], len = [0];
  for (let k = 1; k <= 360; k++) { const p = at((k - 1) * Math.PI / 180), q = at(k * Math.PI / 180); len.push(len[k - 1] + Math.hypot(p[0] - q[0], p[1] - q[1])); }
  const goal = len[360] * ((i / n + 0.75 + (n % 2 ? 0 : 0.5 / n)) % 1); let k = 0; while (len[k + 1] < goal) k++;
  const p = at(k * Math.PI / 180); return [x + p[0], y + p[1] + 5];
}
// The council room is only for a swarm at work: once it is over, nobody stays.
const vgOver = () => vg.office && !!(vg.S.closed || vg.etat?.fini && (vg.first || vg.at === vg.events.length));
// The model of a member, as short as its tag needs.
const vgSeatModel = (m) => (ROBOTS[m.look]?.deco && ROBOTS[m.look].name) || String(m.modele || '').split(/ · |\//).pop().replace(/[-:]free$/, '');
function vgPeople() {
  // Who sits there at this moment of the story: a member fired later is
  // still here, one hired later is not yet.
  const S = vg.S, here = vgOver() ? [] : vg.first ? vg.etat.membres : [...vg.etat.membres, ...(vg.etat.anciens || []).filter((m) => m.vire && !S.fired.has(m.nom))].filter((m) => (!m.embauche || S.hired.has(m.nom)) && !S.fired.has(m.nom)); // the judge fires members still on the list
  if (here.length === vg.bots.size && here.every((m) => vg.bots.has(m.nom))) return;
  const l = [...[...vg.bots.keys()].map((k) => here.find((m) => m.nom === k)).filter(Boolean), ...here.filter((m) => !vg.bots.has(m.nom))]; // nobody changes place
  vgWipe();
  for (const name of vg.bots.keys()) if (!l.some(m => m.nom === name)) {
    vg.bots.delete(name);
    if (vg.pick === name) vgChoose('');
    for (const [id, bubble] of vg.bubbles) if (bubble.bot?.name === name) {
      bubble.el.remove(); vg.bubbles.delete(id);
    }
  }
  l.forEach((m, i) => {
    const seat = vgSeat(i, l.length), b = vg.bots.get(m.nom);
    if (b) {
      b.i = i; b.goal = seat; // the chair slides there (vgFeelTick)
      if (b.route?.length) { b.route[b.route.length - 1] = seat; b.seat = seat; }
      return;
    }
    vgWho(vg.S, m.nom);
    if (!vg.hues.has(m.nom)) vg.hues.set(m.nom, vgHue(vg.hues.size));
    vg.bots.set(m.nom, { name: m.nom, key: (m.machine || vg.etat.machine) + '/' + m.sid, i, color: vg.hues.get(m.nom), look: m.look || '', model: vgSeatModel(m), seat, goal: seat, x: seat[0], y: seat[1], mad: 0, joy: 0, sign: null });
  });
}
// At the end of the story the server knows better who is in a turn.
const vgAwake = (m) => (vg.live && vg.at === vg.events.length ? !!vg.etat?.membres.find((x) => x.nom === m.name)?.eveille : m.awake);

// ─── one event on stage; returns how long it holds the others (ms) ──────
const vgRead = (s, min = 1500) => Math.max(min, Math.min(7000, 900 + String(s || '').length * 26));
function vgWelcome(name) {
  const b = vg.bots.get(name);
  if (!b) return;
  b.wait = 0;
  b.joining = true;
  vgBubble(b, 'small', '👋 Hired!', 4000);
}
function vgAct(e) {
  const b = vg.bots.get(e.q), quick = 1 / vg.pace;
  if (e.q && !b && e.k !== 'embauche') return 0; // Former members remain in the history.
  if (['vote', 'issue', 'prend', 'finit', 'ferme'].includes(e.k)) { vg.speaker = ''; vg.duel = null; }
  switch (e.k) {
    case 'reflechit': if (!e.x) return 120; vgBubble(b, 'think', '🧠 ' + e.x, vgRead(e.x, 2600) * quick * 1.3); return 900;
    case 'outil': return e.ton === 'ecoute' ? 60 : 350;
    case 'pense': vgFeel(b, e.ton); vgBubble(b, 'think', (MOODS[e.ton] || '💭') + ' ' + e.x, vgRead(e.x, 2600) * quick * 1.3); return e.ton === 'furieux' ? 4200 : e.ton === 'agace' ? 2200 : 1300;
    case 'vire': { vgPeople(); if (e.bureau) { vgBubble(vgToDesk(b), 'say', '🪑 Back to my desk. I remember everything!', 2900, 'info', 450); return 2000; } const L = vgFire(b); vgBubble(L, 'say', pick(['😭 Fired?! But I have a family…', '😭 I gave everything for this team…', '😭 What will I tell the children?']), 2900, 'info', 450); return 2600; }
    case 'embauche': vgPeople(); vgWelcome(e.q); return 900;
    case 'dit': {
      const ms = vgRead(e.x);
      if (!b) { vgBubble(null, 'you', 'You: ' + e.x, ms * quick); return ms * 0.8; }
      const to = vg.bots.get(vgKnown(e.a || e.envers));
      if (e.ton === 'objection') { vgClash(b, to, e.x, ms + 2100, 'OBJECTION!'); return ms + 2100; }
      vgSpeak(b, e.x, e.ton, ms); if (to && e.ton === 'accord') { to.joy = 1.5; vgHearts(to); } if (e.ton === 'question') vgFeel(b, 'curieux');
      return ms;
    }
    case 'cadre': { if (!b) return 300; const ms = vgRead(e.x, 2600); vgSpeak(b, '🎯 The goal, as I understand it: ' + e.x, 'info', ms); return ms; }
    case 'piste':
      if (e.scelle) { vg.bits.push({ kind: 'ballot', x: b.x, y: b.y - 10, x1: vg.set.x, y1: vg.set.y - 4, t: 0, d: 0.7, c: '#c9a227' }); vgBubble(b, 'small', '✉️ My track is sealed', 1800 * quick); return 700; }
      vgBubble(b, 'small', `🧭 ${e.n}. ${e.titre}`, 3200 * quick); return 650;
    case 'ouvre': vgConfetti(vg.set.x, vg.set.y - 20, 40); return 900;
    case 'objecte': { const ms = vgRead(e.x) + 2100; vgClash(b, vg.bots.get(e.a), e.x, ms, 'OBJECTION!'); return ms; }
    case 'replique': {
      const o = vg.bots.get(e.a), ms = vgRead(e.x + (e.change || ''));
      if (vgFair(e)) { if (e.plan && e.position === 'accepte') return 60; vgTurn(b, o, `${e.x} What changes: ${e.change}`, ms + 1500, e.position); return ms + 1500; } // the vote just showed it
      vgSpeak(b, e.x, e.position, ms); if (o) vg.duel = { a: b.name, b: o.name };
      if (['maintient', 'replique', 'esquive'].includes(e.position)) vgFeel(b, 'furieux', o); // it comes to blows
      return ms;
    }
    case 'clos': return vgReplay(vg.S.duels.get(e.n));
    case 'propose': { const ms = vgRead(e.x, 2600); vgSpeak(b, (e.fin ? '🏁 I propose we finish. ' : '📜 I propose a plan. ') + e.x, 'idee', ms); b.scroll = performance.now() + ms * quick; return ms; }
    case 'vote': {
      b.sign = { yes: !!e.o, until: performance.now() + 3800 * quick };
      vg.bits.push({ kind: 'ballot', x: b.x, y: b.y - 10, x1: vg.set.x, y1: vg.set.y - 4, t: 0, d: 0.7, c: e.o ? '#a3be8c' : '#e06c75' });
      if (vg.S.flip === e.q) { const ms = vgRead(e.x) + 1500; vgTurn(b, vg.bots.get(vg.S.props.get(e.n)?.by), e.x || 'I vote for it after all.', ms, 'accepte'); return ms; }
      if (e.o || !e.x) return 650;
      const by = vg.S.props.get(e.n)?.by, ms = vgRead(e.x); vgClash(b, vg.bots.get(by), e.x, ms + 2100, 'I VOTE AGAINST!'); return ms + 2100;
    }
    case 'issue': {
      const p = vg.S.props.get(e.n); vg.stamp = { n: e.n, until: performance.now() + 3400 * quick };
      if (e.o) { for (const x of vg.bots.values()) if (p?.votes.get(x.name)?.yes) x.joy = 2.2; vgConfetti(vg.set.x, vg.set.y - 30, 70); }
      if (e.x !== 'remplacée') vgFeel(vg.bots.get(p?.by), e.o ? 'fier' : 'triste');
      return e.x === 'remplacée' ? 1200 : 3000;
    }
    case 'prend': vgBubble(b, 'small', '🔨 I\'m taking task ' + e.n, 2200 * quick); return 700;
    case 'finit': b.joy = 2; vgConfetti(vg.set.x, vg.set.y - 25, 40); vgBubble(b, 'small', '✅ Task ' + e.n + ' done!', 2600 * quick); return 1500;
    case 'panne': vgFeel(b, 'agace'); vgBubble(b, 'say', '🔧 ' + e.x, vgRead(e.x) * quick, 'objection'); return 1500;
    case 'juge': {
      for (const n of e.notes || []) { const x = vg.bots.get(n.name); if (!x) continue; vgBubble(x, 'small', `${n.fate === 'promoted' ? '⭐ ' : ''}${n.points} pts`, 6000 * quick); if (n.fate === 'promoted') x.joy = 6; }
      vgConfetti(vg.set.x, vg.set.y - 30, 70); return 5000;
    }
    case 'ferme': if (vg.office) vgGoHome(); if (e.o) { for (const x of vg.bots.values()) x.joy = 9; for (let i = 0; i < 7; i++) vg.bits.push({ kind: 'rocket', x: rnd(vg.set.w * 0.2, vg.set.w * 0.8), y: vg.set.y, y1: rnd(8, 40), t: -i * 0.55, d: 0.8, c: vgHue(i * 3) }); } return 6000;
  }
  return 0;
}
function vgSpeak(b, text, tone, ms) {
  vg.speaker = b.name; vg.duel = null;
  vgBubble(b, 'say', text, ms / vg.pace, tone);
}
// Somebody changes their mind: a fine move, shown as such.
function vgTurn(a, b, text, ms, tone) {
  vgCut(a, b, 'FAIR POINT!', true); a.joy = 3; if (b) { b.joy = 2; vgHearts(b); }
  vg.speaker = a.name; vg.duel = null;
  vgBubble(a, 'say', text, ms / vg.pace, tone, 1500 / vg.pace > 500 ? 1500 / vg.pace : 0);
}
// A duel that ends is played again at once, attack to outcome.
function vgReplay(d) {
  const box = $('vg-duel'), stage = $('vg-stage'), small = stage.clientWidth < 560 || stage.clientHeight < 460, all = d.replies.length, said = d.replies.slice(small ? -2 : -6).map((x) => [x.q, x.position, x.x, x.change]), ms = 1600 + (said.length + 1) * 1100, hold = ms / vg.pace;
  if (!said.length || hold < 1800) return 150; // too fast to be read
  const line = (who, icon, label, text, i, cls = '') => `<li class="${cls}" style="--i:${i}">${vgDot(who)}<b>${esc(who)}</b> <em>${icon} ${label}</em> ${esc(vgShort(text, small ? 80 : 160))}</li>`;
  box.innerHTML = `<b>↻ Replay of duel n° ${d.n}</b><small>${esc([vgAim(vg.S, d), vgCrit(vg.S, d.critere)].filter(Boolean).join(' · '))}</small><ol>${line(d.by, '⚡', 'Attacks', d.text, 0)}${all > said.length ? `<li class="t-dim" style="--i:0">… ${all - said.length} more</li>` : ''}${said.map(([who, k, x, c], i) => line(who, MOVES[k]?.[0] || '', MOVES[k]?.[1] || k, x + (c ? ' → ' + c : ''), i + 1, k === 'concede' || k === 'accepte' ? 'fair' : '')).join('')}</ol><p style="--i:${said.length + 1}">Outcome: ${ENDS[d.end] || esc(d.end)}</p>`;
  box.style.setProperty('--step', 900 / vg.pace + 'ms'); box.hidden = false; vg.speaker = ''; vg.duel = null;
  vg.bubbles.get('say')?.el.remove(); vg.bubbles.delete('say');
  clearTimeout(vg.replay); vg.replay = setTimeout(() => { box.hidden = true; }, hold);
  return ms;
}
const vgShort = (t, n = 160) => (String(t || '').length > n ? String(t).slice(0, n).replace(/\s+\S*$/, '') + '…' : String(t || ''));
function vgClash(a, b, text, ms, word) {
  vg.speaker = ''; vg.duel = { a: a.name, b: b?.name || '' }; a.mad = 4; vgSlam(a, 3);
  const hold = vgCut(a, b, word, false);
  vgBubble(a, 'say', text, ms / vg.pace, 'objection', hold > 500 ? hold : 0);
}
function vgCut(a, b, word, fair) {
  const cut = $('vg-cut'), hold = (fair ? 1500 : 2000) / vg.pace;
  cut.classList.toggle('fair', fair);
  if (hold > 500) { // too fast to be seen otherwise
    cut.innerHTML = '<div class="vg-rays"></div><div class="vg-side-a"></div><div class="vg-side-b"></div><div class="vg-burst"><span></span></div><p></p>';
    cut.querySelector('.vg-burst span').textContent = word;
    cut.querySelector('.vg-side-a').append(vgFace(a, fair ? { pose: 'hop', face: 1 } : { panic: true, face: 1, tint: '#d9583f', t: 0.1 }));
    if (b) cut.querySelector('.vg-side-b').append(vgFace(b, fair ? { pose: 'hop', face: -1 } : { face: -1, eyes: 'x' }));
    cut.querySelector('p').textContent = b ? (fair ? `${a.name} changes their mind, thanks to ${b.name}` : `${a.name} against ${b.name}`) : a.name;
    cut.style.setProperty('--ms', hold + 'ms'); cut.hidden = false;
    clearTimeout(vg.wait); vg.wait = setTimeout(() => { cut.hidden = true; }, hold);
    $('vg-stage').animate?.(fair || vgCalm.matches ? [] : [{ transform: 'none' }, { transform: 'translate(-6px,4px)' }, { transform: 'translate(6px,-4px)' }, { transform: 'translate(-3px,-3px)' }, { transform: 'none' }], { duration: 320 });
  }
  return hold;
}
function vgFace(b, o) {
  const tall = b.look === 'codex' || isChibi(b.look) || Qwen.is(b.look); // twice as high as a Clawd
  const c = document.createElement('canvas'); c.width = tall ? 50 : 40; c.height = tall ? 48 : 30;
  const g = c.getContext('2d'); g.scale(2, 2); drawClawd(g, tall ? 12 : 10, tall ? 23 : 13, { look: b.look, noShadow: true, boss: false, tie: b.color, t: 1, ...o });
  return c;
}
function vgHearts(b) { for (let i = 0; i < 4; i++) vg.bits.push({ kind: 'heart', x: b.x + rnd(-6, 6), y: b.y - 12, t: -i * 0.15, d: 1.2 }); }
function vgConfetti(x, y, n) { if (!vgCalm.matches) for (let i = 0; i < n; i++) vg.bits.push({ kind: 'conf', x, y, vx: rnd(-55, 55), vy: rnd(-75, -20), t: 0, d: rnd(1.2, 2.4), c: vgHue(i) }); }

// ─── bubbles: real text over the drawing ────────────────────────────────
function vgBubble(b, kind, text, ms, tone, wait = 0) {
  const key = kind === 'say' || kind === 'you' ? 'say' : b.name; vg.bubbles.get(key)?.el.remove();
  const el = document.createElement('div'), now = performance.now(); el.className = 'vg-b ' + kind;
  if (tone) el.style.setProperty('--tone', TONES[tone]?.[1] || TONES.info[1]);
  if (kind === 'say') { const h = document.createElement('b'); h.textContent = b.name + (TONES[tone]?.[0] ? ' · ' + TONES[tone][0] : ''); h.style.color = 'var(--tone, #26283a)'; el.append(h); }
  const p = document.createElement('span'), cut = kind === 'think' ? 150 : 260, full = text.length > cut ? text.slice(0, cut).replace(/\s+\S*$/, '') + '…' : text;
  p.textContent = full; el.append(p); $('vg-over').append(el);
  vg.bubbles.set(key, { el, p, full, bot: b, from: now + wait, until: now + ms, typed: kind === 'say' && !vgCalm.matches, say: kind === 'say' });
  el.style.visibility = 'hidden';
}
function vgBubbles(now, W, H, at) {
  for (const [k, b] of vg.bubbles) {
    if (now > b.until && vg.play) { b.el.remove(); vg.bubbles.delete(k); if (b.say) { vg.speaker = ''; vg.duel = null; } continue; }
    if (now < b.from || !W || !H) continue;
    if (b.width !== W) {
      // Resize using the full message, even halfway through typing.
      const current = b.p.textContent;
      b.p.textContent = b.full;
      b.w = b.el.offsetWidth; b.h = b.el.offsetHeight; b.width = W;
      b.p.textContent = current;
    }
    b.el.style.visibility = '';
    if (b.typed) { const n = Math.floor((now - b.from) / 1000 * 95 * vg.pace); if (n < b.full.length) b.p.textContent = b.full.slice(0, n) + '\u00a0'; else { b.p.textContent = b.full; b.typed = false; } }
    // Keep the rear row's names and the freestanding boards visible.
    const below = vg.office && b.bot && b.bot.y <= vg.set.y;
    b.el.classList.toggle('below', !!below);
    const [x, y] = b.bot ? at(b.bot.x, b.bot.y + (below ? 5 : -23)) : [W / 2, b.h + 18 + (vg.office || $('vg-vote').hidden ? 0 : $('vg-vote').offsetHeight + 8)];
    const left = Math.max(6, Math.min(W - b.w - 6, x - b.w / 2)), top = Math.max(6, Math.min(H - b.h - 6, below ? y + 10 : y - b.h - 8));
    b.el.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`; b.el.style.setProperty('--tip', Math.max(12, Math.min(b.w - 12, x - left)) + 'px');
  }
}

// ─── the back room ──────────────────────────────────────────────────────
function vgOval(g, x, y, rx, ry, c) { g.fillStyle = c; for (let j = -Math.ceil(ry); j < ry; j++) { const w = rx * Math.sqrt(Math.max(0, 1 - ((j + 0.5) / ry) ** 2)); g.fillRect(Math.round(x - w), Math.round(y + j), Math.round(2 * w), 1); } }
function vgBackdrop() {
  const { w, h, x, y, rx, ry } = vg.set, c = document.createElement('canvas'), wall = vg.office ? 0 : Math.round(h * 0.3); c.width = w * RES; c.height = h * RES;
  const g = c.getContext('2d'); g.scale(RES, RES);
  if (!vg.office) {
  rect(g, 0, 0, w, wall, '#3a3552'); for (let i = 0; i < w; i += 16) rect(g, i, 0, 1, wall, '#332e49'); rect(g, 0, wall - 9, w, 9, '#6e4c33'); rect(g, 0, wall - 9, w, 1, '#8d6544'); rect(g, 0, wall - 1, w, 1, '#3c2919');
  }
  for (let j = wall, r = 0; j < h; j += 7, r++) { rect(g, 0, j, w, 7, r % 2 ? '#7a5a42' : '#80604a'); rect(g, 0, j, w, 1, '#684b36'); for (let i = (r * 37) % 60; i < w; i += 60) rect(g, i, j, 1, 7, '#684b36'); }
  vgOval(g, x, y + 5, rx + 30, ry + 25, '#4a2130'); vgOval(g, x, y + 4, rx + 28, ry + 23, '#c9a227'); vgOval(g, x, y + 4, rx + 26, ry + 21, '#7a2c3d'); vgOval(g, x, y + 4, rx + 20, ry + 16, '#8a3547');
  if (vg.office) {
    for (let i = 0; i < 64; i++) {
      const a = i * Math.PI / 32, dx = x + (rx + 23) * Math.cos(a), dy = y + 4 + (ry + 18) * Math.sin(a);
      rect(g, dx - 1, dy, 3, 1, '#d99454'); rect(g, dx, dy - 1, 1, 3, '#d99454');
    }
  }
  if (!vg.office) for (const px0 of [10, w - 24]) { rect(g, px0 + 2, wall - 2, 10, 10, '#c46f4a'); rect(g, px0 + 2, wall - 2, 10, 2, '#db8a62'); for (const [a, b] of [[0, -13], [5, -19], [10, -13], [2, -8], [8, -8], [5, -12]]) { rect(g, px0 + a, wall + b, 5, 6, '#3f8a4c'); rect(g, px0 + a + 1, wall + b, 2, 3, '#5fb06c'); } }
  return c;
}
function vgWindow(g, x, y, day, t) {
  rect(g, x - 1, y - 1, 32, 23, '#8d6544'); rect(g, x, y, 30, 21, day.sky[0]); rect(g, x, y + 11, 30, 10, day.sky[1]);
  if (day.phase === 'night') for (let i = 0; i < 7; i++) { const h = hash('v' + i); if ((Math.floor(t * 2) + i) % 7) rect(g, x + h % 29, y + (h >> 8) % 12, 1, 1, '#fff'); }
  rect(g, x + 14, y, 2, 21, '#8d6544'); rect(g, x, y + 10, 30, 1, '#8d6544');
}
// The big screen on the wall: where they are.
function vgScreen(g, t) {
  const S = vg.S, w = 118, x = Math.round(vg.set.x - w / 2), p = vgOpen(S), n = vg.bots.size; rect(g, x - 2, 2, w + 4, 30, '#1b1d29'); rect(g, x, 4, w, 26, '#10202b');
  const line = (s, y, c) => text(g, s, vg.set.x - textW(s) / 2, y, c);
  if (!vg.etat) { line(vg.name ? 'connecting' : 'council room', 9, '#59ffda'); if (!vg.name) line('launch a swarm', 19, '#7f9fb0'); return; }
  const ph = S.closed && !S.closed.ok ? 'stopped' : PHASES[vgPhase(S)][1];
  line(trunc(vg.etat.nom, 16) + ' - loop ' + vgLoop(S), 7, '#7f9fb0'); line(ph, 14, '#59ffda');
  const all = p ? [...vg.bots.keys()].map((k) => p.votes.get(k)) : Array.from({ length: S.count }, (_, i) => S.tasks.get(i + 1));
  const cw = Math.min(8, Math.floor((w - 8) / Math.max(1, all.length))); let cx = vg.set.x - all.length * cw / 2;
  for (const v of all) { rect(g, cx, 22, cw - 1, 5, !v ? '#2c4250' : p ? (v.yes ? '#7bc47f' : '#e0525c') : v.done ? '#7bc47f' : Math.floor(t * 2) % 2 ? '#ebcb8b' : '#a68a4d'); cx += cw; }
  if (!all.length && n) for (let i = 0; i < 3; i++) rect(g, vg.set.x - 7 + i * 6, 23 - (Math.floor(t * 3) % 3 === i ? 1 : 0), 2, 2, '#59ffda');
}
// A participant at work types between turns at the microphone. Keep the
// book, globe and listening poses for tools that don't use the keyboard.
function vgTyping(b, m, awake) {
  if (!awake || b.arrival != null || vg.S.closed || b.mad > 0 || b.joy > 0 || b.feel || b.slam || b.trip || b.rage || b.flung || b.chairless > 0 || vg.wreck) return false;
  if (vg.speaker === b.name || vg.duel?.a === b.name || vg.duel?.b === b.name) return false;
  if (vg.live && (vg.etat?.pause || vg.etat?.perdu || vg.etat?.fini)) return false;
  return !m.act || ['ecrit', 'commande', 'outil'].includes(m.act.kind);
}
// One clock for the arms, key presses and the little terminal on the table.
// Stagger the strokes so neighbours don't type in unison.
function vgStroke(b, t) {
  return Math.floor((vg.play && !vgCalm.matches ? t : 0) * 8 + b.i * 3.37);
}
function vgKeyboard(g, x, y, beat) {
  rect(g, x - 7, y - 1, 15, 4, '#242535');
  rect(g, x - 6, y - 1, 13, 3, '#c6cada');
  for (let k = -5; k <= 5; k += 2) fine(g, x + k, y - 0.5, 1, 1, '#666d85');
  fine(g, x - 2, y + 1, 5, 0.5, '#666d85');
  for (const side of [-1, 1]) {
    const down = beat % 2 === (side + 1) / 2;
    const u = x + side * (3 + 2 * (Math.floor(beat / 2) % 2));
    const v = y - (down ? 2 : 4);
    rect(g, x + (side < 0 ? -7 : 5), y - 5, 3, v - y + 6, BODY_LO);
    rect(g, Math.min(u, x + side * 6), v, Math.abs(u - x - side * 6) + 1, 2, BODY);
    rect(g, u - 1, v, 3, 1, BODY_HI);
    if (down) rect(g, u, y, 2, 1, '#59ffda');
  }
}
function vgTableTop(g) {
  const { x, y, rx, ry } = vg.set;
  vgOval(g, x, y + 6, rx, ry, '#4b2f1c'); vgOval(g, x, y + 3, rx, ry, '#6b4526'); vgOval(g, x, y, rx, ry, '#a8713f'); vgOval(g, x, y, rx - 2, ry - 1.5, '#bb8150'); vgOval(g, x, y, rx - 9, ry - 6, '#b0764a'); vgOval(g, x, y, rx - 10, ry - 7, '#c48c5a');
  g.globalAlpha = 0.16; for (let i = 0; i < 4; i++) rect(g, x - rx * 0.6 + i * 9, y - ry * 0.5 + i * 3, rx * 0.5, 1, '#fff'); g.globalAlpha = 1;
}
function vgTable(g, t) {
  if (vgWreck(g, t)) return;
  const { x, y, rx, ry } = vg.set; g.globalAlpha = 0.3; vgOval(g, x, y + 11, rx + 2, ry + 2, '#000'); g.globalAlpha = 1;
  vgTableTop(g);
  vgCraters(g); if (vg.taped) vgTape(g);
  for (const b of vg.bots.values()) { // at each place: what its owner is doing
    const m = vgWho(vg.S, b.name), px0 = x + (b.seat[0] - x) * 0.83, py = y + (b.seat[1] - 5 - y) * 0.66, awake = vgAwake(m), k = awake ? m.act?.kind : '';
    vgShrink(g, px0, py);
    if (vgTyping(b, m, awake)) {
      const beat = vgStroke(b, t);
      rect(g, px0 - 6, py - 7, 13, 8, '#252839');
      rect(g, px0 - 5, py - 6, 11, 6, '#142438');
      rect(g, px0 - 7, py + 1, 15, 1, '#c6cada');
      for (let i = 0; i < 3; i++) {
        const n = Math.floor(beat / 6) + i;
        rect(g, px0 - 4, py - 5 + i * 2, i === 2 ? 1 + beat % 6 : 4 + n % 5, 1, ['#93b7ff', '#dab0ee', '#59ffda'][n % 3]);
      }
    }
    else if (k === 'web') { vgOval(g, px0, py - 2, 4, 4, '#4f7bd9'); rect(g, px0 - 2 + Math.floor(t * 3) % 4, py - 4, 2, 3, '#5fb06c'); }
    else { rect(g, px0 - 3, py - 1, 6, 3, '#f7f2df'); rect(g, px0 - 2, py, 4, 0.5, '#9aa0b4'); if (k === 'lit' || k === 'cherche') { rect(g, px0 - 5, py - 2, 5, 4, '#fff'); rect(g, px0 + 1, py - 2, 5, 4, '#fff'); } }
    g.restore();
  }
  g.save(); g.translate(x, y + 7); g.scale(0.62, 0.62); vgModel(g, vg.S, t); g.restore(); // the model of what they make
}
// What they build together: it grows with the finished tasks.
function vgModel(g, S, t) {
  const x = 0, y = 0, p = S.count ? vgDone(S) / S.count : 0, lv = S.closed?.ok ? 6 : Math.floor(p * 5.99), busy = [...S.tasks.values()].some((k) => !k.done);
  g.globalAlpha = 0.18; vgOval(g, x, y + 1, 38, 6, '#000'); g.globalAlpha = 1;
  rect(g, x - 34, y - 3, 68, 5, S.count ? '#b9b2a6' : '#a98a5c'); rect(g, x - 34, y + 1, 68, 1, '#8b8478');
  if (!S.count) { for (const k of [-30, 28]) rect(g, x + k, y - 9, 2, 8, '#7d5433'); rect(g, x - 9, y - 15, 18, 9, '#f1e6cf'); rect(g, x - 1, y - 6, 2, 5, '#7d5433'); text(g, '?', x - 1, y - 13, '#7d5433'); return; }
  const glass = (X, Y, w, h) => { rect(g, X, Y, w, h, '#8fd3e8'); rect(g, X, Y, w, 1, '#d5f3fb'); for (let k = 0; k < w; k += 6) rect(g, X + k, Y, 1, h, '#f7f3ea'); };
  if (lv >= 1) { rect(g, x - 28, y - 17, 44, 14, '#f7f3ea'); rect(g, x - 28, y - 17, 6, 14, '#d9cfbb'); glass(x - 19, y - 14, 25, 10); rect(g, x + 9, y - 12, 5, 9, '#7d5433'); }
  if (lv >= 2) { rect(g, x - 31, y - 20, 50, 3, '#ffffff'); rect(g, x - 31, y - 18, 50, 1, '#c9bfab'); }
  if (lv >= 3) { rect(g, x - 16, y - 32, 32, 12, '#efe7d6'); glass(x - 12, y - 30, 22, 8); }
  if (lv >= 4) { rect(g, x - 20, y - 35, 40, 3, '#ffffff'); rect(g, x - 20, y - 33, 40, 1, '#c9bfab'); rect(g, x + 11, y - 40, 7, 5, '#dfe4ea'); const f = Math.floor(t * 8) % 2; rect(g, x + 13 + f, y - 38, 2, 2, '#7b8794'); }
  if (lv >= 5) { rect(g, x + 18, y - 3, 18, 5, '#4cc3dc'); rect(g, x + 20 + Math.floor(t * 3) % 10, y - 1, 5, 1, '#c5f4fb'); rect(g, x - 26, y - 23, 7, 3, '#57ad63'); rect(g, x - 20, y - 38, 8, 3, '#2a3f73'); }
  if (lv >= 6) { rect(g, x - 1, y - 50, 1, 15, '#8d6238'); const w = Math.floor(t * 4) % 2; rect(g, x, y - 50 + w, 9, 5, BODY); rect(g, x + 2, y - 49 + w, 1, 2, EYE); rect(g, x + 6, y - 49 + w, 1, 2, EYE); }
  if (busy && lv < 6) { const h = 14 + lv * 7; for (const k of [-33, -12, 10, 31]) rect(g, x + k, y - h, 1, h, '#c98f3d'); for (let k = 8; k <= h; k += 9) rect(g, x - 33, y - k, 65, 1, '#dba552'); }
}
// A high leather back, with walnut arms and brass trim.
function vgChair(g, seat) {
  for (const b of vg.bots.values()) if (b.seat === seat && b.chairless > 0) return; // thrown at somebody
  vgShrink(g, seat[0], seat[1]); vgArmchair(g, seat); g.restore();
}
function vgArmchair(g, seat) {
  const x = Math.round(seat[0]), y = Math.round(seat[1]);
  const ink = '#211923', wood = '#663825', brass = '#d59a47', light = '#ffe199';
  const panel = (dx, dy, w, h, c) => rect(g, x + dx, y + dy, w, h, c);
  vgOval(g, x, y + 3, 13, 3, '#4b232e');
  panel(-9, -19, 19, 21, ink);
  panel(-7, -21, 15, 2, ink);
  panel(-7, -20, 15, 2, brass);
  panel(-5, -20, 11, 1, light);
  panel(-8, -18, 17, 18, '#103339');
  panel(-7, -18, 15, 11, '#22605b');
  panel(-6, -18, 13, 1, '#569788');
  for (let i = -5; i <= 5; i += 5) {
    panel(i - 1, -16, 3, 2, '#174343');
    panel(i, -16, 1, 1, brass);
  }
  panel(-8, -4, 17, 4, '#32756b');
  panel(-8, 0, 17, 1, wood);
  for (const side of [-1, 1]) {
    const arm = side * 9;
    panel(arm - 1, -17, 3, 16, ink);
    panel(arm, -16, 1, 9, brass);
    panel(arm - 2, -8, 5, 9, ink);
    panel(arm - 1, -7, 3, 7, wood);
    panel(arm - 1, -7, 3, 2, brass);
    panel(arm - 1, -7, 2, 1, light);
    panel(arm - side - 1, 1, 3, 3, ink);
    panel(arm - side, 2, 1, 2, brass);
  }
}

function vgBot(g, b, t, now) {
  const S = vg.S, m = vgWho(S, b.name), awake = vgAwake(m), foe = vg.duel && (vg.duel.a === b.name || vg.duel.b === b.name), x = Math.round(b.x), says = [...vg.bubbles.values()];
  const talk = says.some((k) => k.typed && k.bot === b && now > k.from), won = S.closed?.ok && vg.play, mad = b.mad > 0;
  const star = vg.duel ? { x: vg.bots.get(vg.duel.a === b.name ? vg.duel.b : vg.duel.a)?.x } : vg.bots.get(vg.speaker), stand = vg.speaker === b.name || foe;
  const pose = b.joy > 0 || won ? 'hop' : foe && vg.duel.b === b.name ? 'shake' : talk ? 'wave' : vgTyping(b, m, awake) ? 'type' : stand || b.chairless > 0 || vgRages(b) && vg.wreck ? 'stand' : 'sit';
  const calm = vgCalm.matches, act = b.rage || b.flung ? vgRagePose(b) : b.trip ? vgTripPose(b, t) : calm ? null : vgFeelPose(b, t), hurt = now < b.hurt, bye = !act && now < b.bye;
  const up = act ? act.up || 0 : stand ? 4 : 0, front = b.seat[1] > vg.set.y;
  if (!vg.office) vgChair(g, b.seat);
  const crowd = vgCrowd(); vgShrink(g, b.x, b.y, crowd);
  if (stand) { g.globalAlpha = 0.25; vgOval(g, x, b.y, 14, 5, '#fff3c4'); g.globalAlpha = 1; }
  const beat = pose === 'type' ? vgStroke(b, t) : null;
  if (act && vgRages(b)) act.tint = undefined; // black, even in a rage
  const big = !act || calm ? 1 : b.trip || b.rage || b.flung ? 1.3 : 1.5; // strong feelings come forward, out of the armchair
  if (big > 1) { g.save(); g.translate(x, Math.round(b.y)); g.scale(big, big); g.translate(-x, -Math.round(b.y)); }
  const bb = act || hurt || bye ? drawClawd(g, b.x + (act?.dx || 0) + (hurt ? rnd(-2, 2) : 0), b.y - up, { look: b.look, boss: false, t: t + b.i, seed: b.i * 0.7, tie: b.color, pose: bye ? 'wave' : 'shake', ...act, ...(hurt ? { eyes: 'x' } : {}) }) : drawClawd(g, b.x, b.y - up, { look: b.look, pose, t: beat == null ? t + b.i : beat / 8, seed: b.i * 0.7, face: star?.x != null ? Math.sign(star.x - b.x) : Math.sign(Math.round((vg.set.x - b.x) / 40)), boss: false, tie: b.color, tint: b.sooty > 0 ? '#4a4550' : mad && !vgRages(b) ? '#cf4f38' : undefined, panic: mad, eyes: says.some((k) => !k.bot) ? 'up' : front && !stand && !awake ? 'closed' : undefined });
  if (beat != null) vgKeyboard(g, x, Math.round(b.y), beat);
  const mood = b.feel?.mood || (!S.closed && !stand && !b.trip && (t + b.i * 1.7) % 12 < 4 ? m.mood : ''); // it comes back now and then
  if (hurt) for (let i = 0; i < 3; i++) { const a = t * 9 + i * 2.1; rect(g, x + Math.cos(a) * 9, bb.y - 3 + Math.sin(a) * 3, 2, 2, '#ffd24a'); }
  if (mood && !(b.sign && now < b.sign.until) && now >= b.scroll) vgFeelSigns(g, b, mood, bb, t, !b.feel || calm);
  if (big > 1) g.restore();
  const top = big > 1 ? Math.round(b.y - (b.y - bb.y) * big) : bb.y;
  if (b.feel && !b.trip) vgBadge(g, x + 17, Math.round(b.y) - 31, b.feel.mood, t);
  if (now < b.scroll) {
    // The proposer holds up a rolled plan until the vote starts.
    const y = top - 4 + Math.round(Math.sin(t * 5));
    rect(g, x + 7, y, 8, 9, '#74462d');
    rect(g, x + 8, y, 6, 8, '#f3e4bc');
    for (const dy of [0, 7]) rect(g, x + 7, y + dy, 8, 1, '#d7a457');
    for (const dy of [2, 4]) rect(g, x + 9, y + dy, 4, 1, '#896747');
  } else if (b.sign && now < b.sign.until) { // a placard
    rect(g, x + 7, top - 3, 1, 7, '#8d6238'); rect(g, x + 1, top - 13, 13, 11, '#1b1d29'); rect(g, x + 2, top - 12, 11, 9, b.sign.yes ? '#4f9e5b' : '#cf4b52');
    for (const [i, j] of b.sign.yes ? [[2, 4], [3, 5], [4, 6], [5, 5], [6, 4], [7, 3], [8, 2]] : [[3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [7, 2], [6, 3], [4, 5], [3, 6]]) rect(g, x + 2 + i, top - 12 + j, 1, 1, '#fff');
  } else if (mad) for (let k = 0; k < 4; k++) { const s = (t * 14 + k * 3) % 11; g.globalAlpha = 1 - s / 11; rect(g, x + (k % 2 ? 6 + s * 0.4 : -7 - s * 0.4), top - s * 0.7, 2, 2, '#fff'); g.globalAlpha = 1; }
  else if (awake && !stand && !m.act && !S.closed && beat == null) for (let i = 0; i < 3; i++) rect(g, x - 5 + i * 4, top - 4 - (Math.floor(t * 3) % 3 === i ? 1 : 0), 2, 2, '#c79bd8');
  g.restore();
  if (b.rage?.up > 0 || b.trip && b.y > vg.set.h - 14) return; // no label in the air, nor under the room
  const l = vg.pick === b.name || vg.hover === b.name || stand; g.globalAlpha = l ? 1 : 0.85;
  if (crowd > 0.9 || l || b.trip) nameTag(g, b.x, Math.round(b.y) + (front ? 5 : (-29 - up) * crowd - (crowd < 1 ? 3 : 0)), b.name, b.color); // no room for sixty names
  if (b.model && (crowd > 0.9 || l || b.trip)) { const w = textW(b.model) + 4, y = Math.round(b.y) + (front ? 13 : Math.round((-29 - up) * crowd) - (crowd < 1 ? 11 : 8)), X = Math.round(b.x - w / 2); rect(g, X, y, w, 7, '#12131c'); text(g, b.model, X + 2, y + 1, '#8dfc9b'); }
  if (!S.closed && (crowd > 0.9 || l || b.trip) && vg.etat.membres.some((p) => p.nom === b.name && p.repos)) { // at its usage limit: above the model, or above the chair in the front row
    const w = textW(LIMITED.label) + 4, y = Math.round(b.y) + (front ? -36 : Math.round((-29 - up) * crowd) - (crowd < 1 ? 19 : 16)), X = Math.round(b.x - w / 2);
    rect(g, X, y, w, 7, '#12131c'); text(g, LIMITED.label, X + 2, y + 1, LIMITED.color);
  }
  g.globalAlpha = 1;
  if (vg.pick === b.name) { rect(g, x - 9, b.y - 14, 1, 15, '#fff'); rect(g, x + 9, b.y - 14, 1, 15, '#fff'); }
}
function vgBolt(g, t) { // between two who disagree
  const a = vg.bots.get(vg.duel?.a), b = vg.bots.get(vg.duel?.b); if (!a || !b || vgCalm.matches) return;
  let px0 = a.x, py = a.y - 9; for (let i = 1; i <= 12; i++) { const u = i / 12, j = i < 12 ? ((hash(Math.floor(t * 14) + 'z' + i) % 11) - 5) : 0, qx = a.x + (b.x - a.x) * u, qy = a.y - 9 + (b.y - a.y) * u + j, n = Math.ceil(Math.max(Math.abs(qx - px0), Math.abs(qy - py))); for (let k = 0; k < n; k++) rect(g, px0 + (qx - px0) * k / n, py + (qy - py) * k / n, 2, 1, k % 3 ? '#ffd24a' : '#fff'); px0 = qx; py = qy; }
}
function vgBits(g, dt) {
  const add = [];
  vg.bits = vg.bits.filter((p) => {
    p.t += dt * Math.min(3, vg.pace || 1); if (p.t < 0) return true; const u = p.t / p.d; if (u >= 1) { if (p.kind === 'rocket') for (let i = 0; i < 34; i++) { const a = i / 34 * 6.283, v = rnd(16, 34); add.push({ kind: 'conf', x: p.x, y: p.y1, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 12, t: 0, d: rnd(0.8, 1.5), c: p.c }); } return false; }
    g.globalAlpha = 1;
    if (p.kind === 'ballot') { const x = p.x + (p.x1 - p.x) * u, y = p.y + (p.y1 - p.y) * u - Math.sin(u * 3.14) * 26; rect(g, x - 2, y - 2, 5, 4, '#f4f1ea'); rect(g, x - 1, y - 1, 3, 2, p.c); }
    if (p.kind === 'heart') { g.globalAlpha = 1 - u; const x = p.x + Math.sin(u * 7) * 2, y = p.y - u * 14; for (const [i, j] of [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1], [1, 2]]) rect(g, x + i, y + j, 1, 1, '#e8506a'); }
    if (p.kind === 'conf') { g.globalAlpha = 1 - u * u; rect(g, p.x + p.vx * p.t, p.y + p.vy * p.t + 38 * p.t * p.t, 2, 1 + Math.floor(p.t * 6) % 2, p.c); }
    if (p.kind === 'word') { const y = p.y - Math.min(1, u * 3) * 7, w = textW(p.text) * (p.big ? 2 : 1); g.globalAlpha = Math.min(1, (1 - u) * 4); if (p.big) { rect(g, p.x - w / 2 - 4, y - 3, w + 8, 16, '#1b1d29'); textBig(g, p.text, p.x - w / 2, y, 2, p.c); } else { rect(g, p.x - w / 2 - 2, y - 2, w + 4, 9, '#1b1d29'); text(g, p.text, p.x - w / 2, y, p.c); } }
    if (p.kind === 'puddle') { g.globalAlpha = 0.6 * (1 - u); vgOval(g, p.x, p.y + 1, 3, 1, TEAR_LO); }
    if (p.kind === 'rocket') { const y = p.y + (p.y1 - p.y) * u; rect(g, p.x, y, 1, 4, '#fff3c4'); rect(g, p.x, y + 4, 1, 3, '#e8743b'); }
    return true;
  });
  g.globalAlpha = 1; vg.bits.push(...add);
}

// The whole room, outside of the office.
function vgScene(g, t, now, dt) {
  const day = daylight(new Date(vg.etat && vg.S.t || Date.now())); vg.bg ||= vgBackdrop(); g.drawImage(vg.bg, 0, 0, vg.set.w, vg.set.h);
  for (let x = 34; x + 30 < vg.set.x - 66; x += 42) { vgWindow(g, x, 6, day, t); vgWindow(g, vg.set.w - x - 30, 6, day, t); }
  vgScreen(g, t); if (now < vg.quake && !vgCalm.matches) g.translate(0, Math.floor(t * 30) % 2);
  const l = [...vg.bots.values(), ...vg.leavers].sort((a, b) => a.y - b.y), back = l.filter((b) => b.y <= vg.set.y + 5), show = (b) => (vg.leavers.includes(b) ? vgDrawLeaver(g, b, t) : vgBot(g, b, t, now));
  for (const b of back) show(b); vgTable(g, t); for (const b of l) if (!back.includes(b)) show(b);
  vgSlamArms(g); vgRageOver(g, t); vgBolt(g, t); vgBits(g, dt); vgStaffMarkers(g, t);
}
function vgFrame(now) {
  vg.raf = requestAnimationFrame(vgFrame);
  if (document.hidden || now - (vg.last || 0) < 30) return;
  const dt = Math.min(0.1, (now - (vg.last || now)) / 1000), t = now / 1000; vg.last = now;
  if (vg.etat) vgStep(now);
  for (const b of vg.bots.values()) {
    if (b.joining && (!vg.office || b.arrival === null)) {
      b.joining = false; b.welcome = t + 2.5; b.joy = 2.5;
    }
    b.mad = Math.max(0, b.mad - dt); b.joy = Math.max(0, b.joy - dt);
  }
  if (vg.set) vgFeelTick(dt, now, t);
  const stage = $('vg-stage'), W = stage.clientWidth, H = stage.clientHeight, cv = $('vg-canvas');
  if (vg.office && vg.set) {
    const k = W / vg.set.w;
    vg.view = k ? { ox: 0, oy: 0, k } : null;
    vgBubbles(now, W, H, (x, y) => [x * k, y * k]);
  } else if (W && H && vg.set) {
    const s = Math.min(W / vg.set.w, H / vg.set.h), k = RES * Math.max(1, Math.ceil(s * (window.devicePixelRatio || 1) / RES)); // whole pixels
    if (cv.width !== vg.set.w * k || cv.height !== vg.set.h * k) { cv.width = vg.set.w * k; cv.height = vg.set.h * k; }
    cv.style.width = vg.set.w * s + 'px'; cv.style.height = vg.set.h * s + 'px'; const ox = (W - vg.set.w * s) / 2, oy = (H - vg.set.h * s) / 2; cv.style.left = ox + 'px'; cv.style.top = oy + 'px';
    const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.imageSmoothingEnabled = false;
    vgScene(g, t, now, dt);
    vg.view = { ox: 0, oy: 0, k: s }; vgBubbles(now, W, H, (x, y) => [ox + x * s, oy + y * s]);
  }
  if (vg.stamp && now > vg.stamp.until) { vg.stamp = null; vg.dirty = true; }
  if (vg.etat && vg.dirty && now - (vg.drawn || 0) > 200) { vg.dirty = false; vg.drawn = now; vgPanels(); }
}

// ─── the panels ─────────────────────────────────────────────────────────
const vgHour = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const vgDot = (name) => `<i class="vg-dot" style="background:${vg.hues.get(name) || '#d77757'}"></i>`;
const vgName = (name) => `<button type="button" class="vg-who" data-who="${esc(name)}">${vgDot(name)}${esc(name)}${vgFrom(name)}</button>`;
// The element of its machine, when the swarm is on several.
function vgFrom(name) {
  if (!(vg.etat?.machines?.length > 1)) return '';
  const m = [...vg.etat.membres, ...(vg.etat.anciens || [])].find((x) => x.nom === name)?.machine;
  return m ? ` <span class="vg-el" style="--c:${colorOf(m)}" title="${esc(m)}">${esc(element(m).symbol)}</span>` : '';
}
function vgPanels() {
  const e = vg.etat, S = vg.S, head = vg.at < vg.events.length && !vg.live;
  const st = vg.down ? 'Connection lost, retrying…' : e.fini ? 'Finished' : e.pause ? 'Paused' : e.perdu ? 'Engine stopped' : `${e.membres.filter((m) => m.eveille).length} awake of ${e.membres.length}`;
  $('vg-state').textContent = `${st} · ${e.tours}/${e.max} turns · ≈ ${e.cout.toFixed(2)} $ at API prices${e.attente && !e.fini ? ' · ' + e.attente : ''}`;
  $('vg-staff').hidden = $('vg-pause').hidden = $('vg-stop').hidden = e.fini; $('vg-pause').textContent = e.pause || e.perdu ? 'Resume' : 'Pause'; if ($('vg-form')) $('vg-form').hidden = e.fini;
  if (vg.office) document.querySelector('.council .vg-time').hidden = !vg.events.length;
  $('vg-play').textContent = vg.play ? '⏸' : '▶'; $('vg-play').setAttribute('aria-label', vg.play ? 'Pause playback' : 'Play');
  $('vg-seek').max = vg.events.length; $('vg-seek').value = vg.at; $('vg-clock').textContent = S.t ? vgHour(S.t) : '';
  $('vg-live').classList.toggle('on', !e.fini && !head && vg.play); $('vg-live').textContent = e.fini ? '⏭ End' : '● Live';
  $('vg-again').hidden = !(e.fini && vg.at === vg.events.length && !vg.play && vg.events.length);
  if ($('vg-home')) { const h = vgHomes(S), el = $('vg-home'); el.hidden = !h; if (el.dataset.html !== h) { el.innerHTML = h; el.dataset.html = h; } }
  vgBallot(); vgDraw(); const html = vg.pick && S.who.has(vg.pick) ? vgSkull(S, S.who.get(vg.pick)) : vgWorld(S), side = $('vg-side');
  if (side.dataset.html !== html) { const y = side.dataset.of === vg.pick ? side.scrollTop : 0; side.innerHTML = html; side.dataset.html = html; side.dataset.of = vg.pick; side.scrollTop = y; }
}
function vgBallot() {
  const S = vg.S, p = (vg.stamp && S.props.get(vg.stamp.n)) || vgOpen(S), box = $('vg-vote'); box.classList.toggle('ask', !p); if (!p) { vgQuestion(box, S); return; } box.hidden = false;
  const all = [...vg.bots.keys()], v = [...p.votes.values()], yes = v.filter((x) => x.yes).length, no = v.length - yes, n = all.length, seen = new Map(), need = vg.etat.besoins?.[p.n];
  const html = `<b>Loop ${vgLoop(S) - (p.status === 'rejetée' || p.status === 'adoptée' && !p.end ? 1 : 0)} · ${p.end ? '🏁 Is the goal reached?' : '🗳️ Plan by ' + esc(p.by) + (p.track ? ', track ' + p.track : '')}</b> <span>${yes} for · ${no} against${need ? ` · ${need[0]} of ${need[1]} needed${need[1] < n ? `, ${n - need[1]} silent` : ''}` : ''}</span>
    <div class="vg-bar"><i style="width:${yes / n * 100}%"></i><u style="width:${no / n * 100}%"></u>${need ? `<s style="left:${need[0] / n * 100}%"></s>` : ''}</div>
    <div class="vg-chips">${all.map((k) => { const x = p.votes.get(k); const was = vg.chips?.get(k), c = x ? (x.yes ? 'yes' : 'no') : ''; seen.set(k, p.n + c); return `<span class="${c}${c && was !== p.n + c ? ' new' : ''}"${x?.proxy ? ` title="By the clerk, from what it wrote: ${esc(PROXY[x.proxy] || x.proxy)}"` : ''}>${x ? (x.yes ? '✓ ' : '✗ ') : ''}${esc(k)}${x?.proxy ? ' ✍' : ''}</span>`; }).join('')}</div>${p.status ? `<em class="${p.status === 'adoptée' ? 'yes' : 'no'}">${STATUS[p.status] || esc(p.status)}</em>` : ''}`;
  const same = html.replaceAll(' new"', '"');
  if (box.dataset.html !== same) { box.innerHTML = html; box.dataset.html = same; vg.chips = seen; }
}
// Between two votes: the question on the table, and the two camps.
function vgQuestion(box, S) {
  let html = ''; const c = S.closed ? null : S.count && vgDone(S) < S.count && ![...S.duels.values()].some((d) => !d.end) ? null : vgCamps(S), sealed = [...S.tracks.values()].filter((k) => k.sealed).length;
  if (c) html = `<b>${c.title}</b>${c.on ? ` <span>${esc(c.on)}</span>` : ''}<p>${esc(vgShort(c.q))}</p><div class="vg-vs">${c.sides.map(([name, role, who]) => `<div><b>${esc(name)}</b><small>${esc(role)}</small><span>${who.map(vgDot).join('')}${who.length > 1 ? ' ' + who.length : ''}</span></div>`).join('<i>VS</i>')}</div>`;
  else if (!S.closed && !S.opened && vg.etat.debat) html = S.frame ? `<b>✉️ Sealed tracks: ${sealed} of ${vg.bots.size}</b><p>Everybody writes theirs before reading the others.</p>` : '<b>🎯 One member frames the goal</b><p>Then everybody writes a track.</p>';
  box.hidden = !html; if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
}
const vgRels = (S, name) => [...S.rel].filter(([k]) => k.split('|').includes(name)).map(([k, r]) => ({ to: k.split('|').find((x) => x !== name), ...r })).sort((a, b) => (b.plus - b.minus) - (a.plus - a.minus));
function vgGraph(S) {
  const l = [...vg.bots.values()], at = (i) => { const a = i / l.length * 6.283 - 1.571; return [150 + Math.cos(a) * 118, 100 + Math.sin(a) * 78]; };
  return `<svg viewBox="0 0 300 200" role="img" aria-label="Who agrees with whom">${[...S.rel].filter(([k]) => k.split('|').every(n => vg.bots.has(n))).map(([k, r]) => { const [a, b] = k.split('|').map((x) => at(vg.bots.get(x)?.i || 0)), d = r.plus - r.minus; return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${d > 0 ? '#a3be8c' : d < 0 ? '#e06c75' : '#ebcb8b'}" stroke-width="${Math.min(6, 1 + Math.abs(d))}" stroke-opacity=".7"/>`; }).join('')}
    ${l.map((b) => { const [x, y] = at(b.i); return `<g data-who="${esc(b.name)}"><circle cx="${x}" cy="${y}" r="${l.length > 24 ? 5 : 11}" fill="${b.color}"/><text x="${150 + (x - 150) * 1.17}" y="${100 + (y - 100) * 1.24 + 3.5}">${l.length > 24 ? '' : esc(b.name)}</text><title>${esc(b.name)}</title></g>`; }).join('')}</svg>`;
}
function vgSpent(e) {
  const d = e.depense; if (!d) return '';
  const all = Math.max(1, e.max), bar = [['debat', 'Debate'], ['vote', 'Vote'], ['travail', 'Work']];
  return `<h3>Turns spent${vg.live ? '' : ' in the end'}: ${e.tours} of ${e.max}</h3><div class="vg-spent" role="img" aria-label="${bar.map(([k, l]) => l + ' ' + d[k]).join(', ')}">${bar.map(([k]) => `<i class="${k}" style="width:${d[k] / all * 100}%"></i>`).join('')}</div>
    <p class="vg-legend">${bar.map(([k, l]) => `<span><i class="${k}"></i>${l} <b>${d[k]}</b>${k === 'debat' ? ` (ceiling ${e.plafond_debat})` : ''}</span>`).join('')}</p>`;
}
const vgFold = (k, head, body) => `<details data-k="${k}"${vg.unfold.has(k) ? ' open' : ''}><summary>${head}</summary>${body}</details>`;
function vgTracks(S) {
  const l = [...S.tracks.values()]; if (!l.length) return '';
  if (!S.opened) return `<h3>Tracks: ${l.length} of ${vg.bots.size} sealed</h3><p class="t-dim">Nobody reads the others before writing theirs.</p>`;
  const best = vg.etat.verdict && S.closed?.ok ? vg.etat.verdict.piste : 0;
  return `<h3>Tracks and who backs them</h3>${l.map((k) => ({ ...k, who: vgBackers(S, k.n) })).sort((a, b) => b.who.length - a.who.length || a.n - b.n).map((k) => vgFold('t' + k.n, `<span class="vg-sum">${k.n === best ? '🏆 ' : ''}<b>${k.n}. ${esc(k.title)}</b> <span class="t-dim">by ${esc(k.by)}</span><span class="vg-back">${k.who.map(vgDot).join('')}${k.who.length}</span></span>`, `<p class="vg-pre">${esc(k.text)}</p><p class="t-dim">Backed by ${k.who.length ? k.who.map(esc).join(', ') : 'nobody any more'}</p>`)).join('')}`;
}
function vgDuels(S) {
  if (!S.duels.size) return '';
  const state = (d) => (d.end ? d.end : ['refute', 'contre', 'concede'].includes(d.replies.at(-1)?.position) ? 'repondue' : 'ouverte');
  return `<h3>Duels: ${S.duels.size}</h3>${[...S.duels.values()].reverse().map((d) => vgFold('d' + d.n, `<span class="vg-sum">${d.n}. ${vgDot(d.by)}${esc(d.by)} → ${vgDot(d.to)}${esc(d.to)} <span class="vg-tag ${state(d)}">${ENDS[state(d)]}</span></span>`, `<p class="t-dim">${esc([vgAim(S, d), vgCrit(S, d.critere)].filter(Boolean).join(' · '))}</p><p>⚡ <b>${esc(d.by)}</b> ${esc(d.text)}</p>${d.replies.map((x) => `<p class="${vgFair(x) ? 'vg-fair' : ''}">${MOVES[x.position]?.[0] || ''} <b>${esc(x.q)}</b> <em>${MOVES[x.position]?.[1] || ''}</em> ${esc(x.x)}${x.change ? `<br>What changes: <b>${esc(x.change)}</b>` : ''}</p>`).join('')}`)).join('')}`;
}
const vgMinds = (l) => l.map((x) => `<div class="vg-l vg-fair">🤝 ${vgName(x.who || x.q)} <span class="t-dim">duel ${x.n}</span><br>${esc(x.change)}</div>`).join('');
// The verdict: the answer first, the story after.
function vgVerdict(S) {
  const v = vg.etat.verdict; if (!v) return '';
  const at = v.reponse.search(/[.!?](\s|$)/) + 1 || v.reponse.length, more = v.reponse.slice(at).trim(), k = S.tracks.get(v.piste) || (vg.etat.pistes || []).map((x) => ({ n: x.n, by: x.q, title: x.titre })).find((x) => x.n === v.piste);
  return `<section class="vg-verdict"><h2>Verdict</h2><p class="vg-answer">${esc(v.reponse.slice(0, at))}</p>${more ? `<p class="vg-pre">${esc(more)}</p>` : ''}
    ${v.bilan?.length ? `<h3>Is the goal reached?</h3><ul class="vg-checks">${v.bilan.map((c) => `<li class="${c.etat}"><span>${(CHECKS[c.etat] || ['', c.etat]).map(esc).join(' ')}</span><p><b>${esc(S.frame?.criteria[c.critere - 1] || vg.etat.criteres?.[c.critere - 1] || 'Criterion ' + c.critere)}</b><br>${esc(c.preuve)}</p></li>`).join('')}</ul>` : ''}
    ${k ? `<h3>Why this track won</h3><p>🏆 <b>${esc(k.title)}</b>, by ${esc(k.by)}. Backed by ${v.avant} at the start, ${v.apres} at the vote.</p><p class="vg-pre">${esc(v.pourquoi)}</p>` : ''}
    ${v.correctifs?.length ? `<h3>Corrected since</h3>${v.correctifs.map((c) => `<p class="vg-pre">Plan ${+c.n}: ${esc(c.x)}</p>`).join('')}` : ''}
    ${v.bascules.length ? `<h3>Who changed their mind</h3>${vgMinds(v.bascules)}` : ''}
    <h3>Still contested</h3>${v.conteste.length ? v.conteste.map((c) => `<div class="vg-l">${vgName(c.q)} → ${vgName(c.a)} <span class="vg-tag ${c.etat}">${ENDS[c.etat] || esc(c.etat)}</span><br>${esc(c.x)}</div>`).join('') : '<p class="t-dim">Nothing: every objection was settled.</p>'}</section>`;
}
// What the judge decided: a session apart, which only reads.
const FATES = { promoted: ['⭐', 'Promoted'], kept: ['✓', 'Stays'], out: ['📦', 'Fired'] };
function vgPoints(S) {
  const st = vg.etat.juge;
  if (S.points) return `<section class="vg-points"><h3>👨‍⚖️ Points given by the judge</h3>${S.judged ? `<p>${esc(S.judged)}</p>` : ''}<ol>${S.points.map((n) => `<li class="${n.fate}"><div>${vgName(n.name)}<b>${+n.points}</b><span>${FATES[n.fate]?.join(' ') || ''}</span></div><i style="width:${+n.points}%"></i><p>${esc(n.why)}</p>${n.advice ? `<p class="t-dim">Advice: ${esc(n.advice)}</p>` : ''}</li>`).join('')}</ol></section>`;
  if (!vg.etat.fini || !S.closed || st === 'done') return '';
  if (st === 'work') return `<p class="t-dim">👨‍⚖️ ${vg.etat.attente ? 'The judge waits: ' + esc(vg.etat.attente) : 'The judge is reading everything to give the points…'}</p>`;
  return `<p>${st === 'failed' ? `<span class="t-dim">The judge failed: ${esc(vg.etat.juge_erreur)}</span><br>` : ''}<button type="button" data-judge="1">👨‍⚖️ Have this swarm judged</button><br><span class="t-dim">One Claude reads everything and gives the points: it uses some of your plan.</span></p>`;
}
const vgFaults = () => (vg.etat.pannes?.length ? `<h3>🔧 Harness problems</h3>${vg.etat.pannes.slice().reverse().map((f) => `<div class="vg-l objection">${f.who ? vgName(f.who) : '<b>The office</b>'}${f.n > 1 ? ` <span class="t-dim">${+f.n}×</span>` : ''} ${esc(f.text)}</div>`).join('')}` : '');
function vgWorld(S) {
  const ph = vgPhase(S), steps = Object.keys(PHASES).filter((k) => vg.etat.debat || k !== 'goal' && k !== 'seal'), now = steps.indexOf(ph), crit = S.frame?.criteria || [], barren = vg.live && !S.closed && vg.etat.sterile, won = S.closed?.ok ? vgVerdict(S) : '', texts = new Map((vg.etat.taches || []).map((x) => [x.n, x.texte])), tasks = Array.from({ length: S.count }, (_, i) => [i + 1, S.tasks.get(i + 1)]);
  const end = S.closed?.ok && [...S.props.values()].find((p) => p.end && p.status === 'adoptée');
  return `${won}${vgPoints(S)}${vgFaults()}<h3>The goal</h3><p class="vg-goal">${esc(vg.etat.but)}</p>${S.frame && S.frame.text !== vg.etat.but ? `<p class="t-dim">Understood as: ${esc(S.frame.text)}</p>` : ''}${crit.length && !won ? `<ol class="vg-crit">${crit.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>` : ''}
    <ol class="vg-steps">${steps.map((k, i) => `<li class="${i < now ? 'past' : i === now ? 'now' : ''}"${i === now ? ' aria-current="step"' : ''}>${PHASES[k][0]}</li>`).join('')}</ol>
    <p><b>Loop ${vgLoop(S)}</b>${barren ? ` <span class="t-dim">${barren} in a row without any change</span>` : ''}</p>
    ${end && !won ? `<p class="t-end">${esc(end.text)}</p>` : ''}${vgSpent(vg.etat)}${vg.etat.dossier ? `<p class="t-dim">Folder: <code>${esc(vg.etat.dossier)}</code>${vg.etat.machine ? ' on ' + esc(vg.etat.machine) : ''}${vg.etat.machines?.length > 1 ? ', copied on ' + esc(vg.etat.machines.slice(1).join(', ')) : ''}</p>` : ''}
    ${vgTracks(S)}${vgDuels(S)}${S.minds.length && !won ? `<h3>Changed their mind</h3>${vgMinds(S.minds.slice().reverse())}` : ''}
    ${tasks.length ? `<h3>Tasks ${vgDone(S)}/${S.count}</h3><ul class="vg-tasks">${tasks.map(([n, k]) => `<li class="${k?.done ? 'done' : k ? 'now' : ''}" title="${esc(texts.get(n) || '')}"><span>${k?.done ? '✓' : k ? '🔨' : '·'}</span><p>${esc(k?.text || texts.get(n) || '')}</p>${k ? vgName(k.by) : ''}</li>`).join('')}</ul>` : ''}
    ${vg.office ? '' : vgHomes(S)}
    <h3>Agreements and tensions</h3>${S.rel.size ? vgGraph(S) + '<p class="t-dim">Green: mostly agree. Red: mostly in conflict. Based on their votes and messages.</p>' : '<p class="t-dim">Nothing yet.</p>'}
    <h3>Right now</h3><div class="vg-now">${[...S.who.values()].map((m) => `<div>${vgName(m.name)}<span>${esc(vgDoing(m))}</span></div>`).join('')}</div>
    <h3>The feed</h3>${S.log.slice(-70).reverse().map((l) => `<div class="vg-l ${l.tone || ''}"><time>${vgHour(l.t).slice(0, 5)}</time> ${l.icon} ${l.who ? vgName(l.who) : l.icon === '📣' ? '<b>You</b>' : ''} ${esc(l.text)}</div>`).join('') || '<p class="t-dim">Nobody has spoken yet.</p>'}`;
}
function vgDoing(m) {
  if (vg.S.desk.has(m.name)) return 'back at its desk';
  if (vg.S.fired.has(m.name)) return 'unemployed, at home with the family';
  if (vg.S.closed) return 'finished';
  if (!vgAwake(m)) return 'waiting for its turn';
  if (vg.speaker === m.name) return 'speaking to everyone';
  return m.act ? m.act.text : 'thinking';
}
// Inside the head of one of them.
function vgSkull(S, m) {
  const b = vg.bots.get(m.name), p = vg.etat.membres.find((x) => x.nom === m.name), rel = vgRels(S, m.name), key = `${p?.machine || vg.etat.machine}/${p?.sid}`, said = S.log.filter((l) => l.who === m.name && (l.duel || ['💬', '⚡', '📜'].includes(l.icon))), track = [...S.tracks.values()].find((k) => k.by === m.name && !k.sealed), mine = [...S.tasks].filter(([, k]) => k.by === m.name);
  return `<button type="button" class="vg-all" data-who="">‹ Whole swarm</button>
    <div class="vg-id" style="--c:${b?.color}"><b>${esc(m.name)}</b><span>${MOODS[m.mood] ? MOODS[m.mood] + ' ' + esc(m.mood) : ''}</span><p>Watches over ${esc(p?.angle || '')}${p?.etoiles ? ` · ${'⭐'.repeat(Math.min(5, p.etoiles))} promoted ${+p.etoiles}×` : ''}</p>${p?.modele ? `<p>Runs on ${esc(p.modele)}${p.repos ? ` · 💤 ${LIMITED.label}: usage limit reached, the others go on` : ''}</p>` : ''}${p?.machine ? `<p>From <span class="vg-el" style="--c:${colorOf(p.machine)}">${esc(element(p.machine).symbol)}</span> ${esc(p.machine)}${p.perdu ? ' · 🔌 this machine does not answer, the others go on' : ''}</p>` : ''}</div>
    ${(S.points || []).filter((n) => n.name === m.name).map((n) => `<p><b>${+n.points} points, ${FATES[n.fate]?.join(' ') || ''}.</b> ${esc(n.why)}</p>`).join('')}
    <p><b>Now:</b> ${esc(vgDoing(m))}</p>
    ${track ? `<h3>Its track</h3><p><b>${track.n}. ${esc(track.title)}</b></p><p class="vg-pre">${esc(track.text)}</p>` : ''}
    <h3>Inside its head</h3>${m.thoughts.slice().reverse().map((x) => `<div class="vg-th"><time>${vgHour(x.t).slice(0, 5)}</time> ${x.deep ? '🧠' : MOODS[x.mood] || '💭'} ${esc(x.text)}</div>`).join('') || '<p class="t-dim">Has not shared any thoughts yet.</p>'}
    ${m.notes.length ? `<h3>Work notes</h3>${m.notes.slice().reverse().map((x) => `<div class="vg-l"><time>${vgHour(x.t).slice(0, 5)}</time> ${esc(x.text)}</div>`).join('')}` : ''}
    <h3>Relations</h3>${rel.map((r) => `<div class="vg-rel">${vgName(r.to)}<span class="vg-bar"><i style="width:${r.plus / (r.plus + r.minus) * 100}%"></i><u style="width:${r.minus / (r.plus + r.minus) * 100}%"></u></span><span class="t-dim">${r.plus} 👍 ${r.minus} ⚡</span></div>`).join('') || '<p class="t-dim">No ally or opponent yet.</p>'}
    ${mine.length ? `<h3>Tasks</h3>${mine.map(([n, k]) => `<p>${k.done ? '✓' : '🔨'} ${n}. ${esc(k.text)}</p>`).join('')}` : ''}
    <h3>Votes</h3>${m.votes.map((v) => `<p>${v.yes ? '✅' : '❌'} Proposal ${v.n}${v.proxy ? ` <span class="t-dim">by the clerk, ${esc(PROXY[v.proxy] || v.proxy)}</span>` : ''}${v.why ? ': ' + esc(v.why) : ''}</p>`).reverse().join('') || '<p class="t-dim">None.</p>'}
    <h3>Latest actions</h3>${m.acts.slice(-14).reverse().map((a) => `<div class="vg-l"><time>${vgHour(a.t).slice(0, 5)}</time> ${esc(a.text)}</div>`).join('') || '<p class="t-dim">Nothing yet.</p>'}
    <h3>What it said</h3>${said.slice().reverse().map((l) => `<div class="vg-l ${l.tone || ''}"><time>${vgHour(l.t).slice(0, 5)}</time> ${esc(l.text)}</div>`).join('') || '<p class="t-dim">Nothing yet.</p>'}
    ${typeof agents !== 'undefined' && agents.has(key) ? `<p><a href="#${esc(key)}">Open the full session</a></p>` : ''}`;
}

// ─── the map: one line per agent, time to the right, arrows for who answers whom ───
const MAP_W = 230, MAP_H = 132, MAP_X = 120;
const MAP_KINDS = { reflechit: ['🧠', 'Reasoning'], pense: ['💭', 'Thoughts'], dit: ['💬', 'Speech'], objecte: ['⚔️', 'Duels'], vote: ['🗳️', 'Votes'], prend: ['🔨', 'Tasks'], note: ['📝', 'Notes'], outil: ['⚙️', 'Actions'] };
const vgHide = new Set(['outil']);
function vgWipe() { const m = $('vg-map'); if (!m) return; vg.map = null; m.querySelector('.vg-cards').innerHTML = ''; m.querySelector('svg').innerHTML = ''; m.querySelector('.vg-lanes').innerHTML = ''; }
function vgDraw() {
  const box = $('vg-map'); if (!box || box.hidden || !vg.bots.size) return;
  const names = ['', ...vg.bots.keys()], cards = box.querySelector('.vg-cards'), svg = box.querySelector('svg'), lanes = box.querySelector('.vg-lanes');
  if (vg.map && vg.map.at > vg.at) vgWipe();
  if (!vg.map) {
    vg.map = { at: 0, col: 0, last: new Map(), said: new Map(), props: new Map(), tasks: new Map(), tracks: new Map(), duels: new Map(), loop: 1 };
    lanes.innerHTML = names.map((n) => (n ? `<button type="button" data-who="${esc(n)}" style="--c:${vg.bots.get(n).color}"></button>` : '<div><b>The table</b><small>proposals, decisions and you</small></div>')).join('');
    for (const b of lanes.querySelectorAll('button')) { b.append(vgFace(vg.bots.get(b.dataset.who), {})); const l = document.createElement('b'), s = document.createElement('small'); l.textContent = b.dataset.who; b.append(l, s); }
  }
  const M = vg.map, near = box.scrollWidth - box.scrollLeft - box.clientWidth < 260, html = [], lines = [];
  // The next free place on this line, never before what it answers nor what came before.
  const put = (e, lane, cls, icon, title, body, from, color) => {
    const col = Math.max(M.col, (M.last.get(lane) ?? -1) + 1, from ? from.col + 1 : 0); M.col = Math.max(M.col, col); M.last.set(lane, col);
    const at = { col, lane, x: MAP_X + col * MAP_W, y: lane * MAP_H };
    html.push(`<button type="button" class="vg-card ${cls}" data-id="${esc(e.id)}" data-who="${esc(e.q || '')}" style="left:${at.x}px;top:${at.y + 10}px;--c:${vg.bots.get(e.q)?.color || '#d77757'}"><b>${icon} ${esc(title)}</b><span>${body}</span></button>`);
    if (from) { const x0 = from.x + 206, y0 = from.y + 66, x1 = at.x - 2, y1 = at.y + 66, k = Math.max(26, (x1 - x0) / 2); lines.push(`<path d="M${x0} ${y0}C${x0 + k} ${y0} ${x1 - k} ${y1} ${x1} ${y1}" stroke="${color || '#6c7488'}"/>`); }
    return at;
  };
  for (const e of vg.events.slice(M.at, vg.at)) {
    const lane = Math.max(0, names.indexOf(e.q || '')), show = !vgHide.has(e.k), x = esc(e.x || '');
    if (e.k === 'reflechit') { if (show && x) put(e, lane, 'think deep', '🧠', 'Reasoning', x); }
    else if (e.k === 'pense') { if (show) put(e, lane, 'think', MOODS[e.ton] || '💭', MOOD_NAMES[e.ton] || 'Thought', x); }
    else if (e.k === 'note') { if (show) put(e, lane, 'note', '📝', 'Work note', x); }
    else if (e.k === 'dit') {
      const to = vgKnown(e.a || e.envers); if (!show && lane) continue;
      const n = put(e, lane, 'say ' + (e.ton || ''), lane ? '💬' : '📣', (lane ? TONES[e.ton]?.[0] || 'Says' : 'You') + (to ? ' → ' + to : ''), x, to ? M.said.get(to) : null, TONES[e.ton]?.[1]); M.said.set(e.q || '', n);
    } else if (vgStaffed(e)) { put(e, 0, e.k === 'vire' && !e.bureau ? 'no' : 'yes', e.bureau ? '🪑' : e.k === 'vire' ? '📦' : '👋', `${e.q} is ${e.bureau ? 'back at its desk' : e.k === 'vire' ? 'fired' : 'hired'}`, '');
    } else if (e.k === 'cadre') { M.said.set('', put(e, 0, 'prop', '🎯', 'The goal' + (e.q ? ', framed by ' + e.q : ''), x + (e.criteres || []).map((c, i) => `<i>${i + 1}. ${esc(c)}</i>`).join('')));
    } else if (e.k === 'piste') {
      if (!e.scelle) M.tracks.set(e.n, put(e, lane, 'prop', '🧭', `Track ${e.n}: ${e.titre}`, x, M.said.get(''), '#ebcb8b'));
    } else if (e.k === 'objecte' || e.k === 'replique' || e.k === 'clos') {
      if (vgHide.has('objecte')) continue;
      const mv = MOVES[e.position], from = M.duels.get(e.n) || M.tracks.get(e.piste) || M.tasks.get(e.tache) || M.props.get(e.plan) || M.said.get(e.a), fair = vgFair(e);
      if (e.k === 'clos') { put(e, 0, ['concedee', 'retiree'].includes(e.x) ? 'yes' : 'no', '🔔', `Duel ${e.n}: ${ENDS[e.x] || e.x}`, `${esc(e.q)} against ${esc(e.a)}`, from); continue; }
      M.duels.set(e.n, put(e, lane, fair ? 'yes' : e.k === 'objecte' ? 'objection' : 'say', mv ? mv[0] : '⚡', `${mv ? mv[1] : 'Objects'} → ${e.a} (${e.n})`, x + (e.change ? `<i>What changes: ${esc(e.change)}</i>` : ''), from, fair ? '#a3be8c' : mv?.[2] || '#e06c75'));
    } else if (e.k === 'propose') {
      const n = put(e, 0, 'prop', e.fin ? '🏁' : '📜', `${e.fin ? 'End' : 'Plan'} ${e.n}, by ${e.q}`, x + (e.taches || []).map((k, i) => `<i>${i + 1}. ${esc(k.texte)}</i>`).join(''), M.said.get(e.q), '#ebcb8b'); M.props.set(e.n, n);
    } else if (e.k === 'vote') { if (show) put(e, lane, e.o ? 'yes' : 'no', e.o ? '✅' : '❌', `${e.o ? 'For' : 'Against'} proposal ${e.n}`, x, M.props.get(e.n), e.o ? '#a3be8c' : '#e06c75'); } else if (e.k === 'issue') {
      const again = e.x === 'rejetée'; if (again || e.o && !e.fin) M.loop++;
      M.props.set(e.n, put(e, 0, e.o ? 'yes' : 'no', '⚖️', `Proposal ${e.n} ${STATUS[e.x] || e.x}`, e.o ? (e.fin ? 'Enough votes: it is finished.' : 'Enough votes: to work.') : again ? `Not enough votes: loop ${M.loop}, we start again.` : '', M.props.get(e.n), e.o ? '#a3be8c' : '#e06c75'));
      if (e.o) M.go = M.props.get(e.n);
    } else if (e.k === 'prend') { const n = show && put(e, lane, 'task', '🔨', 'Takes task ' + e.n, x, M.go, '#f0a35e'); M.tasks.set(e.n, n || null); } else if (e.k === 'finit') { if (!vgHide.has('prend')) put(e, lane, 'task yes', '🎉', 'Finishes task ' + e.n, x, M.tasks.get(e.n), '#a3be8c'); } else if (e.k === 'outil' && show && e.ton !== 'ecoute') put(e, lane, 'tool', '⚙️', 'Action', x);
  }
  M.at = vg.at;
  const w = MAP_X + (M.col + 1) * MAP_W + 40, h = names.length * MAP_H; for (const el of [cards, svg]) { el.style.width = w + 'px'; el.style.height = h + 'px'; }
  if (html.length) { cards.insertAdjacentHTML('beforeend', html.join('')); svg.insertAdjacentHTML('beforeend', lines.join('')); if (near || M.fresh !== false) box.scrollLeft = 1e7; M.fresh = false; }
  for (const b of lanes.querySelectorAll('button')) { const m = vgWho(vg.S, b.dataset.who), s = b.querySelector('small'), d = vgDoing(m); b.classList.toggle('on', vgAwake(m) && !vg.S.closed); b.classList.toggle('pick', vg.pick === m.name); if (s.textContent !== d) s.textContent = d; }
}

// ─── what the user does ─────────────────────────────────────────────────
function vgChoose(name) { vg.pick = name; if (vg.office) document.querySelector('.vg-main').classList.toggle('picked', !!name); vg.dirty = true; vg.drawn = 0; }
function vgUnder(e) {
  if (!vg.view) return ''; const r = $('vg-canvas').getBoundingClientRect(), x = (e.clientX - r.left) / vg.view.k + vg.view.ox, y = (e.clientY - r.top) / vg.view.k + vg.view.oy;
  let best = '', d = 13; for (const b of vg.bots.values()) for (const [bx, by] of [[b.x, b.y - 5]]) { const k = Math.hypot(bx - x, by - y); if (k < d) { d = k; best = b.name; } } return best;
}
function vgAgain() {
  vgSeek(0);
  if (vg.office) for (const b of vg.bots.values()) {
    b.arrival = undefined;
    b.started = false;
  }
  vg.live = false; vg.play = true; vg.bits = [];
}
async function vgDo(what) {
  try { const r = await api(`${vg.office ? '' : '../'}office/essaims/${encodeURIComponent(vg.name)}/${what}`, 'POST'); if (!r.ok) flash((await r.text()).trim(), 9e3); } catch (_) { flash('The server is not answering.', 9e3); }
}
// ─── what is on the page ────────────────────────────────────────────────
function vgMount(host, office) {
  vg.office = office;
  const mic = '<button type="button" class="mic" data-for="vg-text" hidden aria-pressed="false" aria-label="Speak" title="Speak (click to start and stop, or hold)"></button>';
  const head = office ? `<div class="vg-top"><b>Council room</b> <span id="vg-name"></span> <span id="vg-state"></span><a id="vg-full" class="chip" href="dialogue/#swarms">Launch a swarm</a><button id="vg-pause" type="button" class="chip" hidden></button><button id="vg-stop" type="button" class="chip" hidden>Stop</button></div>`
    : `<header class="head"><button id="vg-back" class="back" aria-label="Back to Swarms">‹</button><div class="who"><b id="vg-name"></b><span id="vg-state"></span></div>
      <div class="vg-tabs" role="tablist"><button type="button" role="tab" data-view="map" aria-selected="true">Map</button><button type="button" role="tab" data-view="table" aria-selected="false">Table</button></div><button id="vg-pause" type="button" hidden></button><button id="vg-stop" type="button" class="stop" hidden>Stop</button></header>`;
  host.innerHTML = `${head}<div class="vg-main${office ? ' office' : ''}">
    <div id="vg-stage" class="vg-stage"><canvas id="vg-canvas" aria-label="The agents around the table"></canvas><div id="vg-over" class="vg-over" aria-live="polite"></div><div id="vg-vote" class="vg-vote" hidden></div><div id="vg-duel" class="vg-duel" hidden></div><div id="vg-homecut" class="vg-homecut" aria-hidden="true" hidden></div><div id="vg-cut" class="vg-cut" aria-hidden="true" hidden></div><button id="vg-again" type="button" class="vg-again" hidden>▶ Replay from the start</button></div>
    ${office ? '' : `<div id="vg-map" class="vg-map" tabindex="0" aria-label="Map of their thoughts"><div class="vg-lanes"></div><svg aria-hidden="true"></svg><div class="vg-cards"></div></div>
    <div id="vg-kinds" class="vg-kinds">${Object.entries(MAP_KINDS).map(([k, [i, l]]) => `<button type="button" data-kind="${k}" aria-pressed="${!vgHide.has(k)}">${i} ${l}</button>`).join('')}</div>`}
    <aside id="vg-side" class="vg-side" tabindex="0" aria-label="What is happening"></aside>
    <div class="vg-time"><button id="vg-play" type="button" aria-label="Play"></button><input id="vg-seek" type="range" min="0" value="0" aria-label="Point in the swarm's timeline"><span id="vg-clock"></span><button id="vg-speed" type="button" title="Speed">×1</button><button id="vg-live" type="button">● Live</button></div>
    ${office ? '' : `<div class="vg-say"><form id="vg-form" class="composer"><textarea id="vg-text" rows="1" aria-label="Message to the swarm" placeholder="Talk to the whole swarm" data-voice="the whole swarm"></textarea>${mic}<button type="submit">Send</button></form></div>`}</div>`;
  if (office) {
    // The zero-height .vg-main anchors the overlay to the office canvas.
    // Keep playback controls and vote totals below it, clear of the actors.
    const time = host.querySelector('.vg-time');
    time.hidden = true;
    const home = document.createElement('div'); home.id = 'vg-home'; home.className = 'vg-home'; home.hidden = true;
    host.append(time, $('vg-vote'), home);
  }
  $('vg-canvas').addEventListener('click', (e) => {
    const who = vgUnder(e);
    if (office && !who && !vg.pick) location.href = $('vg-full').href;
    else vgChoose(office && who === vg.pick ? '' : who);
  }); // the table itself opens the map
  if (office) $('vg-canvas').title = 'Click an agent for its card, or the table for all their thoughts';
  $('vg-canvas').addEventListener('pointermove', (e) => { vg.hover = vgUnder(e); $('vg-canvas').style.cursor = vg.hover || office ? 'pointer' : ''; });
  $('vg-canvas').addEventListener('pointerleave', () => { vg.hover = ''; });
  $('vg-side').addEventListener('click', async (e) => { const j = e.target.closest('[data-judge]'); if (j) { j.disabled = true; await vgDo('juger'); j.disabled = false; return; } const b = e.target.closest('[data-who]'); if (b) vgChoose(b.dataset.who); });
  $('vg-side').addEventListener('toggle', (e) => { const k = e.target.dataset.k; if (!k || !e.target.isConnected) return; if (e.target.open) vg.unfold.add(k); else vg.unfold.delete(k); vg.dirty = true; }, true);
  $('vg-back')?.addEventListener('click', () => { location.hash = 'swarms'; });
  $('vg-again').addEventListener('click', vgAgain);
  $('vg-play').addEventListener('click', () => { if (!vg.play && vg.at === vg.events.length && vg.S.closed) vgAgain(); else { vg.play = !vg.play; vg.until = 0; if (!vg.play) vg.live = false; } vg.dirty = true; });
  $('vg-seek').addEventListener('input', () => { vg.play = false; vgSeek(+$('vg-seek').value); vg.live = false; });
  $('vg-seek').addEventListener('change', () => { vg.play = vg.at < vg.events.length || !vg.etat?.fini; if (vg.at === vg.events.length) vg.live = true; vg.dirty = true; });
  $('vg-live').addEventListener('click', () => { vgSeek(vg.events.length); vg.play = !vg.etat?.fini; });
  $('vg-speed').addEventListener('click', () => { vg.speed = { 1: 2, 2: 4, 4: 8, 8: 1 }[vg.speed]; $('vg-speed').textContent = '×' + vg.speed; });
  $('vg-pause').addEventListener('click', () => vgDo(vg.etat?.pause || vg.etat?.perdu ? 'reprendre' : 'pause'));
  const staff = document.createElement('button');
  staff.type = 'button'; staff.id = 'vg-staff'; staff.hidden = true;
  staff.className = 'chip'; staff.textContent = 'Hire or fire';
  staff.onclick = () => manageStaff(vg.name);
  $('vg-pause').before(staff);
  $('vg-stop').addEventListener('click', () => { if (confirm(`Stop the swarm “ ${vg.name} ” for good? The files already made stay.`)) vgDo('arreter'); });
  if ($('vg-form')) {
    $('vg-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) { e.preventDefault(); $('vg-form').requestSubmit(); } });
    $('vg-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const text = $('vg-text').value.trim(), btn = e.target.querySelector('[type=submit]'); if (!text || btn.disabled) return;
    btn.disabled = true;
    try { const r = await api('../office/message', 'POST', { a: 'essaim:' + vg.name, texte: text }); if (r.ok) $('vg-text').value = ''; else flash('Not sent: ' + (await r.text()).trim(), 9e3); } catch (_) { flash('Not sent: the server is not answering.', 9e3); } finally { btn.disabled = false; }
  });
  }
  if (office) return;
  vgRoom(360, 170);
  const map = $('vg-map'), show = (v) => { map.hidden = $('vg-kinds').hidden = v !== 'map'; host.classList.toggle('table', v === 'table'); for (const b of host.querySelectorAll('[data-view]')) b.setAttribute('aria-selected', b.dataset.view === v); vg.dirty = true; };
  host.querySelector('.vg-tabs').addEventListener('click', (e) => { const v = e.target.dataset.view; if (v) show(v); }); show('map');
  $('vg-kinds').addEventListener('click', (e) => { const b = e.target.closest('[data-kind]'); if (!b) return; const k = b.dataset.kind; if (!vgHide.delete(k)) vgHide.add(k); b.setAttribute('aria-pressed', !vgHide.has(k)); const u = map.scrollLeft / map.scrollWidth, y = map.scrollTop; vgWipe(); vgDraw(); map.scrollLeft = u * map.scrollWidth; map.scrollTop = y; });
  map.addEventListener('click', (e) => { const c = e.target.closest('[data-who]'); if (!c) return; if (c.dataset.id) { const open = c.classList.toggle('open'); if (open) return; } vgChoose(c.dataset.who); });
}
if (document.getElementById('village')) vgMount(document.getElementById('village'), false); // the dialogue page; the office mounts its own

// ─── the models a new member can run on ("provider:model") ───
const SEAT_CLAUDE = [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']].map(([id, name]) => ({ provider: 'claude', id, name }));
const seatOf = (v) => { const i = v.indexOf(':'); return { provider: v.slice(0, i), model: v.slice(i + 1) }; };
// machine: where the swarm runs, '' for the server. Without a list, fail gets
// the status and the reason.
async function seatModels(root, machine = '', fail = () => {}) {
  try {
    const r = await api(root + 'office/modeles' + (machine ? '?machine=' + encodeURIComponent(machine) : ''), 'GET');
    if (!r.ok) fail(r.status, (await r.text()).trim());
    if (!r.ok) return null;
    const l = await r.json(); // without Claude if it is not installed there
    return [...SEAT_CLAUDE.filter((c) => l.some((m) => m.provider === 'claude' && m.id === c.id)), ...l.filter((m) => m.provider !== 'claude')];
  } catch (_) { fail(0, ''); return null; }
}
// seatOn: this list has the model v; seatUnion: the models of a machine, then
// those that only the others have, with the first one that does.
const seatOn = (l, v) => { const { provider, model } = seatOf(v); return l.some((m) => m.provider === provider && (m.id === model || model === 'auto')); };
function seatUnion(models, others) {
  const out = models.slice();
  for (const [on, l] of others) for (const m of l) if (!out.some((x) => x.provider === m.provider && x.id === m.id)) out.push({ ...m, on });
  return out;
}
function seatGroups(models) {
  const of = (p) => models.filter((m) => m.provider === p), open = of('opencode');
  return [['Claude', of('claude')], ['Codex', of('codex')], ['OpenCode', open.length ? [{ provider: 'opencode', id: 'auto', name: 'Automatic: all different', on: open.every((m) => m.on) ? open[0].on : '' }, ...open] : []]].filter(([, l]) => l.length);
}
const seatValues = (models) => seatGroups(models).flatMap(([, l]) => l.map((m) => m.provider + ':' + m.id));
function seatOptions(select, models, value) {
  select.replaceChildren(...seatGroups(models).map(([title, l]) => {
    const g = document.createElement('optgroup');
    g.label = title;
    g.append(...l.map((m) => new Option(m.name + (m.free && !/free/i.test(m.name) ? ' (free)' : '') + (m.provider === 'opencode' && m.id !== 'auto' && !m.id.startsWith('opencode/') ? ' · ' + m.id.split('/')[0] : '') + (m.on ? ' · on ' + m.on : ''), m.provider + ':' + m.id)));
    return g;
  }));
  select.value = value;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

// Shared by the office, the team list and the live council.
// join: the key of an open session to propose, dropped on the swarm.
// leave: the key of a member to let go.
async function manageStaff(name, refreshed, join = '', leave = '') {
  const url = (vg.office ? '' : '../') + 'office/essaims/' + encodeURIComponent(name) + '/effectif';
  const dialog = document.createElement('dialog');
  dialog.className = 'staff';
  dialog.setAttribute('aria-labelledby', 'staff-title');
  dialog.innerHTML = `<form>
    <h2 id="staff-title">Hire or fire · ${esc(name)}</h2>
    <p class="staff-summary" aria-live="polite">Loading…</p>
    <div class="staff-open" role="group" aria-label="Agents already open"></div>
    <fieldset disabled>
      <label>Action<select name="actionType"><option value="hire">Hire</option><option value="remove">Fire</option></select></label>
      <label class="staff-count">Agents<input type="number" name="count" min="1" step="1" required value="1"></label>
      <label class="staff-model">Machine<select name="machine"></select></label>
      <label class="staff-model">Model<select name="model"></select></label>
    </fieldset>
    <div class="staff-details"></div>
    <p class="staff-error" role="alert"></p>
    <footer><button type="button">Cancel</button><button type="submit" disabled>Confirm</button></footer>
  </form>`;
  document.body.append(dialog);
  const el = s => dialog.querySelector(s), form = el('form'), action = el('select'), count = el('input');
  const submit = el('[type=submit]'), cancel = el('[type=button]'), error = el('.staff-error');
  const model = el('[name=model]'), from = el('[name=machine]');
  let view, payload, pending = false;
  const picked = new Set(join ? [join] : []), leaving = new Set(leave ? [leave] : []);
  let to = 'desk';
  if (leave) action.value = 'remove';
  seatOptions(model, SEAT_CLAUDE, 'claude:opus');
  // The models of all the machines: one that is not on the chosen machine
  // takes the agents to a machine that has it.
  const offers = new Map(), whys = new Map();
  let asked = false;
  const drawModels = (moved) => {
    const at = from.value, here = offers.get(at) || (offers.has(at) || at !== view.machine ? [] : SEAT_CLAUDE);
    error.textContent = whys.get(at) || '';
    let want = model.value;
    if (moved && here.length && !seatOn(here, want)) want = (here.find((m) => m.provider === seatOf(want).provider) || here[0]), want = want.provider + ':' + want.id;
    const all = seatUnion(here, [...offers].filter(([m, l]) => m !== at && l));
    seatOptions(model, all.length ? all : SEAT_CLAUDE, want);
    if (!pending) preview();
  };
  const askModels = () => {
    for (const o of from.options) seatModels(vg.office ? '' : '../', o.value, (status, why) => whys.set(o.value, why || o.value + ' is not answering.')).then((l) => { offers.set(o.value, l); drawModels(false); });
  };
  from.onchange = () => drawModels(true);
  model.onchange = () => {
    if (offers.get(from.value) && !seatOn(offers.get(from.value), model.value)) {
      const other = [...offers].find(([, l]) => l && seatOn(l, model.value));
      if (other) { from.value = other[0]; drawModels(false); return; }
    }
    preview();
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = e => { if (pending) e.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  function preview() {
    drawOpen();
    if (action.value === 'hire' && picked.size) { previewJoin(); return; }
    if (action.value === 'remove') { previewLeave(); return; }
    el('.staff-count').hidden = false;
    const max = view[action.value], n = count.valueAsNumber;
    count.max = max;
    count.disabled = !max;
    const valid = max > 0 && count.checkValidity();
    const total = view.roster.length, next = total + n;
    el('.staff-summary').textContent = (valid ? total + ' → ' + next : total) + ' agents · ' + max + ' can be hired';
    submit.disabled = !valid || !!offers.get(from.value) && !seatOn(offers.get(from.value), model.value);
    submit.textContent = valid ? 'Hire ' + n : 'Confirm';
    submit.classList.remove('remove');
    for (const x of dialog.querySelectorAll('.staff-model')) x.hidden = false;
    payload = { roster: view.roster, selected: [], hire: n, seat: { ...seatOf(model.value), machine: from.value } };
    el('.staff-details').innerHTML = `<p>${max ? 'New agents join this swarm with fresh sessions. They work at the same time as the others. The permissions and turn limit stay the same.' : 'The team is full (' + view.roster.length + ' agents).'}</p>`;
  }
  // Who leaves, one click each, and where they go.
  function previewLeave() {
    for (const x of dialog.querySelectorAll('.staff-model, .staff-count')) x.hidden = true;
    count.disabled = true; // hidden: it must not hold the form back
    for (const k of leaving) if (!view.ranked.some(p => p.key === k)) leaving.delete(k);
    const total = view.roster.length, n = leaving.size, max = view.free, gone = view.ranked.filter(p => leaving.has(p.key));
    const fresh = to === 'desk' ? gone.filter(p => !p.lent && !p.turns) : [];
    const at = document.activeElement, focus = at?.dataset?.key || at?.dataset?.to, top = el('ol')?.scrollTop || 0;
    el('.staff-summary').textContent = (n ? total + ' → ' + (total - n) : total) + ' agents · ' + max + ' can leave';
    submit.disabled = !n || n > max || !!fresh.length;
    submit.textContent = !n ? 'Choose who leaves' : (to === 'desk' ? 'Send ' : 'Fire ') + n;
    submit.classList.toggle('remove', to === 'home');
    payload = { roster: view.roster, selected: [...leaving], remove: n, to };
    const held = gone.filter(p => p.protected && p.turns), lent = gone.filter(p => p.lent);
    el('.staff-details').innerHTML = `
      <h3>Who leaves?</h3>
      <ol>${view.ranked.map(p => `<li><button type="button" class="staff-who" data-key="${esc(p.key)}" aria-pressed="${leaving.has(p.key)}"${!leaving.has(p.key) && n >= max ? ' disabled' : ''}>
       <b>${esc(p.name)}</b><small>${esc(p.protected || (p.points / p.turns).toFixed(2) + ' pts/turn')}</small>
       <span>${p.lent ? 'From the office · ' : ''}${p.turns} turns · ${p.tasks} tasks · ${p.plans} adopted · ${p.fixes} objections conceded · ${p.tracks} tracks · ${p.votes} votes</span></button></li>`).join('')}</ol>
      <details><summary>How points are counted</summary><p>Lowest points per turn first. Completed task +5 · adopted proposal +4 · conceded objection raised +3 · published track +2 · vote on another proposal +1. This estimates contribution from recorded actions.</p></details>
      <h3>Where to?</h3>
      <div class="staff-to" role="group" aria-label="Where to?">
       <button type="button" data-to="desk" aria-pressed="${to === 'desk'}"><b>🪑 Back to a desk</b><span>Same agent, same conversation: it remembers everything and waits for you in the office.</span></button>
       <button type="button" data-to="home" aria-pressed="${to === 'home'}"><b>🚪 Out of the office</b><span>Its session ends. You can call it back from Former agents.</span></button>
      </div>
      ${max ? '' : '<p>At least two agents stay in a swarm.</p>'}
      ${fresh.length ? `<p>${esc(fresh.map(p => p.name).join(', '))}: no turn yet, so there is nothing to bring back to a desk.</p>` : ''}
      ${held.length ? `<p>⚠ ${esc(held.map(p => p.name + ' (' + p.protected.toLowerCase() + ')').join(', '))}: what is in progress goes back to the swarm.</p>` : ''}
      ${to === 'home' && lent.length ? `<p>⚠ ${esc(lent.map(p => p.name).join(', '))}: this closes the session you had lent to the swarm.</p>` : ''}`;
    el('ol').scrollTop = top;
    for (const b of dialog.querySelectorAll('.staff-who')) b.onclick = () => { const k = b.dataset.key; if (!leaving.delete(k)) leaving.add(k); error.textContent = ''; preview(); };
    for (const b of dialog.querySelectorAll('[data-to]')) b.onclick = () => { to = b.dataset.to; preview(); };
    if (focus) [...dialog.querySelectorAll('[data-key], [data-to]')].find(x => (x.dataset.key || x.dataset.to) === focus)?.focus({ preventScroll: true });
  }
  // First, the agents that are already open and free: one click chooses.
  // They come with all their memory.
  function drawOpen() {
    const box = el('.staff-open'), list = [...(view.sessions || [])].sort((a, b) => (b.machine === view.machine) - (a.machine === view.machine) || a.name.localeCompare(b.name));
    for (const k of picked) if (!list.some(a => a.key === k)) {
      picked.delete(k);
      error.textContent = 'This agent is not free: it is at work, at its usage limit, closed, or already in a swarm. Try again when it has finished.';
    }
    box.hidden = action.value !== 'hire' || !view.hire;
    const at = document.activeElement?.closest?.('.staff-pick')?.dataset.key;
    box.innerHTML = '<h3>Already open</h3>' + (list.length ? `<div>${list.map(a => `<button type="button" class="staff-pick" data-key="${esc(a.key)}" aria-pressed="${picked.has(a.key)}"${!picked.has(a.key) && picked.size >= view.hire ? ' disabled' : ''} title="${esc([a.name, a.machine, a.project].filter(Boolean).join(' · '))}">
      <canvas width="104" height="100" aria-hidden="true"></canvas><b>${esc(a.name)}</b><small>${esc(a.machine)}</small></button>`).join('')}</div>` : '<p>No free agent right now.</p>') + (picked.size ? '' : '<h3>Or a new one</h3>');
    list.forEach((a, i) => {
      const b = box.querySelectorAll('.staff-pick')[i], g = b.querySelector('canvas').getContext('2d');
      g.setTransform(4, 0, 0, 4, 0, 0);
      drawClawd(g, 13, 24, { pose: picked.has(a.key) ? 'wave' : 'stand', look: lookOf({ provider: a.provider }), t: 1 });
      b.onclick = () => { if (!picked.delete(a.key)) picked.add(a.key); error.textContent = ''; preview(); };
      if (a.key === at) b.focus({ preventScroll: true });
    });
  }
  function previewJoin() {
    const total = view.roster.length, n = picked.size, far = (view.sessions || []).filter(a => picked.has(a.key) && a.machine !== view.machine);
    for (const x of dialog.querySelectorAll('.staff-model, .staff-count')) x.hidden = true;
    count.disabled = true; // hidden: it must not hold the form back
    el('.staff-summary').textContent = total + ' → ' + (total + n) + ' agents · ' + view.hire + ' can be hired';
    submit.disabled = n > view.hire;
    submit.textContent = 'Add ' + n;
    submit.classList.remove('remove');
    payload = { roster: view.roster, selected: [], hire: n, keys: [...picked] };
    el('.staff-details').innerHTML = `<p>It stays in its own conversation and keeps its memory, model and permissions. Its turns arrive there${vg.name === name && vg.etat?.pause ? ' once the swarm resumes' : ''}.</p>${far.length ? `<p>⚠ ${esc(far.map(a => a.name).join(', '))}: the shared folder is on ${esc(view.machine)} and may be out of reach.</p>` : ''}`;
  }
  async function load() {
    el('fieldset').disabled = submit.disabled = true;
    try {
      const r = await api(url, 'GET');
      if (!r.ok) throw new Error((await r.text()).trim());
      view = await r.json();
      if (!view.hire) action.value = 'remove';
      el('fieldset').disabled = false;
      if (!asked) {
        asked = true;
        from.replaceChildren(...[...new Set([view.machine, ...(view.machines || [])])].map((m) => new Option(m + (m === view.machine ? ' (where the swarm runs)' : ''), m)));
        askModels();
      }
      preview();
    } catch (e) { error.textContent = e.message; }
  }
  action.onchange = () => { count.value = 1; preview(); };
  count.oninput = preview;
  form.onsubmit = async e => {
    e.preventDefault();
    if (pending || submit.disabled) return;
    pending = cancel.disabled = submit.disabled = el('fieldset').disabled = true;
    try {
      const before = vg.events.length;
      const r = await api(url, 'POST', payload);
      if (!r.ok) throw new Error((await r.text()).trim());
      dialog.close();
      const n = payload.hire || payload.remove;
      const total = payload.roster.length + (payload.hire ? n : -n), after = ' · ' + total + ' agents';
      const status = document.createElement('div');
      status.className = 'staff-result';
      status.setAttribute('role', 'status');
      status.textContent = (payload.keys ? 'Added ' + n : payload.hire ? 'Hired ' + n : staffLeft(view.ranked.filter(p => payload.selected.includes(p.key)).map(p => ({ name: p.name, to: payload.to, state: '' })))) + after;
      document.querySelector('.staff-result')?.remove();
      document.body.append(status);
      if (payload.to) staffFollow(url, payload.selected, status, after);
      else setTimeout(() => status.remove(), 5500);
      if (vg.name === name && vg.etat && !vg.etat.fini) {
        // A staffing decision is live, even when the viewer was replaying.
        // Keep events received during the POST so their animation still plays.
        if (!vg.live || !vg.play) { vgSeek(before); vg.live = vg.play = true; }
        if (!vg.office) document.querySelector('.vg-tabs [data-view="table"]')?.click();
        vgChoose('');
        $('vg-stage').scrollIntoView({ block: 'center', behavior: vgCalm.matches ? 'instant' : 'smooth' });
      }
      refreshed?.();
    } catch (e) {
      error.textContent = e.message;
      await load();
    } finally { pending = cancel.disabled = false; }
  };
  await load();
}

const staffLeft = (l) => l.map((d) => d.name + (d.to === 'desk'
  ? d.state === 'done' ? ' is back at its desk' : d.state ? ' could not get back to its desk (' + d.why + '). Try Rehire in Former agents' : ' is going back to its desk…'
  : d.state === 'failed' ? ' left the swarm, but its session stays open (' + d.why + ')' : d.state ? ' has left the office' : ' is leaving the office…')).join(' · ');
// The server ends or opens the sessions: say how it went.
async function staffFollow(url, keys, status, after) {
  let l = [];
  for (let i = 0; i < 110 && status.isConnected; i++) {
    try {
      const r = await api(url, 'GET');
      if (r.status === 404) break; // the swarm has ended
      if (r.ok) {
        const left = (await r.json()).left || [];
        l = keys.map((k) => left.findLast((d) => d.key === k)).filter(Boolean);
        if (l.length) status.textContent = staffLeft(l) + after;
        if (l.length === keys.length && l.every((d) => d.state)) break;
      }
    } catch (_) { /* asked again */ }
    await new Promise((done) => setTimeout(done, 1800));
  }
  setTimeout(() => status.remove(), l.some((d) => d.state === 'failed') ? 20e3 : 5500);
}

// ─── an open session dragged onto a swarm that runs ───
// While it is dragged, each open swarm is a place to drop it; the council room
// itself is one too. On a phone: Hire shows them first.
const JOIN_TYPE = 'application/x-clawd-agent';
let joinZone = null;
function staffDrag(e, key, name) {
  e.dataTransfer.clearData();
  e.dataTransfer.setData(JOIN_TYPE, key);
  e.dataTransfer.effectAllowed = 'copy';
  joinZone?.remove();
  const zone = joinZone = document.createElement('div');
  zone.className = 'join-zone'; zone.dataset.key = key;
  // Later: a page that changes during dragstart cancels the drag.
  setTimeout(async () => {
    try {
      const r = await api((vg.office ? '' : '../') + 'office', 'GET');
      if (!r.ok || joinZone !== zone) return;
      const d = await r.json(), free = d.agents.find((a) => a.key === key)?.available;
      const open = d.swarms.filter((w) => w.auto && !w.closed && !(w.members || {})[key]);
      if (!open.length) return;
      zone.innerHTML = open.map((w) => `<div class="join-spot${free ? '' : ' no'}" ${free ? `data-join="${esc(w.name)}"` : ''}><b>🐝 ${esc(w.name)}</b><span>${free ? 'Drop here to add ' + esc(name) : esc(name) + ' is not free right now'}</span></div>`).join('');
      if (free) document.body.classList.add('joining');
      document.body.append(zone);
    } catch (_) { /* no place to drop it */ }
  }, 0);
}
function joinSpot(e) {
  if (!joinZone || ![...(e.dataTransfer?.types || [])].includes(JOIN_TYPE) || !document.body.classList.contains('joining')) return null;
  const spot = e.target.closest?.('[data-join], .vg-main');
  const name = spot?.dataset.join || (spot && vg.etat && !vg.etat.fini ? vg.name : '');
  return name ? { spot, name } : null;
}
document.addEventListener('dragover', (e) => {
  const at = joinSpot(e);
  for (const x of document.querySelectorAll('.join-over')) if (x !== at?.spot) x.classList.remove('join-over');
  if (at) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; at.spot.classList.add('join-over'); }
});
document.addEventListener('drop', (e) => {
  const at = joinSpot(e); if (!at) return;
  e.preventDefault();
  const key = e.dataTransfer.getData(JOIN_TYPE);
  joinEnd(); manageStaff(at.name, null, key);
});
function joinEnd() {
  joinZone?.remove(); joinZone = null; document.body.classList.remove('joining');
  for (const x of document.querySelectorAll('.join-over')) x.classList.remove('join-over');
}
document.addEventListener('dragend', joinEnd);
