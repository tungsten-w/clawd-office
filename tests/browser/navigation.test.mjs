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

async function open(t, width = 1366) {
  const page = await browser.newPage({ baseURL, viewport: { width, height: 820 }, hasTouch: width < 500 });
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(30000);
  const errors = [];
  await page.route('**/office/epingles', r => r.fulfill({json: []}));
  page.on('pageerror', e => errors.push(e.stack));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
  t.after(async () => { await page.close(); assert.deepEqual([...new Set(errors)], []); });
  return page;
}

const CLAUDE = ['sonnet','haiku','opus'].map(id => ({provider:'claude',id,name:id}));

async function checkWidth(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 1, 'Horizontal overflow on ' + page.url() + ': ' + overflow + 'px');
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/' + page.viewportSize().width + new URL(page.url()).pathname.split('/')[1] + (new URL(page.url()).hash || 'office').replace(/[^a-z0-9#-]/gi, '_') + '.png'});
}

for (const width of [1366,390]) test('Navigation and recipient guard at ' + width, async t => {
  const page = await open(t,width);
  const a = {name:'Iris',session_id:'test-1234',state:'waiting',project:'Atlas',label:{boss:true},cwd:'/demo',since:new Date().toISOString()};
  const mesh = {machines:[{name:'helium',online:true,agents:[a]}]};
  const office = {agents:[{...a,key:'helium/test-1234',machine:'helium'}],swarms:[{name:'Atlas',lead_name:'Iris',members:{},goal:'Review'}],messages:[]};
  const sent = [];
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (path === '/office/message') {sent.push(req.postDataJSON());return route.fulfill({status:204});}
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/usage.json') return route.fulfill({json:{version:1,accounts:[],days:[],hours:[],detail:[],series:{},generated_at:new Date().toISOString()}});
    if (path === '/office') return route.fulfill({json:office});
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path === '/deco') return route.fulfill({json:{rooms:{}}});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/?demo');
  await page.waitForSelector('canvas.scene');
  await checkWidth(page);
  await page.click('#mode-agents');
  await page.waitForSelector('.directory-agent');
  await checkWidth(page);
  await page.click('a[href="#waiting"]');
  assert.match(await page.innerText('#directory-body'),/Iris/);
  await page.click('#former-open');
  await page.waitForSelector('#former');
  await page.click('#fm-back');
  await page.waitForURL('**/#agents');
  await page.click('#mode-swarms');
  await page.waitForSelector('#team-body .t-card');
  await checkWidth(page);
  await page.click('#swarm-open');
  await page.waitForSelector('dialog[open]');
  await page.click('#roster-close');
  await page.click('#history-open');
  await page.waitForSelector('#recap');
  await page.click('#rc-back');
  await page.waitForURL('**/#swarms');
  await page.click('#mode-dialogue');
  await page.waitForSelector('#agents .agent');
  await checkWidth(page);
  await page.click('.list a[href="#messages"]');
  await page.waitForSelector('#team-to');
  await checkWidth(page);
  await page.fill('#team-text','Private draft');
  for (const recipient of ['helium/test-1234','projet:Atlas','essaim:Atlas']) {
    await page.selectOption('#team-to',recipient);
    await page.evaluate(() => { teamData.agents=[];teamData.swarms=[];renderTeam(); });
    assert.equal(await page.inputValue('#team-to'),'');
    assert.equal(await page.isDisabled('#team-send'),true);
    await page.evaluate(() => $('team-form').requestSubmit());
    await page.evaluate(() => pollTeam());
    assert.equal(await page.inputValue('#team-to'),'');
  }
  assert.deepEqual(sent,[]);
  assert.equal(await page.inputValue('#team-text'),'Private draft');
  await page.selectOption('#team-to','tous');
  await page.click('#team-send');
  await page.waitForFunction(() => document.getElementById('team-text').value === '');
  assert.deepEqual(sent,[{a:'tous',texte:'Private draft'}]);
  await page.click('#mode-usage');
  await page.waitForSelector('#usage .box');
  await checkWidth(page);
});

for (const width of [1366,390]) test('A swarm starts on the chosen machine at ' + width, async t => {
  const page = await open(t,width);
  const mesh = {machines:[{name:'helium',self:true,online:true,agents:[]},{name:'neon',title:'neon',online:true,agents:[]},{name:'xenon',online:false,agents:[]},{name:'argon',online:true,agents:[]}]};
  const lists = {'':[...CLAUDE,{provider:'codex',id:'gpt-here',name:'GPT here'}],neon:[...CLAUDE,{provider:'codex',id:'gpt-neon',name:'GPT neon'}],argon:CLAUDE};
  const sent = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:{agents:[],swarms:[],messages:[]}});
    if (path === '/office/modeles') return route.fulfill({json:lists[url.searchParams.get('machine') || '']});
    if (path === '/office/essaims') {sent.push(req.postDataJSON());return route.fulfill({status:204});}
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.endsWith('/direct')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#swarms');
  await page.waitForFunction(() => lastMesh);
  await page.click('#swarm-open');
  assert.deepEqual(await page.$$eval('#l-machine option', l => l.map(o => o.value)),['helium','neon','argon']);
  assert.equal(await page.inputValue('#l-machine'),'helium');
  await page.waitForSelector('#l-seats option[value="codex:gpt-here"]',{state:'attached'});
  await page.selectOption('#l-machine','argon');
  await page.waitForFunction(() => document.querySelector('#l-seats [data-p=codex] .a-note').textContent === 'No Codex on argon: placed on helium');
  await page.selectOption('#l-machine','neon');
  await page.waitForSelector('#l-seats option[value="codex:gpt-neon"]',{state:'attached'});
  await page.waitForFunction(() => document.querySelector('#l-seats [data-p=codex] select').value === 'codex:gpt-neon');
  assert.match(await page.locator('#l-seats option[value="codex:gpt-here"]').textContent(),/ · on helium$/);
  await checkWidth(page);
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/swarm-machine-' + width + '.png'});
  await page.fill('#l-goal','A villa');
  await page.fill('#l-name','villa');
  await page.click('#roster-go');
  await page.waitForFunction(() => !document.getElementById('roster').open);
  assert.equal(sent.length,1);
  assert.equal(sent[0].machine,'neon');
  assert.ok(sent[0].sieges.some(s => s.model === 'gpt-neon'));
});

test('A machine that is too old cannot start a swarm', async t => {
  const page = await browser.newPage({ baseURL });
  t.after(() => page.close());
  const mesh = {machines:[{name:'helium',self:true,online:true,agents:[]},{name:'neon',online:true,agents:[]}]};
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/office') return route.fulfill({json:{agents:[],swarms:[],messages:[]}});
    if (path === '/office/modeles') return url.searchParams.get('machine') ? route.fulfill({status:501,body:'too old'}) : route.fulfill({json:CLAUDE});
    return route.continue();
  });
  await page.goto('/dialogue/#swarms');
  await page.waitForFunction(() => lastMesh);
  await page.click('#swarm-open');
  await page.waitForFunction(() => !document.getElementById('roster-go').disabled);
  await page.selectOption('#l-machine','neon');
  await page.waitForSelector('#l-machine-note pre');
  assert.match(await page.innerText('#l-machine-note'),/too old on neon to start swarms/);
  assert.equal(await page.isDisabled('#roster-go'),true);
  await page.selectOption('#l-machine','helium');
  await page.waitForFunction(() => !document.getElementById('roster-go').disabled);
});

for (const width of [1366,390]) test('Each agent comes from its own machine at ' + width, async t => {
  const page = await open(t,width);
  const names = ['gallium','bismuth','chlorine','oxygen'];
  const mesh = {machines:names.map(name => ({name,title:name,self:name === 'gallium',online:true,agents:[]}))};
  const codex = {provider:'codex',id:'gpt-x',name:'GPT X'}, open_ = {provider:'opencode',id:'opencode/deepseek-new',name:'DeepSeek',brain:'deepseek'};
  const lists = {'':[...CLAUDE,codex,open_],gallium:[...CLAUDE,codex,open_],bismuth:[...CLAUDE,codex,open_],chlorine:[...CLAUDE,open_],oxygen:CLAUDE};
  const sent = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:{agents:[],swarms:[],messages:[]}});
    if (path === '/office/modeles') return route.fulfill({json:lists[url.searchParams.get('machine') || '']});
    if (path === '/office/essaims') {sent.push(req.postDataJSON());return route.fulfill({status:204});}
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.endsWith('/direct')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#swarms');
  await page.waitForFunction(() => lastMesh);
  await page.click('#swarm-open');
  await page.waitForFunction(() => document.querySelectorAll('.o-card').length === 6 && !document.querySelector('#l-cards').textContent.includes('checking'));
  // Nothing chosen: all from the machine of the swarm.
  assert.equal(await page.locator('.o-card.same').count(),6);
  const of = async (who, m) => page.selectOption(`select[aria-label="Machine of ${who}"]`, m);
  assert.equal(await page.innerText('#l-tally'),'all on gallium');
  assert.equal(await page.isVisible('#l-cards'),false);
  await page.click('#l-origins-t');
  await of('Claude 1','oxygen');
  await of('Codex 2','bismuth');
  await of('OpenCode 1','chlorine');
  assert.equal(await page.locator('.o-card.same').count(),3);
  assert.match(await page.innerText('#l-tally'),/^3 elsewhere/);
  // A machine without Codex cannot lend one.
  assert.equal(await page.$eval('select[aria-label="Machine of Codex 1"] option[value="oxygen"]', o => o.disabled && o.textContent.includes('no Codex')),true);
  await checkWidth(page);
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/origins-' + width + '.png'});
  if (process.env.SCREENSHOTS) { await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await page.waitForTimeout(400); await page.screenshot({path: process.env.SCREENSHOTS + '/dark-' + width + '.png'}); }
  await page.fill('#l-goal','A villa');
  await page.fill('#l-name','villa');
  await page.click('#roster-go');
  await page.waitForFunction(() => !document.getElementById('roster').open);
  const got = sent[0].sieges.map(s => [s.provider,s.machine,s.count].join(' ')).sort();
  assert.deepEqual(got,['claude  1','claude oxygen 1','codex  1','codex bismuth 1','opencode  1','opencode chlorine 1']);
  // The steppers, a second model, and what is explained on demand.
  // Spread, then back together.
  await page.evaluate(() => openSwarm());
  await page.waitForFunction(() => document.querySelectorAll('.o-card').length === 6 && !document.querySelector('#l-cards').textContent.includes('checking'));
  assert.equal(await page.isVisible('#l-cards'),false); // folded again
  await page.click('#l-tally');
  await page.click('#l-spread');
  assert.ok(await page.locator('.o-card:not(.same)').count() >= 3);
  await page.click('#l-gather');
  assert.equal(await page.locator('.o-card.same').count(),6);
  await page.click('button[aria-label="One more Claude"]');
  await page.click('button[aria-label="One less Codex"]');
  await page.fill('input[aria-label="Number of OpenCode agents"]','4');
  await page.press('input[aria-label="Number of OpenCode agents"]','Enter');
  assert.equal(await page.locator('.o-card').count(),8);
  await page.selectOption('select[aria-label="Claude model"]','+');
  assert.equal(await page.locator('#l-seats [data-p=claude]').count(),2);
  assert.equal(await page.innerText('#swarm-size'),'9 agents');
  await page.locator('button[aria-label="One less Claude"]').nth(1).click();
  assert.equal(await page.locator('#l-seats [data-p=claude]').count(),1);
  assert.equal(await page.innerText('#roster-total'),'none free');
  assert.match(await page.innerText('#roster-groups'),/No open session/);
  assert.equal(await page.isVisible('#l-note'),false);
  await page.click('[aria-controls="l-note"]');
  assert.equal(await page.isVisible('#l-note'),true);
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/settings-' + width + '.png'});
});

test('The swarm form: two columns, one under 800 px, folded sections that say what they hold', async t => {
  const page = await open(t,1920);
  const mesh = {machines:['gallium','bismuth'].map(name => ({name,title:name,self:name === 'gallium',online:true,agents:[]}))};
  const agents = Array.from({length:9},(_,i) => ({key:'gallium/s'+i,name:'free-'+i,machine:'gallium',project:'p',provider:i % 2 ? 'codex' : 'claude',available:true}));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:{agents,swarms:[],messages:[]}});
    if (path === '/office/modeles') return route.fulfill({json:[...CLAUDE,{provider:'codex',id:'gpt-x',name:'GPT X'},{provider:'opencode',id:'opencode/a',name:'A'}]});
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#swarms');
  await page.waitForFunction(() => lastMesh);
  await page.click('#swarm-open');
  await page.waitForFunction(() => document.querySelector('#roster-total').textContent === '9 free' && document.querySelector('#l-tally').textContent === 'all on gallium');
  const look = () => page.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect(), body = document.querySelector('.roster-body');
    return {width:box('#roster').width, columns:box('#roster-new').left > box('#l-goal').right, below:box('#roster-new').top > box('#l-max').bottom,
      scroll:body.scrollHeight - body.clientHeight, wide:body.scrollWidth - body.clientWidth, head:box('#roster header').top, foot:innerHeight - box('#roster footer').bottom};
  });
  const shot = async n => { if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/layout-' + n + '.png'}); };
  // 1080p, less the bars of the browser.
  for (const [w,h] of [[1920,1080],[1920,920],[800,820]]) {
    await page.setViewportSize({width:w,height:h});
    const l = await look();
    assert.ok(l.columns && l.width <= 960 && l.wide <= 0, w + ' ' + JSON.stringify(l));
    if (w === 1920) assert.ok(l.scroll <= 0 && l.width === 960, JSON.stringify(l));
    await shot(w + 'x' + h);
  }
  for (const w of [799,390]) {
    await page.setViewportSize({width:w,height:820});
    const l = await look();
    assert.ok(await page.$$eval('#roster .fold', l => l.every(b => b.offsetHeight < 32)), 'a header on two lines');
    assert.ok(l.below && !l.columns && l.wide <= 0, w + ' ' + JSON.stringify(l));
    await shot(w);
  }
  // With everything unfolded only the middle scrolls.
  await page.setViewportSize({width:1366,height:600});
  await page.click('#l-origins-t');
  await page.locator('#roster .member',{hasText:'free-0'}).click();
  assert.equal(await page.innerText('#roster-total'),'1 of 9 chosen');
  await page.evaluate(() => { document.querySelector('.roster-body').scrollTop = 1e4; });
  const l = await look();
  assert.ok(l.scroll > 0 && l.head >= 0 && l.foot >= 0, JSON.stringify(l));
  await page.setViewportSize({width:1920,height:1080}); await page.waitForTimeout(200); await shot('unfolded');
});

for (const width of [1366,390]) test('What the machine of the swarm lacks comes from another one at ' + width, async t => {
  const page = await open(t,width);
  const names = ['gallium','bismuth','chlorine','oxygen'];
  const mesh = {machines:names.map(name => ({name,title:name,self:name === 'gallium',online:true,agents:[]}))};
  const codex = {provider:'codex',id:'gpt-x',name:'GPT X'}, own = {provider:'codex',id:'gpt-own',name:'GPT own'}, deep = {provider:'opencode',id:'opencode/deepseek-new',name:'DeepSeek',brain:'deepseek'};
  const lists = {'':[...CLAUDE,codex,deep],bismuth:[codex,own],chlorine:[...CLAUDE,deep],oxygen:CLAUDE};
  const sent = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, m = url.searchParams.get('machine') || '';
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:{agents:[],swarms:[],messages:[]}});
    if (path === '/office/modeles') { if (m === 'chlorine') await new Promise(r => setTimeout(r,400)); return route.fulfill({json:lists[m]}); }
    if (path === '/office/essaims') {sent.push(req.postDataJSON());return route.fulfill({status:204});}
    if (path === '/office/essaims/villa/effectif') return req.method() === 'GET' ? route.fulfill({json:{machine:'bismuth',machines:names,hire:5,remove:0,roster:['a','b'],ranked:[]}}) : (sent.push(req.postDataJSON()), route.fulfill({status:204}));
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.endsWith('/direct')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#swarms');
  await page.waitForFunction(() => lastMesh);
  await page.click('#swarm-open');
  // bismuth has neither Claude nor OpenCode.
  await page.selectOption('#l-machine','bismuth');
  const note = p => page.locator(`#l-seats [data-p=${p}] .a-note`).first();
  await page.waitForFunction(() => /chlorine/.test(document.querySelector('#l-seats [data-p=opencode] .a-note').textContent));
  assert.match(await note('claude').innerText(),/^No Claude on bismuth: placed on /);
  assert.match(await note('opencode').innerText(),/^No OpenCode on bismuth: placed on .*gallium/);
  assert.equal(await note('codex').isVisible(),false);
  assert.equal(await page.isDisabled('#roster-go'),false);
  assert.match(await page.innerText('#l-tally'),/^4 elsewhere/);
  await page.click('#l-origins-t');
  assert.equal(await page.$eval('select[aria-label="Machine of OpenCode 1"]', s => s.options[0].disabled && s.options[0].text.includes('no OpenCode') && s.value !== ''),true);
  // Gathering keeps with the swarm only those who can be there.
  await page.selectOption('select[aria-label="Machine of Codex 1"]','gallium');
  assert.match(await page.innerText('#l-tally'),/^5 elsewhere/);
  await page.click('#l-gather');
  assert.match(await page.innerText('#l-tally'),/^4 elsewhere/);
  await page.selectOption('select[aria-label="Machine of Claude 1"]','oxygen');
  // A refresh forgets nothing.
  await page.click('#roster-refresh'); await page.waitForTimeout(700);
  assert.equal(await page.inputValue('select[aria-label="Machine of Claude 1"]'),'oxygen');
  await checkWidth(page);
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/lacks-' + width + '.png'});
  await page.fill('#l-goal','A villa');
  await page.fill('#l-name','villa');
  await page.click('#roster-go');
  await page.waitForFunction(() => !document.getElementById('roster').open);
  assert.equal(sent[0].machine,'bismuth');
  const has = {gallium:lists[''],...lists};
  for (const s of sent[0].sieges) assert.ok(has[s.machine || 'bismuth'].some(m => m.provider === s.provider && (s.model === 'auto' || m.id === s.model)), JSON.stringify(s));
  assert.equal(sent[0].sieges.reduce((n,s) => n + s.count,0),6);
  // Hire: a model that is only elsewhere brings its machine.
  await page.evaluate(() => { manageStaff('villa'); });
  await page.waitForSelector('dialog.staff option[value="opencode:auto"]',{state:'attached'});
  await page.selectOption('dialog.staff [name=model]','opencode:auto');
  assert.ok(['gallium','chlorine'].includes(await page.inputValue('dialog.staff [name=machine]')));
  await page.selectOption('dialog.staff [name=machine]','bismuth');
  assert.match(await page.inputValue('dialog.staff [name=model]'),/^codex:/);
  await page.selectOption('dialog.staff [name=model]','claude:opus');
  assert.notEqual(await page.inputValue('dialog.staff [name=machine]'),'bismuth');
});

test('An open session is dropped on a swarm that runs', async t => {
  const page = await open(t,1366);
  const now = new Date().toISOString();
  const agents = [{session_id:'s1',name:'Coda',provider:'codex',state:'idle',cwd:'/home/u/p',since:now},{session_id:'s2',name:'Busy',state:'working',cwd:'/home/u/p',since:now}];
  const mesh = {machines:[{name:'gallium',title:'gallium',self:true,online:true,agents}]};
  const board = {agents:[{key:'helium/he-0',name:'he-0',machine:'helium',available:true},{key:'gallium/s1',name:'Coda',machine:'gallium',provider:'codex',available:true},{key:'gallium/s2',name:'Busy',machine:'gallium',available:false}],
    swarms:[{name:'villa',goal:'g',created:now,members:{},tasks:[],auto:{machine:'gallium',peers:[],cost:0,turns:0,max:9}},{name:'old',goal:'g',created:now,closed:now,members:{},tasks:[],auto:{machine:'gallium',peers:[],cost:0,turns:0,max:9}}],messages:[]};
  const view = {machine:'gallium',machines:['gallium'],hire:5,remove:0,roster:['x','y'],ranked:[],sessions:[{key:'helium/he-0',name:'he-0',machine:'helium',provider:'claude'},{key:'gallium/s1',name:'Coda',machine:'gallium',provider:'codex',project:'p'},{key:'neon/s9',name:'Far',machine:'neon',provider:'claude'}]};
  const sent = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:board});
    if (path === '/office/modeles') return route.fulfill({json:CLAUDE});
    if (path === '/office/essaims/villa/effectif') return req.method() === 'GET' ? route.fulfill({json:view}) : (sent.push(req.postDataJSON()), route.fulfill({status:204}));
    if (path === '/deco') return route.fulfill({json:{}});
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.endsWith('/direct')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#equipe');
  await page.waitForSelector('#agents a[href="#gallium/s1"]');
  const drag = async (from, x, y) => {
    const b = await page.locator(from).boundingBox();
    await page.mouse.move(b.x + (x ?? b.width / 2), b.y + (y ?? b.height / 2)); await page.mouse.down();
    await page.mouse.move(b.x + (x ?? b.width / 2) + 30, b.y + (y ?? b.height / 2) + 20, {steps:4});
  };
  const drop = async to => { const b = await page.locator(to).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, {steps:6}); for (let i = 0; i < 4; i++) { await page.waitForTimeout(60); await page.mouse.move(b.x + b.width / 2 + i, b.y + b.height / 2); } }; // a browser repeats dragover by itself, not this mouse
  // At work: it says so and takes nothing.
  await drag('#agents a[href="#gallium/s2"]');
  await page.waitForSelector('.join-spot.no');
  await drop('.join-spot'); await page.mouse.up();
  assert.equal(await page.locator('dialog.staff, .join-zone').count(),0);
  await drag('#agents a[href="#gallium/s1"]');
  await page.waitForSelector('.join-spot[data-join=villa]');
  assert.equal(await page.locator('.join-spot').count(),1); // not the one that ended
  await drop('.join-spot');
  await page.waitForSelector('.join-spot.join-over');
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/drag.png'});
  await page.mouse.up();
  await page.waitForSelector('dialog.staff .staff-pick[aria-pressed=true]');
  assert.equal(await page.locator('.join-zone').count(),0);
  assert.equal(sent.length,0); // nothing before the user confirms
  await page.setViewportSize({width:390,height:820});
  await checkWidth(page);
  if (process.env.SCREENSHOTS) { await page.waitForTimeout(300); await page.screenshot({path: process.env.SCREENSHOTS + '/join-390.png'}); }
  await page.setViewportSize({width:1366,height:820});
  assert.equal(await page.innerText('dialog.staff [type=submit]'),'Add 1');
  // One click takes it off, and the form for a new agent is back; one more takes it.
  await page.click('.staff-pick[data-key="gallium/s1"]');
  assert.equal(await page.innerText('dialog.staff [type=submit]'),'Hire 1');
  await page.click('.staff-pick[data-key="gallium/s1"]');
  await page.click('dialog.staff [type=submit]');
  await page.waitForFunction(() => !document.querySelector('dialog.staff'));
  assert.deepEqual(sent,[{roster:['x','y'],selected:[],hire:1,keys:['gallium/s1']}]);
  // From the office: a character on its canvas, dropped on the council room.
  await page.goto('/');
  await page.waitForFunction(() => rooms.get('office')?.bots.get('helium/he-0')?.bbox);
  await page.waitForTimeout(1500);
  // It walks about: aim again until it is caught.
  for (let i = 0; ; i++) {
    const [x,y] = await page.evaluate(() => {
      const r = rooms.get('office'), c = r.canvas.getBoundingClientRect();
      const find = () => { for (let y = 0; y < c.height; y += 4) for (let x = 0; x < c.width; x += 4) if (r.hit({clientX:c.left + x,clientY:c.top + y,offsetX:x,offsetY:y})?.id === 'helium/he-0') return [x,y]; };
      const [x,y] = find() || [0,0], before = r.canvas.getBoundingClientRect().top;
      if (before + y < 60 || before + y > innerHeight - 200) scrollBy(0, before + y - innerHeight / 3);
      const now = r.canvas.getBoundingClientRect();
      return [now.left + x + 5, now.top + y + 5];
    });
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x + 30,y + 20,{steps:4});
    if (await page.waitForSelector('.join-spot[data-join=villa]',{timeout:900}).catch(() => null)) break;
    await page.mouse.up(); assert.ok(i < 8,'the character cannot be dragged');
    await page.keyboard.press('Escape');
  }
  await drop('.join-spot'); await page.mouse.up();
  await page.waitForSelector('dialog.staff .staff-pick[aria-pressed=true]');
});

test('A member goes back to its desk, or out of the office', async t => {
  const page = await open(t,1366);
  const now = new Date().toISOString();
  const mesh = {machines:[{name:'gallium',title:'gallium',self:true,online:true,agents:[{session_id:'s1',name:'Coda',provider:'codex',state:'idle',cwd:'/home/u/p',since:now}]}]};
  const board = {agents:[],swarms:[{name:'villa',goal:'g',created:now,members:{'gallium/s1':'Basile'},tasks:[],auto:{machine:'gallium',peers:[],cost:0,turns:0,max:9}}],messages:[]};
  const rank = (key,name,more) => ({key,name,turns:2,tasks:1,plans:0,fixes:0,tracks:0,votes:0,points:5,...more});
  const view = {machine:'gallium',machines:['gallium'],hire:5,remove:1,free:2,roster:['a','b','c','gallium/s1'],ranked:[rank('a','Alba'),rank('gallium/s1','Basile',{lent:true}),rank('b','Chloé',{protected:'Working now'}),rank('c','Driss',{turns:0,protected:'No turns yet'})],sessions:[]};
  const sent = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:board});
    if (path === '/office/modeles') return route.fulfill({json:CLAUDE});
    if (path === '/office/essaims/villa/effectif') {
      if (req.method() === 'GET') return route.fulfill({json:view});
      const q = req.postDataJSON(); sent.push(q);
      view.left = q.selected.map(key => ({key,name:view.ranked.find(p => p.key === key).name,to:q.to,state:'done'}));
      return route.fulfill({status:204});
    }
    if (path === '/deco') return route.fulfill({json:{}});
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.startsWith('/chat/')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path.endsWith('/direct')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#gallium/s1');
  await page.waitForSelector('#fire:not([hidden])');
  // Fire on a member of a swarm asks where it goes.
  await page.click('#fire');
  await page.waitForSelector('.staff-who[data-key="gallium/s1"][aria-pressed=true]');
  assert.equal(await page.innerText('dialog.staff [type=submit]'),'Send 1');
  await page.click('.staff-who[data-key="c"]'); // it has done nothing: no desk
  assert.equal(await page.isDisabled('dialog.staff [type=submit]'),true);
  assert.equal(await page.isDisabled('.staff-who[data-key="a"]'),true); // two stay
  await page.click('.staff-who[data-key="c"]');
  await page.click('.staff-who[data-key="b"]');
  assert.match(await page.innerText('.staff-details'),/Chloé \(working now\)/);
  for (const w of [390,1366]) {
    await page.setViewportSize({width:w,height:820}); await checkWidth(page);
    if (process.env.SCREENSHOTS) { await page.waitForTimeout(200); await page.screenshot({path: process.env.SCREENSHOTS + '/leave-' + w + '.png'}); }
  }
  await page.click('dialog.staff [type=submit]');
  await page.waitForFunction(() => /back at its desk/.test(document.querySelector('.staff-result')?.textContent));
  await page.evaluate(() => { manageStaff('villa'); });
  await page.waitForSelector('dialog.staff fieldset:not([disabled])');
  await page.selectOption('dialog.staff [name=actionType]','remove');
  assert.equal(await page.isDisabled('dialog.staff [type=submit]'),true);
  await page.click('.staff-who[data-key="a"]'); await page.click('[data-to=home]');
  assert.equal(await page.innerText('dialog.staff [type=submit]'),'Fire 1');
  await page.click('dialog.staff [type=submit]');
  await page.waitForFunction(() => /Alba has left the office/.test(document.querySelector('.staff-result')?.textContent));
  assert.deepEqual(sent.map(q => [q.selected,q.remove,q.to]),[[['gallium/s1','b'],2,'desk'],[['a'],1,'home']]);
});

for (const width of [1366,390]) test(`An agent moves to another machine at ${width}`, async t => {
  const page = await open(t,width);
  const now = new Date().toISOString();
  const agent = {session_id:'s1',name:'Coda',provider:'codex',state:'idle',cwd:'/home/u/robot',since:now};
  const here = {name:'bismuth',title:'bismuth',online:true,agents:[agent,{...agent,session_id:'s2',name:'Gem',provider:'antigravity'}]};
  const mesh = {machines:[{name:'gallium',title:'gallium',self:true,online:true,agents:[]},here,{name:'oxygen',title:'oxygen',online:true,agents:[]},{name:'argon',title:'argon',online:false,agents:[]}]};
  const sent = []; let fails = true, looks = 0;
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (path === '/mesh/events') return route.fulfill({contentType:'text/event-stream',body:'event: mesh\ndata: '+JSON.stringify(mesh)+'\n\n'});
    if (path === '/mesh') return route.fulfill({json:mesh});
    if (path === '/office') return route.fulfill({json:{agents:[],swarms:[],messages:[]}});
    if (path === '/office/moves') { sent.push(req.postDataJSON()); looks = 0; return route.fulfill({json:{id:'m1',step:'checking'}}); }
    if (path === '/office/moves/m1') {
      if (!looks++) return route.fulfill({json:{id:'m1',step:'copying'}});
      if (fails) { fails = false; return route.fulfill({json:{id:'m1',step:'failed',why:'no room <b>left</b>',back:true,from:'bismuth',to:'gallium'}}); }
      mesh.machines[0].agents = [agent]; here.agents = [];
      return route.fulfill({json:{id:'m1',step:'done',from:'bismuth',to:'gallium',tmux:'codex-12345678'}});
    }
    if (path === '/mesh/talk/gallium/move') return route.fulfill({json:{version:1,agents:['claude','codex']}});
    if (path === '/mesh/talk/oxygen/move') return route.fulfill({json:{version:1,agents:['claude']}});
    if (path.endsWith('/new/folder')) { const p = url.searchParams.get('path'); return route.fulfill({json:{path:p.replace('~','/home/u'),exists:p === '~',dirs:['robot'],trusted:{}}}); }
    if (path.endsWith('/start')) return route.fulfill({json:{state:'ready',session_id:'s1'}});
    if (path.startsWith('/chat/')) return route.fulfill({contentType:'text/event-stream',body:': ok\n\n'});
    if (path === '/voice') return route.fulfill({body:'null', contentType:'application/json'});
    if (path.startsWith('/mesh/talk/') || path.startsWith('/office/')) return route.fulfill({json:path.endsWith('titles')?{}:[]});
    return route.continue();
  });
  await page.goto('/dialogue/#bismuth/s2');
  await page.waitForSelector('#fire:not([hidden])');
  assert.equal(await page.isVisible('#move'),false); // only Claude and Codex
  await page.goto('/dialogue/#bismuth/s1');
  await page.click('#move');
  const go = 'dialog.move [type=submit]';
  await page.waitForSelector(go + ':not([disabled])');
  assert.deepEqual(await page.$$eval('dialog.move option:not([value^="/"])', l => l.map(o => o.value).filter(Boolean)),['gallium','oxygen']); // online, and not where it is
  assert.equal(await page.inputValue('dialog.move [name=dir]'),'~'); // ~/robot is not there
  assert.match(await page.innerText('.move-at'),/the answer is yours/);
  assert.match(await page.innerText('dialog.move'),/passwords included/);
  await page.selectOption('dialog.move [name=to]','oxygen');
  await page.waitForFunction(() => /not installed on oxygen/.test(document.querySelector('dialog.move .staff-error').textContent));
  assert.equal(await page.isDisabled(go),true);
  await page.selectOption('dialog.move [name=to]','gallium');
  await page.waitForSelector(go + ':not([disabled])');
  await checkWidth(page);
  if (process.env.SCREENSHOTS) await page.screenshot({path: process.env.SCREENSHOTS + '/move-' + width + '.png'});
  assert.equal(sent.length,0);
  await page.click(go);
  await page.waitForFunction(() => /no room <b>left.*still on bismuth/.test(document.querySelector('dialog.move .staff-error').textContent));
  await page.waitForSelector(go + ':not([disabled])');
  await page.click(go);
  await page.waitForFunction(() => location.hash === '#gallium/s1' && !document.querySelector('dialog.move'));
  assert.deepEqual(sent,Array(2).fill({key:'bismuth/s1',to:'gallium',dir:'~'}));
});

for (const width of [1366,390]) test('A session already open joins a new swarm by name at ' + width, async t => {
  const page = await open(t,width);
  const machine = 'helium', codex = machine + '/codex-5e8810';
  await page.route('**/mesh', r => r.fulfill({json:{machines:[{name:machine,self:true,online:true,agents:[]}]}}));
  await page.route('**/mesh/events', r => r.fulfill({contentType:'text/event-stream',body:''}));
  await page.route('**/voice', r => r.fulfill({json:{}}));
  await page.route('**/direct', r => r.fulfill({contentType:'text/event-stream',body:': ok\n\n'}));
  await page.route('**/office/modeles*', r => r.fulfill({json:[...CLAUDE,{provider:'codex',id:'gpt',name:'GPT'}]}));
  const agent = (key,name,state,available,provider) => ({key,name,machine,project:'atlas',state,available,provider});
  await page.route('**/office', r => r.fulfill({json:{messages:[],swarms:[{name:'old',goal:'Test',created:new Date().toISOString(),members:{[machine+'/lent']:'Ada',[machine+'/run']:'Bob'},tasks:[],proposals:[],auto:{peers:[{key:machine+'/lent',deployed:true},{key:machine+'/run'}]}}],
    agents:[agent(codex,'Codex-5e8810','sleeping',true,'codex'),agent(machine+'/a','atlas-a55a','idle',true),agent(machine+'/b','atlas-b6d0','thinking',true),agent(machine+'/lent','Ada','idle',false),agent(machine+'/run','Bob','idle',false)]}}));
  let sent;
  await page.route('**/office/essaims', r => { sent = r.request().postDataJSON(); return r.fulfill({status:204}); });
  await page.goto('/dialogue/');
  await page.evaluate(() => openSwarm());
  const box = name => page.locator('#roster .member', {hasText:name});
  await box('Codex-5e8810').click();
  await box('atlas-a55a').click();
  assert.equal(await box('atlas-b6d0').locator('input').isDisabled(), false);
  assert.match(await box('atlas-b6d0').innerText(), /joins when free/);
  assert.match(await box('Ada').innerText(), /in old/);
  assert.equal(await box('Bob').count(), 0);
  assert.equal(await page.locator('#roster-lead').inputValue(), codex);
  await checkWidth(page);
  if (process.env.SCREENSHOTS) await page.screenshot({path:process.env.SCREENSHOTS + '/swarm' + width + '.png'});
  await page.fill('#l-goal','Review'); await page.fill('#l-name','review');
  await page.click('#roster-go');
  await page.waitForFunction(() => !document.querySelector('#roster').open);
  assert.deepEqual(sent.keys, [codex, machine + '/a']);
});
