import { playSound, stopSound } from './sound.js';
import { captureForDecision, visualPermission } from './visual.js';
import { probeProvider } from './connection.js';
import { addRecapDecision, applyAction, checkpointSite, decisionContext, endTime, expire, initialState, isAllowedSite, observeSite, overlayState, publicState, recapCandidates, recordCheck, recordSiteDecision } from './session.js';
import { classify, classifyWithRelay, evidenceForTab, isWebPage, pageIssue, providers, relayUrl } from './providers.js';

const checkAlarm = 'focusgpt-check';
const finishAlarm = 'focusgpt-finish';
const buddyScripts = ['runtime/petting.js', 'overlay.js'];
const lockActions = new Set(['BYPASS_LOCK', 'CLOSE_LOCK']);
const overlayActions = new Set(['OVERLAY_STATE', 'TUCK', 'POSITION', 'SFX', ...lockActions]);
const clockActions = new Set(['START', 'PAUSE', 'RESUME', 'END']);
const autoCooldown = 20_000;
let memo = {};
let checkedPages = { sessionId: null, entries: [] };
let strictPages = { sessionId: null, locks: {}, bypassed: [] };
const navigationEpoch = new Map();
let scheduledPage = null;
let settleTimer;
let foregroundRevision = 0;
const trustedStorage = initializeStorage();
let sequence = Promise.resolve();
let pendingCheck;
let tracking = null;
const recaps = new Set();
const recapRequests = new Map();
let livePreferences = {};

async function initializeStorage() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  // This marker survives worker suspension but resets when the browser closes or the extension reloads.
  const { sameBrowser, focusCheckMemo, focusPageChecks, focusStrictPages } = await chrome.storage.session.get(['sameBrowser', 'focusCheckMemo', 'focusPageChecks', 'focusStrictPages']);
  if (focusStrictPages) strictPages = focusStrictPages;
  if (focusPageChecks) checkedPages = focusPageChecks;
  memo = focusCheckMemo ?? {};
  if (!sameBrowser) {
    const { focusState } = await chrome.storage.local.get('focusState');
    if (focusState?.session?.activeSite) {
      focusState.session.activeSite = null;
      await chrome.storage.local.set({ focusState });
    }
    await chrome.storage.session.set({ sameBrowser: true });
  }
}

function serialized(work) {
  const result = sequence.then(work);
  sequence = result.catch(() => {});
  return result;
}

async function read() {
  await trustedStorage;
  const { focusState, providerKeys } = await chrome.storage.local.get(['focusState', 'providerKeys']);
  livePreferences = focusState?.settings ?? {};
  tracking = focusState?.session?.status === 'running';
  return { state: focusState ?? initialState(), keys: providerKeys ?? {} };
}

function view({ state, keys }) {
  return publicState(state, Boolean(keys[state.settings.provider]));
}

async function updateAlarms(state, reset = false) {
  if (reset || state.session?.status !== 'running') {
    await Promise.all([chrome.alarms.clear(checkAlarm), chrome.alarms.clear(finishAlarm)]);
  }
  if (state.session?.status !== 'running') return;
  if (!await chrome.alarms.get(checkAlarm)) {
    // One-shot alarms keep consecutive random intervals independent.
    const delay = 35_000 + Math.floor(Math.random() * 30_001);
    await chrome.alarms.create(checkAlarm, { when: Date.now() + delay });
  }
  const deadline = endTime(state.session);
  if (deadline && !await chrome.alarms.get(finishAlarm)) await chrome.alarms.create(finishAlarm, { when: deadline });
}

async function overlayForTab(state, tab, documentId) {
  const session = state.session;
  if (session?.status !== 'running' || pageIssue(tab)) return overlayState(state);
  if (tabAllowed(state.settings, tab)) return overlayState(state, {status:'allowed'});
  const lock = await lockForPage(session, tab, documentId);
  const entries = checkedPages.sessionId === session.id ? checkedPages.entries.filter(item => item.tabId === tab.id) : [];
  const fingerprint = entries.length && await pageFingerprint(session.id, tab);
  const matching = entries.find(item => item.fingerprint === fingerprint);
  return overlayState(state, matching ?? lock, lock);
}

async function sendOverlay(tab, state, announce = false) {
  const pageState = await overlayForTab(state, tab);
  const target = pageState.locked ? { documentId: strictPages.locks[tab.id].documentId } : { frameId: 0 };
  await chrome.tabs.sendMessage(tab.id, { type: 'OVERLAY_CHANGED', state: { ...pageState, announce } }, target);
}

async function publish(data, checkedTab = null) {
  const popup = { type: 'STATE_CHANGED', state: view(data) };
  const tabs = checkedTab ? [checkedTab] : await chrome.tabs.query({});
  await Promise.allSettled([
    chrome.runtime.sendMessage(popup),
    ...tabs.filter(tab => !tab.incognito && isWebPage(tab.url))
      .map(tab => sendOverlay(tab, data.state, Boolean(checkedTab))),
    chrome.action.setBadgeBackgroundColor({ color: '#586947' }),
    chrome.action.setBadgeText({ text: data.state.session?.status === 'running' ? 'ON' : data.state.session ? 'Ⅱ' : '' })
  ]);
}

async function persist(data, { alarms = false, keys = false, checkedTab = null } = {}) {
  tracking = data.state.session?.status === 'running';
  const values = { focusState: data.state };
  if (keys) values.providerKeys = data.keys;
  await chrome.storage.local.set(values);
  if (alarms) await updateAlarms(data.state, true);
  await publish(data, checkedTab);
}

function cancelCheck() {
  pendingCheck?.controller.abort();
  pendingCheck = undefined;
}

async function current() {
  const data = await read();
  const deadline = endTime(data.state.session);
  const now = Date.now();
  if (deadline !== null && deadline <= now) {
    const candidates = recapCandidates(data.state.session, deadline, 6, data.state.settings);
    expire(data.state, now);
    void playSound('finish', data.state.settings.soundEnabled !== false);
    prepareRecap(data, candidates);
    cancelCheck();
    clearScheduledCheck();
    await resetPageChecks();
    await persist(data, { alarms: true });
    await chrome.notifications.create('focusgpt-complete', {
      type: 'basic', iconUrl: chrome.runtime.getURL('assets/icon128.png'),
      title: 'Focus session complete!', message: 'Your buddy clocked your focus time. Take a little breather.'
    }).catch(() => {});
  }
  return data;
}

async function activePage(windowId) {
  const targeted = Number.isInteger(windowId) && windowId >= 0;
  const win = targeted ? await chrome.windows.get(windowId).catch(() => null)
    : await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!win || win.incognito || (targeted ? win.type !== 'normal' : !win.focused)) return null;
  const [tab] = await chrome.tabs.query({ windowId: win.id, active: true }).catch(() => []);
  return tab?.incognito ? null : tab;
}

async function trackingPage(lostFocus = false) {
  const active = lostFocus ? null : await activePage();
  if (active) return active;
  // A native toolbar popup can take focus from its own browser window on macOS.
  const popups = await chrome.runtime.getContexts({ contextTypes: ['POPUP'], incognito: false });
  if (!popups.length) return null;
  const owner = popups.find(context => context.windowId >= 0)
    ?? await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  const ownerId = owner?.windowId ?? owner?.id;
  return Number.isInteger(ownerId) && ownerId >= 0 ? activePage(ownerId) : null;
}

async function toolbarPage(action, documentId) {
  // The popup's own query can identify its tab even when the native popup temporarily takes window focus.
  if (Number.isInteger(action.tabId) && action.tabId >= 0) {
    const selected = await chrome.tabs.get(action.tabId).catch(() => null);
    if (selected?.active && !selected.incognito) {
      const active = await activePage(selected.windowId);
      if (active?.id === selected.id) return active;
    }
  }
  const tab = await activePage(action.windowId);
  if (tab && (isWebPage(tab.url) || tab.pendingUrl)) return tab;
  if (!documentId) return tab;
  const [popup] = await chrome.runtime.getContexts({ contextTypes: ['POPUP'], documentIds: [documentId], incognito: false });
  if (!popup) return tab;
  if (tab && popup.windowId < 0 && !tab.url?.startsWith(chrome.runtime.getURL(''))) return tab;
  // Chrome can expose -1 for a native POPUP. Its owning regular window is then the last normal window.
  // Consult only that specific window, and never search background tabs for a page to classify.
  const ownerId = popup.windowId >= 0 ? popup.windowId
    : (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id;
  if (!Number.isInteger(ownerId) || ownerId < 0 || ownerId === action.windowId) return tab;
  return await activePage(ownerId) ?? tab;
}

function tabAllowed(settings, tab) {
  return tab && isWebPage(tab.url) && isAllowedSite(settings, new URL(tab.url).hostname);
}

function observedPage(tab, settings) {
  const evidence = evidenceForTab('', tab);
  if (!evidence) return null;
  const allowed = isAllowedSite(settings, evidence.hostname);
  return { hostname:evidence.hostname, title:allowed ? '' : evidence.title, tabId:tab.id, allowed };
}

async function deliverToActiveTab(tab, state) {
  if (!tab || tab.incognito || !isWebPage(tab.url)) return;
  try {
    await sendOverlay(tab, state);
  } catch {
    // Reattach on already-loaded or newly allowed sites after an extension reload.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: buddyScripts, injectImmediately: true }).catch(() => {});
  }
}

function clearScheduledCheck() {
  clearTimeout(settleTimer);
  scheduledPage = null;
}

function samePage(target, tab) {
  return Boolean(tab && target.tabId === tab.id && target.url === tab.url && target.title === tab.title);
}

async function pageFingerprint(sessionId, tab, includeTitle = true) {
  // Keep only an opaque session-specific fingerprint across worker suspensions, never a URL or an image.
  const bytes = new TextEncoder().encode(JSON.stringify([sessionId, tab.id, tab.url, includeTitle ? tab.title : null]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function rememberPageCheck(job, check) {
  const prior = checkedPages.sessionId === job.sessionId ? checkedPages.entries : [];
  const entry = { tabId: job.tabId, fingerprint: job.fingerprint, status: check.status, at: check.at, lineIndex: check.lineIndex, context:check.context };
  checkedPages = { sessionId: job.sessionId, entries: [entry, ...prior.filter(item => item.fingerprint !== entry.fingerprint)].slice(0, 128) };
  await chrome.storage.session.set({ focusPageChecks: checkedPages });
}

async function resetPageChecks() {
  checkedPages = { sessionId:null, entries:[] };
  strictPages = { sessionId: null, locks: {}, bypassed: [] };
  await chrome.storage.session.set({ focusPageChecks: checkedPages, focusStrictPages: strictPages });
}

async function getDocument(tab) {
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, injectImmediately: true, func: () => location.href
    });
    return frame?.result === tab.url ? frame.documentId : null;
  } catch { return null; }
}

function sameOrigin(tab, senderUrl) {
  return isWebPage(tab?.url) && isWebPage(senderUrl) && new URL(tab.url).origin === new URL(senderUrl).origin;
}

async function lockForPage(session, tab, documentId) {
  if (!session?.strictMode || session.status !== 'running' || strictPages.sessionId !== session.id) return null;
  const lock = strictPages.locks[tab.id];
  if (!lock || (documentId && documentId !== lock.documentId)) return null;
  return lock.page === await pageFingerprint(session.id, tab, false) ? lock : null;
}

async function lockDistraction(session, job, tab) {
  if (!session.strictMode || !job.documentId || job.epoch !== navigationEpoch.get(tab.id)) return;
  const documentId = await getDocument(tab);
  if (documentId !== job.documentId || job.epoch !== navigationEpoch.get(tab.id)) return;
  const page = await pageFingerprint(session.id, tab, false);
  if (strictPages.sessionId !== session.id) strictPages = { sessionId:session.id, locks:{}, bypassed:[] };
  if (strictPages.bypassed.includes(page)) return;
  const lock = { page, documentId, token:crypto.randomUUID(), status:'distracted' };
  strictPages.locks[tab.id] = lock;
  return lock;
}

async function releaseLocks() {
  if (!Object.keys(strictPages.locks).length) return;
  strictPages.locks = {};
  await chrome.storage.session.set({ focusStrictPages:strictPages });
}

function invalidateDocument(tabId) {
  if (tracking === false) return;
  navigationEpoch.set(tabId, (navigationEpoch.get(tabId) ?? 0) + 1);
  void serialized(async () => {
    await trustedStorage;
    if (!strictPages.locks[tabId]) return;
    delete strictPages.locks[tabId];
    await chrome.storage.session.set({ focusStrictPages:strictPages });
  }).catch(() => {});
}

async function handleLockAction(data, action, fromOverlay, documentId, senderTab, senderUrl) {
  const session = data.state.session;
  if (!fromOverlay || !documentId || !senderTab || action.sessionId !== session?.id || typeof action.lockToken !== 'string') {
    throw new Error('This lock action is no longer available.');
  }
  const tab = await activePage(senderTab.windowId);
  // Chrome retains the document's initial sender.url after history.pushState.
  // The browser's documentId, current URL and opaque page token bind an action to the current route.
  if (tab?.id !== senderTab.id || pageIssue(tab) || tabAllowed(data.state.settings, tab) || !sameOrigin(tab, senderUrl)) throw new Error('The locked page has changed.');
  const epoch = navigationEpoch.get(tab.id);
  const lock = await lockForPage(session, tab, documentId);
  if (!lock || lock.token !== action.lockToken || await getDocument(tab) !== documentId || navigationEpoch.get(tab.id) !== epoch) {
    throw new Error('The locked page has changed.');
  }
  // The browser chooses the sender tab. A message cannot request a different close target.
  if (action.type === 'CLOSE_LOCK') await chrome.tabs.remove(tab.id);
  else strictPages.bypassed.push(lock.page);
  delete strictPages.locks[tab.id];
  await chrome.storage.session.set({ focusStrictPages:strictPages });
  if (action.type === 'BYPASS_LOCK') await sendOverlay(tab, data.state);
  return { ok:true, state:await overlayForTab(data.state, action.type === 'BYPASS_LOCK' ? tab : null, documentId) };
}

function scheduleSettledPage(session, tab) {
  if (session?.status !== 'running' || pageIssue(tab) || tabAllowed(livePreferences, tab)) { clearScheduledCheck(); return; }
  if (scheduledPage?.sessionId === session.id && samePage(scheduledPage, tab)) return;
  clearScheduledCheck();
  const target = { sessionId: session.id, tabId: tab.id, url: tab.url, title: tab.title };
  scheduledPage = target;
  // Wait until the user settles on this page. A recent check on another tab
  // must not delay it. The persistent periodic alarm survives worker suspension.
  // Reserve a little of the five-second window for Chrome's asynchronous tab lookup.
  const delay = 2000 + Math.floor(Math.random() * 2801);
  settleTimer = setTimeout(() => {
    if (scheduledPage !== target) return;
    scheduledPage = null;
    void checkNow(false, { target }).catch(() => {});
  }, delay);
}

function captureForeground({ lostFocus = false, repair = false } = {}) {
  foregroundRevision++;
  if (tracking === false) return;
  const eventAt = Date.now();
  void serialized(async () => {
    const data = await current();
    if (data.state.session?.status !== 'running') return;
    const tab = await trackingPage(lostFocus);
    if (observeSite(data.state.session, observedPage(tab, data.state.settings), Math.max(eventAt, data.state.session.resumedAt))) {
      // Tab changes are frequent. Save the private visit ledger without waking every tab's buddy.
      await chrome.storage.local.set({ focusState: data.state });
    }
    scheduleSettledPage(data.state.session, tab);
    if (repair) await deliverToActiveTab(tab, data.state);
  }).catch(() => {});
}

function prepareRecap(data, candidates) {
  const entry = data.state.history[0];
  if (!entry || !candidates.length) return;
  const provider = data.state.settings.provider;
  const pending = pendingCheck;
  const reusable = pending?.sessionId === entry.id && pending.provider === provider &&
    candidates.some(item => item.hostname === pending.evidence.hostname && item.title === pending.evidence.title);
  if (reusable) pendingCheck = undefined;
  entry.recapPending = true;
  recaps.add(entry.id);
  void runRecap(entry.id, provider, data.keys[provider], candidates, reusable ? pending : null).catch(() => {});
}

async function runRecap(id, provider, key, candidates, pending) {
  const results = [];
  const signal = AbortSignal.timeout(8000);
  if (pending) signal.addEventListener('abort', () => pending.controller.abort(), { once: true });
  try {
    const connected = pending || key || (await connection(provider, {})).connected;
    if (connected) {
      async function next() {
        while (candidates.length && !signal.aborted) {
          const evidence = candidates.shift();
          if (isAllowedSite(livePreferences, evidence.hostname)) continue;
          const reuse = pending && evidence.hostname === pending.evidence.hostname && evidence.title === pending.evidence.title;
          const controller = reuse ? pending.controller : new AbortController();
          recapRequests.set(controller, evidence.hostname);
          try {
            const decision = reuse ? await pending.decision : await decide(provider, key, evidence, AbortSignal.any([signal,controller.signal]));
            if (!controller.signal.aborted && decision.status !== 'error') results.push({ hostname: evidence.hostname, status: decision.status });
          } finally { recapRequests.delete(controller); }
        }
      }
      await Promise.all([next(), next()]);
    }
  } finally {
    await serialized(async () => {
      const data = await read();
      const entry = data.state.history.find(item => item.id === id);
      recaps.delete(id);
      if (!entry) return;
      for (const site of entry.sites) {
        if (isAllowedSite(data.state.settings, site.hostname)) {
          site.allowed = true;
          if (site.status === 'unchecked') site.status = 'allowed';
        }
      }
      for (const {hostname, status} of results) {
        if (!isAllowedSite(data.state.settings, hostname)) addRecapDecision(entry, hostname, status);
      }
      entry.recapPending = false;
      await persist(data);
    });
  }
}

async function checkNow(manual, action = {}, documentId) {
  const prepared = await serialized(async () => {
    const data = await current();
    const s = data.state.session;
    if (s?.status !== 'running') {
      if (manual) throw new Error('Start or resume a session to check your tab.');
      return {};
    }
    // Reschedule immediately so a worker interruption can't silently stop checks.
    await updateAlarms(data.state);
    const tab = manual ? await toolbarPage(action, documentId) : await activePage();
    const evidence = evidenceForTab(s.task, tab);
    if (!evidence) {
      if (manual) throw new Error(pageIssue(tab));
      return {};
    }
    if (action.target && (action.target.sessionId !== s.id || !samePage(action.target, tab))) return {};
    if (isAllowedSite(data.state.settings, evidence.hostname)) {
      const now = Date.now();
      const changed = observeSite(s, observedPage(tab, data.state.settings), now);
      if (manual) {
        recordCheck(data.state, 'allowed', now);
        Object.assign(s.lastCheck, {input:'allowlist', trigger:'manual'});
      }
      if (changed || manual) await persist(data, {checkedTab:tab});
      return {};
    }
    const locked = await lockForPage(s, tab);
    if (locked) {
      const currentDocument = await getDocument(tab);
      if (!currentDocument || currentDocument === locked.documentId) {
        if (manual) throw new Error('Your buddy has locked this page. Bypass the lock to check it again.');
        return {};
      }
      delete strictPages.locks[tab.id];
      await chrome.storage.session.set({ focusStrictPages:strictPages });
    }
    const fingerprint = await pageFingerprint(s.id, tab);
    const trigger = manual ? 'manual' : action.target ? 'navigation' : 'periodic';
    if (!manual && memo.sessionId === s.id) {
      const now = Date.now();
      if (trigger === 'navigation') {
        const recent = checkedPages.sessionId === s.id && checkedPages.entries.find(item => item.fingerprint === fingerprint);
        if (recent && recent.at > (memo.cacheResetAt ?? 0) && now - recent.at < autoCooldown) return {};
      } else {
        if (scheduledPage && samePage(scheduledPage, tab)) return {};
        if (now < memo.lastAttempt + autoCooldown) return {};
        if (memo.success === fingerprint && !await chrome.permissions.contains(visualPermission)) return {};
      }
    }
    const windowId = manual ? tab.windowId ?? action.windowId : undefined;
    if (pendingCheck) {
      const same = pendingCheck.tabId === tab.id && pendingCheck.tabUrl === tab.url && pendingCheck.evidence.hostname === evidence.hostname &&
        pendingCheck.evidence.title === evidence.title;
      if (same) {
        if (windowId !== undefined) pendingCheck.windowId = windowId;
        return { reuse: pendingCheck.promise };
      }
      cancelCheck();
    }
    clearScheduledCheck();
    const sampleTime = Date.now();
    evidence.sessionContext = decisionContext(s, sampleTime);
    memo = { ...memo, sessionId:s.id, lastAttempt:sampleTime, success:memo.sessionId === s.id ? memo.success ?? null : null };
    await chrome.storage.session.set({ focusCheckMemo: memo });
    observeSite(s, observedPage(tab, data.state.settings), sampleTime);
    checkpointSite(s, sampleTime);
    await chrome.storage.local.set({ focusState: data.state });
    const provider = data.state.settings.provider;
    const epoch = navigationEpoch.get(tab.id);
    const checkedDocument = s.strictMode ? await getDocument(tab) : null;
    const job = { epoch, documentId:checkedDocument, controller: new AbortController(), sessionId: s.id, tabId: tab.id, tabUrl: tab.url, evidence, provider, windowId, trigger, fingerprint };
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(20_000)]);
    pendingCheck = job;
    job.decision = liveDecision(job, data.keys[provider], tab, signal);
    job.promise = finishCheck(job);
    return { reuse: job.promise };
  });
  if (prepared.reuse) await prepared.reuse;
  return serialized(async () => ({ ok: true, state: view(await current()) }));
}

async function liveDecision(job, key, tab, signal) {
  const revision = foregroundRevision;
  async function stillCurrent() {
    const foreground = await activePage();
    return pendingCheck === job && revision === foregroundRevision && !pageIssue(foreground) && !(foreground.splitViewId >= 0) &&
      foreground.id === tab.id && foreground.windowId === tab.windowId && foreground.url === tab.url && foreground.title === tab.title;
  }
  const canSendImage = await chrome.permissions.contains(visualPermission) && (key || (await connection(job.provider, {})).connected);
  let image = canSendImage ? await captureForDecision(tab, stillCurrent, signal) : null;
  if (signal.aborted) return { status:'error' };
  if (image && (pendingCheck !== job || foregroundRevision !== revision)) image = null;
  const decision = await decide(job.provider, key, job.evidence, signal, image);
  if (image && [400, 413, 415, 422].includes(decision.httpStatus) && !signal.aborted) {
    return decide(job.provider, key, job.evidence, signal);
  }
  return decision;
}

async function decide(provider, key, evidence, signal, image = null) {
  try {
    const status = key ? await classify(provider, key, evidence, signal, fetch, image)
      : await classifyWithRelay(provider, evidence, signal, image);
    return { status, input: image ? 'visual' : 'text' };
  } catch (error) {
    return { status: 'error', input: image ? 'visual' : 'text', message: error.message, httpStatus:error.status };
  }
}

async function finishCheck(job) {
  const { status, message, input } = await job.decision;
  try {
    await serialized(async () => {
      if (pendingCheck !== job || job.controller.signal.aborted) return;
      const data = await current();
      const s = data.state.session;
      if (s?.status !== 'running' || s.id !== job.sessionId) return;
      // Retain the original page's verdict in the recap. Only the currently checked page can trigger a nudge.
      const tab = await activePage(job.windowId);
      const fresh = evidenceForTab(s.task, tab);
      const isCurrent = tab?.id === job.tabId && tab.url === job.tabUrl && fresh?.hostname === job.evidence.hostname && fresh.title === job.evidence.title;
      if (isAllowedSite(data.state.settings, job.evidence.hostname)) return;
      const recorded = recordSiteDecision(s, job.evidence, status);
      if (isCurrent) {
        const lock = status === 'distracted' && await lockDistraction(s, job, tab);
        recordCheck(data.state, status, Date.now(), message, Boolean(lock));
        Object.assign(s.lastCheck, { input, trigger: job.trigger });
        if (lock) {
          Object.assign(lock, {context:s.lastCheck.context, lineIndex:s.lastCheck.lineIndex, at:s.lastCheck.at});
          await chrome.storage.session.set({ focusStrictPages:strictPages });
        }
        if (status === 'distracted') void playSound(lock ? 'lock' : 'alarm', data.state.settings.soundEnabled !== false);
        await rememberPageCheck(job, s.lastCheck);
        if (status !== 'error' && memo.sessionId === s.id) {
          memo.success = job.fingerprint;
          await chrome.storage.session.set({ focusCheckMemo: memo });
        }
      }
      else if (recorded) s.checks++;
      else return;
      await persist(data, { checkedTab: isCurrent ? tab : null });
    });
  } finally {
    if (pendingCheck === job) pendingCheck = undefined;
  }
}

async function connection(provider, keys) {
  if (keys[provider]) return { ok: true, connected: true, source: 'personal' };
  try {
    const res = await fetch(relayUrl + '/connection', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FocusGPT': '1' },
      body: JSON.stringify({ provider }), credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2000)
    });
    const body = res.ok && await res.json();
    if (body?.connected === true) return { ok: true, connected: true, source: 'relay' };
  } catch { /* The relay is optional when using a personal key. */ }
  return { ok: true, connected: false, source: null };
}

async function applySettings(data, action) {
  if (!providers.includes(action.provider)) throw new Error('Choose OpenAI or Google.');
  if (action.apiKey !== undefined) {
    if (typeof action.apiKey !== 'string' || action.apiKey.length > 4096) throw new Error('Enter a valid provider key.');
    const key = action.apiKey.trim();
    if (key) {
      if (/\s/.test(key)) throw new Error('A provider key cannot contain spaces.');
      data.keys[action.provider] = key;
    }
  }
  if (action.clearKey) delete data.keys[action.provider];
  data.state.settings.provider = action.provider;
}

async function updateAllowances(data, now) {
  const {settings, session} = data.state;
  livePreferences = settings;
  if (pendingCheck && isAllowedSite(settings, pendingCheck.evidence.hostname)) cancelCheck();
  for (const [controller,hostname] of recapRequests) {
    if (isAllowedSite(settings, hostname)) controller.abort();
  }
  if (!session) return;
  const tabs = await chrome.tabs.query({});
  const allowedIds = new Set(tabs.filter(tab => tabAllowed(settings,tab)).map(tab => tab.id));
  for (const id of allowedIds) delete strictPages.locks[id];
  checkedPages.entries = checkedPages.entries.filter(item => !allowedIds.has(item.tabId));
  memo.success = null; // Removing a domain from the list must allow a fresh automatic decision.
  memo.cacheResetAt = now;
  await chrome.storage.session.set({focusPageChecks:checkedPages,focusStrictPages:strictPages,focusCheckMemo:memo});
  const page = session.status === 'running' ? await trackingPage() : null;
  if (session.status === 'running') observeSite(session, observedPage(page,settings), now);
  for (const site of session.siteLedger ?? []) {
    if (isAllowedSite(settings, site.hostname)) {
      site.allowed = true;
      site.samples = []; // Prior page titles on this approved site no longer need recap verification.
    }
  }
  if (session.status !== 'running') return;
  if (tabAllowed(settings,page)) {
    recordCheck(data.state, 'allowed', now);
    Object.assign(session.lastCheck, {input:'allowlist'});
  } else if (session.lastCheck?.status === 'allowed') session.lastCheck = null;
  clearScheduledCheck();
  scheduleSettledPage(session, page);
}

async function handle(action, overlay, documentId, senderTab, senderUrl) {
  if (action.type === 'CHECK_NOW') return checkNow(true, action, documentId);
  if (action.type === 'CONNECTION' || action.type === 'TEST_CONNECTION') {
    const { state, keys } = await serialized(current);
    const provider = providers.includes(action.provider) ? action.provider : state.settings.provider;
    if (action.type === 'TEST_CONNECTION') return probeProvider(provider, keys[provider]);
    return connection(provider, keys);
  }
  return serialized(async () => {
    const data = await current();
    const type = action.type;
    if (type === 'SFX') {
      if (!['pet','button'].includes(action.cue)) throw new Error('Unknown sound.');
      if (overlay) {
        const active = await activePage();
        const buddyAvailable = data.state.session?.status === 'running' || data.state.settings.alwaysShowBuddy !== false;
        if (action.cue !== 'pet' || !buddyAvailable || active?.id !== senderTab?.id ||
            pageIssue(active) || !sameOrigin(active,senderUrl) || !documentId || await getDocument(active) !== documentId) {
          throw new Error('Sound is unavailable on this page.');
        }
      }
      void playSound(action.cue, data.state.settings.soundEnabled !== false);
      return {ok:true};
    }
    if (lockActions.has(type)) return handleLockAction(data, action, overlay, documentId, senderTab, senderUrl);
    if (type !== 'STATE' && type !== 'OVERLAY_STATE') {
      const now = Date.now();
      const previousStatus = data.state.session?.status;
      const strictChanged = type === 'STRICT_MODE' && Boolean(data.state.session?.strictMode) !== action.enabled;
      const candidates = type === 'END' ? recapCandidates(data.state.session, now, 6, data.state.settings) : [];
      if (type === 'SETTINGS') await applySettings(data, action);
      else applyAction(data.state, action, now);
      if (type === 'PREFERENCES' && action.soundEnabled === false) void stopSound();
      if ((type === 'PREFERENCES' || type === 'START') && (action.allowedSites !== undefined || action.allowedSitesEnabled !== undefined)) {
        await updateAllowances(data, now);
      }
      if (type === 'START' || type === 'END') await resetPageChecks();
      if (type === 'PAUSE' || strictChanged) await releaseLocks();
      if (clockActions.has(type) || type === 'SETTINGS' || strictChanged) {
        clearScheduledCheck();
        if (memo.sessionId) {
          memo = type === 'END' || type === 'START' ? {} : { ...memo, success:null, cacheResetAt:now };
          await chrome.storage.session.set({ focusCheckMemo: memo });
        }
      }
      if (type === 'START' || type === 'RESUME') {
        tracking = true;
        const tab = await toolbarPage(action, documentId);
        observeSite(data.state.session, observedPage(tab, data.state.settings), now);
        await deliverToActiveTab(tab, data.state);
        scheduleSettledPage(data.state.session, tab);
      }
      if ((type === 'SETTINGS' || strictChanged) && data.state.session?.status === 'running') {
        scheduleSettledPage(data.state.session, await activePage());
      }
      if (type === 'END') prepareRecap(data, candidates);
      if (clockActions.has(type) || type === 'SETTINGS' || strictChanged) cancelCheck();
      await persist(data, { alarms: clockActions.has(type), keys: type === 'SETTINGS' });
      if (clockActions.has(type) && previousStatus !== data.state.session?.status) {
        const cue = type === 'END' ? 'finish' : type === 'PAUSE' ? 'pause' : 'start';
        void playSound(cue, data.state.settings.soundEnabled !== false);
      }
    }
    if (overlay || type === 'OVERLAY_STATE') {
      if (data.state.session?.status !== 'running') return {ok:true, state:overlayState(data.state)};
      const tab = senderTab && await chrome.tabs.get(senderTab.id).catch(() => null);
      const matches = tab?.url === senderUrl || (sameOrigin(tab, senderUrl) && documentId && await getDocument(tab) === documentId);
      const state = await overlayForTab(data.state, matches ? tab : null, documentId);
      return { ok: true, state };
    }
    return { ok: true, state: view(data) };
  });
}

chrome.runtime.onMessage.addListener((action, sender, respond) => {
  if (!action || action.target === 'focusgpt-audio' || !sender.url || sender.id !== chrome.runtime.id || action.type === 'STATE_CHANGED') return;
  const overlay = !sender.url.startsWith(chrome.runtime.getURL(''));
  if (overlay && (sender.tab?.incognito || sender.frameId !== 0 || !isWebPage(sender.url) || !overlayActions.has(action.type))) {
    respond({ ok: false, error: 'Unavailable on this page.' });
    return;
  }
  handle(action, overlay, sender.documentId, sender.tab, sender.url).then(respond, error => respond({ ok: false, error: error.message }));
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === checkAlarm) void checkNow(false).catch(() => {});
  if (alarm.name === finishAlarm) void serialized(async () => { await updateAlarms((await current()).state); });
});

chrome.permissions.onRemoved.addListener(removed => {
  if (!removed.origins?.includes('<all_urls>')) return;
  foregroundRevision++;
  cancelCheck();
});

chrome.runtime.onInstalled.addListener(async () => {
  // Content scripts registered in the manifest first run on navigation. Mount on existing pages too.
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.filter(tab => !tab.incognito && isWebPage(tab.url))
    .map(tab => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: buddyScripts, injectImmediately: true })));
});

chrome.tabs.onActivated.addListener(() => captureForeground({ repair: true }));
chrome.tabs.onUpdated.addListener((id, changed, tab) => {
  if ('url' in changed || changed.status === 'loading' || changed.discarded) invalidateDocument(id);
  if (tab.active && ('url' in changed || 'title' in changed || 'status' in changed || 'discarded' in changed || 'splitViewId' in changed)) captureForeground({ repair:true });
});
chrome.tabs.onRemoved.addListener(id => { invalidateDocument(id); navigationEpoch.delete(id); captureForeground(); });
chrome.windows.onFocusChanged.addListener(id => captureForeground({ lostFocus: id === chrome.windows.WINDOW_ID_NONE, repair: id !== chrome.windows.WINDOW_ID_NONE }));

const restore = () => serialized(async () => {
  const data = await current();
  // MV3 workers may be interrupted. Forgotten verifications stay explicitly unchecked.
  const legacyVisualSetting = Object.hasOwn(data.state.settings, 'visualChecks');
  if (legacyVisualSetting) delete data.state.settings.visualChecks;
  const interrupted = data.state.history.filter(entry => entry.recapPending && !recaps.has(entry.id));
  for (const entry of interrupted) entry.recapPending = false;
  const session = data.state.session;
  const tab = session?.status === 'running' ? await trackingPage() : null;
  const changed = session?.status === 'running' && observeSite(session, observedPage(tab, data.state.settings), Date.now());
  scheduleSettledPage(session, tab);
  if (interrupted.length || changed || legacyVisualSetting) await persist(data);
  await updateAlarms(data.state);
});
chrome.runtime.onStartup.addListener(restore);
void restore();
