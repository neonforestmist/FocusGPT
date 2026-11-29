import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAction, endTime, initialState, publicState } from '../runtime/session.js';

const midnight = new Date(2026, 10, 3, 0).getTime();
const min = 60_000;

function start(state, id, offset) {
  applyAction(state, { type: 'START', task: id }, midnight + offset * min, () => id);
}

function action(state, type, offset, fields = {}) {
  applyAction(state, { type, ...fields }, midnight + offset * min);
}

function session(state, id, begin, end) {
  start(state, id, begin);
  action(state, 'END', end);
}

test('new sessions count up until stopped, while explicit legacy deadlines still expire', () => {
  const state = initialState();
  start(state, 'open', 0);
  assert.equal(endTime(state.session), null);
  action(state, 'END', 90);
  assert.equal(state.history[0].elapsedMs, 90 * min);
  applyAction(state, { type: 'START', task: 'legacy', durationMinutes: 25 }, midnight);
  assert.equal(endTime(state.session), midnight + 25 * min);
});

for (const legacy of [false, true]) {
  test('deleting a paused-across-midnight session preserves neighboring and active credit' + (legacy ? ' from legacy history' : ''), () => {
    const state = initialState();
    session(state, 'before', -100, -90);
    start(state, 'target', -40);
    action(state, 'PAUSE', -30);
    action(state, 'RESUME', 5);
    action(state, 'END', 25);
    session(state, 'after', 30, 39);
    start(state, 'active', 40);
    action(state, 'PAUSE', 45);
    action(state, 'RESUME', 49);
    if (legacy) {
      for (const record of state.history) delete record.creditedDays;
      delete state.session.creditedDays;
    }
    action(state, 'DELETE_SESSION', 50, { id: 'target' });
    assert.deepEqual(state.days, {
      '2026-11-02': { ms: 10 * min, sessions: 1 },
      '2026-11-03': { ms: 14 * min, sessions: 1 },
    });
    assert.deepEqual(publicState(state, false, midnight + 50 * min).stats, {
      todayMs: 15 * min, sessionsToday: 1,
    });
    assert.deepEqual(state.history.map(item => item.id), ['after', 'before']);
    action(state, 'DELETE_SESSION', 52, { id: 'target' });
    assert.equal(state.history.length, 2);
  });

  test('clear history removes old aggregate totals while preserving a running session' + (legacy ? ' from legacy storage' : ''), () => {
    const state = initialState();
    for (let i = 0; i < 61; i++) session(state, 'earlier-' + i, -300 + i * 3, -299 + i * 3);
    assert.equal(state.history.length, 60);
    state.settings.skin = 'miso';
    start(state, 'active', -5);
    action(state, 'PAUSE', 4);
    action(state, 'RESUME', 6);
    if (legacy) delete state.session.creditedDays;
    action(state, 'CLEAR_HISTORY', 8);
    assert.deepEqual(state.history, []);
    assert.deepEqual(state.days, {
      '2026-11-02': { ms: 5 * min, sessions: 0 },
      '2026-11-03': { ms: 4 * min, sessions: 0 },
    });
    assert.equal(state.settings.skin, 'miso');
    assert.equal(state.session.id, 'active');
    action(state, 'END', 10);
    assert.equal(state.history[0].id, 'active');
    assert.equal(state.days['2026-11-03'].ms, 8 * min);
    assert.equal(state.days['2026-11-03'].sessions, 1);
    action(state, 'CLEAR_HISTORY', 10);
    assert.deepEqual(state.days, {});
  });
}

test('an instant session increments and deletes the correct day counter', () => {
  const state = initialState();
  session(state, 'instant', 0, 0);
  assert.deepEqual(state.days, { '2026-11-03': { ms: 0, sessions: 1 } });
  action(state, 'DELETE_SESSION', 1, { id: 'instant' });
  assert.deepEqual(state.days, {});
});

test('older aggregate history remains clearable after deleting all sixty visible recaps', () => {
  const state = initialState();
  for (let i = 0; i < 61; i++) session(state, 'old-' + i, -8000 + i * 3, -7999 + i * 3);
  for (const { id } of [...state.history]) action(state, 'DELETE_SESSION', 0, { id });
  const saved = publicState(state, false, midnight);
  assert.equal(saved.history.length, 0);
  assert.deepEqual(saved.stats, { todayMs: 0, sessionsToday: 0 });
  assert.equal(saved.hasHistory, true);
  start(state, 'in progress', 0);
  action(state, 'PAUSE', 2);
  action(state, 'CLEAR_HISTORY', 3);
  const cleared = publicState(state, false, midnight + 3 * min);
  assert.equal(cleared.stats.todayMs, 2 * min);
  assert.equal(cleared.hasHistory, false);
});
