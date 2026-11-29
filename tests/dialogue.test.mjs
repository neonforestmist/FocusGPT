import test from 'node:test';
import assert from 'node:assert/strict';
import { buddyLine } from '../runtime/dialogue.js';

const skins = ['pip', 'miso', 'boba'];
const verdicts = ['focused', 'distracted'];

test('every buddy has twelve distinct short lines per verdict and a voice of its own', () => {
  const all = new Set();
  for (const skin of skins) {
    for (const event of verdicts) {
      const deck = Array.from({ length: 12 }, (_, n) => buddyLine(skin, event, n, 'trial'));
      assert.equal(new Set(deck).size, 12);
      for (const line of deck) {
        assert.ok(line.length >= 8 && line.length <= 42, line);
        assert.ok(!all.has(line), line);
        all.add(line);
      }
    }
  }
});

test('verdict lines refer to the focus task and offer a return action on a detour', () => {
  const taskCue = /\b(task|goal|work|track|plan|detour|side trip)\b/i;
  const returnAction = /\b(back|switch|save|reopen|park|find|revisit|change tabs|work tab)\b/i;
  for (const skin of skins) {
    for (let index = 0; index < 12; index++) {
      assert.match(buddyLine(skin, 'focused', index), taskCue);
      const detour = buddyLine(skin, 'distracted', index);
      assert.match(detour, taskCue);
      assert.match(detour, returnAction);
    }
    const unclear = new Set(Array.from({ length: 4 }, (_, index) => buddyLine(skin, 'uncertain', index)));
    assert.equal(unclear.size, 4);
    for (const question of unclear) {
      assert.match(question, /\b(page|tab)\b/i);
      assert.ok(question.endsWith('?') && question.length <= 42, question);
    }
  }
});

test('shuffled dialogue survives reconnects and avoids repeats across deck boundaries', () => {
  for (const skin of skins) {
    for (const event of [...verdicts, 'uncertain', 'idle', 'starting', 'paused', 'pet', 'tuck']) {
      let previous;
      for (let index = 0; index < 70; index++) {
        const line = buddyLine(skin, event, index, 'first session');
        assert.notEqual(line, previous);
        assert.equal(line, buddyLine(skin, event, index, 'first session'));
        previous = line;
      }
    }
    const picks = seed => Array.from({ length: 12 }, (_, n) => buddyLine(skin, 'focused', n, seed));
    assert.notDeepEqual(picks('first session'), picks('next session'));
  }
});

test('older or missing reaction values still give a readable line', () => {
  assert.equal(typeof buddyLine('legacy', 'unknown', Infinity), 'string');
  assert.ok(buddyLine('pip', '__proto__').length);
});
