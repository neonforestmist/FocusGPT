import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../runtime/providers.js';
import { captureForDecision, maxImageChars } from '../runtime/visual.js';

// A generated, solid-grey 2 × 2 JPEG. No browser or real page supplies these pixels.
const jpegBase64 = '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABKAAEAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAAgACAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AAA//2Q==';
const jpeg = 'data:image/jpeg;base64,' + jpegBase64;
const tab = { id: 9, windowId: 3, splitViewId: -1 };
const evidence = { task: 'Review fractions', hostname: 'school.example', title: 'Fractions worksheet' };

function fakeChrome(t, allowed = true) {
  return {
    permissions: { contains: t.mock.fn(async () => allowed) },
    tabs: { captureVisibleTab: t.mock.fn(async () => 'raw screenshot fixture') }
  };
}

test('permitted capture returns only the reduced image of the checked window', async t => {
  const api = fakeChrome(t);
  const reduce = t.mock.fn(async () => jpeg);
  const result = await captureForDecision(tab, () => true, new AbortController().signal, api, reduce);
  assert.equal(result, jpeg);
  assert.deepEqual(api.permissions.contains.mock.calls[0].arguments, [{ origins: ['<all_urls>'] }]);
  const [windowId, options] = api.tabs.captureVisibleTab.mock.calls[0].arguments;
  assert.equal(windowId, tab.windowId);
  assert.equal(options.format, 'jpeg');
  assert.deepEqual(reduce.mock.calls[0].arguments, ['raw screenshot fixture']);
});

for (const [name, allowed, checkedTab, aborted] of [
  ['missing capture permission', false, tab, false],
  ['split view', true, { ...tab, splitViewId: 0 }, false],
  ['missing window id', true, { id: 9 }, false],
  ['cancelled session', true, tab, true]
]) {
  test(name + ' skips screen capture entirely', async t => {
    const api = fakeChrome(t, allowed);
    const controller = new AbortController();
    if (aborted) controller.abort();
    assert.equal(await captureForDecision(checkedTab, () => true, controller.signal, api, () => jpeg), null);
    assert.equal(api.tabs.captureVisibleTab.mock.callCount(), 0);
  });
}

for (const [change, beforeCapture] of [['before capture', true], ['during capture', false], ['during resize', false]]) {
  test('a tab switch ' + change + ' discards the image', async t => {
    const api = fakeChrome(t);
    let current = !beforeCapture;
    api.tabs.captureVisibleTab.mock.mockImplementation(async () => {
      if (change === 'during capture') current = false;
      return 'raw screenshot fixture';
    });
    const reduce = t.mock.fn(async () => {
      if (change === 'during resize') current = false;
      return jpeg;
    });
    assert.equal(await captureForDecision(tab, () => current, new AbortController().signal, api, reduce), null);
    assert.equal(api.tabs.captureVisibleTab.mock.callCount(), beforeCapture ? 0 : 1);
    assert.equal(reduce.mock.callCount(), change === 'during resize' ? 1 : 0);
  });
}

test('stopping during capture skips resize and discards captured pixels', async t => {
  const api = fakeChrome(t);
  const controller = new AbortController();
  api.tabs.captureVisibleTab.mock.mockImplementation(async () => { controller.abort(); return jpeg; });
  const reduce = t.mock.fn(async () => jpeg);
  assert.equal(await captureForDecision(tab, () => true, controller.signal, api, reduce), null);
  assert.equal(reduce.mock.callCount(), 0);
});

test('permission errors and unusable reduced images fall back to text', async t => {
  const api = fakeChrome(t);
  const signal = new AbortController().signal;
  for (const image of [null, 'data:image/png;base64,AA==', jpeg + 'A'.repeat(maxImageChars)]) {
    assert.equal(await captureForDecision(tab, () => true, signal, api, () => image), null);
  }
  api.tabs.captureVisibleTab.mock.mockImplementation(async () => { throw new Error('Permission revoked'); });
  assert.equal(await captureForDecision(tab, () => true, signal, api, () => jpeg), null);
});

test('OpenAI Decisions receives the visual evidence as an image data URL alongside tab metadata', async () => {
  const send = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/decisions');
    const { input, model } = JSON.parse(options.body);
    assert.equal(model, 'gpt-6-luna');
    assert.deepEqual(input, [{ role: 'user', content: [
      { type: 'input_json', data: evidence }, { type: 'input_image', image_url: jpeg }
    ] }]);
    return Response.json({ answers: [{ name: 'focus', type: 'choice', choice: 'focused' }] });
  };
  assert.equal(await classify('openai', '', evidence, new AbortController().signal, send, jpeg), 'focused');
});

test('Google Decisions receives an inline JPEG with its separate MIME type', async () => {
  const send = async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/decisions');
    const { input, model } = JSON.parse(options.body);
    assert.equal(model, 'gemini-decision-1');
    assert.deepEqual(input, [
      { type: 'text', text: JSON.stringify(evidence) },
      { type: 'image', data: jpegBase64, mime_type: 'image/jpeg', resolution: 'low' }
    ]);
    return Response.json({ answers: { focus: { type: 'choice', choice: 'distracted' } } });
  };
  assert.equal(await classify('google', '', evidence, new AbortController().signal, send, jpeg), 'distracted');
});
