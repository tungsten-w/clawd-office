import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';

let server, browser, baseURL;
before(async () => {
  server = spawn('go', ['run', 'server.go'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: server.stdout });
  server.on('error', () => lines.close());
  for await (const line of lines) { baseURL = line; break; }
  assert.match(baseURL || '', /^http:\/\/127\.0\.0\.1:\d+$/, 'Demo server failed to start. Check Go in PATH.');
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
});
after(async () => { server?.stdin.end(); await browser?.close(); });

const UPLOADED = '/c/uploads/0a1b2c3d-voice.webm';
async function open(t, { width = 1366, provider = 'codex', audio = 'yes' } = {}) {
  const page = await browser.newPage({ baseURL, viewport: { width, height: 820 }, hasTouch: width < 500 });
  page.setDefaultTimeout(12000);
  const seen = { errors: [], uploads: [], sent: [], refuse: false };
  page.on('pageerror', e => seen.errors.push(e.stack));
  t.after(async () => { await page.close(); assert.deepEqual(seen.errors, []); });
  const a = { name: 'Iris', session_id: 'codex-1234', provider, state: 'idle', project: 'Atlas', cwd: '/demo', since: new Date().toISOString() };
  const mesh = { machines: [{ name: 'helium', online: true, agents: [a] }] };
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const events = (name, data) => route.fulfill({ contentType: 'text/event-stream', body: `event: ${name}\ndata: ${JSON.stringify(data)}\n\n` });
    if (path === '/mesh/events') return events('mesh', mesh);
    if (path === '/mesh') return route.fulfill({ json: mesh });
    if (path.endsWith('/events')) return events('conv', { messages: [], input: 'codex', audio });
    if (path.endsWith('/upload')) {
      if (seen.refuse) return route.fulfill({ status: 500, body: 'disk full' });
      seen.uploads.push([new URL(req.url()).search, req.postDataBuffer()]); return route.fulfill({ json: { path: UPLOADED } });
    }
    if (path.startsWith('/chat/') && req.method() === 'POST') { seen.sent.push(req.postDataJSON().text); return route.fulfill({ status: 202, json: {} }); }
    if (path === '/voice') return route.fulfill({ body: 'null', contentType: 'application/json' });
    if (/^\/(mesh\/talk|office|chat)\b/.test(path)) return route.fulfill({ json: path.endsWith('titles') ? {} : [] });
    return route.continue();
  });
  await page.goto('/dialogue/#helium/codex-1234');
  await page.waitForSelector('#form:visible');
  await page.waitForFunction(() => conv);
  return { page, seen };
}

for (const width of [1366, 390]) test('A recording goes to Codex as it is, at ' + width, async t => {
  const { page, seen } = await open(t, { width });
  await page.fill('#input', 'Look at this');
  await page.click('#tape');
  await page.waitForFunction(() => document.getElementById('tape-msg').textContent.startsWith('0:01'));
  assert.match(await page.innerText('#tape-msg'), /Recording your voice for Iris/);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 1, 'overflow ' + over);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tape-${width}.png` });
  await page.click(width > 500 ? '#form [type=submit]' : '#tape-send');
  await page.waitForSelector('#tape-bar', { state: 'hidden' });
  await page.waitForFunction(() => document.getElementById('input').value === '');
  await page.waitForSelector('.msg.out');
  assert.match(await page.innerText('.msg.out'), /Look at this\s+🎤 Voice message/);
  assert.deepEqual(seen.sent, ['Look at this\n' + UPLOADED]);
  const [search, body] = seen.uploads[0];
  assert.equal(search, '?name=voice.webm');
  assert.ok(body.length > 1000 && body.readUInt32BE(0) === 0x1a45dfa3, 'a WebM file');
});

test('A recording that does not leave is kept, and can be dropped', async t => {
  const { page, seen } = await open(t);
  seen.refuse = true;
  await page.click('#tape');
  await page.waitForFunction(() => document.getElementById('tape-msg').textContent.startsWith('0:01'));
  await page.click('#tape');
  await page.waitForFunction(() => /Not sent: disk full/.test(document.getElementById('tape-msg').textContent));
  seen.refuse = false;
  await page.click('#tape-send');
  await page.waitForSelector('#tape-bar', { state: 'hidden' });
  await page.waitForSelector('.msg.out');
  assert.equal(seen.sent.length, 1);
  await page.click('#tape');
  await page.waitForFunction(() => document.getElementById('tape-msg').textContent.startsWith('0:00'));
  await page.click('#tape-cancel');
  await page.waitForSelector('#tape-bar', { state: 'hidden' });
  assert.equal(seen.uploads.length, 1);
});

test('Only an agent that can hear gets one', async t => {
  const claude = await open(t, { provider: 'claude', audio: undefined });
  assert.ok(await claude.page.isHidden('#tape'));
  for (const [audio, why] of [['no', /cannot hear/], ['', /too old/]]) {
    const { page } = await open(t, { audio });
    await page.click('#tape');
    assert.match(await page.innerText('#notice'), why);
    assert.ok(await page.isHidden('#tape-bar'));
  }
});
