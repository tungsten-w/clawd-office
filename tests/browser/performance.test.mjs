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

const HOSTILE = '<img src=x onerror=alert(1)>', now = Date.now();
const member = (key, name, turns) => ({ key, name, model: 'claude · opus', machine: 'helium', turns });
const gain = (key, kind, points, ago) => ({ t: now - ago * 60e3, key, kind, points, n: 1, text: '' });
const swarm = (gains) => ({ swarms: [{ name: 'villa', closed: false }], swarm: { name: 'villa', created: now - 3600e3, closed: 0, turns: 9, max: 20, done: 1, tasks: 2, members: [member('a', 'Ada', 4), member('b', 'Bob', 4), member('c', HOSTILE, 1)], gains } });

test('The most efficient member changes live', async () => {
  const page = await browser.newPage({ baseURL }), first = [gain('a', 'task', 5, 30), gain('b', 'vote', 1, 20), gain('c', 'task', 5, 9)];
  let answer = swarm(first);
  await page.route('**/office/epingles', (r) => r.fulfill({ json: [] }));
  await page.route('**/office/performance*', (r) => (answer ? r.fulfill({ json: answer }) : r.abort()));
  await page.goto('/performance/');
  const hero = (name) => page.waitForFunction((n) => document.getElementById('hero').textContent === n, name, { timeout: 8000 });
  await hero('Ada');
  assert.match(await page.locator('.race li').last().textContent(), /<img.*only 1 turn/, 'a ratio over one turn does not lead');
  assert.equal(await page.locator('.race img, table img').count(), 0);
  answer = swarm([...first, gain('b', 'task', 5, 2), gain('b', 'plan', 4, 1)]);
  await hero('Bob');
  assert.equal(await page.locator('.race .lead b').textContent(), 'Bob');
  answer = null;
  await page.waitForSelector('#all.stale');
  await hero('Bob'); // the last figures stay
  await page.close();
});

test('What an agent tells the user stays pinned until it is answered', async () => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 800 } }), sent = [];
  let pins = [{ id: 'one', from: 'helium/a', name: 'Ada', swarm: 'villa', text: '<b>Sign in</b> on https://a.example/x?y=1, please', created: new Date().toISOString() }];
  await page.route('**/office/epingles', (r) => r.fulfill({ json: pins }));
  await page.route('**/office/epingles/*', (r) => {
    sent.push(r.request().postDataJSON().texte);
    if (sent.length === 1) return r.fulfill({ status: 422, body: 'Ada is no longer online' });
    pins = []; return r.fulfill({ status: 204 });
  });
  await page.goto('/usage/');
  await page.waitForSelector('.pins li');
  assert.match(await page.title(), /^\(1\) /);
  assert.equal(await page.locator('.pin-text b').count(), 0);
  assert.equal(await page.getAttribute('.pin-text a', 'href'), 'https://a.example/x?y=1');
  await page.getByRole('button', { name: 'Answer' }).click();
  await page.keyboard.type('It is done');
  await page.waitForTimeout(3300); // a refresh keeps the draft
  await page.keyboard.press('Enter');
  await page.getByText('Ada is no longer online').waitFor();
  assert.equal(await page.locator('.pins textarea').inputValue(), 'It is done');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.pins', { state: 'hidden' });
  assert.deepEqual(sent, ['It is done', 'It is done']);
  assert.doesNotMatch(await page.title(), /^\(/);
  await page.close();
});
