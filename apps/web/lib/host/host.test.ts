// Run with `npm test` in apps/web (Node's own test runner, no dependency).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createLineQueue } from './lineQueue.ts';
import { announceTime, introduce, narrate, spokenDuration, type HostLine, type HostSnapshot } from './narrator.ts';

const NOW = 1_000_000;
const money = (cents: number) => `$${cents / 100}`;
const bid = (id: string, bidderId: string, amountCents: number, unconfirmed = false) => ({
  id,
  bidderId,
  amountCents,
  unconfirmed,
});

function snapshot(change: Partial<HostSnapshot> = {}): HostSnapshot {
  const bids = change.bids ?? [];
  return {
    status: 'ACTIVE',
    title: 'Brass clock',
    startingPriceCents: 10_000,
    currentPriceCents: Math.max(10_000, ...bids.map((b) => b.amountCents)),
    endsAt: NOW + 600_000,
    bidPageSize: 20,
    viewerId: 'me',
    isSeller: false,
    result: 'unknown',
    ...change,
    bids,
  };
}

// Runs a series of snapshots through the narrator and returns the last lines.
function say(...snapshots: HostSnapshot[]): HostLine[] {
  let memory = null;
  let lines: HostLine[] = [];
  for (const next of snapshots) ({ memory, lines } = narrate(memory, next, NOW, money));
  return lines;
}

describe('narrator', () => {
  test('greets a viewer with the price, their standing and the time', () => {
    const [line] = say(snapshot({ bids: [bid('1', 'me', 12_000)] }));
    assert.match(line.text, /Brass clock\. The current bid is \$120\. You are the highest bidder\./);
    assert.match(line.text, /closes in 10 minutes/);
  });

  test('says nothing new when the data has not changed', () => {
    const same = snapshot({ bids: [bid('1', 'a', 12_000)] });
    assert.deepEqual(say(same, same), []);
  });

  test('waits while the price and the bid list disagree', () => {
    const before = snapshot();
    const torn = snapshot({ bids: [], currentPriceCents: 12_000 });
    assert.deepEqual(say(before, torn), []);
    const [line] = say(before, torn, snapshot({ bids: [bid('1', 'a', 12_000)] }));
    assert.equal(line.text, 'A new bid: $120.');
  });

  test('never announces a bid the server has not accepted', () => {
    const guess = snapshot({ bids: [bid('optimistic-1', 'me', 12_000, true)] });
    assert.deepEqual(say(snapshot(), guess), []);
    assert.equal(introduce(guess, NOW, money), null);
  });

  test('confirms the viewer’s bid, then warns when they are outbid', () => {
    const mine = snapshot({ bids: [bid('1', 'me', 12_000)] });
    const [accepted] = say(snapshot(), mine);
    assert.equal(accepted.mood, 'accepted');
    const [outbid] = say(snapshot(), mine, snapshot({ bids: [bid('2', 'a', 13_000), bid('1', 'me', 12_000)] }));
    assert.equal(outbid.mood, 'outbid');
    assert.match(outbid.text, /outbid\. The bid is now \$130\./);
  });

  test('warns when the viewer’s bid is already beaten on arrival of the news', () => {
    const [line] = say(snapshot(), snapshot({ bids: [bid('2', 'a', 13_000), bid('1', 'me', 12_000)] }));
    assert.equal(line.mood, 'outbid');
  });

  test('counts several bids once, and does not repeat "outbid"', () => {
    const outbid = snapshot({ bids: [bid('2', 'a', 13_000), bid('1', 'me', 12_000)] });
    const more = snapshot({ bids: [bid('4', 'b', 15_000), bid('3', 'a', 14_000), ...outbid.bids] });
    const [line] = say(outbid, more);
    assert.equal(line.text, '2 new bids. We are now at $150.');
  });

  test('announces an extension together with the bid that caused it', () => {
    const before = snapshot({ endsAt: NOW + 5_000 });
    const after = snapshot({ endsAt: NOW + 30_000, bids: [bid('1', 'a', 12_000)] });
    const [line] = say(before, after);
    assert.equal(line.text, 'A new bid: $120. The clock is extended: 30 seconds left.');
  });

  test('announces pause and resume', () => {
    assert.equal(say(snapshot(), snapshot({ status: 'PAUSED' }))[0].text, 'Bidding is paused.');
    assert.equal(
      say(snapshot({ status: 'PAUSED' }), snapshot())[0].text,
      'Bidding has resumed at $100.',
    );
  });

  test('holds the ending until the outcome is known', () => {
    const live = snapshot({ bids: [bid('1', 'me', 12_000)] });
    const pending = snapshot({ status: 'ENDED', result: 'pending', bids: live.bids });
    assert.deepEqual(say(live, pending), []);
    const lines = say(live, pending, { ...pending, result: 'won' });
    assert.equal(lines.length, 1);
    assert.equal(lines[0].mood, 'won');
  });

  test('says "sold" only with proof', () => {
    const live = snapshot({ viewerId: null, bids: [bid('1', 'a', 12_000)] });
    const ended = (result: HostSnapshot['result']) => say(live, { ...live, status: 'ENDED', result })[0].text;
    assert.equal(ended('unknown'), 'Bidding has closed. The final bid was $120.');
    assert.equal(ended('sold'), 'Sold, for $120.');
    assert.match(ended('unsold'), /reserve was not met/);
  });

  test('tells an outbid bidder the lot is not theirs, without claiming it sold', () => {
    const live = snapshot({ bids: [bid('2', 'a', 13_000), bid('1', 'me', 12_000)] });
    const [line] = say(live, { ...live, status: 'ENDED' });
    assert.equal(line.mood, 'lost');
    assert.doesNotMatch(line.text, /sold/i);
  });

  test('reports an auction that ended with no bids', () => {
    const [line] = say(snapshot(), snapshot({ status: 'ENDED' }));
    assert.equal(line.text, 'Bidding has closed. There were no bids.');
  });

  test('calls the countdown once per mark, and only the latest after a gap', () => {
    assert.equal(announceTime(60_400, 59_900)?.text, 'One minute remaining.');
    assert.equal(announceTime(59_900, 59_400), null);
    assert.equal(announceTime(400_000, 8_000)?.text, 'Ten seconds.');
    assert.equal(announceTime(200, 0)?.text, 'Time. Waiting for the result.');
    assert.equal(announceTime(5_000, 30_000), null);
  });

  test('speaks durations naturally', () => {
    assert.equal(spokenDuration(1_000), '1 second');
    assert.equal(spokenDuration(3_900_000), '1 hour and 5 minutes');
    assert.equal(spokenDuration(172_800_000), '2 days');
  });
});

describe('line queue', () => {
  const line = (text: string, priority: number, kind: HostLine['kind'], ttlMs = 1_000): HostLine => ({
    text,
    mood: 'idle',
    priority,
    kind,
    ttlMs,
  });

  // A speaker whose lines end only when the test says so.
  function harness() {
    const spoken: string[] = [];
    let finish: () => void = () => {};
    let interrupted = 0;
    let time = 0;
    const queue = createLineQueue({
      play: (next) => {
        spoken.push(next.text);
        return new Promise<void>((resolve) => (finish = resolve));
      },
      interrupt: () => {
        interrupted += 1;
        finish();
      },
      now: () => time,
    });
    return {
      queue,
      spoken,
      end: async () => {
        finish();
        await new Promise((resolve) => setImmediate(resolve));
      },
      pass: (ms: number) => (time += ms),
      interrupted: () => interrupted,
    };
  }

  test('an urgent line interrupts a routine one', () => {
    const h = harness();
    h.queue.push(line('welcome', 1, 'intro'));
    h.queue.push(line('outbid', 3, 'standing'));
    assert.deepEqual(h.spoken, ['welcome', 'outbid']);
    assert.equal(h.interrupted(), 1);
  });

  test('any live news cuts off the introduction', () => {
    const { lines: greeting, memory } = narrate(null, snapshot(), NOW, money);
    const { lines: news } = narrate(memory, snapshot({ bids: [bid('1', 'a', 12_000)] }), NOW, money);
    const h = harness();
    h.queue.push(greeting[0]);
    h.queue.push(news[0]);
    assert.equal(h.spoken.at(-1), 'A new bid: $120.');
    assert.equal(h.interrupted(), 1);
  });

  test('only the newest waiting line of a kind is spoken', async () => {
    const h = harness();
    h.queue.push(line('welcome', 1, 'intro'));
    h.queue.push(line('$110', 1, 'bid'));
    h.queue.push(line('$120', 1, 'bid'));
    await h.end();
    await h.end();
    assert.deepEqual(h.spoken, ['welcome', '$120']);
  });

  test('drops a line that waited too long', async () => {
    const h = harness();
    h.queue.push(line('result', 4, 'result'));
    h.queue.push(line('ten seconds', 2, 'clock', 4_000));
    h.pass(5_000);
    await h.end();
    assert.deepEqual(h.spoken, ['result']);
  });

  test('an interrupted line finishing late does not cut the queue', async () => {
    const h = harness();
    h.queue.push(line('welcome', 1, 'intro'));
    h.queue.push(line('outbid', 3, 'standing'));
    h.queue.push(line('$120', 1, 'bid'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(h.spoken, ['welcome', 'outbid']);
    await h.end();
    assert.deepEqual(h.spoken, ['welcome', 'outbid', '$120']);
  });
});
