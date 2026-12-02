import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MIN_RENEW_DELAY_MS, renewalDelayMs } from './sessionTiming.ts';

const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;

describe('token renewal timing', () => {
  test('renews a minute before a 15 minute token expires', () => {
    assert.equal(renewalDelayMs(token({ iat: 1000, exp: 1900 })), 840_000);
  });

  test('depends on the lifetime, not on the local clock', () => {
    assert.equal(renewalDelayMs(token({ iat: 9_000_000_000, exp: 9_000_000_900 })), 840_000);
  });

  test('never renews in a tight loop', () => {
    assert.equal(renewalDelayMs(token({ iat: 1000, exp: 1005 })), MIN_RENEW_DELAY_MS);
  });

  test('gives up on a token it cannot read', () => {
    assert.equal(renewalDelayMs('nonsense'), null);
    assert.equal(renewalDelayMs(token({ sub: 'no times' })), null);
  });
});
