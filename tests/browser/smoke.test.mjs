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
  browser = await chromium.launch();
});
after(async () => {
  server?.stdin.end();
  await browser?.close();
});

for (const width of [1366, 390, 320]) test('Workspace at ' + width, async t => {
  const page = await browser.newPage({
    baseURL, viewport: {width, height: 820}, hasTouch: width < 500,
    reducedMotion: width === 320 ? 'reduce' : 'no-preference',
    colorScheme: width === 390 ? 'light' : 'dark',
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.goto('/?demo&desk', {waitUntil:'domcontentloaded'});
  await page.waitForSelector('canvas.scene');
  await fits();
  if (width === 320) assert.equal(await page.locator('.layout').evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.click('[data-mode="light"]');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  await page.click('#fs-btn');
  assert.equal(await page.isVisible('#stats'), false);
  await page.click('#fs-exit');
  await page.click('#mode-deco');
  assert.equal(await page.getAttribute('#mode-deco', 'aria-pressed'), 'true');
  await page.click('#mode-live');

  const machines = ['one','two'].map(name => ({
    name, online: true, agents: [{name:'API', state:'waiting', session_id:'abc', since:new Date().toISOString()}],
  }));
  await page.evaluate(m => renderRequests(m), machines);
  await page.locator('#requests a').last().focus();
  await page.evaluate(m => renderRequests(m.slice(1)), machines);
  assert.equal(await page.locator('#requests a:focus').getAttribute('href'), 'dialogue/#two/abc');
  await page.evaluate(() => renderRequests([]));
  assert.equal(await page.isVisible('#pending'), false);

  await page.click('.modes a[href="dialogue/"]');
  await page.waitForSelector('#search');
  await page.evaluate(m => onMesh({machines:m}), machines);
  await fits();
  await page.keyboard.press('Control+k');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'search');
  await page.fill('#search', 'API');
  await page.press('#search', 'Enter');
  assert.equal(await page.locator('.agent:focus').count(), 1);
  await page.fill('#search', 'two');
  await page.press('#search', 'Enter');
  await page.waitForURL('**/#two/abc');
  if (width < 500) await page.click('#back');
  await page.route('**/office/performance?*', route => route.fulfill({ json: {swarms:[]} }));
  await page.getByRole('link', {name:'Performance', exact:true}).click();
  await page.waitForSelector('#none');
  await fits();
});
