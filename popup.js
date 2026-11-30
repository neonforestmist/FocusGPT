import { buddyLine, checkLine } from './runtime/dialogue.js';
import { visualPermission } from './runtime/visual.js';
import { mountMeadow } from './runtime/meadow.js';
import { renderRecap } from './runtime/recap.js';
import { initialState, normalizeAllowedSites, publicState } from './runtime/session.js';

const $ = (id) => document.getElementById(id);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const templates = {
  homework: "I'm doing my school homework right now.",
  work: "I'm working on my project and looking up references for it.",
  creative: "I'm writing and gathering inspiration for my creative project.",
};
const buddies = {
  pip: { name: 'Pip', species: 'tuxedo cat' },
  miso: { name: 'Miso', species: 'peach frog' },
  boba: { name: 'Boba', species: 'lilac ghost' },
};
const views = {
  desk: ['Focus desk', 'A little company for your next focus session.'],
  history: ['Session history', 'Your focus time, one session at a time.'],
  settings: ['Settings', 'Manage sound effects and AI check-ins.'],
  recap: ['Session recap', 'Your time, your sites, and your buddy’s decisions.'],
};
const svgNS = 'http://www.w3.org/2000/svg';
const icon = (name, className = '') => {
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'ui-icon ' + className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svgNS, 'use');
  use.setAttribute('href', 'assets/icons.svg#' + name);
  svg.append(use);
  return svg;
};
for (const el of $$('i[data-icon]')) el.replaceWith(icon(el.dataset.icon, el.className));

const api = globalThis.chrome?.runtime;
const installedVersion = api?.getManifest?.().version_name;
if (installedVersion) $('build-version').textContent = 'FocusGPT ' + installedVersion;
const toolbarPopup = globalThis.chrome?.extension?.getViews({ type: 'popup' }).includes(window);
document.documentElement.classList.toggle('is-popup', Boolean(toolbarPopup));
let state = publicState(initialState(), false);
let currentView = 'desk';
let route = { name: 'desk', id: null, from: null, trail: [] };
let deleteTarget = null;
let connections = {};
let editingKey = false;
let recapId = null;
const verification = new Map();
const testing = new Set();
let connectionTicket = 0;
let inCheck = false;
let firstRender = true;
let previousTucked = false;
let poseTimer, helloTimer, noticeTimer;
let cachedConnectionKey = '';
const deskSeed = crypto.randomUUID();
const petCounts = { pip: 0, miso: 0, boba: 0 };
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function notice(message, timeout = 6500) {
  clearTimeout(noticeTimer);
  $('feedback').textContent = message;
  $('feedback').hidden = !message;
  if (message && timeout)
    noticeTimer = setTimeout(() => {
      $('feedback').hidden = true;
    }, timeout);
}

async function toolbarTarget() {
  const [owner, tabs] = await Promise.all([
    chrome.windows.getCurrent(),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  const tab = tabs[0];
  return { windowId: tab?.windowId ?? owner.id, tabId: tab?.id };
}

// Chrome can dismiss its toolbar popup when the capture-permission sheet opens.
// Resolve its owning tab ahead of the click so START reaches the worker immediately.
// The worker checks that this tab is still active, including after a focus change.
let startTarget;
if (toolbarPopup) void toolbarTarget().then(target => { startTarget = target; }).catch(() => {});

async function request(type, fields = {}) {
  if (!api?.id) throw new Error('Open FocusGPT from the Chrome extensions toolbar.');
  let target;
  if (toolbarPopup && type === 'START') target = startTarget;
  if (toolbarPopup && ['RESUME', 'CHECK_NOW'].includes(type)) target = await toolbarTarget();
  const result = await api.sendMessage({ type, ...fields, ...target });
  if (!result?.ok)
    throw new Error(result?.error || 'Chrome could not reach the extension. Reopen the desk and try again.');
  return result;
}

async function act(type, fields = {}) {
  try {
    const result = await request(type, fields);
    if (result.state) setState(result.state);
    return true;
  } catch (error) {
    notice(error.message);
    return false;
  }
}

function routeURL(name, id) {
  const url = new URL(location.href);
  url.search = '';
  if (name !== 'desk') url.searchParams.set('view', name);
  if (name === 'recap') url.searchParams.set('session', id);
  return url;
}

function displayRoute(next, focusHeading = true) {
  closeHistoryMenu();
  let { name, id } = next;
  if (name === 'recap' && !state.history.some(entry => entry.id === id)) {
    name = 'history';
    id = null;
    next = { ...next, name, id };
    history.replaceState({ focusRoute: next }, '', routeURL(name, id));
  }
  currentView = name;
  route = next;
  recapId = id;
  document.documentElement.dataset.screen = name;
  for (const v of Object.keys(views)) $(v + '-view').hidden = v !== name;
  for (const el of $$('nav [data-view],.head-actions [data-view]')) {
    const current = el.dataset.view === (name === 'recap' ? 'history' : name);
    if (current) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
  const back = $('back');
  back.hidden = name === 'desk';
  const parent = next.from || 'desk';
  back.querySelector('span').textContent = 'Back to ' + ({ desk: 'desk', history: 'history', settings: 'settings', recap: 'recap' }[parent]);
  [$('page-title').textContent, $('page-subtitle').textContent] = views[name];
  document.title = 'FocusGPT · ' + views[name][0];
  $('feedback').hidden = true;
  $('desk-status').hidden = name !== 'desk';
  if (name === 'settings') void refreshConnection();
  if (name === 'recap') showRecap();
  if (name === 'history') renderHistory();
  if (focusHeading) $('page-title').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function getView(name, id = null) {
  if (!Object.hasOwn(views, name) || (name === currentView && id === recapId)) return;
  const trail = [...(route.trail || []), { name: route.name, id: route.id }].slice(-12);
  const next = { name, id, from: currentView, trail };
  history.pushState({ focusRoute: next }, '', routeURL(name, id));
  displayRoute(next);
}
for (const el of $$('button[data-view]')) el.addEventListener('click', () => getView(el.dataset.view));
$('back').addEventListener('click', () => route.from ? history.back() : getView('desk'));
window.addEventListener('popstate', event => {
  const next = event.state?.focusRoute;
  if (next && Object.hasOwn(views, next.name)) displayRoute(next);
});
$('popout').addEventListener('click', async () => {
  const url = new URL(chrome.runtime.getURL('popup.html'));
  if (currentView !== 'desk') url.searchParams.set('view', currentView);
  if (currentView === 'recap' && recapId) url.searchParams.set('session', recapId);
  if (route.trail?.length) url.searchParams.set('trail', JSON.stringify(route.trail));
  await chrome.tabs.create({ url: url.href });
  window.close();
});

function sparkle(x, y, spread = 38) {
  if (reduced.matches) return;
  const star = document.createElement('span');
  star.className = 'fleck';
  star.setAttribute('aria-hidden', 'true');
  star.textContent = Math.random() > 0.45 ? '✦' : '✧';
  star.style.setProperty('--sx', x + '%');
  star.style.setProperty('--sy', y + '%');
  star.style.setProperty('--dx', (Math.random() - 0.5) * spread + 'px');
  star.style.setProperty('--dy', -10 - Math.random() * 38 + 'px');
  star.style.setProperty('--color', ['#fff4ac', '#fffded', '#e8baff'][Math.floor(Math.random() * 3)]);
  $('scene').append(star);
  setTimeout(() => star.remove(), 900);
}

const meadow = mountMeadow(
  $('scene'),
  $('actor'),
  $('pet'),
  (position) => void act('POSITION', { position }),
  sparkle,
);
function mood() {
  if (state.session?.status === 'paused') return 'paused';
  return state.session?.lastCheck?.status || 'idle';
}
function speechText() {
  const { session, settings } = state;
  if (!session) return buddyLine(settings.skin, 'idle', 0, deskSeed);
  if (session.status === 'paused') return buddyLine(settings.skin, 'paused', 0, session.id);
  const last = session.lastCheck;
  if (last?.status === 'error') return 'I couldn’t check this page yet.';
  if (last && ['focused', 'distracted', 'uncertain', 'allowed'].includes(last.status)) {
    return checkLine(settings.skin, last, session.id);
  }
  return buddyLine(settings.skin, 'starting', 0, session.id);
}
function paintBuddy() {
  const { skin, tucked } = state.settings;
  const buddy = buddies[skin];
  meadow.setPosition(state.settings.position);
  const mad = mood() === 'distracted';
  const scene = $('scene');
  const changed = !firstRender && previousTucked !== tucked;
  previousTucked = tucked;
  $('buddy-name').textContent = buddy.name;
  const pose = scene.classList.contains('diving') || (changed && tucked) ? 'dive' : mad ? 'angry' : 'idle';
  $('hero-buddy').src = 'assets/buddies/' + skin + '-' + pose + '.png';
  $('hero-buddy').alt = buddy.name + ' the ' + buddy.species;
  $('pet').setAttribute('aria-label', 'Say hello to ' + buddy.name);
  $('mood').textContent = tucked ? 'Tucked away' : mad ? 'Grumpy' : mood() === 'paused' ? 'Resting' : 'Happy';
  $('mood').dataset.mood = mad ? 'mad' : 'happy';
  $('tuck').replaceChildren(
    icon(tucked ? 'paw' : 'tuck'),
    document.createTextNode(tucked ? 'Show buddy' : 'Tuck away'),
  );
  $('tuck').setAttribute('aria-pressed', String(tucked));
  for (const button of $$('[data-skin]'))
    button.setAttribute('aria-pressed', String(button.dataset.skin === skin));
  scene.classList.toggle('mad', mad);
  scene.classList.toggle('resting', mood() === 'paused' || tucked);
  if (!scene.classList.contains('petted')) $('speech').textContent = speechText();
  scene.classList.toggle('tucked', tucked);
  meadow.setMood(skin, mood(), state.session?.lastCheck?.at ?? 0);
  $('pet').tabIndex = tucked ? -1 : 0;
  if (changed) {
    clearTimeout(poseTimer);
    scene.classList.remove('diving', 'waking');
    scene.classList.add(tucked ? 'diving' : 'waking');
    if (tucked) {
      $('speech').textContent = buddyLine(skin, 'tuck', petCounts[skin], state.session?.id ?? deskSeed);
      for (let i = 0; i < 9; i++) setTimeout(meadow.sparkAtBuddy, i * 50);
    }
    poseTimer = setTimeout(
      () => {
        scene.classList.remove('diving', 'waking');
        paintBuddy();
      },
      reduced.matches ? 1 : 690,
    );
  }
}
$('tuck').addEventListener('click', () => act('TUCK', { tucked: !state.settings.tucked }));
for (const el of $$('[data-skin]'))
  el.addEventListener('click', () => act('SKIN', { skin: el.dataset.skin }));
let lastSoundAt = -Infinity;
function playUISound(event, cue) {
  const now = performance.now();
  if (!event.isTrusted || state.settings.soundEnabled === false || now - lastSoundAt < 300) return;
  lastSoundAt = now;
  void api?.sendMessage({ type: 'SFX', cue }).catch(() => {});
}
document.addEventListener('click', event => {
  if (event.target.closest('nav [data-view], #back, #settings-button, #ai-status, [data-template], [data-skin], #tuck')) {
    playUISound(event, 'button');
  }
});
$('pet').addEventListener('click', (event) => {
  if (meadow.suppressClick(event)) return;
  playUISound(event, 'pet');
  clearTimeout(helloTimer);
  $('scene').classList.add('petted');
  const skin = state.settings.skin;
  $('speech').textContent = buddyLine(skin, 'pet', petCounts[skin]++, state.session?.id ?? deskSeed);
  meadow.celebrate();
  helloTimer = setTimeout(() => {
    $('scene').classList.remove('petted');
    paintBuddy();
  }, 2300);
});

function saveDraft() {
  localStorage.setItem('focus-draft', $('task').value);
  $('task').setCustomValidity('');
  for (const el of $$('[data-template]'))
    el.setAttribute('aria-pressed', String(templates[el.dataset.template] === $('task').value));
}
$('task').value = localStorage.getItem('focus-draft') || '';
saveDraft();
$('task').addEventListener('input', saveDraft);
for (const el of $$('[data-template]'))
  el.addEventListener('click', () => {
    $('task').value = templates[el.dataset.template];
    saveDraft();
  });
$('setup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const task = $('task').value.trim();
  if (!task) {
    $('task').setCustomValidity('Give your buddy a task to focus on.');
    $('task').reportValidity();
    return;
  }
  const draft = $('allowed-enabled').checked && $('site-entry').value.trim();
  const fields = { task, strictMode: $('strict-start').checked };
  if (draft) {
    try {
      fields.allowedSites = normalizeAllowedSites(sitesWithDraft());
      fields.allowedSitesEnabled = true;
    } catch (error) {
      siteMessage(error.message, true);
      $('site-entry').focus();
      return;
    }
  }
  const button = event.submitter;
  if (button) button.disabled = true;
  // Request the optional Chrome permission directly in the Start gesture. The timer
  // can run even if showing the browser's permission dialog dismisses the popup.
  const start = act('START', fields);
  const provider = connectionFor(state.settings.provider);
  const permission = provider?.connected && chrome.permissions
    ? chrome.permissions.request(visualPermission).catch(() => false)
    : Promise.resolve(null);
  const [started, granted] = await Promise.all([start, permission]);
  if (started && draft === $('site-entry').value.trim()) {
    $('site-entry').value = '';
    siteMessage();
  }
  if (started && granted === false) notice('Session started with title and site checks.');
  if (button) button.disabled = false;
});
$('strict-live').addEventListener('change', async event => {
  const control = event.currentTarget;
  control.disabled = true;
  await act('STRICT_MODE', { enabled: control.checked });
  control.checked = Boolean(state.session?.strictMode);
  control.disabled = false;
});

let sitesKey = '';
let editingSites = false;
function siteMessage(text = '', error = false) {
  const message = $('site-message');
  message.textContent = text;
  message.hidden = !text;
  message.classList.toggle('site-error', error);
  $('site-entry').setAttribute('aria-invalid', String(error));
}
function paintPreferences() {
  const { allowedSites = [], allowedSitesEnabled = false, soundEnabled = true } = state.settings;
  $('always-show-buddy').checked = state.settings.alwaysShowBuddy !== false;
  $('sound-enabled').checked = soundEnabled;
  $('allowed-enabled').checked = allowedSitesEnabled;
  $('allowed-editor').hidden = !allowedSitesEnabled;
  const slot = $(state.session ? 'allowed-live-slot' : 'allowed-start-slot');
  const control = $('allowed-sites');
  if (control.parentElement !== slot) slot.append(control);
  const key = JSON.stringify(allowedSites);
  if (key === sitesKey) return;
  sitesKey = key;
  const list = $('site-list');
  list.replaceChildren();
  for (const hostname of allowedSites) {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'site-remove';
    remove.dataset.host = hostname;
    remove.title = 'Remove ' + hostname;
    remove.setAttribute('aria-label', remove.title);
    remove.append(document.createTextNode(hostname), icon('close'));
    item.append(remove);
    list.append(item);
  }
}
async function updateSites(fields) {
  if (editingSites) return false;
  editingSites = true;
  const switcher = $('allowed-enabled');
  switcher.disabled = $('add-site').disabled = true;
  try {
    const result = await request('PREFERENCES', fields);
    setState(result.state);
    siteMessage();
    return true;
  } catch (error) {
    paintPreferences();
    if ($('allowed-editor').hidden) notice(error.message);
    else siteMessage(error.message, true);
    return false;
  } finally {
    editingSites = false;
    switcher.disabled = $('add-site').disabled = false;
  }
}
function sitesWithDraft() {
  return [...(state.settings.allowedSites ?? []), $('site-entry').value.trim()].join(',');
}
async function addSite() {
  const draft = $('site-entry').value;
  if (!draft.trim() || editingSites) return;
  if (await updateSites({ allowedSites: sitesWithDraft() })) {
    if ($('site-entry').value === draft) $('site-entry').value = '';
    siteMessage('Site list saved.');
  }
  $('site-entry').focus();
}
$('add-site').addEventListener('click', addSite);
$('site-entry').addEventListener('input', () => siteMessage());
$('site-entry').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  void addSite();
});
$('site-list').addEventListener('click', async event => {
  const remove = event.target.closest('.site-remove');
  if (!remove || editingSites) return;
  const sites = state.settings.allowedSites.filter(host => host !== remove.dataset.host);
  if (await updateSites({ allowedSites: sites })) {
    siteMessage(remove.dataset.host + ' removed.');
    $('site-entry').focus();
  }
});
$('allowed-enabled').addEventListener('change', async event => {
  await updateSites({ allowedSitesEnabled: event.currentTarget.checked });
});
for (const [id, key] of [['sound-enabled', 'soundEnabled'], ['always-show-buddy', 'alwaysShowBuddy']]) {
  const control = $(id);
  control.addEventListener('click', event => {
    if (control.ariaDisabled === 'true') event.preventDefault();
  });
  control.addEventListener('change', async () => {
    control.ariaDisabled = 'true';
    await act('PREFERENCES', { [key]: control.checked });
    paintPreferences();
    control.removeAttribute('aria-disabled');
  });
}
$('pause').addEventListener('click', () => act(state.session?.status === 'paused' ? 'RESUME' : 'PAUSE'));
$('end').addEventListener('click', async () => {
  const done = await act('END');
  if (done && state.history.length) openRecap(state.history[0].id);
});
$('check-now').addEventListener('click', async () => {
  inCheck = true;
  paintSession();
  await act('CHECK_NOW');
  inCheck = false;
  paintSession();
});

function elapsed(session) {
  if (!session) return 0;
  const ms =
    session.elapsedMs + (session.resumedAt === null ? 0 : Math.max(0, Date.now() - session.resumedAt));
  return session.durationMinutes ? Math.min(ms, session.durationMinutes * 60_000) : ms;
}
function clock(ms) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
function tick() {
  const session = state.session;
  if (!session) return;
  const ms = elapsed(session);
  $('timer').textContent = clock(ms);
  $('scene-time').textContent = clock(ms);
  $('progress-fill').style.width = session.durationMinutes ? ms / (session.durationMinutes * 600) + '%' : '0';
}
function paintSession() {
  const s = state.session;
  const status = s?.status ?? 'idle';
  $('session-status').dataset.status = status;
  $('session-status').replaceChildren(
    document.createElement('span'),
    document.createTextNode({ running: 'In session', paused: 'Paused', idle: 'Session idle' }[status]),
  );
  $('setup-heading').textContent = !s
    ? 'Session setup'
    : status === 'running'
      ? 'Focus session'
      : 'Session paused';
  $('setup-form').hidden = !!s;
  $('active-controls').hidden = !s;
  $('scene-hud').hidden = !s;
  if (!s) return;
  $('strict-live').checked = Boolean(s.strictMode);
  $('active-task').textContent = s.task;
  $('timer-target').textContent = s.durationMinutes ? 'of ' + s.durationMinutes + ' min' : '';
  $('progress-track').hidden = !s.durationMinutes;
  $('pause').replaceChildren(
    icon(status === 'running' ? 'pause' : 'play'),
    document.createTextNode(status === 'running' ? 'Pause' : 'Resume'),
  );
  $('check-now').disabled = status !== 'running' || inCheck;
  $('check-now').textContent = inCheck ? 'Checking…' : 'Check now';
  $('check-result').textContent =
    status === 'paused'
      ? 'Check-ins paused.'
      : s.lastCheck?.message ||
        (connections[state.settings.provider]?.connected === false
          ? 'Timer only. Add a key in AI settings.'
          : 'Waiting for the first check-in.');
  if (status === 'running' && s.lastCheck?.status === 'allowed') {
    $('check-result').textContent = 'Whitelisted site · Allowed by you';
  } else if (status === 'running' && ['focused', 'distracted', 'uncertain'].includes(s.lastCheck?.status)) {
    const kind = { visual: 'Visual check', text: 'Title check' }[s.lastCheck.input];
    const labels = { focused: 'On task', distracted: 'Off task', uncertain: 'Unclear' };
    $('check-result').textContent = [kind, labels[s.lastCheck.status]].filter(Boolean).join(' · ');
  }
  tick();
}

function friendlyTime(ms) {
  if (ms <= 0) return '0 min';
  if (ms < 60_000) return '< 1 min';
  const min = Math.floor(ms / 60_000);
  return min < 60 ? min + ' min' : Math.floor(min / 60) + 'h ' + (min % 60) + 'm';
}
function sessionDate(item, full = false) {
  return new Date(item.startedAt).toLocaleString(undefined, {
    month: 'short', day: 'numeric', year: full ? 'numeric' : undefined,
    hour: 'numeric', minute: '2-digit', second: full ? '2-digit' : undefined,
  });
}

let historyMenu = null;
$('history-heading').append(icon('sparkles', 'history-sparkle'));

function closeHistoryMenu(restoreFocus = false) {
  if (!historyMenu) return;
  const { trigger, menu } = historyMenu;
  historyMenu = null;
  trigger.setAttribute('aria-expanded', 'false');
  if (menu.matches(':popover-open')) menu.hidePopover();
  if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
}

function placeHistoryMenu() {
  if (!historyMenu) return;
  const { trigger, menu } = historyMenu;
  const anchor = trigger.getBoundingClientRect();
  if (!trigger.isConnected || !menu.matches(':popover-open') || anchor.bottom <= 0 || anchor.top >= innerHeight) {
    closeHistoryMenu();
    return;
  }
  const margin = 6;
  const left = Math.max(margin, Math.min(anchor.left, innerWidth - menu.offsetWidth - margin));
  const below = anchor.bottom + margin;
  const above = anchor.top - menu.offsetHeight - margin;
  const top = below + menu.offsetHeight <= innerHeight - margin ? below : Math.max(margin, above);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

function openHistoryMenu(trigger, menu) {
  if (historyMenu?.trigger === trigger) {
    closeHistoryMenu(true);
    return;
  }
  closeHistoryMenu();
  historyMenu = { trigger, menu };
  trigger.setAttribute('aria-expanded', 'true');
  menu.showPopover();
  placeHistoryMenu();
  menu.firstElementChild.focus({ preventScroll: true });
}

function dismissOutsideHistoryMenu(event) {
  if (historyMenu && !historyMenu.menu.contains(event.target) && !historyMenu.trigger.contains(event.target)) {
    closeHistoryMenu();
  }
}
document.addEventListener('pointerdown', dismissOutsideHistoryMenu);
document.addEventListener('focusin', dismissOutsideHistoryMenu);
window.addEventListener('blur', () => closeHistoryMenu());
window.addEventListener('resize', placeHistoryMenu);
window.addEventListener('scroll', placeHistoryMenu, { capture: true, passive: true });

function makeHistoryRow(item) {
  const row = document.createElement('div');
  row.className = 'history-row';
  row.dataset.sessionId = item.id;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'history-item';
  open.addEventListener('click', () => openRecap(item.id));
  const info = document.createElement('span');
  const title = document.createElement('strong');
  title.textContent = item.task;
  const caption = document.createElement('small');
  const checks = item.checks === 1 ? '1 check' : item.checks + ' checks';
  const nudges = item.distractions === 1 ? '1 nudge' : item.distractions + ' nudges';
  caption.textContent = sessionDate(item) + ' · ' + checks + ' · ' + nudges;
  const duration = document.createElement('span');
  duration.textContent = friendlyTime(item.elapsedMs);
  info.append(title, caption);
  open.append(info, duration, icon('chevron'));
  const menu = document.createElement('div');
  menu.className = 'row-menu';
  menu.id = 'session-actions-' + item.id;
  menu.popover = 'manual';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Session actions');
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'row-more';
  more.title = 'More session actions';
  more.setAttribute('aria-label', 'More actions for “' + item.task + '” from ' + sessionDate(item, true));
  more.setAttribute('aria-controls', menu.id);
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  more.append(icon('more'));
  more.addEventListener('click', () => openHistoryMenu(more, menu));
  more.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    openHistoryMenu(more, menu);
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'row-delete';
  remove.setAttribute('role', 'menuitem');
  remove.tabIndex = -1;
  remove.append(icon('trash'), document.createTextNode('Delete session'));
  remove.addEventListener('click', () => {
    closeHistoryMenu(true);
    confirmRemoval(item.id, more);
  });
  menu.append(remove);
  menu.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      // Resume natural tab navigation from the ellipsis, in either direction.
      closeHistoryMenu(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeHistoryMenu(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      remove.focus();
    }
  });
  row.append(more, open, menu);
  return row;
}

function focusHistoryEntry(index) {
  const rows = $('history-list').querySelectorAll('.history-item');
  const next = rows[Math.min(Math.max(index, 0), rows.length - 1)];
  (next || $('history-heading')).focus();
}

function renderHistory() {
  const { history, stats } = state;
  $('stat-time').textContent = friendlyTime(stats.todayMs);
  $('stat-sessions').textContent = String(stats.sessionsToday);
  $('clear-history').hidden = !state.hasHistory;
  const list = $('history-list');
  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  const rows = Array.from(list.querySelectorAll('.history-row'));
  const focusedIndex = focused ? rows.indexOf(focused.closest('.history-row')) : -1;
  if (!history.length) {
    const existing = list.querySelector('.empty-log img');
    const portrait = 'assets/buddies/' + state.settings.skin + '-idle.png';
    if (existing) {
      existing.setAttribute('src', portrait);
      return;
    }
    const empty = document.createElement('div');
    empty.className = 'empty-log';
    const img = new Image();
    img.src = portrait;
    img.alt = '';
    const title = document.createElement('strong');
    title.textContent = 'No saved sessions';
    const p = document.createElement('p');
    p.textContent = 'Finish a focus session to see its time and check-ins.';
    empty.append(img, title, p);
    list.replaceChildren(empty);
  } else {
    list.querySelector('.empty-log')?.remove();
    // Completed sessions keep their title, time and live-check counts. Reuse their
    // buttons as other tabs update the timer, finish recap checks, or remove a row.
    const oldRows = new Map(rows.map(row => [row.dataset.sessionId, row]));
    for (const [index, item] of history.entries()) {
      const row = oldRows.get(item.id) || makeHistoryRow(item);
      oldRows.delete(item.id);
      const sibling = list.children[index];
      if (sibling !== row) list.insertBefore(row, sibling || null);
    }
    for (const row of oldRows.values()) row.remove();
  }
  placeHistoryMenu();
  if (focused && document.activeElement !== focused) {
    if (focused.checkVisibility()) focused.focus({ preventScroll: true });
    else focusHistoryEntry(focusedIndex);
  }
}

function openRecap(id) {
  getView('recap', id);
}

function showRecap() {
  const entry = state.history.find(item => item.id === recapId);
  if (entry) renderRecap($('recap-content'), entry);
  else displayRoute(route);
}

function confirmRemoval(id, origin) {
  const index = state.history.findIndex(item => item.id === id);
  const item = state.history[index];
  if (id !== null && !item) return;
  const dialog = $('delete-dialog');
  deleteTarget = { id, index, origin, view: currentView };
  $('delete-title').textContent = item ? 'Delete this session?' : 'Clear all history?';
  $('delete-selection').hidden = !item;
  $('delete-selection').textContent = item ? '“' + item.task + '” · ' + sessionDate(item, true) : '';
  $('delete-info').textContent = item
    ? 'This removes its website activity and subtracts its time from your focus totals.'
    : 'This removes all saved sessions, website activity, and past focus totals from this Chrome profile.';
  $('confirm-delete').querySelector('span').textContent = item ? 'Delete session' : 'Clear history';
  dialog.showModal();
}
$('delete-session').addEventListener('click', event => confirmRemoval(recapId, event.currentTarget));
$('clear-history').addEventListener('click', event => confirmRemoval(null, event.currentTarget));
function dismissRemoval(deleted = false) {
  const target = deleteTarget;
  if (!target) return;
  deleteTarget = null;
  // Chrome queues the native close event. Settle this dialog synchronously so
  // an immediate keyboard reopen can't have its new target cleared by that event.
  $('delete-dialog').close();
  if (!deleted) {
    if (target.origin.checkVisibility()) target.origin.focus();
    else if (currentView === 'history') focusHistoryEntry(target.index);
    return;
  }
  const finish = () => {
    if (currentView === 'history') focusHistoryEntry(target.index);
    notice(target.id === null ? 'History cleared.' : 'Session deleted.');
  };
  // The missing recap was replaced with History during the state update. If
  // History was already directly beneath it, return to that original entry.
  if (target.view === 'recap' && currentView === 'history' && route.from === 'history') {
    window.addEventListener('popstate', finish, { once: true });
    history.back();
  } else finish();
}
$('cancel-delete').addEventListener('click', () => dismissRemoval());
$('delete-dialog').addEventListener('cancel', event => {
  event.preventDefault();
  if (!$('confirm-delete').disabled) dismissRemoval();
});
$('confirm-delete').addEventListener('click', async () => {
  if (!deleteTarget) return;
  const { id } = deleteTarget;
  $('confirm-delete').disabled = $('cancel-delete').disabled = true;
  const ok = id === null ? await act('CLEAR_HISTORY') : await act('DELETE_SESSION', { id });
  $('confirm-delete').disabled = $('cancel-delete').disabled = false;
  dismissRemoval(ok);
});

function connectionFor(provider) {
  if (provider === state.settings.provider && state.settings.hasKey) {
    return { connected: true, source: 'personal' };
  }
  return connections[provider];
}

function paintSettings() {
  const { provider, hasKey } = state.settings;
  const openai = provider === 'openai';
  const name = openai ? 'OpenAI Decisions API' : 'Google Decisions API';
  const active = connectionFor(provider);
  const ready = Boolean(active?.connected);
  const result = verification.get(provider);
  const status = !active
    ? 'Checking…'
    : !ready
      ? 'Key needed'
      : result?.verified === false
        ? 'Check failed'
        : 'Enabled';
  $('service-name').textContent = name;
  $('ai-provider').textContent = openai ? 'OpenAI' : 'Google AI';
  const pill = $('ai-status');
  pill.title = name + ' · ' + status;
  pill.setAttribute('aria-label', 'AI settings, ' + status + ', ' + name);
  for (const badge of [$('ai-badge'), $('connection-status')]) {
    badge.textContent = status;
    badge.dataset.state = ready && result?.verified !== false ? 'ready' : 'waiting';
  }
  for (const button of $$('[data-provider]')) {
    const id = button.dataset.provider;
    const source = connectionFor(id);
    button.setAttribute('aria-pressed', String(id === provider));
    $(id + '-key-state').textContent = !source
      ? 'Checking…'
      : source.connected
        ? source.source === 'personal'
          ? 'Key saved'
          : 'Local key loaded'
        : 'Key needed';
    button.dataset.loaded = String(Boolean(source?.connected));
  }

  const masked = ready && !editingKey;
  const field = $('api-key');
  field.readOnly = masked;
  field.placeholder = masked
    ? '••••  ••••  ••••  ••••'
    : 'Enter your ' + (openai ? 'OpenAI' : 'Google') + ' key';
  $('key-label').textContent = masked
    ? hasKey
      ? 'Saved personal API key'
      : 'Key loaded from the local relay'
    : editingKey
      ? 'New personal API key'
      : 'Personal API key';
  $('edit-key').hidden = !masked;
  $('edit-key').textContent = hasKey ? 'Replace' : 'Use personal key';
  $('save-key').hidden = masked;
  $('cancel-key').hidden = !editingKey;
  $('clear-key').hidden = !hasKey || editingKey;
  $('test-key').hidden = !ready || editingKey;
  $('test-key').textContent = testing.has(provider) ? 'Testing…' : 'Test connection';
  $('test-key').disabled = testing.has(provider);
  $('test-result').hidden = !result || editingKey;
  $('test-result').textContent = result?.message || '';
  $('key-detail').textContent = hasKey
    ? 'Stored in this Chrome profile.'
    : active?.source === 'relay'
      ? 'The local relay supplies this key.'
      : 'Save a personal key here or start the local relay.';
  if (openai) $('key-detail').textContent += ' Project key: FocusGPT · Default Project.';
  const link = $('platform-link');
  link.href = openai ? 'https://platform.openai.com/api-keys' : 'https://aistudio.google.com/app/apikey';
  link.replaceChildren(
    document.createTextNode(openai ? 'OpenAI Platform' : 'Google AI Studio'),
    icon('open'),
  );
}

async function refreshConnection() {
  const ticket = ++connectionTicket;
  await Promise.all(
    ['openai', 'google'].map(async (provider) => {
      let answer;
      try {
        answer = await request('CONNECTION', { provider });
      } catch {
        answer = { connected: false, source: null };
      }
      if (ticket !== connectionTicket) return;
      connections[provider] = answer;
      paintSettings();
      paintSession();
    }),
  );
}
for (const el of $$('[data-provider]'))
  el.addEventListener('click', async () => {
    if (state.settings.provider === el.dataset.provider) return;
    await act('SETTINGS', { provider: el.dataset.provider });
  });
$('edit-key').addEventListener('click', () => {
  editingKey = true;
  paintSettings();
  $('api-key').focus();
});
$('cancel-key').addEventListener('click', () => {
  editingKey = false;
  $('api-key').value = '';
  paintSettings();
});
$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('api-key').readOnly) return;
  const apiKey = $('api-key').value.trim();
  const provider = state.settings.provider;
  if (!apiKey) return notice('Enter a key to save it.');
  if (await act('SETTINGS', { provider, apiKey })) {
    editingKey = false;
    $('api-key').value = '';
    verification.delete(provider);
    paintSettings();
    void refreshConnection();
    notice('Personal key saved. AI check-ins are enabled.');
  }
});
$('clear-key').addEventListener('click', async () => {
  const provider = state.settings.provider;
  if (await act('SETTINGS', { provider, clearKey: true })) {
    editingKey = false;
    verification.delete(provider);
    $('api-key').value = '';
    void refreshConnection();
    notice('Personal key removed.');
  }
});
$('test-key').addEventListener('click', async () => {
  const provider = state.settings.provider;
  if (testing.has(provider)) return;
  testing.add(provider);
  verification.delete(provider);
  paintSettings();
  try {
    verification.set(provider, await request('TEST_CONNECTION', { provider }));
  } catch (error) {
    verification.set(provider, { verified: false, message: error.message });
  } finally {
    testing.delete(provider);
    paintSettings();
  }
});

function setState(next) {
  const wasRunning = state.session;
  if (next.settings.provider !== state.settings.provider) {
    editingKey = false;
    $('api-key').value = '';
  }
  state = next;
  paintPreferences();
  if (wasRunning && !state.session) $('strict-start').checked = false;
  const connectionKey = state.settings.provider + '/' + state.settings.hasKey;
  if (connectionKey !== cachedConnectionKey) {
    cachedConnectionKey = connectionKey;
    if (!state.settings.hasKey && connections[state.settings.provider]?.source === 'personal') {
      delete connections[state.settings.provider];
    }
    void refreshConnection();
  }
  paintBuddy();
  firstRender = false;
  paintSession();
  paintSettings();
  if (currentView === 'history') renderHistory();
  if (currentView === 'recap') showRecap();
  if (wasRunning && !state.session && state.history[0]?.reason === 'completed') {
    if (currentView === 'desk') openRecap(state.history[0].id);
    else notice('Time’s up! Your focus session is saved.');
  }
}
api?.onMessage?.addListener((message) => {
  if (message.type === 'STATE_CHANGED') setState(message.state);
});
setInterval(tick, 500);
async function openDesk() {
  if (!await act('STATE')) return;
  if (history.state?.focusRoute && Object.hasOwn(views, history.state.focusRoute.name)) {
    displayRoute(history.state.focusRoute, false);
    return;
  }
  const params = new URLSearchParams(location.search);
  const destination = params.get('view');
  history.replaceState({ focusRoute: route }, '', routeURL('desk'));
  displayRoute(route, false);
  let trail = [];
  try {
    const saved = JSON.parse(params.get('trail'));
    if (Array.isArray(saved)) trail = saved.slice(-12);
  } catch { /* A desk link may have been edited or truncated. */ }
  for (const hop of trail) {
    if (!hop || !Object.hasOwn(views, hop.name)) continue;
    if (hop.name === 'recap' && !state.history.some(entry => entry.id === hop.id)) continue;
    getView(hop.name, hop.name === 'recap' ? hop.id : null);
  }
  if (destination === 'recap') {
    if (!trail.length) getView('history');
    const id = params.get('session');
    if (state.history.some(entry => entry.id === id)) openRecap(id);
  } else if (destination) getView(destination);
}
if (api?.id) void openDesk();
else notice('Load the unpacked FocusGPT extension in Chrome to use the desk.', 0);
