import { decide, type AutoBidSituation } from '../../src/modules/autobids/decide';

const now = new Date('2026-01-01T12:00:00Z');
const base: AutoBidSituation = {
  auctionStatus: 'ACTIVE',
  endTime: new Date('2026-01-01T13:00:00Z'),
  currentPriceCents: 4000,
  leaderId: 'rival',
  bidderId: 'me',
  stepCents: 700,
  maxCents: 50000,
};

describe('the auto-bid rule', () => {
  it('bids the current price plus the step when somebody else leads', () => {
    expect(decide(base, now)).toEqual({ action: 'bid', amountCents: 4700 });
  });

  it('bids the same way when nobody has bid yet', () => {
    expect(decide({ ...base, leaderId: null }, now)).toEqual({ action: 'bid', amountCents: 4700 });
  });

  it('never outbids itself', () => {
    expect(decide({ ...base, leaderId: 'me' }, now)).toEqual({ action: 'wait' });
  });

  it('may bid exactly the limit, but never a cent over it', () => {
    expect(decide({ ...base, maxCents: 4700 }, now)).toEqual({ action: 'bid', amountCents: 4700 });
    expect(decide({ ...base, maxCents: 4699 }, now)).toEqual({ action: 'finish', status: 'LIMIT_REACHED' });
  });

  it('keeps going while it leads, even with no room for another step', () => {
    expect(decide({ ...base, leaderId: 'me', maxCents: 4000 }, now)).toEqual({ action: 'wait' });
  });

  it('waits while the auction is paused or already past its end', () => {
    expect(decide({ ...base, auctionStatus: 'PAUSED' }, now)).toEqual({ action: 'wait' });
    expect(decide({ ...base, endTime: now }, now)).toEqual({ action: 'wait' });
  });

  it.each(['ENDED', 'CANCELLED'] as const)('finishes when the auction is %s', (auctionStatus) => {
    expect(decide({ ...base, auctionStatus }, now)).toEqual({ action: 'finish', status: 'ENDED' });
  });
});
