import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';

let server, browser, baseURL;
before(async () => {
  server = spawn('go', ['run', 'server.go'], { stdio: ['pipe', 'pipe', 'inherit'] });
  for await (const line of createInterface({ input: server.stdout })) { baseURL = line; break; }
  browser = await chromium.launch();
});
after(async () => { server?.stdin.end(); await browser?.close(); });

test('Every rage of UNSENSORED plays to its end and leaves the story alone', async () => {
  const page = await browser.newPage({ baseURL }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/rage/');
  const got = await page.evaluate(() => {
    const b = vg.bots.get('UNSENSORED'), c = document.createElement('canvas').getContext('2d'), out = {};
    let clock = performance.now(); performance.now = () => clock;
    const story = () => JSON.stringify([[...vg.S.props], [...vg.S.tasks], [...vg.S.dents], [...vg.S.rel], vg.S.closed, vg.at, vg.until, vg.events]);
    for (const kind of kinds) {
      play(kind); const was = story(), started = !!(b.rage || b.trip || b.slam); let s = 0, moved = false, seated = true;
      for (; s < 60; s += 0.033) {
        clock += 33; vgFeelTick(0.033, clock, clock / 1000); vgScene(c, clock / 1000, clock, 0.033);
        moved ||= !!(vg.wreck || vg.flying.length || b.x !== b.seat[0] || b.slam?.hits || b.rage?.kind === 'fire');
        if (b.chairless > 0 || vg.wreck?.kind === 'split') seated = false;
        if (!b.rage && !b.trip && !b.slam && !vg.wreck && !vg.flying.length && !(b.chairless > 0)) break;
      }
      out[kind] = { started, moved, seated, over: s < 60, back: b.x === b.seat[0] && b.y === b.seat[1], same: story() === was };
    }
    // By itself, in a swarm: often, and the others are never held back.
    vg.gallery = false; vgCalmDown(); let acts = 0, busy = false; const was = story(), seen = new Set();
    for (let s = 0; s < 600; s += 0.033) {
      clock += 33; vgFeelTick(0.033, clock, clock / 1000);
      const on = !!(b.rage || b.trip || b.slam); if (on && !busy) { acts++; seen.add(b.raged); } busy = on;
    }
    const same = story() === was, others = [...vg.bots.values()].every((o) => o === b || !o.raged);
    vg.etat.pause = true; vgCalmDown(); b.trip = b.slam = null; let paused = 0;
    for (let s = 0; s < 60; s += 0.033) { clock += 33; vgFeelTick(0.033, clock, clock / 1000); if (b.rage || b.trip || b.slam) paused++; }
    return { out, acts, seen: seen.size, same, others, paused, total: kinds.length };
  });
  for (const [kind, r] of Object.entries(got.out)) {
    assert.ok(r.started && r.moved && r.over && r.back && r.same, `${kind}: ${JSON.stringify(r)}`);
    assert.equal(r.seated, !['chair', 'split'].includes(kind), `${kind}: it stands without its chair or the table`);
  }
  assert.ok(got.acts > 25 && got.seen > got.total / 2, `${got.acts} rages in ten minutes`);
  assert.ok(got.same && got.others && !got.paused);
  assert.deepEqual(errors, []);
  await page.close();
});

test('The office and the dialogue page load the rages', async () => {
  for (const url of ['/?demo', '/dialogue/']) {
    const page = await browser.newPage({ baseURL }), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    assert.equal(await page.evaluate(() => typeof vgRageTick + typeof vgScene), 'functionfunction');
    if (url === '/?demo') { // in the council room of the office, each of them for a moment
      await page.waitForFunction(() => vg.set && rooms.get('office'));
      await page.evaluate(async () => {
        vg.gallery = true; vg.name = 'test'; vg.first = false; vg.S = vgFresh();
        vg.etat = { nom: 'test', machine: 'demo', tours: 1, max: 9, cout: 0, membres: ['', 'unsensored', 'codex'].map((look, i) => ({ nom: 'M' + i, sid: 'm' + i, look, eveille: true })) };
        vgPeople(); for (const b of vg.bots.values()) b.arrival = null;
        for (const kind of Object.keys(RAGES)) {
          vgCalmDown(); for (const b of vg.bots.values()) { b.trip = b.slam = b.feel = null; [b.x, b.y] = b.seat; }
          if (!vgRageStart(vg.bots.get('M1'), kind)) throw new Error(kind + ' did not start');
          await new Promise((r) => setTimeout(r, 900));
        }
      });
    }
    await page.waitForTimeout(800);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
