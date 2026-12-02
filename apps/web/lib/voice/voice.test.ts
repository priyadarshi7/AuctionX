// Run with `npm test` in apps/web (Node's own test runner, no dependency).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ECHO_TAIL_MS, judge, linesAudibleDuring, soundsLikeEcho } from './heardRules.ts';
import { encodeWav, WAV_HEADER_BYTES } from './wav.ts';

describe('writing WAV', () => {
  const read = (samples: number[], rate?: number) => new DataView(encodeWav(Float32Array.from(samples), rate));
  const text = (view: DataView, offset: number) =>
    String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));

  test('describes 16-bit mono audio and its length', () => {
    const view = read([0, 0, 0]);
    assert.equal(view.byteLength, WAV_HEADER_BYTES + 6);
    assert.deepEqual([text(view, 0), text(view, 8), text(view, 12), text(view, 36)], ['RIFF', 'WAVE', 'fmt ', 'data']);
    assert.equal(view.getUint32(4, true), view.byteLength - 8);
    assert.equal(view.getUint16(20, true), 1); // PCM
    assert.equal(view.getUint16(22, true), 1); // mono
    assert.equal(view.getUint32(24, true), 16_000);
    assert.equal(view.getUint32(28, true), 32_000);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(view.getUint32(40, true), 6);
  });

  test('scales samples and clamps the ones out of range', () => {
    const view = read([0, 1, -1, 2, -2, 0.5]);
    const sample = (i: number) => view.getInt16(WAV_HEADER_BYTES + i * 2, true);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(sample), [0, 32767, -32768, 32767, -32768, 16383]);
  });
});

describe('knowing when the host was audible', () => {
  const spoken = [{ text: 'a', startedAt: 1000, endedAt: 2000 }];

  test('counts a line that overlaps the sentence or has only just ended', () => {
    assert.deepEqual(linesAudibleDuring(spoken, 1500, 2500), ['a']);
    assert.deepEqual(linesAudibleDuring(spoken, 2000 + ECHO_TAIL_MS, 5000), ['a']);
    assert.deepEqual(linesAudibleDuring(spoken, 2001 + ECHO_TAIL_MS, 5000), []);
  });

  test('ignores a line that began afterwards and counts one still playing', () => {
    assert.deepEqual(linesAudibleDuring(spoken, 0, 999), []);
    assert.deepEqual(linesAudibleDuring([{ text: 'b', startedAt: 0, endedAt: null }], 9000, 9500), ['b']);
  });
});

describe('judging what was heard', () => {
  const proposal = 'I’ll bid $7 over each outbid, up to $500. Bids are binding. Confirm to start.';
  const started = 'It’s on. I’ll raise by $7 whenever you’re outbid, up to $500. Say stop at any time.';

  test('acts on speech while the host is silent', () => {
    for (const heard of ['Confirm.', 'Raise by $7 up to $500.', 'Am I winning?', 'Stop.']) {
      assert.equal(judge(heard, []), 'act', heard);
    }
  });

  test('never lets a confirm start bidding while the host is audible', () => {
    assert.equal(judge('Confirm.', [proposal]), 'confirm_over_host');
    assert.equal(judge('Yes, confirm.', ['The price is now $60.']), 'confirm_over_host');
  });

  test('drops the host’s own words', () => {
    assert.equal(judge('Bids are binding. Confirm to start.', [proposal]), 'echo');
    assert.equal(judge('up to $500, say stop at any time', [started]), 'echo');
    assert.equal(judge('Say stop at any time.', [started]), 'echo');
  });

  test('still obeys a plain stop said over the host', () => {
    assert.equal(judge('Stop.', [started]), 'act');
    assert.equal(judge('Okay, stop bidding.', [proposal]), 'act');
  });

  test('hears a different sentence said over the host', () => {
    assert.equal(judge('How long is left?', ['Ten seconds left.']), 'act');
    assert.equal(judge('Make it six hundred instead', [proposal]), 'act');
  });

  test('ignores silence', () => {
    assert.equal(judge('  … ', []), 'nothing');
    assert.equal(soundsLikeEcho('hello', []), false);
  });
});
