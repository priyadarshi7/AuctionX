// Run with `npm test` in apps/web (Node's own test runner, no dependency).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isConfirmCommand, isStopCommand } from './agentCommands.ts';

describe('commands the page handles without the model', () => {
  test('recognises a plain stop', () => {
    for (const message of [
      'stop',
      'Stop.',
      'stop bidding',
      'Please stop the auto bidding',
      'okay, stop it now',
      'cancel my auto-bid',
      'stop stop',
      'halt bidding for me please',
    ]) {
      assert.equal(isStopCommand(message), true, message);
    }
  });

  test('leaves anything with more to it to the model', () => {
    for (const message of [
      'stop at 300',
      "don't stop",
      'do not stop bidding',
      'when will bidding stop',
      'stop at my limit of 500',
      'cancel that and raise by 10',
      'am I winning?',
    ]) {
      assert.equal(isStopCommand(message), false, message);
    }
  });

  test('needs the word confirm to start anything', () => {
    for (const message of ['confirm', 'Confirm.', 'yes, confirm', 'confirm it']) {
      assert.equal(isConfirmCommand(message), true, message);
    }
    for (const message of ['yes', 'ok', 'sure', "don't confirm", 'confirm 900', 'can you confirm the price?']) {
      assert.equal(isConfirmCommand(message), false, message);
    }
  });
});
