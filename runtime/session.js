import { checkLine } from './dialogue.js';

const minute = 60_000;

export function initialState() {
  return {
    settings: { skin: 'pip', tucked: false, provider: 'openai', position: null,
      allowedSites: [], allowedSitesEnabled: false, soundEnabled: true, alwaysShowBuddy: true },
    session: null, history: [], days: {}
  };
}

export function normalizeAllowedSites(input) {
  const tokens = typeof input === 'string' ? input.trim().split(/[\s,;]+/) : input;
  if (!Array.isArray(tokens) || tokens.length > 100) throw new Error('Enter up to 100 site addresses.');
  const domains = new Set();
  for (const token of tokens) {
    if (typeof token !== 'string' || token.length > 2048) throw new Error('Enter a site name or website address.');
    let value = token.trim().toLowerCase();
    if (!value) continue;
    if (value === 'discord') value = 'discord.com';
    try {
      if (/[\\\s@*]/.test(value) || (!/^https?:\/\//.test(value) && value.includes('://'))) throw Error();
      const url = new URL(/^https?:\/\//.test(value) ? value : 'https://' + value);
      const host = url.hostname.replace(/\.$/, '');
      if (!host.includes('.') || host.length > 253 ||
          !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw Error();
      domains.add(host);
    } catch { throw new Error('Enter a full domain such as docs.google.com, or the shortcut discord.'); }
  }
  return [...domains];
}

export function isAllowedSite(settings, hostname) {
  if (!settings.allowedSitesEnabled || !hostname) return false;
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (settings.allowedSites ?? []).some(domain => host === domain || host.endsWith('.' + domain));
}

export function endTime(session) {
  if (session?.status !== 'running' || !session.durationMinutes) return null;
  return session.resumedAt + session.durationMinutes * minute - session.elapsedMs;
}

function dayKey(time) {
  const date = new Date(time);
  const pad = value => String(value).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

function addTime(days, start, end, sessionDays) {
  while (start < end) {
    const date = new Date(start);
    const nextDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
    const until = Math.min(end, nextDay);
    const key = dayKey(start);
    const day = days[key] ??= { ms: 0, sessions: 0 };
    day.ms += until - start;
    if (sessionDays) {
      const share = sessionDays[key] ??= { ms: 0, sessions: 0 };
      share.ms += until - start;
    }
    start = until;
  }
}

function settle(state, time) {
  const s = state.session;
  if (s.status !== 'running') return;
  const end = Math.min(time, endTime(s) ?? time);
  addTime(state.days, s.resumedAt, end, s.creditedDays);
  s.elapsedMs += Math.max(0, end - s.resumedAt);
  s.resumedAt = null;
}

export function complete(state, time, reason = 'ended') {
  const s = state.session;
  if (!s) return;
  const endedAt = Math.min(time, endTime(s) ?? time);
  observeSite(s, null, endedAt);
  settle(state, endedAt);
  const { id, task, startedAt, elapsedMs, checks, distractions, durationMinutes } = s;
  const key = dayKey(endedAt);
  const day = state.days[key] ??= { ms: 0, sessions: 0 };
  day.sessions++;
  if (s.creditedDays) {
    const share = s.creditedDays[key] ??= { ms: 0, sessions: 0 };
    share.sessions++;
  }
  state.history.unshift({ id, task, startedAt, endedAt, elapsedMs, checks, distractions, durationMinutes, reason,
    skin: state.settings.skin, sites: summarizeSites(s), recapPending: false,
    ...(s.creditedDays ? { creditedDays: s.creditedDays } : {}) });
  state.history.splice(60);
  state.session = null;
}

// Older sessions saved elapsed time and daily totals, but no per-session day split.
// With newer sessions removed from the totals, every credited millisecond after
// this session's start day belongs to it. Any remaining time belongs to its start day.
function sessionCredits(session, available, now) {
  if (session.creditedDays) return session.creditedDays;
  const credits = {};
  const first = dayKey(session.startedAt);
  const last = dayKey(session.endedAt ?? now);
  let remaining = session.elapsedMs || 0;
  for (const key of Object.keys(available).sort().reverse()) {
    if (!remaining || key < first) break;
    if (key > last) continue;
    const ms = Math.min(remaining, available[key].ms);
    if (ms > 0) credits[key] = { ms, sessions: 0 };
    remaining -= ms;
  }
  if (Number.isFinite(session.endedAt)) {
    const day = credits[last] ??= { ms: 0, sessions: 0 };
    day.sessions = 1;
  }
  return credits;
}

function subtractCredits(days, credits) {
  for (const [key, amount] of Object.entries(credits)) {
    const day = days[key];
    if (!day) continue;
    day.ms = Math.max(0, day.ms - amount.ms);
    day.sessions = Math.max(0, day.sessions - amount.sessions);
    if (!day.ms && !day.sessions) delete days[key];
  }
}

function deleteSession(state, id, now) {
  if (typeof id !== 'string' || !id) throw new Error('Choose a saved session to delete.');
  const index = state.history.findIndex(entry => entry.id === id);
  if (index === -1) return;
  const entry = state.history[index];
  let credits = entry.creditedDays;
  if (!credits) {
    const available = structuredClone(state.days);
    if (state.session) subtractCredits(available, sessionCredits(state.session, available, now));
    for (const newer of state.history.slice(0, index)) {
      subtractCredits(available, sessionCredits(newer, available, now));
    }
    credits = sessionCredits(entry, available, now);
  }
  subtractCredits(state.days, credits);
  state.history.splice(index, 1);
}

export function expire(state, now) {
  const end = endTime(state.session);
  if (end === null || end > now) return false;
  complete(state, end, 'completed');
  return true;
}

export function applyAction(state, action, now = Date.now(), makeId = () => crypto.randomUUID()) {
  const s = state.session;
  switch (action.type) {
    case 'START': {
      if (s) throw new Error('End your current session before starting another.');
      const task = typeof action.task === 'string' ? action.task.trim() : '';
      if (!task || task.length > 500) throw new Error('Describe your task in 1 to 500 characters.');
      const durationMinutes = action.durationMinutes ?? 0;
      if (!Number.isInteger(durationMinutes) || durationMinutes < 0 || durationMinutes > 1440) {
        throw new Error('Choose a session length of up to 24 hours.');
      }
      if (action.strictMode !== undefined && typeof action.strictMode !== 'boolean') throw new Error('Choose whether to lock off-task pages.');
      if (action.allowedSites !== undefined || action.allowedSitesEnabled !== undefined) {
        applyAction(state, { type:'PREFERENCES', allowedSites:action.allowedSites, allowedSitesEnabled:action.allowedSitesEnabled }, now);
      }
      state.session = { strictMode: action.strictMode === true, id: makeId(), task, status: 'running', startedAt: now, resumedAt: now,
        elapsedMs: 0, durationMinutes, checks: 0, distractions: 0, lastCheck: null, siteLedger: [], activeSite: null,
        creditedDays: {} };
      break;
    }
    case 'PAUSE':
      if (s?.status === 'running') {
        observeSite(s, null, now); settle(state, now); s.status = 'paused';
        delete s.checkRun;
        delete s.recentChecks;
      }
      break;
    case 'RESUME':
      if (s?.status === 'paused') { s.resumedAt = now; s.status = 'running'; }
      break;
    case 'END':
      complete(state, now);
      break;
    case 'STRICT_MODE':
      if (!s) throw new Error('Start a session before changing its page lock.');
      if (typeof action.enabled !== 'boolean') throw new Error('Choose whether to lock off-task pages.');
      s.strictMode = action.enabled;
      break;
    case 'PREFERENCES': {
      const changes = {};
      if (action.allowedSites !== undefined) changes.allowedSites = normalizeAllowedSites(action.allowedSites);
      for (const name of ['allowedSitesEnabled','soundEnabled','alwaysShowBuddy']) {
        if (action[name] === undefined) continue;
        if (typeof action[name] !== 'boolean') throw new Error('Choose an enabled or disabled setting.');
        changes[name] = action[name];
      }
      Object.assign(state.settings, changes);
      break;
    }
    case 'DELETE_SESSION':
      deleteSession(state, action.id, now);
      break;
    case 'CLEAR_HISTORY':
      state.days = s ? structuredClone(sessionCredits(s, state.days, now)) : {};
      state.history = [];
      break;
    case 'TUCK':
      if (typeof action.tucked !== 'boolean') throw new Error('Choose a buddy visibility setting.');
      state.settings.tucked = action.tucked;
      break;
    case 'POSITION': {
      const { x, y } = action.position || {};
      if (![x, y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) throw new Error('Invalid position.');
      state.settings.position = { x, y };
      break;
    }
    case 'SKIN':
      if (!['pip','miso','boba'].includes(action.skin)) throw new Error('Choose a buddy.');
      state.settings.skin = action.skin;
      break;
    default:
      throw new Error('Unknown session action.');
  }
}

function verdict(counts) {
  if (counts.focused && counts.distracted) return 'mixed';
  if (counts.distracted) return 'distracted';
  if (counts.focused) return 'focused';
  return counts.uncertain ? 'uncertain' : 'unchecked';
}

function sampleFor(site, title) {
  let sample = site.samples.find(item => item.title === title);
  if (!sample) {
    sample = { title, elapsedMs: 0, checked: false };
    site.samples.push(sample);
  }
  return sample;
}

export function checkpointSite(s, time) {
  const active = s.activeSite;
  if (!active) return;
  const site = s.siteLedger.find(item => item.hostname === active.hostname);
  const delta = Math.max(0, Math.min(time, endTime(s) ?? time) - active.since);
  site.elapsedMs += delta;
  if (active.title) {
    sampleFor(site, active.title).elapsedMs += delta;
    // Keep only a small set of representative page titles while the session runs.
    site.samples.sort((a, b) => b.elapsedMs - a.elapsedMs);
    site.samples.splice(6);
  }
  active.since += delta;
}

export function observeSite(s, page, now) {
  if (s?.status !== 'running') return false;
  const prev = s.activeSite;
  now = Math.max(now, prev?.since ?? now);
  if (!prev && !page) return false;
  const sameTab = prev && page && prev.tabId === page.tabId && prev.hostname === page.hostname;
  if (sameTab && prev.title === page.title && Boolean(prev.allowed) === Boolean(page.allowed)) return false;
  checkpointSite(s, now);
  s.activeSite = null;
  if (!page || page.allowed) delete s.checkRun;
  if (!page) return true;
  s.siteLedger ??= [];
  let site = s.siteLedger.find(item => item.hostname === page.hostname);
  if (!site) {
    site = { hostname: page.hostname, elapsedMs: 0, visits: 0,
      decisions: { focused: 0, distracted: 0, uncertain: 0 }, samples: [] };
    s.siteLedger.push(site);
  }
  if (!sameTab) site.visits++;
  if (page.allowed) site.allowed = true;
  s.activeSite = { tabId: page.tabId, hostname: page.hostname, title: page.allowed ? '' : page.title, since: now, allowed:Boolean(page.allowed) };
  return true;
}

export function recordSiteDecision(s, evidence, status) {
  const site = s.siteLedger?.find(item => item.hostname === evidence.hostname);
  if (!site || !Object.hasOwn(site.decisions, status)) return false;
  site.decisions[status]++;
  if (evidence.title) sampleFor(site, evidence.title).checked = true;
  return true;
}

function summarizeSites(s, now = Date.now()) {
  return (s.siteLedger ?? []).map(({ hostname, elapsedMs, visits, decisions, allowed }) => {
    if (s.activeSite?.hostname === hostname) elapsedMs += Math.max(0, Math.min(endTime(s) ?? now, now) - s.activeSite.since);
    const status = verdict(decisions);
    return { hostname, elapsedMs, visits, decisions: { ...decisions }, status: allowed && status === 'unchecked' ? 'allowed' : status,
      ...(allowed ? {allowed:true} : {}) };
  }).sort((a, b) => b.elapsedMs - a.elapsedMs || a.hostname.localeCompare(b.hostname));
}

export function recapCandidates(s, now, limit = 6, settings = {}) {
  if (!s?.siteLedger) return [];
  checkpointSite(s, now);
  const sites = s.siteLedger.filter(site => !isAllowedSite(settings, site.hostname)).sort((a, b) => {
    const uncheckedFirst = Number(verdict(b.decisions) === 'unchecked') - Number(verdict(a.decisions) === 'unchecked');
    return uncheckedFirst || b.elapsedMs - a.elapsedMs;
  });
  const candidates = sites.map(site => ({
    hostname: site.hostname,
    samples: site.samples.filter(item => !item.checked && item.title).sort((a, b) => b.elapsedMs - a.elapsedMs)
  }));
  const result = [];
  // Give each domain a first decision before spending checks on additional pages from the same site.
  for (let i = 0; i < 6 && result.length < limit; i++) {
    for (const { hostname, samples } of candidates) {
      if (samples[i]) result.push({ hostname, title: samples[i].title, task: s.task });
      if (result.length === limit) break;
    }
  }
  return result;
}

export function addRecapDecision(entry, hostname, status) {
  const site = entry.sites.find(item => item.hostname === hostname);
  if (!site || !Object.hasOwn(site.decisions, status)) return;
  site.decisions[status]++;
  site.status = verdict(site.decisions);
}

const spokenOutcomes = new Set(['focused','uncertain','distracted']);

export function decisionContext(s, now) {
  const ms = activeElapsed(s, now);
  const recent = (s.recentChecks ?? []).filter(item => ms >= item.elapsed && ms - item.elapsed <= 5 * minute);
  return {activeMinutes:Math.floor(ms / minute), recentChecks:recent.map(item => item.status)};
}

function activeElapsed(s, now) {
  return s.elapsedMs + Math.max(0, Math.min(now,endTime(s) ?? now) - (s.resumedAt ?? now));
}

export function recordCheck(state, status, now, message, locked = false) {
  const s = state.session;
  if (spokenOutcomes.has(status)) s.checks++;
  if (status === 'distracted') s.distractions++;
  const skin = state.settings.skin;
  let lineIndex = 0;
  let context;
  if (spokenOutcomes.has(status)) {
    const elapsed = activeElapsed(s, now);
    s.recentChecks = [...(s.recentChecks ?? []), {status,elapsed}].slice(-4);
    // Only closely spaced matching observations support a run. A pause, failed
    // check or an unobserved gap must never be counted as confirmed focus.
    const previous = s.checkRun;
    const recent = previous && now >= previous.at && now - previous.at <= 120_000;
    const same = recent && previous.status === status;
    const since = same ? previous.since : elapsed;
    const count = same ? previous.count + 1 : 1;
    const minutes = Math.floor(elapsed / minute);
    const previousFocusMinutes = recent && previous.status === 'focused' && previous.count >= 3
      ? Math.floor((previous.atElapsed - previous.since) / minute) : 0;
    if (status === 'distracted' && previousFocusMinutes >= 4) {
      context = {kind:locked ? 'lockedAfterFocus' : 'afterFocus', minutes:previousFocusMinutes};
    }
    else if (locked) context = {kind:'locked', minutes};
    else if (status === 'focused' && recent && previous.status === 'distracted') context = {kind:'returned', minutes};
    else if (status === 'distracted' && same) context = {kind:'repeat', minutes};
    else if (status === 'focused' && count >= 3 && elapsed - since >= 4 * minute) context = {kind:'steady', minutes:Math.floor((elapsed - since) / minute)};
    else if (minutes >= 5 && status !== 'uncertain') context = {kind:'elapsed', minutes};
    s.checkRun = {status, at:now, atElapsed:elapsed, since, count};
    const counts = s.dialogueCounts ??= {};
    const key = [skin, status, context?.kind].filter(Boolean).join('/');
    lineIndex = counts[key] ?? 0;
    counts[key] = lineIndex + 1;
  } else delete s.checkRun;
  s.lastCheck = { status, at: now, skin, lineIndex, ...(context ? {context} : {}) };
  s.lastCheck.message = message ?? checkLine(skin, s.lastCheck, s.id);
}

export function overlayState(state, check = null, lock = null) {
  const { skin, tucked, position } = state.settings;
  const s = state.session;
  const running = s?.status === 'running';
  const reaction = running && (spokenOutcomes.has(check?.status) || check?.status === 'allowed')
    ? checkLine(skin, check, s.id) : '';
  const locked = Boolean(running && s.strictMode && lock);
  return { status: s?.status ?? 'idle', skin, tucked, position, soundEnabled:state.settings.soundEnabled !== false,
    alwaysShowBuddy:state.settings.alwaysShowBuddy !== false,
    mood: running && check?.status === 'distracted' ? 'angry' : 'idle',
    reaction, verdict: running && spokenOutcomes.has(check?.status) ? check.status : null, checkAt: check?.at ?? 0, sessionId: s?.id ?? null, locked, lockToken: locked ? lock.token : null };
}

export function publicState(state, hasKey, now = Date.now()) {
  const today = dayKey(now);
  const days = structuredClone(state.days);
  const s = state.session;
  if (s?.status === 'running') addTime(days, s.resumedAt, Math.min(now, endTime(s) ?? now));
  const todayMs = days[today]?.ms ?? 0;
  let session = null;
  if (s) {
    const { siteLedger, activeSite, dialogueCounts, checkRun, recentChecks, ...fields } = s;
    session = { ...fields, strictMode: Boolean(s.strictMode), sites: summarizeSites(s, now) };
  }
  // Each completed session credits its ending day, even after its recap ages out.
  const hasHistory = state.history.length > 0 || Object.values(state.days).some(value => value.sessions > 0);
  const { visualChecks, ...settings } = state.settings;
  return { settings: { allowedSites:[], allowedSitesEnabled:false, soundEnabled:true, alwaysShowBuddy:true, ...settings, hasKey }, session, history: state.history, hasHistory,
    stats: { todayMs, sessionsToday: days[today]?.sessions ?? 0 } };
}
