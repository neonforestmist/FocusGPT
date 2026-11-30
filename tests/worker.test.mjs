import { test } from 'node:test';
import assert from 'node:assert/strict';

function event() {
  let listener;
  return { addListener(fn) { listener = fn; }, emit(...items) { return listener?.(...items); } };
}

test('service worker integrates alarms, permissions and concurrent checks with the session lifecycle', async t => {
  const storage = {};
  const alarms = new Map();
  const broadcasts = [];
  const deliveries = [];
  let extraTabs = [];
  const onMessage = event();
  const onAlarm = event();
  const prefix = 'chrome-extension://pbplfgeipehjmckjapbcglomkbndjojc/';
  const trusted = { id: 'focus', url: prefix + 'popup.html' };
  const currentTab = { id: 4, windowId:1, active:true, url: 'https://example.org/worksheet', title: 'Math homework' };
  const page = { id: 'focus', url: currentTab.url, frameId: 0, tab: currentTab };
  let toolbarOpen = false, active = true, responses = 0, sent;
  let permission = false, captures = 0, activeDocument = 'document-one';
  const closed = [];
  global.chrome = {
    permissions: { contains: async () => permission, onRemoved: event() },
    runtime: { id: 'focus', getContexts: async () => toolbarOpen ? [{ contextType:'POPUP', windowId:-1 }] : [], getURL: path => prefix + path, onMessage, onStartup: event(), onInstalled: event(),
      sendMessage: async () => {} },
    storage: { session: { get: async () => ({}), set: async () => {} }, local: { setAccessLevel: async ({accessLevel}) => assert.equal(accessLevel, 'TRUSTED_CONTEXTS'),
      get: async () => structuredClone(storage), set: async update => Object.assign(storage, structuredClone(update)) } },
    windows: { get: async id => ({ id, type:id===2 ? 'popup' : 'normal', incognito:id===3, focused:active }), onFocusChanged: event(), WINDOW_ID_NONE: -1, getLastFocused: async () => ({ id: 1, focused: active }) },
    alarms: { onAlarm, clear: async name => alarms.delete(name), get: async name => alarms.get(name),
      create: async (name, details) => alarms.set(name, details) },
    tabs: { remove: async id => { closed.push(id); }, captureVisibleTab: async () => { captures++; throw Error('Capture unavailable'); }, get: async id => [currentTab, ...extraTabs].find(tab => tab.id === id), onActivated: event(), onUpdated: event(), onRemoved: event(), query: async filter => filter.active ? [currentTab] : [currentTab,...extraTabs], sendMessage: async (id, payload) => { broadcasts.push(payload); deliveries.push({id,state:payload.state}); } },
    scripting: { executeScript: async ({target}) => {
      const tab = [currentTab,...extraTabs].find(item=>item.id===target.tabId);
      return tab ? [{result:tab.url,documentId:activeDocument}] : [];
    } },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    notifications: { create: async () => {} }
  };
  const replyWith = choice => Response.json({answers:[{type:'choice', name:'focus', choice}]});
  let respond = async () => replyWith('distracted');
  global.fetch = async (_, options) => {
    responses++;
    sent = JSON.parse(options.body);
    return respond();
  };
  await import('../runtime/background.js');
  function send(type, options = {}, sender = trusted) {
    return new Promise(resolve => onMessage.emit({ type, ...options }, sender, resolve));
  }

  await t.test('only trusted extension pages can manage keys or access task history', async () => {
    assert.equal((await send('SETTINGS', { provider: 'openai', apiKey: 'a-fixture' }, page)).ok, false);
    assert.equal((await send('STATE', {}, page)).ok, false);
    const settings = await send('SETTINGS', { provider: 'openai', apiKey: 'a-fixture' });
    assert.equal(settings.state.settings.hasKey, true);
    assert.ok(!JSON.stringify(settings).includes('a-fixture'));
    assert.equal((await send('CONNECTION')).source, 'personal');
  });

  await t.test('automatic checks inspect one focused tab and a distracted verdict updates the overlay', async () => {
    const start = Date.now();
    const session = await send('START', { task: 'Study algebra', durationMinutes: 25 });
    assert.equal(session.state.session.status, 'running');
    assert.ok(alarms.get('focusgpt-check').when >= start + 35_000);
    assert.ok(alarms.get('focusgpt-check').when <= Date.now() + 65_000);
    assert.ok(alarms.has('focusgpt-finish'));
    const changed = new Promise(resolve => {
      respond = async () => { resolve(); return replyWith('distracted'); };
    });
    alarms.delete('focusgpt-check');
    onAlarm.emit({ name: 'focusgpt-check' });
    await changed;
    await new Promise(resolve => setImmediate(resolve));
    const state = (await send('STATE')).state;
    assert.ok(alarms.has('focusgpt-check'));
    assert.equal(state.session.distractions, 1);
    assert.deepEqual(sent.input[0].content[0].data, { task:'Study algebra', hostname:'example.org', title:'Math homework',
      sessionContext:{activeMinutes:0,recentChecks:[]} });
    const overlay = await send('OVERLAY_STATE', {}, page);
    assert.equal(overlay.state.mood, 'angry');
    assert.ok(broadcasts.every(item => !JSON.stringify(item).includes('Study algebra')));
  });

  await t.test('unfocused windows are skipped and a pause racing a late decision prevents a stale verdict', async () => {
    active = false;
    const prior = responses;
    assert.equal((await send('CHECK_NOW')).ok, false);
    assert.equal(responses, prior);
    active = true;
    let ready, deliver;
    const inFlight = new Promise(resolve => { ready = resolve; });
    respond = () => new Promise(resolve => { deliver = resolve; ready(); });
    const pending = send('CHECK_NOW');
    await inFlight;
    assert.equal((await send('PAUSE')).state.session.status, 'paused');
    assert.equal(alarms.size, 0);
    deliver(replyWith('distracted'));
    const after = await pending;
    assert.equal(after.state.session.distractions, 1);
    assert.equal((await send('RESUME')).state.session.status, 'running');
    assert.equal(alarms.size, 2);
    const ended = (await send('END')).state;
    assert.equal(ended.history.length, 1);
    assert.equal(ended.session, null);
    assert.equal(alarms.size, 0);
  });

  await t.test('a short session saves visited sites immediately and classifies missed pages without buffering END', async () => {
    currentTab.url = 'https://school.example/exercises?private=1';
    currentTab.title = 'Quadratic equations homework';
    await send('START', { task: 'Review algebra', durationMinutes: 25 });
    let ready, finish;
    const requestStarted = new Promise(resolve => { ready = resolve; });
    respond = () => new Promise(resolve => { finish = resolve; ready(); });
    const pending = await send('END');
    await requestStarted;
    assert.equal(pending.state.session, null);
    const entry = pending.state.history[0];
    assert.equal(entry.recapPending, true);
    assert.equal(entry.sites[0].status, 'unchecked');
    assert.equal(entry.sites[0].hostname, 'school.example');
    assert.ok(!JSON.stringify(storage.focusState).includes('Quadratic equations'));
    assert.ok(!JSON.stringify(pending).includes('private=1'));
    // A second session can start while the first recap is waiting for the provider.
    await send('START', { task:'Draw', durationMinutes:0 });
    finish(replyWith('focused'));
    await new Promise(resolve => setImmediate(resolve));
    const refreshed = (await send('STATE')).state;
    assert.equal(refreshed.session.task, 'Draw');
    assert.equal(refreshed.history.find(row => row.id === entry.id).sites[0].status, 'focused');
    assert.equal(refreshed.history.find(row => row.id === entry.id).recapPending, false);
    assert.deepEqual(refreshed.history.find(row => row.id === entry.id).checks, 0);
    respond = async () => replyWith('uncertain');
    await send('END');
    await new Promise(resolve => setImmediate(resolve));
  });

  await t.test('activation, navigation, and window-focus events update only eligible foreground domains', async () => {
    currentTab.url = 'https://school.example/lesson';
    currentTab.title = 'Lesson one';
    await send('START', { task: 'Study', durationMinutes: 0 });
    currentTab.url = 'https://video.example/watch?token=private';
    currentTab.title = 'Educational lesson recap';
    chrome.tabs.onActivated.emit({ tabId: currentTab.id });
    await send('STATE');
    await send('CHECK_NOW');
    currentTab.url = 'https://video.example/different';
    currentTab.title = 'New clip';
    chrome.tabs.onUpdated.emit(currentTab.id, { title:'New clip' }, { ...currentTab, active:true });
    await send('STATE');
    respond = async () => replyWith('distracted');
    await send('CHECK_NOW');
    chrome.windows.onFocusChanged.emit(-1);
    await send('STATE');
    assert.equal(storage.focusState.session.activeSite, null);
    currentTab.url = 'chrome://bookmarks';
    chrome.windows.onFocusChanged.emit(1);
    await send('STATE');
    assert.equal(storage.focusState.session.activeSite, null);
    const state = (await send('STATE')).state;
    const site = state.session.sites.find(site => site.hostname === 'video.example');
    assert.equal(site.visits, 1);
    assert.equal(site.status, 'distracted');
    assert.equal(site.decisions.uncertain, 1);
    assert.equal(site.decisions.distracted, 1);
    assert.equal(state.session.sites.length, 2);
    assert.ok(!JSON.stringify(state).includes('New clip'));
    assert.ok(!JSON.stringify(broadcasts).includes('video.example'));
    const done = (await send('END')).state;
    assert.ok(!JSON.stringify(done).includes('private'));
  });

  await t.test('ending during a running provider request reuses its verdict without a duplicate call or late nudge', async () => {
    await new Promise(resolve => setImmediate(resolve));
    currentTab.url = 'https://example.test/algebra';
    currentTab.title = 'Geometry worksheet';
    await send('START', { task:'Math homework', durationMinutes:25 });
    const before = responses;
    let announce, finish;
    const called = new Promise(resolve => { announce = resolve; });
    respond = () => new Promise(resolve => { finish = resolve; announce(); });
    const checking = send('CHECK_NOW');
    await called;
    const entry = (await send('END')).state.history[0];
    assert.equal(responses, before + 1);
    assert.equal(entry.recapPending, true);
    finish(replyWith('focused'));
    await checking;
    await new Promise(resolve => setImmediate(resolve));
    const final = (await send('STATE')).state.history[0];
    assert.equal(final.sites[0].status, 'focused');
    assert.equal(final.distractions, 0);
    assert.equal(final.recapPending, false);
    assert.equal(responses, before + 1);
  });

  await t.test('native toolbar actions target its normal window even while the popup has focus', async () => {
    active = false;
    toolbarOpen = true;
    currentTab.url = 'https://science.nasa.gov/planet/saturn';
    currentTab.title = 'Saturn facts';
    const session = await send('START',{ task:'Research Saturn', durationMinutes:25, windowId:1 });
    assert.equal(session.state.session.sites[0].hostname,'science.nasa.gov');
    chrome.windows.onFocusChanged.emit(-1);
    await send('STATE');
    assert.equal(storage.focusState.session.activeSite.hostname,'science.nasa.gov');
    respond = async () => replyWith('focused');
    const before = responses;
    onAlarm.emit({ name:'focusgpt-check' });
    await send('STATE');
    assert.equal(responses,before);
    assert.equal((await send('CHECK_NOW',{windowId:2})).ok,false);
    assert.equal((await send('CHECK_NOW',{windowId:3})).ok,false);
    const checked = (await send('CHECK_NOW',{windowId:1})).state.session;
    assert.equal(checked.lastCheck.status,'focused');
    assert.equal(checked.sites[0].decisions.focused,1);
    toolbarOpen = false;
    chrome.windows.onFocusChanged.emit(-1);
    await send('STATE');
    assert.equal(storage.focusState.session.activeSite,null);
    await send('END');
    active = true;
  });

  await t.test('a slow-loading committed game is tracked and checked from a native action popup', async () => {
    const popup = { ...trusted, documentId:'toolbar-document' };
    toolbarOpen = true;
    active = false;
    currentTab.url = 'https://play.example/2048';
    currentTab.title = '2048 - play puzzle';
    currentTab.status = 'loading';
    const { state } = await send('START',{task:'Study astronomy',durationMinutes:25,windowId:2,tabId:4},popup);
    assert.equal(state.session.sites[0].hostname,'play.example');
    respond = async () => replyWith('distracted');
    const result = await send('CHECK_NOW',{windowId:2},popup);
    assert.equal(result.state.session.lastCheck.status,'distracted');
    assert.equal(sent.input[0].content[0].data.title,'2048 - play puzzle');
    const before = responses;
    currentTab.pendingUrl = 'https://school.example/homework';
    const waiting = await send('CHECK_NOW',{windowId:1,tabId:4},popup);
    assert.equal(waiting.ok,false);
    assert.match(waiting.error,/navigating/);
    assert.equal(responses,before);
    delete currentTab.pendingUrl;
    let announce, finish;
    const called = new Promise(resolve => { announce = resolve; });
    respond = () => new Promise(resolve => { finish=resolve; announce(); });
    const checking = send('CHECK_NOW',{windowId:1,tabId:4},popup);
    await called;
    currentTab.pendingUrl = 'https://school.example/homework';
    finish(replyWith('distracted'));
    const stale = await checking;
    assert.equal(stale.state.session.distractions,1);
    await send('END');
    delete currentTab.status;
    delete currentTab.pendingUrl;
    toolbarOpen = false;
    active = true;
  });

  await t.test('visual checks follow Chrome permission even when an old profile stored visualChecks=false', async () => {
    Object.assign(currentTab,{url:'https://test.example/work',title:'Work task'});
    storage.focusState.settings.visualChecks = false;
    assert.equal(Object.hasOwn((await send('STATE')).state.settings,'visualChecks'),false);
    await send('START',{task:'Study'});
    respond = async () => replyWith('focused');
    let before=captures;
    permission=false;
    await send('CHECK_NOW');
    assert.equal(captures,before);
    permission=true;
    const result=await send('CHECK_NOW');
    assert.equal(captures,before+1);
    assert.equal(result.state.session.lastCheck.input,'text');
    permission=false;
    await send('END');
  });

  await t.test('new foreground pages settle in 2–5s, cancelling rapid switches and reusing recent results for the same page', async t => {
    t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()});
    let random = 0;
    t.mock.method(Math,'random',()=>random);
    let wake;
    const seen = [];
    respond = async () => {seen.push(sent.input[0].content[0].data.hostname);wake?.();return replyWith('focused');};
    const first = {...currentTab,url:'https://first.example/lesson',title:'Lesson'};
    const second = {...currentTab,id:17,url:'https://second.example/worksheet',title:'Worksheet'};
    const fleeting = {...currentTab,id:18,url:'https://fleeting.example/chat',title:'Chat'};
    const activate = async tab => {
      Object.assign(currentTab,tab);
      chrome.tabs.onActivated.emit({tabId:tab.id});
      await send('STATE');
    };
    const advanceToRequest = async ms => {
      const started=new Promise(resolve=>{wake=resolve;});
      t.mock.timers.tick(ms);
      await started;
      await new Promise(resolve=>setImmediate(resolve));
      await send('STATE');
    };
    const before = responses;
    Object.assign(currentTab,first);
    await send('START',{task:'Study',durationMinutes:0});
    t.mock.timers.tick(1999);
    await send('STATE');
    assert.equal(responses,before);
    await advanceToRequest(1);
    random = 0.999999;
    await activate(fleeting);
    t.mock.timers.tick(1000);
    await activate(second);
    t.mock.timers.tick(1999);
    await send('STATE');
    // A long-period alarm must not preempt the settling delay or suppress this new page.
    chrome.alarms.onAlarm.emit({name:'focusgpt-check'});
    await send('STATE');
    t.mock.timers.tick(2800);
    await send('STATE');
    assert.deepEqual(seen,['first.example']);
    await advanceToRequest(1);
    assert.deepEqual(seen,['first.example','second.example']);
    const lastCheck = (await send('STATE')).state.session.lastCheck;
    assert.equal(lastCheck.trigger,'navigation');
    assert.equal(lastCheck.input,'text');
    random = 0;
    await activate(first);
    t.mock.timers.tick(2000);
    await send('STATE');
    assert.deepEqual(seen,['first.example','second.example']);
    // A real navigation in the same tab is fresh, even when its domain or title is unchanged.
    currentTab.url='https://first.example/chapter-two';
    chrome.tabs.onUpdated.emit(first.id,{url:currentTab.url},currentTab);
    await send('STATE');
    await advanceToRequest(2000);
    assert.deepEqual(seen,['first.example','second.example','first.example']);
    t.mock.timers.tick(65_000);
    chrome.alarms.onAlarm.emit({name:'focusgpt-check'});
    await send('STATE');
    assert.equal(responses,before+3);
    const manual=await send('CHECK_NOW');
    assert.equal(manual.state.session.lastCheck.trigger,'manual');
    assert.equal(responses,before+4);
    await send('END');
  });
  await t.test('overlay reactions stay on the checked page and retain their timestamp on return', async () => {
    const senderFor = tab => ({id:'focus',frameId:0,url:tab.url,tab:{...tab}});
    currentTab.url='https://school.example/homework';
    currentTab.title='Geometry';
    const math={...currentTab};
    const game={...currentTab,id:7,url:'https://game.example/play',title:'Tile game'};
    extraTabs=[game];
    await send('START',{task:'Study',durationMinutes:0});
    respond=async()=>replyWith('focused');
    let before=deliveries.length;
    await send('CHECK_NOW');
    const first=deliveries.slice(before);
    assert.deepEqual(first.map(item=>item.id),[math.id]);
    assert.equal(first[0].state.verdict,'focused');
    assert.ok(first[0].state.reaction);
    assert.equal(first[0].state.announce,true);
    const mathAt=first[0].state.checkAt;
    Object.assign(currentTab,game);
    extraTabs=[math];
    chrome.tabs.onActivated.emit({tabId:game.id});
    await send('STATE');
    const neutral=(await send('OVERLAY_STATE',{},senderFor(game))).state;
    assert.equal(neutral.reaction,'');
    assert.equal(neutral.checkAt,0);
    assert.equal(deliveries.at(-1).id,game.id);
    assert.equal(deliveries.at(-1).state.reaction,'');
    respond=async()=>replyWith('distracted');
    before=deliveries.length;
    const global=(await send('CHECK_NOW')).state;
    assert.equal(global.session.lastCheck.status,'distracted');
    assert.deepEqual(deliveries.slice(before).map(item=>item.id),[game.id]);
    assert.equal(deliveries.at(-1).state.mood,'angry');
    await send('SKIN',{skin:'pip'});
    const cached=deliveries.findLast(item=>item.id===math.id).state;
    assert.equal(cached.checkAt,mathAt);
    assert.equal(cached.announce,false);
    assert.equal(cached.reaction,first[0].state.reaction);
    currentTab.url='https://game.example/a-different-page';
    chrome.tabs.onUpdated.emit(game.id,{url:currentTab.url},currentTab);
    await send('STATE');
    assert.equal(deliveries.at(-1).id,game.id);
    assert.equal(deliveries.at(-1).state.mood,'idle');
    assert.equal(deliveries.at(-1).state.reaction,'');
    assert.equal((await send('OVERLAY_STATE',{},senderFor(currentTab))).state.reaction,'');
    assert.equal((await send('STATE')).state.session.lastCheck.status,'distracted');
    Object.assign(currentTab,math);
    extraTabs=[game];
    chrome.tabs.onActivated.emit({tabId:math.id});
    await send('STATE');
    assert.equal(deliveries.at(-1).state.checkAt,mathAt);
    assert.equal(deliveries.at(-1).state.announce,false);
    await send('END');
    extraTabs=[];
  });
  await t.test('strict locks require fresh verdicts and authorize bypass/close only for the matching page and session', async () => {
    currentTab.url='https://game.example/tiles';
    currentTab.title='Tile game';
    activeDocument='strict-document';
    const sender=()=>({id:'focus',frameId:0,documentId:activeDocument,url:currentTab.url,tab:{...currentTab}});
    const state=async()=> (await send('OVERLAY_STATE',{},sender())).state;
    const details=async()=>{ const {lockToken,sessionId}=await state(); return {lockToken,sessionId}; };
    assert.equal((await send('START',{task:'Study',strictMode:true})).state.session.strictMode,true);
    for (const choice of ['focused','uncertain']) {
      respond=async()=>replyWith(choice); await send('CHECK_NOW');
      assert.equal((await state()).locked,false);
    }
    respond=async()=>Response.json({}, {status:429});await send('CHECK_NOW');
    assert.equal((await state()).locked,false);
    respond=async()=>replyWith('distracted');await send('CHECK_NOW');
    const first=await details();assert.ok(first.lockToken);
    const before=responses;assert.equal((await send('CHECK_NOW')).ok,false);assert.equal(responses,before);
    assert.equal((await send('CLOSE_LOCK',first)).ok,false);
    assert.equal((await send('CLOSE_LOCK',first,{...sender(),frameId:2})).ok,false);
    assert.equal((await send('CLOSE_LOCK',first,{...sender(),documentId:'other-doc'})).ok,false);
    assert.equal((await send('CLOSE_LOCK',first,{...sender(),tab:{...currentTab,id:77}})).ok,false);
    assert.equal((await send('BYPASS_LOCK',{...first,sessionId:'old'},sender())).ok,false);
    assert.equal(closed.length,0);
    assert.equal((await send('BYPASS_LOCK',first,sender())).state.locked,false);
    await send('CHECK_NOW');assert.equal((await state()).locked,false);
    currentTab.url='https://game.example/another-game';
    chrome.tabs.onUpdated.emit(currentTab.id,{url:currentTab.url},currentTab);
    await send('CHECK_NOW');assert.equal((await state()).locked,true);
    const initialSenderUrl='https://game.example/tiles';
    assert.equal((await send('OVERLAY_STATE',{},{...sender(),url:initialSenderUrl})).state.locked,true);
    assert.equal((await send('OVERLAY_STATE',{},{...sender(),url:initialSenderUrl,documentId:'previous-document'})).state.locked,false);
    const second=await details();
    await send('PAUSE');assert.equal((await state()).locked,false);
    await send('RESUME');assert.equal((await state()).locked,false);
    await send('CHECK_NOW');
    await send('STRICT_MODE',{enabled:false});assert.equal((await state()).locked,false);
    await send('STRICT_MODE',{enabled:true});assert.equal((await state()).locked,false);
    assert.equal((await send('CLOSE_LOCK',second,sender())).ok,false);
    await send('CHECK_NOW');
    const third=await details();
    activeDocument='after-reload';chrome.tabs.onUpdated.emit(currentTab.id,{status:'loading'},currentTab);
    await send('STATE');
    assert.equal((await state()).locked,false);
    assert.equal((await send('CLOSE_LOCK',third,sender())).ok,false);
    await send('CHECK_NOW');
    assert.equal((await send('CLOSE_LOCK',await details(),{...sender(),url:initialSenderUrl})).ok,true);
    assert.deepEqual(closed,[currentTab.id]);
    await send('END');assert.equal((await state()).locked,false);
  });
  await t.test('allowed sites skip screenshots, providers and locks; disabling preserves the list', async () => {
    currentTab.url='https://guild.discord.com/channels/private';
    currentTab.title='Private conversation';
    activeDocument='allowance-document';
    const sender=()=>({id:'focus',frameId:0,documentId:activeDocument,url:currentTab.url,tab:{...currentTab}});
    respond=async()=>replyWith('distracted');
    permission=true;
    await send('START',{task:'Homework',strictMode:true,allowedSites:'discord',allowedSitesEnabled:true});
    const before=responses, beforeCapture=captures;
    const result=await send('CHECK_NOW');
    assert.equal(result.state.session.lastCheck.status,'allowed');
    assert.equal(result.state.session.lastCheck.input,'allowlist');
    assert.equal(result.state.session.checks,0);
    assert.equal(result.state.session.sites[0].status,'allowed');
    assert.equal((await send('OVERLAY_STATE',{},sender())).state.locked,false);
    onAlarm.emit({name:'focusgpt-check'});
    await send('STATE');
    assert.equal(responses,before);
    assert.equal(captures,beforeCapture);
    assert.ok(!JSON.stringify(storage.focusState.session.siteLedger).includes(currentTab.title));
    await send('PREFERENCES',{allowedSitesEnabled:false});
    const locked=await send('CHECK_NOW');
    assert.equal(locked.state.session.lastCheck.status,'distracted');
    assert.equal((await send('OVERLAY_STATE',{},sender())).state.locked,true);
    assert.deepEqual(locked.state.settings.allowedSites,['discord.com']);
    await send('PREFERENCES',{allowedSitesEnabled:true});
    assert.equal((await send('OVERLAY_STATE',{},sender())).state.locked,false);
    currentTab.url='https://other.discord.com/channel';currentTab.title='Another private channel';
    chrome.tabs.onUpdated.emit(currentTab.id,{url:currentTab.url},currentTab);
    await send('STATE');
    const afterAllowed=responses;
    const ended=await send('END');
    assert.equal(ended.state.history[0].recapPending,false);
    assert.equal(responses,afterAllowed);
    assert.deepEqual(ended.state.history[0].sites.map(site=>[site.hostname,site.allowed,site.status]).sort(),
      [['guild.discord.com',true,'distracted'],['other.discord.com',true,'allowed']]);
    permission=false;
  });

  await t.test('allowing a site while its check is in flight prevents stale scoring and lock; lookalikes still check', async () => {
    currentTab.url='https://school.test/chat';currentTab.title='Math chat';
    await send('START',{task:'Finish math',strictMode:true,allowedSites:'discord',allowedSitesEnabled:true});
    let release,ready;
    const started=new Promise(resolve=>{ready=resolve;});
    respond=async()=>{ready();return new Promise(resolve=>{release=resolve;});};
    const inFlight=send('CHECK_NOW');
    await started;
    await send('PREFERENCES',{allowedSites:'discord school.test'});
    release(replyWith('distracted'));
    const result=await inFlight;
    assert.equal(result.state.session.lastCheck.status,'allowed');
    assert.equal(result.state.session.distractions,0);
    currentTab.url='https://discord.com.evil.test/home';currentTab.title='Unrelated game';
    chrome.tabs.onUpdated.emit(currentTab.id,{url:currentTab.url},currentTab);
    respond=async()=>replyWith('distracted');
    const before=responses;
    const looked=await send('CHECK_NOW');
    assert.equal(responses,before+1);
    assert.equal(looked.state.session.lastCheck.status,'distracted');
    await send('END');
  });

  await t.test('changing allowances during a pending end recap suppresses its outstanding result', async()=>{
    currentTab.url='https://recap.example/notes';currentTab.title='Private page title';
    let ready,release;
    const requested=new Promise(resolve=>{ready=resolve;});
    respond=async()=>{ready();return new Promise(resolve=>{release=resolve;});};
    await send('START',{task:'Assess the report',allowedSitesEnabled:false});
    const ending=await send('END');
    assert.ok(ending.state.history[0].recapPending);
    await requested;
    await send('PREFERENCES',{allowedSitesEnabled:true,allowedSites:['recap.example']});
    release(replyWith('distracted'));
    await new Promise(resolve=>setImmediate(resolve));
    const recap=(await send('STATE')).state.history[0];
    assert.equal(recap.recapPending,false);
    assert.equal(recap.sites[0].status,'allowed');
    assert.equal(recap.sites[0].decisions.distracted,0);
    respond=async()=>replyWith('focused');
  });

  await t.test('sound preference is trusted only and the worker accepts pet cues solely from the current active top frame', async()=>{
    await send('PREFERENCES',{soundEnabled:false});
    assert.equal((await send('PREFERENCES',{soundEnabled:true},page)).ok,false);
    await send('START',{task:'Study'});
    const sender={id:'focus',frameId:0,documentId:activeDocument,url:currentTab.url,tab:{...currentTab}};
    assert.equal((await send('OVERLAY_STATE',{},sender)).state.soundEnabled,false);
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,true);
    assert.equal((await send('SFX',{cue:'alarm'},sender)).ok,false);
    assert.equal((await send('SFX',{cue:'pet'},{...sender,frameId:1})).ok,false);
    assert.equal((await send('SFX',{cue:'pet'},{...sender,documentId:'old-page'})).ok,false);
    active=false;
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,false);
    active=true;
    await send('PAUSE');
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,true);
    await send('PREFERENCES',{alwaysShowBuddy:false});
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,false);
    await send('END');
  });

  await t.test('always-on idle and paused buddies receive display settings without recording navigation, sampling, or locking pages', async t => {
    const queries=t.mock.method(chrome.tabs,'query');
    const sender={id:'focus',frameId:0,documentId:activeDocument,url:currentTab.url,tab:{...currentTab}};
    await send('PREFERENCES',{alwaysShowBuddy:true});
    const beforeResponses=responses, beforeCapture=captures;
    async function browseWithoutChecks() {
      const beforeQueries=queries.mock.callCount();
      const before=structuredClone(storage.focusState);
      chrome.tabs.onActivated.emit({tabId:currentTab.id});
      chrome.tabs.onUpdated.emit(currentTab.id,{url:currentTab.url},currentTab);
      chrome.windows.onFocusChanged.emit(1);
      onAlarm.emit({name:'focusgpt-check'});
      await send('STATE');
      const overlay=(await send('OVERLAY_STATE',{},sender)).state;
      assert.equal(queries.mock.callCount(),beforeQueries,'idle/paused navigation and overlay initialization do not query browsing data');
      assert.deepEqual(storage.focusState,before);
      assert.equal(overlay.alwaysShowBuddy,true);
      assert.equal(overlay.reaction,'');
      assert.equal(overlay.verdict,null);
      assert.equal(overlay.locked,false);
      assert.equal(overlay.checkAt,0);
      return overlay;
    }
    assert.equal((await browseWithoutChecks()).status,'idle');
    assert.equal((await send('PREFERENCES',{alwaysShowBuddy:false},sender)).ok,false);
    const off=(await send('PREFERENCES',{alwaysShowBuddy:false})).state;
    assert.equal(off.settings.alwaysShowBuddy,false);
    assert.equal(deliveries.at(-1).state.alwaysShowBuddy,false);
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,false);
    await send('START',{task:'Session only',strictMode:true});
    assert.equal((await send('OVERLAY_STATE',{},sender)).state.status,'running');
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,true);
    await send('PAUSE');
    assert.equal((await send('SFX',{cue:'pet'},sender)).ok,false);
    await send('PREFERENCES',{alwaysShowBuddy:true});
    assert.equal((await browseWithoutChecks()).status,'paused');
    assert.equal(alarms.size,0);
    assert.equal(responses,beforeResponses);
    assert.equal(captures,beforeCapture);
    await send('END');
    assert.equal((await send('OVERLAY_STATE',{},sender)).state.status,'idle');
    delete storage.focusState.settings.alwaysShowBuddy;
    assert.equal((await send('OVERLAY_STATE',{},sender)).state.alwaysShowBuddy,true);
    assert.equal((await send('STATE')).state.settings.alwaysShowBuddy,true);
  });

});
