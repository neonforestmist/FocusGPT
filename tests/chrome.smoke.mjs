// Load this checkout directly in Chrome for Testing with an isolated profile.
// npm install --no-save --package-lock=false playwright-core
// CHROME_PATH=/path/to/chrome node tests/chrome.smoke.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const extension = process.env.FOCUSGPT_BUILD || fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(path.join(tmpdir(), 'focusgpt-smoke-'));
let browser;

async function until(probe, message, timeout = 12_000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await wait(75);
  } while (Date.now() < deadline);
  throw new Error(message);
}

function petEffectsState(layer) {
  const tier = layer.dataset.tier || '';
  const graphics = tier ? layer.querySelectorAll('.pet-' + tier) : [];
  return {tier, painted:[...graphics].some(el => el.checkVisibility() && el.getBoundingClientRect().width > 0),
    animations:layer.getAnimations({subtree:true}).filter(animation => animation.playState === 'running').length};
}

// A closed shadow root keeps page scripts away from the buddy. DevTools can
// inspect it in this disposable browser so the test can use real mouse input.
async function lookAtBuddy(devtools) {
  const { root } = await devtools.send('DOM.getDocument');
  const { nodeId } = await devtools.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#focusgpt-page-buddy' });
  if (!nodeId) return null;
  let node;
  try {
    ({ node } = await devtools.send('DOM.describeNode', { nodeId, depth: 1, pierce: true }));
  } catch (error) {
    // Pause/end can detach the host between these two DevTools commands.
    if (/Could not find node with given id/.test(error.message)) return null;
    throw error;
  }
  const { object } = await devtools.send('DOM.resolveNode', { backendNodeId: node.shadowRoots[0].backendNodeId });
  try {
    const { result } = await devtools.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true,
      functionDeclaration: `function () {
        const stage = this.querySelector('.stage');
        const sprite = this.querySelector('.sprite');
        const carry = getComputedStyle(this.querySelector('.motion'));
        const buddyButton = this.querySelector('.buddy');
        const showTab = this.querySelector('.show-tab');
        const rect = (buddyButton.hidden ? showTab : buddyButton).getBoundingClientRect();
        const hostRect = this.host.getBoundingClientRect();
        const modal = this.querySelector('dialog');
        const frame = modal.getBoundingClientRect();
        const guard = modal.querySelector('.guard-sprite');
        const garden = modal.querySelector('.garden-art');
        const point = button => {
          const box = button.getBoundingClientRect();
          return { x: box.x + box.width/2, y: box.y + box.height/2, label: button.textContent.trim() };
        };
        const trick = this.querySelector('.trick img');
        const glove = this.querySelector('.tuck-glove');
        const tagRect = this.querySelector('.tag').getBoundingClientRect();
        const gloveRect = glove.getBoundingClientRect();
        const glovePoint = point(glove);
        const effects = this.querySelector('.pet-effects');
        return { phase: stage.dataset.phase, angry: stage.dataset.angry, image: sprite.src,
          effects:(${petEffectsState.toString()})(effects), petBounce:this.querySelector('.motion').getAnimations().some(animation => animation.id === 'focusgpt-pet'),
          glove:{...glovePoint, name:glove.getAttribute('aria-label'), left:gloveRect.left,
            visible:glove.checkVisibility({visibilityProperty:true, opacityProperty:true}),
            hit:this.elementFromPoint(glovePoint.x,glovePoint.y)?.closest('.tuck-glove') === glove},
          tagRight:tagRect.right, tagY:tagRect.y+tagRect.height/2, focused:this.activeElement?.className,
          dragging:stage.classList.contains('dragging'), sway:Number(carry.getPropertyValue('--carry-sway')),
          carryTransform:carry.transform, landing:stage.hasAttribute('data-landing'), sparks:this.querySelectorAll('.spark').length,
          action: getComputedStyle(this.querySelector('.motion')).animationName,
          idleMotion: getComputedStyle(sprite).animationName,
          trick: stage.hasAttribute('data-trick') && trick.complete && trick.naturalWidth === 3 * trick.naturalHeight && trick.naturalWidth > 0,
          lock: { open: modal.matches(':modal'), width: frame.width, height: frame.height, contentWidth: modal.scrollWidth,
            guard: guard.src, guardMotion: getComputedStyle(guard).animationName, ready: guard.naturalWidth > 0 && garden.naturalWidth > 0,
            focus: this.activeElement?.className, close: point(modal.querySelector('.leave-tab')), bypass: point(modal.querySelector('.bypass')) },
          loaded: sprite.complete && sprite.naturalWidth > 0, label: showTab.getAttribute('aria-label'), tabText: showTab.textContent.trim(),
          hitWidth:rect.width, hitHeight:rect.height,
          rightMargin: visualViewport.width - hostRect.right, bottomMargin: visualViewport.height - hostRect.bottom,
          reaction: this.querySelector('.bubble').textContent, bubbleVisible: !this.querySelector('.bubble').hidden, x: rect.x + rect.width/2, y: rect.y + rect.height/2 };
      }` });
    return result.value;
  } finally {
    await devtools.send('Runtime.releaseObject', { objectId: object.objectId });
  }
}

// Browser-action surfaces are separate from Playwright's list of website tabs.
async function openToolbar(worker, devtools, popupUrl) {
  const targets = async () => (await devtools.send('Target.getTargets')).targetInfos;
  const existing = new Set((await targets()).map(item => item.targetId));
  await worker.evaluate(() => chrome.action.openPopup());
  const popupTarget = await until(async () => (await targets()).find(item =>
    item.url === popupUrl && !existing.has(item.targetId)), 'Chrome did not open the toolbar popup');
  const targetId = popupTarget.targetId;
  const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: false });
  let sequence = 0;
  function command(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      function unhook() {
        devtools.off('Target.receivedMessageFromTarget', receive);
        clearTimeout(timeout);
      }
      function receive(event) {
        if (event.sessionId !== sessionId) return;
        const data = JSON.parse(event.message);
        if (data.id !== id) return;
        unhook();
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
      }
      const timeout = setTimeout(() => { unhook(); reject(new Error('Toolbar timed out on ' + method)); }, 5_000);
      devtools.on('Target.receivedMessageFromTarget', receive);
      devtools.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) })
        .catch(error => { unhook(); reject(error); });
    });
  }
  async function evaluate(expression) {
    const { result, exceptionDetails } = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  async function click(selector) {
    const point = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'nearest' });
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }
  return { click, evaluate, command,
    close: () => devtools.send('Target.closeTarget', { targetId }) };
}

function workspaceLayout() {
  const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getBoundingClientRect().width);
  const bounds = selector => {
    const rects = visible(selector).map(el => el.getBoundingClientRect());
    // Chrome distributes fractional grid tracks in 1/64px increments.
    return rects.length ? [Math.round(Math.min(...rects.map(r => r.left))), Math.round(Math.max(...rects.map(r => r.right)))] : null;
  };
  const active = visible('main > section')[0].getBoundingClientRect();
  const controls = visible('.brand, nav button, .head-actions button');
  const nav = controls.map(el => {
    const rect = el.getBoundingClientRect();
    const text = [...el.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    const range = document.createRange();
    if (text) range.selectNodeContents(text);
    return { left: rect.left, right: rect.right, cy: rect.y + rect.height / 2, lines: text ? range.getClientRects().length : 1 };
  });
  const roomLabel = document.querySelector('.windowbar > span').getBoundingClientRect();
  const presence = document.querySelector('.buddy-presence').getBoundingClientRect();
  return { width: innerWidth, height: innerHeight, screenHeight: screen.availHeight,
    presenceFits: presence.height >= 24 && presence.left >= roomLabel.right && presence.right <= innerWidth,
    contentWidth: document.documentElement.scrollWidth, main: bounds('main'),
    cards: bounds('.habitat, .setup, .history-panel'), stats: bounds('#history-view .stats > div'),
    nav, icons: visible('nav svg').length, slack: Math.max(0, innerHeight - active.bottom) };
}

function assertNavigation(layout) {
  assert.equal(layout.width, layout.contentWidth, 'Navigation and cards must fit the viewport');
  assert.equal(layout.icons, 2, 'Both workspace icons must remain visible');
  for (const [index, control] of layout.nav.entries()) {
    assert.equal(control.lines, 1, 'Navigation labels must stay on one line');
    assert.ok(Math.abs(control.cy - layout.nav[0].cy) < 1, 'Navigation and actions must share a row');
    assert.ok(control.left >= (layout.nav[index - 1]?.right ?? 0) && control.right <= layout.width,
      'Header controls should fit left to right without overlap');
  }
}

function assertHistoryWidth(desk, history) {
  assert.ok(desk.presenceFits, 'The presence switch should fit on the Buddy room title row');
  assert.equal(history.width, desk.width);
  assert.deepEqual(history.main, desk.main);
  assert.deepEqual(history.stats, desk.cards, 'The stats row should align with the desk cards');
  assert.deepEqual(history.cards, desk.cards, 'Recent sessions should align with the desk cards');
  assert.deepEqual(history.nav, desk.nav, 'History should keep the desk header in place');
  assertNavigation(history);
}

async function checkRowDeletion(popup, cmd) {
  const original = (await cmd('STATE')).history[0];
  const rows = popup.locator('.history-row[data-session-id]');
  for (let index = 0; index < 2; index++) {
    await cmd('START', { task: original.task });
    await cmd('END');
  }
  const before = (await cmd('STATE')).history;
  assert.deepEqual(before.map(entry => entry.task), Array(3).fill(original.task));
  const [newest, target] = before;
  const row = entry => popup.locator(`.history-row[data-session-id="${entry.id}"]`);
  const more = row(target).locator('.row-more');
  const menu = row(target).locator('.row-menu:popover-open');
  const remove = menu.getByRole('menuitem', { name:'Delete session' });
  const focusIs = element => element.evaluate(el => el === document.activeElement);
  const dialog = popup.locator('#delete-dialog');
  assert.equal(await more.getAttribute('aria-haspopup'),'menu');
  const triggerBox = await more.boundingBox();
  const titleBox = await row(target).locator('.history-item').boundingBox();
  assert.ok(triggerBox.x + triggerBox.width <= titleBox.x, 'More actions must be left of the session title');
  assert.equal(await row(target).locator('.row-delete:visible').count(),0);
  await more.press('ArrowDown');
  assert.equal(await more.getAttribute('aria-expanded'),'true');
  assert.ok(await focusIs(remove));
  await popup.keyboard.press('Escape');
  assert.equal(await more.getAttribute('aria-expanded'),'false');
  assert.ok(await focusIs(more));
  await more.press('Enter');
  await popup.keyboard.press('Tab');
  assert.ok(await focusIs(row(target).locator('.history-item')));
  await more.click();
  await remove.click();
  assert.ok(await dialog.isVisible() && await popup.locator('#history-view').isVisible());
  assert.ok((await dialog.innerText()).includes(target.task));
  assert.equal(await focusIs(popup.locator('#cancel-delete')), true);
  await popup.keyboard.press('Escape');
  await until(() => focusIs(more), 'Escape should restore focus to the selected row menu button');
  await more.press('Enter');
  await remove.press('Enter');
  await popup.locator('#cancel-delete').click();
  await until(() => focusIs(more), 'Cancel should restore focus to the selected row menu button');
  assert.deepEqual((await cmd('STATE')).history.map(entry => entry.id), before.map(entry => entry.id));
  await more.press('Enter');
  await remove.press('Enter');
  await popup.locator('#confirm-delete').click();
  await until(async () => await rows.count() === 2 && !await dialog.isVisible(), 'Only the selected row should disappear');
  assert.deepEqual((await cmd('STATE')).history.map(entry => entry.id), [newest.id, original.id]);
  await until(() => focusIs(row(original).locator('.history-item')), 'Deleting the middle row should focus its next neighbor');
  assert.equal((await cmd('STATE')).stats.sessionsToday, 2);
  await row(original).locator('.row-more').click();
  await row(original).getByRole('menuitem', {name:'Delete session'}).click();
  await popup.locator('#confirm-delete').click();
  await until(() => focusIs(row(newest).locator('.history-item')), 'Deleting the last row should focus its previous neighbor');
  assert.deepEqual((await cmd('STATE')).history.map(entry => entry.id), [newest.id]);
}

async function checkCarry(page, read, landingName, cmd) {
  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await until(async () => (await read()).sparks === 0, 'Previous drag particles should clear');
    const start = await read();
    const startSettings = (await cmd('STATE')).settings;
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await until(async () => (await read()).dragging, 'A stationary long press should pick up the buddy', 1500);
    await page.mouse.up();
    const released = await read();
    if (!reduced) assert.ok(released.landing && released.action === landingName, 'Releasing a stationary hold should land');
    assert.ok(!released.petted, 'A stationary hold should not pet the buddy');
    const afterHold = (await cmd('STATE')).settings;
    assert.deepEqual(afterHold.position, startSettings.position, 'A stationary hold should not save a position');
    assert.equal(afterHold.tucked, false, 'A stationary hold should not tuck the buddy');
    await until(async () => !(await read()).landing, 'The buddy should settle from a stationary hold');
    await page.mouse.down();
    await page.mouse.move(start.x - 90, start.y - 40, {steps:4});
    const left = await read();
    assert.ok(left.dragging, 'Crossing the drag threshold should enter the held pose');
    assert.ok(Math.abs(left.x - start.x + 90) <= 1 && Math.abs(left.y - start.y + 40) <= 1, 'The hit target should follow the pointer');
    if (reduced) {
      assert.equal(left.carryTransform, 'none', 'Reduced motion should move the buddy without a tilt');
      assert.equal(left.sparks, 0);
    } else {
      assert.ok(left.sway < 0 && left.carryTransform !== 'none', 'Leftward motion should tilt the carried artwork');
    }
    await page.mouse.move(start.x - 55, start.y - 35, {steps:2});
    if (!reduced) assert.ok((await read()).sway > 0, 'The held buddy should respond when the drag reverses');
    await page.mouse.up();
    const dropped = await read();
    assert.equal(dropped.dragging, false);
    if (reduced) assert.notEqual(dropped.action, landingName);
    else assert.ok(dropped.landing && dropped.action === landingName, 'Releasing a moving buddy should play the landing animation');
    await until(async () => !(await read()).landing, 'The landing should return to the resting pose');
    assert.equal((await cmd('STATE')).settings.tucked, false, 'Dragging must not trigger a tuck');
    await cmd('POSITION', {position:{x:1,y:1}});
    await until(async () => Math.abs((await read()).x-start.x) <= 1, 'Position reset should restore the starting point');
  }
  await page.emulateMedia({reducedMotion:'no-preference'});
}

async function checkPetTaps(page, point, read, cmd, screenshot) {
  for (const reduced of [false, true]) {
    await page.emulateMedia({reducedMotion: reduced ? 'reduce' : 'no-preference'});
    if (reduced) await wait(950); // A new sequence starts after a 900ms gap.
    for (let count = 1; count <= 6; count++) {
      await page.mouse.click(point.x, point.y);
      const tier = {1:'heart', 3:'confetti', 6:'rainbow'}[count];
      if (!tier) continue;
      const state = await read();
      assert.equal(state.effects.tier, tier);
      assert.ok(state.effects.painted, 'The ' + tier + ' artwork should be visibly painted');
      if (reduced) assert.equal(state.effects.animations, 0, 'Reduced motion should keep the tap artwork still');
      else if (count === 1) assert.ok(state.bounce, 'Petting should visibly bounce the buddy');
      if (count === 6 && !reduced && screenshot) {
        await wait(220); // Capture after the rainbow fades in.
        await page.locator('#scene').screenshot({path:screenshot});
      }
    }
    assert.equal((await cmd('STATE')).settings.tucked, false, 'Petting the buddy must keep it on screen');
  }
  await page.emulateMedia({reducedMotion:'no-preference'});
}

async function checkNewTabPanel({ browser, worker, popup, cmd }) {
  const native = await browser.newPage();
  await native.goto('chrome://newtab/');
  await native.bringToFront();
  await cmd('START', {task:'Read the assigned chapter'});
  const selected = await worker.evaluate(async () => (await chrome.tabs.query({ active:true, lastFocusedWindow:true }))[0]);
  assert.ok(selected.url.startsWith('chrome://newtab'), 'The active page should be Chrome’s native New Tab');
  const deskTools = await browser.newCDPSession(popup);
  // DevTools supplies the user gesture to the extension API in this disposable browser.
  // Chrome's toolbar context menu itself is outside the page DOM.
  const {exceptionDetails} = await deskTools.send('Runtime.evaluate', {
    expression: `chrome.sidePanel.open({windowId:${selected.windowId}})`, userGesture:true, awaitPromise:true
  });
  assert.ok(!exceptionDetails, 'Chrome should accept the native side-panel user gesture');
  await until(() => worker.evaluate(async () => (await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']}))[0]),
    'Chrome should open its native side panel');
  const panelState = () => popup.evaluate(() => {
    // Ignore the offscreen audio document and any dashboards open in tabs or toolbar popups.
    const otherViews = new Set([...chrome.extension.getViews({type:'tab'}), ...chrome.extension.getViews({type:'popup'})]);
    const panel = chrome.extension.getViews().find(view => !otherViews.has(view) &&
      view.location.pathname === '/popup.html' && view.document.querySelector('#hero-buddy'));
    const image = panel?.document.querySelector('#hero-buddy');
    if (!image) return null;
    const control = panel.document.querySelector('#always-show-buddy');
    const capsule = control.parentElement.getBoundingClientRect();
    const title = panel.document.querySelector('.windowbar > span').getBoundingClientRect();
    return {loaded:image.naturalWidth > 0 && image.getClientRects().length > 0, image:image.src,
      presence:control.checked, switchFits:capsule.height >= 24 && capsule.left >= title.right && capsule.right <= panel.innerWidth,
      running:!panel.document.querySelector('#active-controls').hidden, setup:!panel.document.querySelector('#setup-form').hidden};
  });
  await until(async () => {const panel = await panelState();return panel?.running && panel.loaded;},
    'The side panel should display the active session and a loaded buddy beside New Tab');
  await until(async () => (await panelState())?.switchFits, 'The presence capsule should fit once Chrome opens the native side panel');
  await cmd('PREFERENCES',{alwaysShowBuddy:true});
  await until(async () => (await panelState())?.presence, 'The panel reflects the active visibility preference');
  await cmd('PREFERENCES',{alwaysShowBuddy:false});
  await until(async () => (await panelState())?.presence === false, 'The panel reflects a preference changed from the desk');
  await cmd('SKIN', {skin:'miso'});
  await until(async () => (await panelState())?.image.endsWith('/miso-idle.png'), 'The panel should follow the selected companion');
  const calls = await worker.evaluate(() => fixture.inputs.length);
  const check = await popup.evaluate(tabId => chrome.runtime.sendMessage({type:'CHECK_NOW',tabId}), selected.id);
  assert.equal(check.ok,false);
  assert.equal(await worker.evaluate(() => fixture.inputs.length),calls);
  assert.equal((await cmd('STATE')).session.sites.length,0, 'Chrome New Tab should stay outside the site history');
  await cmd('END');
  await until(async () => (await panelState())?.setup, 'Ending a session should update the open panel');
  await deskTools.detach();
  await worker.evaluate(windowId => chrome.sidePanel.close({windowId}),selected.windowId);
  await native.close();
}

async function checkWhitelist({ worker, popup, tab, cmd }) {
  await popup.locator('nav [data-view=desk]').click();
  await popup.locator('#task').fill('Writing a geometry report');
  await popup.locator('#allowed-enabled').check();
  await popup.locator('#site-entry').fill('broken-shortcut');
  await popup.locator('#add-site').click();
  await until(() => popup.locator('#site-entry').getAttribute('aria-invalid').then(value => value === 'true'),
    'An invalid domain must stay editable');
  await popup.locator('#site-entry').fill('discord');
  await popup.locator('#site-entry').press('Enter');
  await popup.getByRole('button', {name:'Remove discord.com'}).waitFor();
  await popup.locator('#allowed-enabled').uncheck();
  await until(async () => !(await cmd('STATE')).settings.allowedSitesEnabled, 'The switch must disable the saved list');
  assert.deepEqual((await cmd('STATE')).settings.allowedSites,['discord.com']);
  await popup.reload();
  await popup.locator('#allowed-enabled').check();
  await popup.getByRole('button', {name:'Remove discord.com'}).waitFor();
  await popup.locator('#site-entry').fill('library.focusgpt.test');
  await popup.locator('#setup-form .start').click();
  await until(async () => (await cmd('STATE')).session?.status === 'running',
    'Starting with a typed site should save the site and begin the timer');
  assert.deepEqual((await cmd('STATE')).settings.allowedSites,['discord.com','library.focusgpt.test']);
  await popup.locator('#allowed-live-slot').getByRole('button', {name:'Remove discord.com'}).click();
  await until(async () => (await cmd('STATE')).settings.allowedSites.length === 1, 'Editing the live list should persist');
  const calls = await worker.evaluate(() => fixture.inputs.length);
  await tab.goto('https://library.focusgpt.test/allowlist');
  await tab.bringToFront();
  const checked = (await cmd('CHECK_NOW')).session;
  assert.equal(checked.lastCheck.status, 'allowed');
  assert.equal(checked.checks, 0);
  assert.equal(await worker.evaluate(() => fixture.inputs.length), calls);
  assert.match(await popup.locator('#speech').textContent(), /allow/i);
  assert.match(await popup.locator('#check-result').textContent(), /Allowed by you/);
  await popup.locator('#end').click();
  await popup.locator('.recap-verdict.recap-allowed').waitFor();
  assert.equal(await popup.locator('.recap-verdict.recap-allowed').innerText(), 'Allowed by you');
  await popup.locator('nav [data-view=desk]').click();
  await popup.getByRole('button', {name:'Remove library.focusgpt.test'}).click();
  await popup.locator('#allowed-enabled').uncheck();
  await until(async () => !(await cmd('STATE')).settings.allowedSitesEnabled, 'Cleanup should disable the test allowlist');
}

async function checkSwitchedTab({browser, worker, tab, cmd}) {
  await tab.goto('https://notes.focusgpt.test/switch-origin');
  const research = await browser.newPage();
  await research.goto('https://library.focusgpt.test/switch-trial');
  await research.waitForLoadState();
  await tab.bringToFront();
  await cmd('START', {task:'Reading geometry references'});
  await worker.evaluate(() => { fixture.outcome = 'focused'; });
  await cmd('CHECK_NOW');
  const state = await cmd('STATE');
  assert.equal(state.session.lastCheck.status, 'focused');
  assert.equal(await worker.evaluate(() => fixture.inputs.at(-1).hostname), 'notes.focusgpt.test');
  const before = await worker.evaluate(() => fixture.inputs.length);
  const switchedAt = Date.now();
  await research.bringToFront();
  const call = await until(() => worker.evaluate(before => {
    const index = fixture.inputs.findIndex((input, n) => n >= before && input.hostname === 'library.focusgpt.test');
    return index < 0 ? null : fixture.inputTimes[index];
  }, before), 'An already-loaded tab should receive its own decision soon after activation', 8500);
  const delay = call - switchedAt;
  assert.ok(delay >= 1800 && delay < 8000, 'Switch check started in ' + delay + 'ms');
  await until(async () => (await cmd('STATE')).session.sites.some(site =>
    site.hostname === 'library.focusgpt.test' && site.decisions.focused > 0),
    'The tab switch verdict should be recorded before testing a rapid return');
  await tab.bringToFront();
  await research.bringToFront();
  await wait(5500);
  assert.equal(await worker.evaluate(start => fixture.inputs.slice(start).length, before),1,
    'Returning to the same recently checked page should reuse its verdict');
  await cmd('END');
  await research.close();
  await tab.bringToFront();
  console.log('Chrome started an automatic check ' + (delay / 1000).toFixed(2) + 's after switching tabs and reused the verdict on a rapid return.');
}

async function checkLockFlow({ browser, worker, popup, tab, devtools, cmd }) {
  const read = () => lookAtBuddy(devtools);
  const locked = (session = devtools) => until(async () => {
    const state = await lookAtBuddy(session);
    return state?.lock.open && state.lock.ready && state.lock;
  }, 'The selected buddy and garden should load in a native modal');
  const unlocked = () => until(async () => !(await read())?.lock.open, 'The page should regain its controls');
  const setVerdict = outcome => worker.evaluate(outcome => { fixture.outcome = outcome; }, outcome);
  await cmd('START', { task:'Finish the geometry report', strictMode:true });
  await until(() => popup.locator('#strict-live').isChecked(), 'The running desk should reflect strict mode');
  await tab.goto('https://video.focusgpt.test/lock-trial');
  await tab.bringToFront();
  await setVerdict('focused');
  for (const [skin, animation, idle] of [['pip','victory-spin','breathe'],['miso','double-jump','ready'],['boba','sky-loop','drift']]) {
    await cmd('SKIN', {skin});
    await cmd('CHECK_NOW');
    await until(async () => {
      const state = await read();
      return state?.action === animation && state.idleMotion === idle && state.trick && !state.lock.open;
    }, skin + ' should celebrate with its own decoded three-frame animation', 2600);
  }
  await cmd('STRICT_MODE',{enabled:false});
  await setVerdict('distracted');
  for (const [skin, animation] of [['pip','paw-stamp'],['miso','foot-tap'],['boba','shiver']]) {
    await cmd('SKIN',{skin});
    await cmd('CHECK_NOW');
    await until(async () => {
      const state = await read();
      return state?.action === animation && state.image.endsWith('/' + skin + '-angry.png') && !state.trick && !state.lock.open;
    }, skin + ' should use its own disappointed movement and angry pose', 2600);
  }
  await setVerdict('uncertain');
  await cmd('CHECK_NOW');
  assert.equal((await read()).action,'look');
  await cmd('STRICT_MODE',{enabled:true});
  await cmd('SKIN', {skin:'pip'});
  await cmd('TUCK', {tucked:true});
  await until(async () => (await read())?.phase === 'tucked', 'Buddy should be tucked before the lock check');
  await tab.locator('#draft-control').focus();
  await setVerdict('distracted');
  await cmd('CHECK_NOW');
  const lock = await locked();
  assert.deepEqual([lock.width,lock.height,lock.contentWidth],[1280,900,1280]);
  assert.ok(lock.guard.endsWith('/pip-angry.png'));
  assert.equal(lock.focus, 'pause-heading');
  assert.equal(lock.bypass.label,'Got it wrong? Press here to bypass');
  assert.equal(lock.close.label,'Close this tab');
  if (process.env.FOCUSGPT_LOCK_SCREENSHOT) {
    await tab.evaluate(() => document.fonts.ready);
    await tab.screenshot({path:process.env.FOCUSGPT_LOCK_SCREENSHOT});
  }
  await tab.locator('#draft-control').evaluate(el => el.focus());
  assert.equal(await tab.evaluate(() => document.activeElement.id),'focusgpt-page-buddy','Native modal must keep focus away from the page');
  await tab.keyboard.press('Escape');
  assert.ok((await read()).lock.open);
  await tab.keyboard.press('Tab');
  assert.equal((await read()).lock.focus,'leave-tab');
  await tab.keyboard.press('Tab');
  assert.equal((await read()).lock.focus,'bypass');
  await tab.keyboard.press('Tab');
  assert.equal((await read()).lock.focus,'leave-tab');
  await tab.keyboard.press('Shift+Tab');
  await tab.keyboard.press('Enter');
  await unlocked();
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'draft-control');
  assert.equal((await read()).phase,'tucked','Bypass must restore the tucked buddy');
  await cmd('CHECK_NOW');
  assert.equal((await read()).lock.open,false,'The same page should honor its bypass for this session');

  await tab.goto('https://arcade.focusgpt.test/game');
  await tab.evaluate(() => document.querySelector('h1').requestFullscreen());
  await cmd('CHECK_NOW');
  assert.equal((await locked()).width, await tab.evaluate(() => innerWidth));
  await tab.evaluate(() => document.exitFullscreen());
  await tab.emulateMedia({reducedMotion:'reduce'});
  await tab.setViewportSize({width:260,height:350});
  const narrow = await until(async () => {
    const info = (await read()).lock;
    return info.width === 260 && info.guardMotion === 'none' && info;
  }, 'Reduced motion and narrow viewport should apply immediately');
  assert.equal(narrow.contentWidth,260);
  assert.ok(narrow.bypass.x > 0 && narrow.bypass.x < 260 && narrow.bypass.y < 350 && narrow.close.y > 0);
  await tab.setViewportSize({width:1280,height:900});
  await tab.emulateMedia({reducedMotion:'no-preference'});
  await tab.evaluate(() => history.pushState(null,'','/next-game'));
  await unlocked();
  await cmd('CHECK_NOW');
  await locked();
  await cmd('STRICT_MODE',{enabled:false});
  await unlocked();
  await cmd('STRICT_MODE',{enabled:true});
  assert.equal((await read()).lock.open,false);
  await cmd('CHECK_NOW');
  await locked();
  await cmd('PAUSE');
  await until(async () => !(await read()), 'Pause should remove the lock as well as the buddy');
  await cmd('RESUME');
  await until(async () => (await read())?.lock.open === false,'Resume should start without the old lock');
  const disposable = await browser.newPage();
  await disposable.goto('https://arcade.focusgpt.test/close-me');
  await disposable.bringToFront();
  const disposableTools = await browser.newCDPSession(disposable);
  await cmd('CHECK_NOW');
  const {close} = await locked(disposableTools);
  await Promise.all([disposable.waitForEvent('close'),disposable.mouse.click(close.x,close.y)]);
  assert.equal(tab.isClosed(),false);
  await tab.bringToFront();
  await cmd('CHECK_NOW');
  await locked();
  await cmd('END');
  await until(async () => !(await read()), 'End must return a locked page to its previous state');
  await cmd('TUCK',{tucked:false});
  console.log('Chrome verified three character-specific animated sheets, lock art on strict-CSP and ordinary pages, tucked and fullscreen locks, keyboard trap, focus restoration, narrow layout, reduced motion, scoped bypass and close, navigation, strict off, pause and end.');
}

try {
  browser = await chromium.launchPersistentContext(profile, {
    headless: true, channel: 'chromium', executablePath: process.env.CHROME_PATH || undefined,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
      '--disable-background-networking', '--screen-info={1600x1100}', '--window-size=1440,1000'],
    viewport: { width: 1280, height: 900 }
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker', { timeout: 12_000 });
  const id = new URL(worker.url()).hostname;
  await worker.evaluate(() => {
    // Intercept the service worker's own network boundary. No fixture key,
    // task, or tab data reaches either provider or the developer's local relay.
    globalThis.fixture = { outcome: 'distracted', inputs: [], inputTimes: [], reject: false };
    globalThis.fetch = async (resource, options) => {
      const url = String(resource);
      if (url.startsWith('http://127.0.0.1:')) return Response.json({}, { status: 503 });
      if (url !== 'https://api.openai.com/v1/decisions' && url !== 'https://generativelanguage.googleapis.com/v1beta/decisions') {
        throw new Error('Unexpected URL requested by focus check');
      }
      const input = JSON.parse(options.body);
      const openai = url.includes('openai.com');
      const evidence = openai
        ? input.input[0].content.find(part => part.type === 'input_json').data
        : JSON.parse(Array.isArray(input.input) ? input.input.find(part => part.type === 'text').text : input.input);
      fixture.inputs.push(evidence);
      fixture.inputTimes.push(Date.now());
      if (fixture.reject) return Response.json({}, { status: 401 });
      const answer = { type: 'choice', choice: fixture.outcome };
      return Response.json({ answers: openai ? [{ name: 'focus', ...answer }] : { focus: answer } });
    };
  });

  await browser.route('https://*.focusgpt.test/**', route => {
    const titles = { notes: 'Geometry homework notes', library: 'Geometry reference book', video: 'Clip compilation', arcade:'Tile puzzle' };
    const site = new URL(route.request().url()).hostname.split('.')[0];
    const title = titles[site];
    const headers = { 'content-type': 'text/html' };
    if (site !== 'arcade') headers['content-security-policy'] = "default-src 'none'; img-src 'self'; style-src 'self'; require-trusted-types-for 'script'";
    return route.fulfill({
      status: 200, headers, body: `<!doctype html><title>${title}</title><h1>${title}</h1><label>Notes <input id="draft-control"></label>`
    });
  });
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  const tab = await browser.newPage();
  await tab.goto('https://video.focusgpt.test/watch?private=never-send-this');
  await tab.bringToFront();
  const devtools = await browser.newCDPSession(tab);
  if (process.env.FOCUSGPT_DESK_SCREENSHOT) {
    await popup.bringToFront();
    await popup.evaluate(() => document.fonts.ready);
    await popup.screenshot({ path: process.env.FOCUSGPT_DESK_SCREENSHOT, animations: 'disabled', fullPage: true });
    await tab.bringToFront();
  }
  const cmd = async (type, fields = {}) => {
    const result = await popup.evaluate(message => chrome.runtime.sendMessage(message), { type, ...fields });
    assert.equal(result.ok, true, `${type} failed: ${result.error}`);
    return result.state || result;
  };
  const buddy = () => lookAtBuddy(devtools);
  const hasPose = (skin, pose, timeout) => until(async () => {
    const s = await buddy();
    return s?.loaded && s.image.endsWith(`/${skin}-${pose}.png`) && s;
  }, `Expected a loaded ${skin} ${pose} sprite`, timeout);

  const idle = await hasPose('pip','idle');
  assert.equal(idle.bubbleVisible,false);
  assert.equal(idle.lock.open,false);
  assert.equal((await cmd('STATE')).session,null);
  const presence = popup.getByRole('switch', {name:'Always Show Buddy'});
  assert.equal(await presence.isChecked(),true);
  await presence.focus();
  await presence.press('Space');
  await until(async () => !(await buddy()), 'Turning off Always Show Buddy removes the idle companion');
  assert.ok(await presence.evaluate(input => input === document.activeElement), 'The keyboard stays on the presence switch after toggling');
  await popup.reload();
  await until(async () => !(await presence.isChecked()), 'Always Show Buddy persists across a fresh desk');
  await popup.bringToFront();
  await popup.evaluate(() => document.fonts.ready);
  const meadowBuddy = () => popup.locator('#pet').evaluate(el => {
    const style = getComputedStyle(el.querySelector('img'));
    const rect = el.getBoundingClientRect();
    return {dragging:el.hasAttribute('data-dragging'), landing:el.hasAttribute('data-landing'), petted:el.closest('#scene').classList.contains('petted'),
      x:rect.x + rect.width/2, y:rect.y + rect.height/2, sway:Number(style.getPropertyValue('--carry-sway')),
      action: style.animationName, carryTransform:style.transform, sparks:document.querySelectorAll('#scene .fleck').length};
  });
  await checkCarry(popup, meadowBuddy, 'meadow-land', cmd);
  const roomPoint = await meadowBuddy();
  await checkPetTaps(popup, roomPoint, async () => ({
    effects:await popup.locator('#scene .pet-effects').evaluate(petEffectsState),
    bounce:await popup.locator('#pet').evaluate(el => el.dataset.accent === 'pet' && el.getAnimations({subtree:true}).length > 0)
  }), cmd, process.env.FOCUSGPT_RAINBOW_SCREENSHOT);
  assert.equal(await popup.locator('.templates > .template-label').innerText(), 'Try:');
  for (const id of ['#strict-start-help','#strict-live-help']) {
    assert.equal(await popup.locator(id).textContent(), 'Your buddy pauses a page when it decides the page is unrelated to your task.');
  }
  for (const width of [320, 375, 650, 768, 1280]) {
    await popup.setViewportSize({ width, height: 900 });
    const desk = await popup.evaluate(workspaceLayout);
    assertNavigation(desk);
    await popup.locator('nav [data-view="history"]').click();
    const history = await popup.evaluate(workspaceLayout);
    assertHistoryWidth(desk, history);
    console.log(`Full-tab History at ${width}px spans ${history.cards[1] - history.cards[0]}px, aligned to the desk.`);
    await popup.locator('nav [data-view="desk"]').click();
  }
  assert.equal(await popup.locator('.desk-foot').count(),0);
  assert.equal(await popup.locator('#settings-button').innerText(),'Settings');
  assert.ok(await popup.locator('#ai-status').evaluate(el => el.nextElementSibling.id === 'session-status'));
  await popup.locator('#ai-status').click();
  assert.equal(await popup.locator('#build-version').innerText(), 'FocusGPT ' + await popup.evaluate(() => chrome.runtime.getManifest().version_name));
  assert.ok(await popup.getByText(/checks the visible page with your selected provider/).isVisible());
  assert.equal(await popup.locator('#sound-enabled').isChecked(),true);
  await popup.locator('#sound-enabled').uncheck();
  await until(async () => (await cmd('STATE')).settings.soundEnabled === false, 'Sound effects can be turned off');
  await popup.reload();
  await popup.locator('#settings-view').waitFor();
  assert.equal(await popup.locator('#sound-enabled').isChecked(),false);
  assert.equal(await popup.locator('#api-key').getAttribute('type'), 'password');
  await popup.locator('#api-key').fill('sk-test-fixture-focusgpt-no-value');
  await popup.getByRole('button', { name: 'Save key' }).click();
  await until(async () => (await cmd('STATE')).settings.hasKey, 'Settings should save the fixture key');
  await until(() => popup.locator('#api-key').evaluate(el => el.readOnly && !el.value && /[•●]/.test(el.placeholder)),
    'The key should be visibly masked and remain outside the field value');
  await until(() => popup.locator('#connection-status').innerText().then(text => /enabled/i.test(text)),
    'Settings should show the connected provider');
  await popup.locator('#back').click();
  assert.match(await popup.locator('#ai-badge').innerText(), /enabled/i);
  for (const slot of ['homework', 'work', 'creative']) {
    await popup.locator(`[data-template="${slot}"]`).click();
    assert.ok((await popup.locator('#task').inputValue()).length > 10);
  }
  await tab.bringToFront();
  const toolbar = await openToolbar(worker, devtools, popup.url());
  await until(() => toolbar.evaluate("document.readyState === 'complete' && document.querySelector('#hero-buddy').naturalWidth > 0"), 'Toolbar art should load');
  assert.equal(await toolbar.evaluate("document.querySelector('#open-panel') === null"), true, 'The buddy room should have no side-panel button');
  const measureToolbar = () => toolbar.evaluate('(' + workspaceLayout.toString() + ')()');
  const geometry = await measureToolbar();
  assert.ok(geometry.screenHeight > 600, 'The virtual monitor must give the popup room to shrink');
  assert.ok(geometry.width >= 350 && geometry.width <= 800);
  assert.ok(geometry.height >= 300 && geometry.height <= 600);
  assert.equal(geometry.width, geometry.contentWidth, 'Toolbar popup should have no horizontal overflow');
  assertNavigation(geometry);
  console.log(`Toolbar popup rendered at ${geometry.width} × ${geometry.height}.`);
  if (process.env.FOCUSGPT_SCREENSHOT) {
    const shot = await toolbar.command('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.FOCUSGPT_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await toolbar.click('nav [data-view="history"]');
  await until(() => toolbar.evaluate("!document.querySelector('#history-view').hidden"), 'History should open in the toolbar');
  await wait(220);
  const historyGeometry = await measureToolbar();
  assertHistoryWidth(geometry, historyGeometry);
  assert.ok(historyGeometry.slack < 24, 'Toolbar should hug the History content');
  console.log(`Toolbar History is ${historyGeometry.width}px with ${historyGeometry.cards[1] - historyGeometry.cards[0]}px of cards.`);
  await toolbar.click('nav [data-view="desk"]');
  await toolbar.click('#settings-button');
  await until(() => toolbar.evaluate("!document.querySelector('#settings-view').hidden"), 'Settings should open in the toolbar');
  await wait(220);
  const settingsGeometry = await measureToolbar();
  assertNavigation(settingsGeometry);
  assert.ok(settingsGeometry.width < 550 && geometry.width > settingsGeometry.width, 'Settings should fit a narrower toolbar');
  if (process.env.FOCUSGPT_SETTINGS_SCREENSHOT) {
    const shot = await toolbar.command('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.FOCUSGPT_SETTINGS_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await toolbar.click('#back');
  await until(() => toolbar.evaluate("!document.querySelector('#desk-view').hidden"), 'Desk should reopen in the toolbar');
  await wait(220);
  const reopened = await measureToolbar();
  console.log(`Toolbar heights: desk ${geometry.height}, settings ${settingsGeometry.height}, returned desk ${reopened.height}. Empty area below content: ${geometry.slack}, ${settingsGeometry.slack}, ${reopened.slack}px.`);
  assert.ok(geometry.slack < 24 && settingsGeometry.slack < 24 && reopened.slack < 24, 'Toolbar should hug each view');
  assert.ok(Math.abs(reopened.height - geometry.height) < 3, 'Returning to the desk should restore its natural height');
  await toolbar.click('[data-template="homework"]');
  const task = await toolbar.evaluate("document.querySelector('#task').value");
  assert.ok(task.toLowerCase().includes('homework'));
  await toolbar.evaluate(`(() => {
    const request = chrome.permissions.request.bind(chrome.permissions);
    chrome.permissions.request = permissions => {
      globalThis.focusTestRequestedOrigins = permissions.origins;
      return request(permissions);
    };
  })()`);
  await toolbar.click('#setup-form .start');
  await until(async () => (await cmd('STATE')).session?.status === 'running', 'Actual toolbar Start should start the timer');
  assert.deepEqual(await toolbar.evaluate('globalThis.focusTestRequestedOrigins'), ['<all_urls>'],
    'Starting a connected session requests Chrome capture access in the user gesture');
  assert.equal((await cmd('STATE')).session.durationMinutes, 0, 'Desk starts an open-ended timer');
  await worker.evaluate(() => { fixture.outcome = 'focused'; });
  await toolbar.click('#check-now');
  await until(async () => (await cmd('STATE')).session?.lastCheck?.status === 'focused', 'Actual toolbar check should see the underlying webpage');
  await worker.evaluate(() => { fixture.outcome = 'distracted'; });
  await toolbar.close();
  await tab.bringToFront();
  const alarms = await worker.evaluate(() => chrome.alarms.getAll());
  assert.ok(!alarms.some(alarm => alarm.name === 'focusgpt-finish'), 'Open-ended session has no finish alarm');
  const scheduledCheck = alarms.find(alarm => alarm.name === 'focusgpt-check');
  const remaining = scheduledCheck.scheduledTime - Date.now();
  assert.ok(remaining > 0 && remaining <= 65_000, 'A periodic check is scheduled within 65 seconds');
  const pip = await hasPose('pip', 'idle');
  assert.deepEqual([Math.round(pip.rightMargin), Math.round(pip.bottomMargin)], [24, 24], 'Buddy should actually paint in the bottom right');
  await checkCarry(tab, buddy, 'carry-land', cmd);
  if (process.env.FOCUSGPT_OVERLAY_SCREENSHOT) await tab.screenshot({ path: process.env.FOCUSGPT_OVERLAY_SCREENSHOT });
  await tab.evaluate(() => document.querySelector('h1').requestFullscreen());
  await until(() => tab.evaluate(() => document.querySelector('#focusgpt-page-buddy')?.matches(':popover-open')),
    'Buddy should be visible above fullscreen content');
  await tab.evaluate(() => document.exitFullscreen());
  await until(() => tab.evaluate(() => !document.querySelector('#focusgpt-page-buddy')?.hasAttribute('popover')),
    'Buddy should return to the normal page after fullscreen');
  await tab.mouse.move(pip.x, pip.y);
  await tab.mouse.down();
  await tab.mouse.move(pip.x - 190, pip.y - 140, { steps: 8 });
  await tab.mouse.up();
  await until(async () => (await cmd('STATE')).settings.position?.x < .95, 'Dragging should persist the changed position');
  assert.equal((await cmd('STATE')).settings.tucked, false);
  const moved = await buddy();
  assert.ok(Math.abs(moved.x - pip.x + 190) <= 1 && Math.abs(moved.y - pip.y + 140) <= 1, 'Dragging should move the painted buddy with the pointer');
  await tab.locator('#draft-control').focus();
  await tab.mouse.move(12,12);
  await until(async () => !(await buddy()).glove.visible, 'The tuck glove should hide when the buddy loses hover and focus');
  await tab.mouse.move(moved.x, moved.y);
  const hovering = await until(async () => {
    const state = await buddy();
    return state.glove.visible && state.glove.hit && state;
  }, 'Hovering the floating buddy should reveal a clickable glove');
  assert.ok(hovering.glove.left >= hovering.tagRight && Math.abs(hovering.glove.y - hovering.tagY) < 10, 'The glove should sit to the right of the name');
  assert.match(hovering.glove.name, /tuck/i);
  await checkPetTaps(tab, moved, async () => {
    const state = await buddy();
    return {effects:state.effects,bounce:state.petBounce};
  }, cmd);
  const glove = (await buddy()).glove;
  await tab.mouse.click(glove.x, glove.y);
  await until(async () => (await buddy())?.phase === 'diving', 'Buddy should perform a dive');
  const tucked = await until(async () => { const s = await buddy(); return s?.phase === 'tucked' && s; }, 'Expected a tucked buddy');
  assert.equal(tucked.label, 'Show Pip');
  assert.equal(tucked.tabText, '');
  assert.ok(tucked.hitWidth >= 44 && tucked.hitHeight >= 44,'The pocket has a 44px hit target');
  await tab.mouse.move(tucked.x,tucked.y);
  await tab.mouse.down();
  await tab.mouse.move(tucked.x - 60,tucked.y - 30,{steps:4});
  await tab.mouse.up();
  const draggedPocket = await until(async () => {
    const state = await buddy();
    return state?.phase === 'tucked' && Math.abs(state.x - tucked.x + 60) < 2 && state;
  }, 'Dragging should move the tucked pocket without revealing the buddy');
  await tab.keyboard.press('ArrowLeft');
  const nudgedPocket = await until(async () => {
    const state = await buddy();
    return state?.phase === 'tucked' && state.x < draggedPocket.x - 1 && state;
  }, 'The focused tucked pocket should support keyboard placement');
  await tab.mouse.click(nudgedPocket.x, nudgedPocket.y);
  await until(async () => (await buddy())?.phase === 'visible', 'The icon tab should show the buddy again');
  await tab.mouse.move(12,12);
  await tab.keyboard.press('Tab');
  await until(async () => {
    const state = await buddy();
    return state.focused === 'tuck-glove' && state.glove.visible;
  }, 'Keyboard focus should reveal the tuck glove');
  await tab.keyboard.press('Enter');
  await until(async () => (await buddy()).phase === 'tucked', 'Enter on the glove should tuck the buddy');
  await tab.keyboard.press('Enter');
  await until(async () => (await buddy()).phase === 'visible', 'Enter on the tucked tab should restore the buddy');
  const oldPosition = (await cmd('STATE')).settings.position.x;
  await tab.keyboard.press('ArrowLeft');
  await until(async () => (await cmd('STATE')).settings.position.x < oldPosition, 'Focused buddy must support arrow-key movement');
  const placed = await buddy();
  const saved = (await cmd('STATE')).settings.position;
  await tab.keyboard.press('Home');
  await until(async () => Math.round((await buddy()).rightMargin) === 24 && (await cmd('STATE')).settings.position.y === 1,
    'Home should return the focused buddy to the lower-right corner');
  await cmd('POSITION', { position: saved });
  await tab.goto('https://notes.focusgpt.test/geometry?private=never-send-this');
  const onNotes = await hasPose('pip', 'idle');
  assert.ok(Math.abs(placed.x - onNotes.x) <= 1 && Math.abs(placed.y - onNotes.y) <= 1, 'Position should carry across origins');
  await tab.reload();
  const reloaded = await hasPose('pip', 'idle');
  assert.equal(reloaded.x, onNotes.x);
  assert.equal(reloaded.y, onNotes.y);
  await tab.setViewportSize({ width: 850, height: 625 });
  const expectedLeft = 24 + Math.round((850 - 98 - 48) * saved.x);
  const expectedTop = 24 + Math.round((625 - 100 - 48) * saved.y);
  await until(() => tab.locator('#focusgpt-page-buddy').evaluate((el, expected) => {
    const box = el.getBoundingClientRect();
    return Math.abs(box.x - expected.left) < 1 && Math.abs(box.y - expected.top) < 1;
  }, { left: expectedLeft, top: expectedTop }), 'Resizing should keep the saved relative position visible');
  await tab.setViewportSize({ width: 1280, height: 900 });
  await worker.evaluate(() => { fixture.outcome = 'focused'; });
  await cmd('CHECK_NOW');
  await tab.goto('https://video.focusgpt.test/watch?private=never-send-this');
  await hasPose('pip', 'idle');
  await worker.evaluate(() => { fixture.outcome = 'distracted'; });
  for (const skin of ['miso', 'boba']) {
    await popup.locator(`[data-skin="${skin}"]`).click();
    await hasPose(skin, 'idle');
  }
  await tab.bringToFront();
  // Let Chrome settle the navigation and respect its provider-call cooldown.
  const angry = await hasPose('boba', 'angry', 75_000);
  assert.ok(['navigation', 'periodic'].includes((await cmd('STATE')).session.lastCheck.trigger));
  assert.equal(angry.angry, 'true');
  assert.ok(angry.reaction.length > 0 && angry.bubbleVisible);
  await wait(6700);
  assert.equal((await buddy()).bubbleVisible, true, 'The reaction should remain visible after the automatic check');
  const evidence = await worker.evaluate(() => fixture.inputs.at(-1));
  const {sessionContext, ...pageEvidence} = evidence;
  assert.deepEqual(pageEvidence, { task, hostname: 'video.focusgpt.test', title: 'Clip compilation' });
  assert.deepEqual(Object.keys(sessionContext).sort(), ['activeMinutes', 'recentChecks']);
  assert.ok(Number.isInteger(sessionContext.activeMinutes) && sessionContext.activeMinutes >= 0);
  assert.ok(sessionContext.recentChecks.length <= 4 &&
    sessionContext.recentChecks.every(status => ['focused', 'distracted', 'uncertain'].includes(status)));
  const otherTab = await browser.newPage();
  await otherTab.goto('https://notes.focusgpt.test/fresh-document');
  const otherTools = await browser.newCDPSession(otherTab);
  const otherBuddy = await until(async () => (await lookAtBuddy(otherTools)) || null, 'The new tab should have its own buddy');
  assert.equal(otherBuddy.angry, 'false', 'A separate tab must not inherit the game verdict');
  assert.equal(otherBuddy.bubbleVisible, false);
  await otherTab.close();
  await tab.bringToFront();
  await popup.locator('#pause').click();
  await until(async () => !(await buddy()), 'Pause should remove the buddy');
  assert.equal((await worker.evaluate(() => chrome.alarms.getAll())).length, 0);
  await presence.check();
  const pausedBuddy = await hasPose('boba','idle');
  assert.equal(pausedBuddy.bubbleVisible,false,'A paused buddy clears its last nudge');
  assert.equal(pausedBuddy.lock.open,false);
  assert.equal(pausedBuddy.angry,'false');
  await popup.locator('#pause').click();
  await hasPose('boba', 'angry');
  await tab.bringToFront();
  await cmd('SETTINGS', { provider: 'google', apiKey: 'test-google-fixture-focusgpt-no-value' });
  await worker.evaluate(() => { fixture.outcome = 'focused'; });
  await cmd('CHECK_NOW');
  await hasPose('boba', 'idle');
  const good = (await cmd('STATE')).session;
  assert.equal(good.lastCheck.status, 'focused');
  assert.equal(good.distractions, 1);
  await worker.evaluate(() => { fixture.reject = true; });
  await cmd('CHECK_NOW');
  assert.equal((await cmd('STATE')).session.lastCheck.status, 'error');
  await worker.evaluate(() => { fixture.reject = false; fixture.outcome = 'uncertain'; });
  await cmd('CHECK_NOW');
  assert.equal((await cmd('STATE')).session.lastCheck.status, 'uncertain');
  await tab.reload();
  await hasPose('boba', 'idle');
  await tab.goto('https://library.focusgpt.test/book?private=never-send-this');
  await until(async () => (await cmd('STATE')).session.sites.some(site => site.hostname === 'library.focusgpt.test' && site.elapsedMs > 0),
    'A site visit between live checks should count toward the recap');
  await worker.evaluate(() => { fixture.outcome = 'focused'; });
  await popup.locator('#end').click();
  const endedBuddy = await hasPose('boba','idle');
  assert.equal(endedBuddy.bubbleVisible,false);
  assert.equal(endedBuddy.lock.open,false);
  await cmd('PREFERENCES',{alwaysShowBuddy:false});
  await until(async () => !(await buddy()), 'Hiding the idle companion works after a session ends');
  const stopped = await cmd('STATE');
  assert.equal(stopped.history[0].task, task);
  assert.equal(stopped.history[0].distractions, 1);
  assert.equal(stopped.stats.sessionsToday, 1);
  const sites = stopped.history[0].sites;
  assert.ok(sites.some(row => row.hostname === 'notes.focusgpt.test' && row.decisions.focused > 0));
  assert.ok(sites.some(row => row.hostname === 'video.focusgpt.test' && row.decisions.distracted > 0));
  await until(() => popup.locator('#recap-view').isVisible(), 'End should open the session recap');
  await until(async () => {
    const entry = (await cmd('STATE')).history[0];
    return !entry.recapPending && entry.sites.some(site => site.hostname === 'library.focusgpt.test' && site.status === 'focused');
  }, 'The recap should classify the visited site that did not receive a live check');
  const savedRecapUrl = popup.url();
  await popup.locator('#settings-button').click();
  assert.match(await popup.locator('#back').innerText(), /Back to recap/);
  await popup.locator('#back').click();
  await until(() => popup.url() === savedRecapUrl, 'Back should restore the same recap');
  await popup.goForward();
  assert.ok(await popup.locator('#settings-view').isVisible());
  await popup.goBack();
  await until(() => popup.locator('#recap-view').isVisible(), 'Browser Back should reopen the recap');
  const recapText = await popup.locator('#recap-content').innerText();
  for (const name of ['notes', 'video', 'library']) assert.ok(recapText.includes(name + '.focusgpt.test'));
  if (process.env.FOCUSGPT_RECAP_SCREENSHOT) await popup.screenshot({ path: process.env.FOCUSGPT_RECAP_SCREENSHOT, fullPage: true });
  assertNavigation(await popup.evaluate(workspaceLayout));
  const historyToolbar = await openToolbar(worker, devtools, `chrome-extension://${id}/popup.html`);
  const measureHistoryToolbar = () => historyToolbar.evaluate('(' + workspaceLayout.toString() + ')()');
  await historyToolbar.click('nav [data-view="history"]');
  await until(() => historyToolbar.evaluate("!!document.querySelector('.history-item')"), 'Toolbar should list the saved session');
  await wait(220);
  assertHistoryWidth(geometry, await measureHistoryToolbar());
  if (process.env.FOCUSGPT_HISTORY_SCREENSHOT) {
    const shot = await historyToolbar.command('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.FOCUSGPT_HISTORY_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await historyToolbar.click('.history-item');
  await until(async () => (await measureHistoryToolbar()).width === settingsGeometry.width, 'Toolbar recap should keep its compact width');
  assertNavigation(await measureHistoryToolbar());
  await historyToolbar.click('#back');
  await until(async () => (await measureHistoryToolbar()).width === geometry.width, 'Back to History should restore the desk width');
  await historyToolbar.close();

  await popup.locator('nav [data-view="history"]').click();
  assert.deepEqual(await popup.locator('#history-view .stats span').allTextContents(), ['Focused today', 'Sessions today']);
  assert.ok((await popup.locator('#history-list').innerText()).includes(task));
  await popup.locator('#clear-history').click();
  await popup.locator('#cancel-delete').click();
  assert.equal((await cmd('STATE')).history.length, 1, 'Cancel must preserve the session');
  await checkRowDeletion(popup, cmd);
  await popup.locator('.history-item').click();
  await popup.locator('#back').click();
  assert.ok(await popup.locator('#history-view').isVisible());
  await popup.locator('.history-item').click();
  await popup.locator('#delete-session').click();
  await popup.locator('#confirm-delete').click();
  await until(async () => !(await cmd('STATE')).history.length, 'Deleting the trial should remove its history entry');
  assert.equal((await worker.evaluate(() => chrome.alarms.getAll())).length, 0);
  await cmd('START', { task: 'Last remaining history row' });
  await cmd('END');
  await popup.locator('nav [data-view="history"]').click();
  await popup.locator('.row-more').click();
  await popup.getByRole('menuitem', {name:'Delete session'}).click();
  await popup.locator('#confirm-delete').click();
  await until(() => popup.evaluate(() => document.activeElement.id === 'history-heading'),
    'Deleting the final row should leave focus on the empty history heading');
  await cmd('START', { task: 'Write with an open timer', durationMinutes: 0 });
  assert.deepEqual(await worker.evaluate(async () => (await chrome.alarms.getAll()).map(a => a.name)), ['focusgpt-check']);
  await cmd('END');
  await cmd('START', { task: 'A second disposable session' });
  await cmd('END');
  assert.equal((await cmd('STATE')).history.length, 2, 'Bulk deletion should start with multiple saved sessions');
  await popup.locator('nav [data-view="history"]').click();
  await popup.locator('#clear-history').click();
  await popup.locator('#confirm-delete').click();
  await until(async () => (await cmd('STATE')).history.length === 0, 'Clear history must remove the disposable sessions');
  assert.equal((await cmd('STATE')).stats.sessionsToday, 0);
  if (process.env.FOCUSGPT_TEST_DEADLINE === '1') {
    await cmd('START', { task: 'Time one full minute', durationMinutes: 1 });
    await wait(60_500);
    await until(async () => !(await buddy()), 'The Chrome finish alarm should remove the buddy without a popup request');
    const completed = (await cmd('STATE')).history[0];
    assert.equal(completed.reason, 'completed');
    assert.equal(completed.elapsedMs, 60_000);
    console.log('A real one-minute countdown completed automatically at its deadline.');
  }
  await checkWhitelist({worker,popup,tab,cmd});
  await checkSwitchedTab({browser,worker,tab,cmd});
  await checkLockFlow({browser,worker,popup,tab,devtools,cmd});
  await checkNewTabPanel({browser,worker,popup,cmd});
  // Reload the extension itself with two existing websites left open. Chrome
  // retains their DOM and can leave a previous content script observing it.
  await cmd('START', { task: 'Test an extension reload', durationMinutes: 0 });
  const secondTab = await browser.newPage();
  await secondTab.goto('https://notes.focusgpt.test/reload');
  const pages = [tab, secondTab];
  const selector = 'div#focusgpt-page-buddy[data-focusgpt-overlay]';
  const originals = await Promise.all(pages.map(page => page.waitForSelector(selector)));
  const manager = await browser.newPage();
  await manager.goto('chrome://extensions');
  await manager.evaluate(async id => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.reload(id, { failQuietly: true, populateErrorForUnpacked: true });
  }, id);
  for (const [index, page] of pages.entries()) {
    await until(() => page.evaluate(({ old, selector }) =>
      [...document.querySelectorAll(selector)].some(node => node !== old), { old: originals[index], selector }),
      'Reload should attach the new content script on every open website');
    assert.equal(await page.locator(selector).count(), 1, 'An extension reload must leave exactly one buddy per page');
    assert.equal(await originals[index].evaluate(node => node.ownerDocument === document && node.isConnected), false);
  }
  // A new action must reach both new buddies. Pausing also clears the alarm
  // before the restarted worker can make a provider request.
  const reloadedPopup = await browser.newPage();
  await reloadedPopup.goto(`chrome-extension://${id}/popup.html`);
  assert.equal((await reloadedPopup.evaluate(() => chrome.runtime.sendMessage({ type: 'PAUSE' }))).ok, true);
  for (const page of pages) await until(async () => !(await page.locator(selector).count()), 'Pause should remove every buddy after reload');
  console.log('Chrome passed: toolbar sizing, masked keys, timer, alarms, three skins, painted drag and keyboard placement, cross-site navigation, resize, tuck and show, fullscreen, both providers, failure recovery, minimized tab data, per-site time, deferred recap checks and history. Provider responses were fixtures.');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
