// The short ways: Ctrl+K on every page, the agents to go back to, long briefs folded.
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

const now = new Date().toISOString(), long = 'Read every file of the project and write down what is slow. '.repeat(12);
const agents = [{session_id:'s1',name:'atlas-1',state:'waiting',project:'Atlas',cwd:'/p',since:now},{session_id:'s2',name:'Busy',state:'working',tool:'Bash',project:'Zed',cwd:'/z',since:now}];
const mesh = {machines:[{name:'helium',title:'helium',self:true,online:true,agents}]};
const board = {agents:[],messages:[],swarms:[{name:'villa',goal:long,created:now,lead_name:'Iris',members:{},tasks:[{id:1,text:long},{id:2,text:'Short',done:true,by_name:'Iris',result:'All good'}]}]};
async function open(t, width) {
  const page = await browser.newPage({ baseURL, viewport: { width, height: 820 }, hasTouch: width < 500 }), errors = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.stack));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  const tool = (a, name) => ({kind:'tool',machine:'helium',t:now,agent:{...a,state:'working',tool:name}});
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/journal') return route.fulfill({json:[tool(agents[1],'Read'),tool(agents[1],'Edit'),tool(agents[0],'Bash'),tool(agents[1],'Bash')]});
    if (path === '/office') return route.fulfill({json:board});
    if (path === '/usage.json') return route.fulfill({json:{version:1,accounts:[],days:[],hours:[],detail:[],series:{},generated_at:now}});
    if (path === '/voice') return route.fulfill({body:'null',contentType:'application/json'});
    if (path === '/deco') return route.fulfill({json:{rooms:{}}});
    if (path.endsWith('/titles')) return route.fulfill({json:{s1:'Réparer le portail'}});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:[]});
    return route.continue();
  });
  return page;
}

for (const width of [1366,390]) test('Any agent, page or action in a few letters at ' + width, async t => {
  const page = await open(t, width);
  for (const at of ['/', '/usage/', '/performance/', '/dialogue/#agents']) {
    await page.goto(at);
    await page.keyboard.press('Control+k');
    await page.waitForFunction(() => /Réparer le portail/.test(document.querySelector('.palette li')?.textContent)); // who waits comes first
    assert.equal(await page.getAttribute('.palette li', 'aria-selected'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('.palette'), false);
  }
  await page.goto('/usage/');
  await page.click('.pal-open');
  await page.waitForSelector('.palette li:has-text("portail")');
  await page.keyboard.type('reparer'); // no accent needed
  await page.keyboard.press('Enter');
  await page.waitForURL('**/dialogue/#helium/s1');
  // Also from the message being written, which stays.
  await page.waitForSelector('#thread:not([hidden])');
  await page.fill('#input', 'Draft');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('new swarm');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#roster[open]');
  await page.click('#roster-close');
  await page.goto('/');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('new session');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#nouveau:not([hidden])');
  assert.equal(await page.inputValue('#new-machine'), 'helium');
  assert.equal(await page.evaluate(() => store.get('dialogue-drafts', {})['helium/s1']), 'Draft');
});

test('Agents to go back to, folded briefs, one log line for a run of tools', async t => {
  const page = await open(t, 1366);
  await page.goto('/dialogue/');
  await page.waitForSelector('#home-agents .directory-agent');
  assert.match(await page.innerText('#home-agents .directory-agent:first-child'), /Réparer le portail|atlas-1/);
  // The room follows the clock: one light at noon and midnight, two mixed in between.
  const light = await page.evaluate(() => [0, 7, 12, 18, 20, 23.9].map((h) => { const { a, b, k } = roomLight(h); return `${a}>${b} ${k}`; }));
  assert.deepEqual(light, ['night>night 0', 'night>dawn 0.5', 'day>day 0', 'day>dusk 0.5', 'dusk>night 0.5', 'night>night 0']);
  await page.waitForFunction(() => [...document.querySelectorAll('#room img')].every((i) => i.complete && i.naturalWidth === 480));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector('.list > #room', { state: 'visible' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.waitForSelector('#empty > #room', { state: 'visible' });
  await page.goto('/dialogue/#swarms');
  const brief = page.locator('.t-long').first();
  await brief.waitFor();
  const small = (await brief.boundingBox()).height;
  await brief.locator('summary').click();
  assert.ok((await brief.boundingBox()).height > small * 2);
  await page.evaluate(() => { delete $('team-body').dataset.html; renderTeam(); });
  assert.ok((await brief.boundingBox()).height > small * 2, 'a refresh folds what is being read');
  await page.goto('/');
  await page.waitForFunction(() => document.getElementById('conn').textContent === 'demo');
  await page.evaluate(() => { feedEl.replaceChildren(); loadJournal(); }); // the demo does not load it
  await page.waitForFunction(() => document.querySelectorAll('#feed li').length >= 3);
  assert.equal(await page.textContent('#feed li:nth-last-child(3) .n'), ''); // the last one, after someone else
  assert.match(await page.innerText('#feed li:last-child'), /Busy.*Edit ×2/s);
  // What is not a tool has its own line, and breaks nothing.
  await page.evaluate(() => feedEvent({ kind: 'idle', machine: 'helium', agent: { session_id: 's1', name: 'atlas-1', state: 'idle' } }));
  assert.match(await page.innerText('#feed li:first-child'), /atlas-1.*coffee break/s);
});

for (const width of [1366,390]) test('Local AI has its own menu and finds its machine at ' + width, async t => {
  const page = await open(t, width), sent = [];
  const machine = (name, self) => ({name,title:name,self,online:true,agents:self ? agents : []});
  const two = {machines:[machine('helium',true),machine('bismuth',false)]};
  const all = (...ok) => ['claude','qwen4','unsensored'].map(id => ({id,name:id === 'unsensored' ? 'UNSENSORED' : id,ok:ok.includes(id)}));
  let there = all('claude','qwen4','unsensored');
  await page.route('**/mesh', r => r.fulfill({json:two}));
  await page.route('**/mesh/events', r => r.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(two)+'\n\n'}));
  await page.route('**/mesh/talk/*/new', r => {
    if (r.request().method() === 'POST') { sent.push([r.request().url().split('/').at(-2), r.request().postDataJSON().agent]); return r.fulfill({status:500,body:'stop here'}); }
    return r.fulfill({json:{agents:r.request().url().includes('bismuth') ? there : all('claude'),dirs:['/w'],waiting:[]}});
  });
  await page.route('**/new/folder?*', r => r.fulfill({json:{path:'/w',exists:true,dirs:[],trusted:{}}}));
  for (const at of ['/usage/','/performance/','/']) { await page.goto(at); assert.equal(await page.locator('#mode-local').count(), 1); }
  await page.click('#mode-local');
  await page.waitForFunction(() => document.getElementById('new-machine')?.value === 'bismuth');
  await page.waitForSelector('#new-agents [data-agent=unsensored][aria-checked=true]');
  assert.equal(await page.innerText('#new-t'), 'Local AI');
  assert.deepEqual(await page.locator('#new-agents [data-agent]').evaluateAll(l => l.map(b => b.dataset.agent)), ['unsensored','qwen4']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.ok(await page.evaluate(() => document.getElementById('mode-local').scrollHeight < 45), 'the menu is on one line');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('#new-agents [data-agent]')).color), 'rgb(255, 255, 255)');
  await page.click('#new-agents [data-agent=unsensored]');
  await page.waitForFunction(() => document.getElementById('new-go').textContent === 'Start UNSENSORED');
  if (process.env.SCREENSHOTS) await page.screenshot({path:process.env.SCREENSHOTS + '/local-' + width + '.png'});
  await page.click('#new-go');
  await page.waitForFunction(() => document.getElementById('new-err').textContent === 'stop here');
  assert.deepEqual(sent, [['bismuth','unsensored']]);
  await page.click('#new-no');
  // The other agents stay in New session, and an old OFFICE says how to update.
  await page.evaluate(() => document.getElementById('new').click());
  await page.waitForSelector('#new-agents [data-agent=claude]');
  assert.equal(await page.locator('#new-agents [data-agent]').count(), 1);
  await page.click('#new-no');
  there = all('claude','qwen4').slice(0, 2);
  await page.click('#mode-local');
  await page.waitForSelector('#new-agents [data-agent=unsensored]:disabled');
  await page.waitForFunction(() => /too old on bismuth to start UNSENSORED/.test(document.getElementById('new-wait').textContent));
});
