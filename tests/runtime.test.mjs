import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecapDecision, applyAction, endTime, expire, initialState, observeSite, overlayState, publicState, recapCandidates, recordCheck, recordSiteDecision } from '../runtime/session.js';
import { classify, evidenceForTab, pageIssue } from '../runtime/providers.js';

function session(at, durationMinutes = 5) {
  const state = initialState();
  applyAction(state, { type: 'START', task: 'Study algebra', durationMinutes }, at, () => 'test-session');
  return state;
}

test('pause preserves elapsed time, resume recalculates deadline, and expiration records only the target duration', () => {
  const at = new Date(2026, 10, 8, 12).getTime();
  const st = session(at);
  applyAction(st, { type: 'PAUSE' }, at + 60_000);
  assert.equal(st.session.elapsedMs, 60_000);
  assert.equal(endTime(st.session), null);
  applyAction(st, { type: 'RESUME' }, at + 90_000);
  assert.equal(endTime(st.session), at + 330_000);
  assert.equal(expire(st, at + 480_000), true);
  assert.equal(st.session, null);
  assert.equal(st.history[0].elapsedMs, 300_000);
  assert.equal(st.history[0].endedAt, at + 330_000);
  assert.equal(expire(st, at + 490_000), false);
  assert.equal(st.history.length, 1);
});

test('daily totals split at local midnight', () => {
  const at = new Date(2026, 10, 8, 23, 59).getTime();
  const st = session(at, 0);
  applyAction(st, { type: 'END' }, at + 120_000);
  assert.equal(st.history[0].elapsedMs, 120_000);
  assert.deepEqual(publicState(st, false, at + 125_000).stats, { todayMs: 60_000, sessionsToday: 1 });
});

test('tucking and dragging do not stop checks; errors and ambiguous pages do not count as distractions', () => {
  const st = session(1000);
  recordCheck(st, 'distracted', 1001);
  assert.equal(overlayState(st,st.session.lastCheck).mood, 'angry');
  assert.equal(overlayState(st).mood, 'idle');
  applyAction(st, { type: 'TUCK', tucked: true });
  applyAction(st, { type: 'POSITION', position: { x: 0, y: 1 } });
  recordCheck(st, 'uncertain', 1002);
  recordCheck(st, 'error', 1003, 'Check your connection.');
  assert.equal(overlayState(st).mood, 'idle');
  assert.equal(st.session.checks, 2);
  assert.equal(st.session.distractions, 1);
  assert.equal(overlayState(st).tucked, true);
  assert.equal(JSON.stringify(overlayState(st)).includes('Study algebra'), false);
});

test('a focus check uses only task, host and a bounded title and skips restricted or incognito pages', () => {
  const tab = { url: 'https://example.com/private/path?token=secret', title: 'Meeting https://example.com/private?token=secret' };
  assert.deepEqual(evidenceForTab(' Homework ', tab), { task: 'Homework', hostname: 'example.com', title: 'Meeting example.com' });
  for (const url of ['chrome://history/', 'file:///notes', 'https://chromewebstore.google.com/detail/x']) {
    assert.equal(evidenceForTab('work', { ...tab, url }), null);
  }
  assert.equal(evidenceForTab('work', { ...tab, incognito: true }), null);
});

const evidence = { task: 'Study algebra', hostname: 'example.com', title: 'Linear equations',
  sessionContext:{activeMinutes:12,recentChecks:['focused','uncertain']} };
test('OpenAI Decisions sends a typed choice question and consumes its named answer', async () => {
  const send = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/decisions');
    assert.equal(options.headers.Authorization, 'Bearer test-only');
    const data = JSON.parse(options.body);
    assert.equal(data.model, 'gpt-6-luna');
    assert.deepEqual(data.input[0].content[0].data, evidence);
    assert.match(data.questions[0].instructions,/require clear current-page evidence/);
    assert.deepEqual(data.questions[0].choices.map(item => item.value), ['focused','distracted','uncertain']);
    return Response.json({ answers: [{ name: 'focus', type: 'choice', choice: 'focused' }] });
  };
  assert.equal(await classify('openai', 'test-only', evidence, null, send), 'focused');
});

test('Google Decisions uses Gemini Decision 1 and reads the keyed answers map', async () => {
  const send = async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/decisions');
    assert.equal(options.headers['x-goog-api-key'], 'test-only');
    const data = JSON.parse(options.body);
    assert.equal(data.model, 'gemini-decision-1');
    assert.deepEqual(JSON.parse(data.input), evidence);
    assert.ok(data.questions.focus.criteria.uncertain);
    return Response.json({ answers: { focus: { type: 'choice', choice: 'distracted' } } });
  };
  assert.equal(await classify('google', 'test-only', evidence, null, send), 'distracted');
});

test('refusals go neutral, malformed responses fail closed, and errors never echo provider payloads', async () => {
  const mocked = result => async () => Response.json(result);
  assert.equal(await classify('openai', 'test', evidence, null, mocked({ answers: [{ name: 'focus', type: 'refusal' }] })), 'uncertain');
  await assert.rejects(classify('google', 'test', evidence, null, mocked({ answers: { focus: { type:'choice', choice: 'made-up' } } })), /unreadable/);
  await assert.rejects(classify('openai', 'test', evidence, null, async () => new Response('sensitive', { status: 429 })), /quota/);
});


test('site dwell times stop on window blur and pause and are capped by the deadline', () => {
  const st = session(10_000, 1);
  const first = { hostname:'school.example', title:'Private Algebra Assignment', tabId:3 };
  const video = { hostname:'video.example', title:'Linear Algebra Tutorial', tabId:7 };
  observeSite(st.session, first, 10_000);
  observeSite(st.session, video, 20_000);
  observeSite(st.session, null, 32_000);
  observeSite(st.session, video, 40_000);
  applyAction(st, { type:'PAUSE' }, 45_000);
  applyAction(st, { type:'RESUME' }, 60_000);
  observeSite(st.session, first, 60_000);
  assert.equal(endTime(st.session), 85_000);
  assert.equal(expire(st, 100_000), true);
  const sites = st.history[0].sites;
  assert.deepEqual(sites.map(({hostname, visits, elapsedMs, status}) => [hostname,visits,elapsedMs,status]),
    [['school.example', 2, 35_000,'unchecked'], ['video.example',2,17_000,'unchecked']]);
  assert.ok(!JSON.stringify(st.history).includes('Private Algebra'));
});

test('domain decisions preserve mixed use and prioritize missed sites before secondary titles', () => {
  const st = session(1000);
  const s = st.session;
  function visit(hostname, title, time) {
    observeSite(s, { hostname, title, tabId:1 }, time);
  }
  visit('video.example','lecture',1000);
  recordSiteDecision(s, { hostname:'video.example', title:'lecture' },'focused');
  visit('video.example','fun clip',2000);
  recordSiteDecision(s, { hostname:'video.example', title:'fun clip' },'distracted');
  visit('school.example','Untested page',3000);
  visit('school.example','Another untested page',9000);
  visit('short.example','A third untested page',10000);
  const candidates = recapCandidates(s, 11000, 2);
  assert.deepEqual(candidates.map(row=>row.hostname),['school.example','short.example']);
  const publicSession = publicState(st, true, 11000).session;
  assert.equal(publicSession.sites.find(row=>row.hostname==='video.example').status, 'mixed');
  assert.ok(!JSON.stringify(publicSession).includes('lecture'));
  applyAction(st,{type:'END'},11000);
  addRecapDecision(st.history[0],'short.example','uncertain');
  assert.equal(st.history[0].sites.find(row=>row.hostname==='short.example').status,'uncertain');
});

test('updating an old session without site data retains its task, history and original counts', () => {
  const st=session(1000);
  delete st.session.siteLedger;
  delete st.session.activeSite;
  st.history.push({id:'legacy',task:'Old task', checks:4, distractions:1});
  observeSite(st.session,{hostname:'example.com',title:'Now tracked',tabId:1},2000);
  applyAction(st,{type:'END'},4000);
  assert.equal(st.history[1].checks,4);
  assert.equal(st.history[0].sites[0].elapsedMs,2000);
});

test('a loading page remains eligible after main-frame commit, but pending cross-page navigation and discarded tabs are skipped', () => {
  const tab = { url:'https://play.example/2048', title:'2048 tile puzzle', status:'loading' };
  assert.equal(evidenceForTab('Study geometry',tab).title,'2048 tile puzzle');
  assert.equal(pageIssue({...tab, pendingUrl:tab.url}),null);
  assert.match(pageIssue({...tab,pendingUrl:'https://school.example/'}),/navigating/);
  assert.match(pageIssue({...tab,url:'',title:''}),/navigating/);
  assert.match(pageIssue({...tab,title:''}),/waiting for a title/);
  assert.match(pageIssue({...tab,discarded:true}),/discarded/);
  assert.equal(evidenceForTab('study',{...tab,pendingUrl:'https://other.example/'}),null);
});

test('site permissions validate and persist independently from their switch and the sound preference', async () => {
  const {normalizeAllowedSites,isAllowedSite} = await import('../runtime/session.js');
  const state = initialState();
  const names = 'Discord, HTTPS://school.example:8443/course, discord.com.\nwww.notes.example';
  assert.deepEqual(normalizeAllowedSites(names), ['discord.com','school.example','www.notes.example']);
  applyAction(state,{type:'PREFERENCES',allowedSites:names,soundEnabled:false});
  assert.equal(isAllowedSite(state.settings,'app.discord.com'),false);
  applyAction(state,{type:'PREFERENCES',allowedSitesEnabled:true});
  for (const name of ['DISCORD.COM.','staging.app.discord.com','test.school.example']) assert.equal(isAllowedSite(state.settings,name),true);
  for (const name of ['evildiscord.com','discord.com.evil.example','notes.example']) assert.equal(isAllowedSite(state.settings,name),false);
  for (const name of ['https://discord.com@evil.example/','*.com','file:///etc','chrome://settings','https://','foo..example','bad_input']) {
    assert.throws(()=>applyAction(state,{type:'PREFERENCES',allowedSites:name,soundEnabled:true}));
  }
  assert.equal(state.settings.soundEnabled,false);
  applyAction(state,{type:'PREFERENCES',allowedSitesEnabled:false});
  assert.deepEqual(state.settings.allowedSites,['discord.com','school.example','www.notes.example']);
  assert.equal(overlayState(state).soundEnabled,false);
  delete state.settings.soundEnabled;
  delete state.settings.allowedSitesEnabled;
  assert.equal(publicState(state,false).settings.soundEnabled,true);
  assert.equal(publicState(state,false).settings.allowedSitesEnabled,false);
  assert.throws(()=>applyAction(state,{type:'START',task:'Test',allowedSites:'bad input',allowedSitesEnabled:true}));
  assert.equal(state.session,null);
  applyAction(state,{type:'START',task:'Test',allowedSites:'discord',allowedSitesEnabled:true});
  assert.deepEqual(state.settings.allowedSites,['discord.com']);
});

test('dialogue distinguishes sampled focus, a locked detour and a return while the timer excludes pauses', async () => {
  const {checkLine} = await import('../runtime/dialogue.js');
  const st=session(10,0);
  for (let i=0;i<=6;i++) recordCheck(st,'focused',10 + i*60_000);
  assert.deepEqual(st.session.lastCheck.context,{kind:'steady',minutes:6});
  const check = (status,at,locked=false) => {recordCheck(st,status,at,undefined,locked);return st.session.lastCheck;};
  const lock=check('distracted',370_010,true);
  assert.deepEqual(lock.context,{kind:'lockedAfterFocus',minutes:6});
  assert.match(lock.message,/6 min/i);
  assert.equal(overlayState(st,lock).reaction,lock.message);
  assert.equal(checkLine('miso',lock,st.session.id).includes('6 min'),true);
  assert.equal(check('distracted',390_010).context.kind,'repeat');
  assert.equal(check('focused',410_010).context.kind,'returned');
  applyAction(st,{type:'PAUSE'},420_010);
  applyAction(st,{type:'RESUME'},3_000_010);
  assert.deepEqual(check('focused',3_060_010).context,{kind:'elapsed',minutes:8});
  assert.match(st.session.lastCheck.message,/8 min/);
  check('allowed',3_065_010);
  assert.deepEqual(check('distracted',3_070_010).context,{kind:'elapsed',minutes:8});
  assert.deepEqual(check('focused',3_500_010).context,{kind:'elapsed',minutes:15});
});
