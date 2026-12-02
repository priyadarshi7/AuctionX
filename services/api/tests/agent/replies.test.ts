import type { AutoBidView } from '../../src/modules/autobids/service';
import { money, planAutoBid, statusReply, type SaleFacts } from '../../src/modules/agent/replies';
import { interpretationSchema, itemAnswerSchema } from '../../src/modules/agent/schema';

const NOW = new Date('2026-01-01T12:00:00Z');

const facts = (change: Partial<SaleFacts> = {}): SaleFacts => ({
  status: 'ACTIVE',
  startingPriceCents: 4000,
  topBidCents: 5000,
  leading: false,
  hasBid: false,
  isSeller: false,
  endTime: new Date(NOW.getTime() + 5 * 60_000),
  autoBid: null,
  ...change,
});

const running = (change: Partial<AutoBidView> = {}): AutoBidView => ({
  auctionId: 'a',
  stepCents: 700,
  maxCents: 50_000,
  status: 'ACTIVE',
  bidsPlaced: 0,
  lastBidAmountCents: null,
  updatedAt: NOW,
  ...change,
});

const said = (stepDollars: number | null, maxDollars: number | null) => ({ stepDollars, maxDollars });

describe('planning an auto-bid from what was said', () => {
  it('proposes when both amounts are known', () => {
    const plan = planAutoBid(said(7, 500), undefined, facts());
    expect(plan).toMatchObject({ kind: 'propose', proposal: { stepCents: 700, maxCents: 50_000 } });
    expect(plan.reply).toContain('$7 over each outbid, up to $500');
  });

  it('asks for whichever amount is missing and keeps the other', () => {
    expect(planAutoBid(said(7, null), undefined, facts())).toMatchObject({ kind: 'ask', draft: { stepCents: 700 } });
    expect(planAutoBid(said(null, 500), undefined, facts())).toMatchObject({ kind: 'ask', draft: { maxCents: 50_000 } });
    expect(planAutoBid(said(null, 500), { stepCents: 700 }, facts())).toMatchObject({ kind: 'propose' });
  });

  it('keeps the running step when only the limit changes', () => {
    const plan = planAutoBid(said(null, 600), undefined, facts({ autoBid: running() }));
    expect(plan).toMatchObject({ kind: 'propose', proposal: { stepCents: 700, maxCents: 60_000 } });
  });

  it('does not reuse the terms of a stopped instruction', () => {
    const plan = planAutoBid(said(null, 600), undefined, facts({ autoBid: running({ status: 'STOPPED' }) }));
    expect(plan.kind).toBe('ask');
  });

  it('prefers what was just said over the draft and the running terms', () => {
    const plan = planAutoBid(said(10, null), { stepCents: 300 }, facts({ autoBid: running() }));
    expect(plan).toMatchObject({ proposal: { stepCents: 1000, maxCents: 50_000 } });
  });

  it('refuses a step under $1 and a limit with no room for a bid', () => {
    expect(planAutoBid(said(0.5, 500), undefined, facts())).toMatchObject({ kind: 'ask', draft: { maxCents: 50_000 } });
    const tooLow = planAutoBid(said(7, 56), undefined, facts());
    expect(tooLow).toMatchObject({ kind: 'ask', draft: { stepCents: 700 } });
    expect(tooLow.reply).toContain('at least $57');
    expect(planAutoBid(said(7, 57), undefined, facts()).kind).toBe('propose');
  });

  it('refuses absurd amounts', () => {
    expect(planAutoBid(said(7, 1e12), undefined, facts()).kind).toBe('ask');
    expect(planAutoBid(said(1e12, 500), undefined, facts()).kind).toBe('ask');
  });

  it('refuses the seller and a lot that is not open', () => {
    expect(planAutoBid(said(7, 500), undefined, facts({ isSeller: true })).kind).toBe('refuse');
    expect(planAutoBid(said(7, 500), undefined, facts({ status: 'ENDED' })).kind).toBe('refuse');
    expect(planAutoBid(said(7, 500), undefined, facts({ status: 'PAUSED' })).kind).toBe('propose');
  });
});

describe('answering about the sale', () => {
  it('says who is winning from the facts', () => {
    expect(statusReply('leading', facts({ leading: true }), NOW)).toBe(
      'You are the highest bidder. The current bid is $50.',
    );
    expect(statusReply('leading', facts({ hasBid: true }), NOW)).toContain('You have been outbid.');
  });

  it('does not claim a win after the close', () => {
    const reply = statusReply('leading', facts({ status: 'ENDED', leading: true }), NOW);
    expect(reply).toContain('Check your orders');
    expect(reply).not.toMatch(/won/i);
  });

  it('describes the time and the auto-bid', () => {
    expect(statusReply('time', facts(), NOW)).toBe('It closes in 5 minutes.');
    expect(statusReply('time', facts({ endTime: new Date(NOW.getTime() - 1) }), NOW)).toContain('Time is up');
    expect(statusReply('auto_bid', facts(), NOW)).toBe('You don’t have auto-bidding on.');
    expect(statusReply('auto_bid', facts({ autoBid: running({ bidsPlaced: 2, lastBidAmountCents: 5900 }) }), NOW)).toBe(
      'Auto-bidding is on: $7 over each outbid, up to $500. It has placed 2 bids, the last at $59.',
    );
  });

  it('formats money with cents only when there are any', () => {
    expect(money(700)).toBe('$7');
    expect(money(123_450)).toBe('$1,234.50');
  });
});

describe('reading the model output', () => {
  it('does not name the listing twice', () => {
    expect(itemAnswerSchema.parse({ found: true, answer: 'The listing states that the condition is good.' }).answer).toBe(
      'The condition is good.',
    );
    expect(itemAnswerSchema.parse({ found: true, answer: 'Yes, it includes a key.' }).answer).toBe(
      'Yes, it includes a key.',
    );
  });

  it('rejects an unknown intent and drops unusable amounts', () => {
    expect(interpretationSchema.safeParse({ intent: 'transfer_money' }).success).toBe(false);
    expect(interpretationSchema.parse({ intent: 'auto_bid', stepDollars: '7', maxDollars: -5, topic: 'x' })).toEqual({
      intent: 'auto_bid',
      stepDollars: null,
      maxDollars: null,
      topic: 'summary',
    });
  });
});
