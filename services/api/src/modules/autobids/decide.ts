import type { AuctionStatus } from '@prisma/client';

export type AutoBidSituation = {
  auctionStatus: AuctionStatus;
  endTime: Date | null;
  currentPriceCents: number;
  leaderId: string | null;
  bidderId: string;
  stepCents: number;
  maxCents: number;
};

export type AutoBidDecision =
  | { action: 'bid'; amountCents: number }
  | { action: 'wait' }
  | { action: 'finish'; status: 'ENDED' | 'LIMIT_REACHED' };

// The whole bidding rule, as a pure function (ADR-0052). No model, no clock of
// its own, no database: given what is true now, what should happen?
export function decide(situation: AutoBidSituation, now: Date): AutoBidDecision {
  const { auctionStatus, endTime, currentPriceCents, leaderId, bidderId, stepCents, maxCents } = situation;

  if (auctionStatus === 'ENDED' || auctionStatus === 'CANCELLED') return { action: 'finish', status: 'ENDED' };
  // Paused, or any other state that may become ACTIVE again.
  if (auctionStatus !== 'ACTIVE') return { action: 'wait' };
  // Past its end but not yet closed by the closing worker: nothing to bid on.
  if (endTime && endTime <= now) return { action: 'wait' };
  // Never outbid yourself.
  if (leaderId === bidderId) return { action: 'wait' };

  // The step is fixed and the limit is absolute: no smaller "last bid" is
  // squeezed in underneath it.
  const amountCents = currentPriceCents + stepCents;
  if (amountCents > maxCents) return { action: 'finish', status: 'LIMIT_REACHED' };

  return { action: 'bid', amountCents };
}
