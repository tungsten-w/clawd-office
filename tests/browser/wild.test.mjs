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

test('UNSENSORED runs, shouts and burns its desk, Qwen4 does not', async () => {
  const page = await browser.newPage({ baseURL }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?demo&chibis');
  await page.waitForFunction(() => rooms.get('office')?.bots.size > 5);
  const got = await page.evaluate(() => {
    const room = rooms.get('office'), base = [...room.bots.values()][0].agent, g = document.createElement('canvas').getContext('2d');
    const life = (brain, state) => {
      const b = new Bot(room, { ...base, session_id: 'test-' + brain, brain, provider: 'opencode', state, label: {} });
      let fastest = 0, walked = 0, seated = 0, loud = 0, ticks = 0; const said = new Set(), kinds = new Set();
      for (let t = 1; t < 600; t += 1 / 20) {
        const { x, y } = b, moving = b.path.length > 0; b.tick(1 / 20, t); b.draw(g, t);
        if (moving) { walked++; fastest = Math.max(fastest, Math.hypot(b.x - x, b.y - y) * 20); }
        if (b.shout(t)) { said.add(b.shout(t)); loud++; }
        ticks++;
        if (b.seated) seated++;
        if (b.act) kinds.add(b.act.kind);
      }
      room.bots.set(b.id, b); const fire = room.desks.filter((d) => room.burning(d, 1)).length, always = room.desks.some((d) => room.burning(d, 20)); if (fire) room.drawDeskFire(g, room.desks[b.deskIdx], 1);
      room.bots.delete(b.id); b.release();
      return { fastest: Math.round(fastest), walked, seated, fire, always, loud: loud / ticks, kinds: [...kinds], said: said.size, zoomies: kinds.has('zoomies') };
    };
    const lines = [...WILD_SHOUTS, ...WILD_WINDOW, ...Object.values(WILD_TALKS).flat(2)];
    const wild = { agent: { brain: 'unsensored' } }, other = (brain) => ({ agent: { brain } });
    for (const [id, b] of room.bots) if (isWild(b)) room.bots.delete(id); // the one of the demo
    room.poiTaken.clear(); // the others stand still meanwhile: they would keep the windows
    return { sleeping: life('unsensored', 'sleeping'), wild: life('unsensored', 'idle'), work: life('unsensored', 'working'), waiting: life('unsensored', 'waiting'), qwen: life('qwen4-35b-a3b', 'idle'), missing: [...new Set(lines.flatMap((l) => [...norm(l)]))].filter((c) => !FONT[c]),
      twin: WILD_TALKS.twin.includes(pickDialogue(room, wild, other('qwen4-35b-a3b'))), first: WILD_TALKS.first.includes(pickDialogue(room, wild, other(''))), second: WILD_TALKS.second.includes(pickDialogue(room, other(''), wild)) };
  });
  assert.ok(got.wild.walked && got.qwen.walked);
  assert.ok(got.wild.fastest >= 1.8 * got.qwen.fastest, 'twice as fast');
  assert.ok(got.wild.said > 20 && got.wild.loud < 0.35, 'it talks, not all the time');
  assert.ok(got.wild.zoomies && got.wild.fire === 1 && !got.wild.always);
  assert.ok(got.wild.kinds.includes('window') && !got.sleeping.kinds.some((k) => /sleep/i.test(k)), `it looks at the city and never naps: ${got.wild.kinds} / ${got.sleeping.kinds}`);
  assert.ok(got.work.zoomies && got.work.seated, 'at work, it types and runs in turns');
  assert.ok(!got.waiting.said && !got.waiting.zoomies, 'it stops to wait for an answer');
  assert.ok(!got.qwen.said && !got.qwen.zoomies && !got.qwen.fire);
  assert.deepEqual(got.missing, [], 'the pixel font has every character');
  assert.ok(got.twin && got.first && got.second);
  assert.deepEqual(errors, []);
  await page.close();
});
