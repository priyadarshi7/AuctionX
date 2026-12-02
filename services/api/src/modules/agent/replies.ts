// What the host answers (ADR-0053). Pure functions: facts in, sentences out.
// Every amount and every claim about the sale comes from here, never from the
// language model.
import type { AuctionStatus } from '@prisma/client';
import type { AutoBidView } from '../autobids/service';
import { MIN_STEP_CENTS } from '../autobids/schema';
import type { AgentMessageInput, Interpretation, StatusTopic } from './schema';

const MAX_CENTS = 2_000_000_000;

export type Terms = { stepCents: number; maxCents: number };

export type SaleFacts = {
  status: AuctionStatus;
  startingPriceCents: number;
  // Null until the first bid.
  topBidCents: number | null;
  leading: boolean;
  hasBid: boolean;
  isSeller: boolean;
  endTime: Date | null;
  autoBid: AutoBidView | null;
};

export function money(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function timeLeft(ms: number): string {
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (ms < 60_000) return plural(Math.max(1, Math.round(ms / 1000)), 'second');
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `about ${plural(hours, 'hour')}`;
  return `about ${plural(Math.floor(hours / 24), 'day')}`;
}

function priceSentence(facts: SaleFacts): string {
  if (facts.topBidCents === null) return `There are no bids yet. The starting price is ${money(facts.startingPriceCents)}.`;
  return facts.status === 'ENDED'
    ? `The final bid was ${money(facts.topBidCents)}.`
    : `The current bid is ${money(facts.topBidCents)}.`;
}

function standingSentence(facts: SaleFacts): string {
  if (facts.isSeller) return 'This is your lot.';
  if (facts.leading) {
    return facts.status === 'ENDED'
      ? 'Yours was the highest bid. Check your orders for the outcome.'
      : 'You are the highest bidder.';
  }
  if (facts.hasBid) return facts.status === 'ENDED' ? 'You were outbid.' : 'You have been outbid.';
  return 'You have not bid on this lot.';
}

function timeSentence(facts: SaleFacts, now: Date): string {
  switch (facts.status) {
    case 'PAUSED':
      return 'Bidding is paused.';
    case 'ENDED':
      return 'Bidding has closed.';
    case 'CANCELLED':
      return 'This sale has been cancelled.';
    case 'ACTIVE':
      if (!facts.endTime) return 'Bidding is open.';
      return facts.endTime > now
        ? `It closes in ${timeLeft(facts.endTime.getTime() - now.getTime())}.`
        : 'Time is up. Waiting for the result.';
    default:
      return 'Bidding has not opened yet.';
  }
}

function autoBidSentence(autoBid: AutoBidView | null): string {
  if (!autoBid) return 'You don’t have auto-bidding on.';
  const terms = `${money(autoBid.stepCents)} over each outbid, up to ${money(autoBid.maxCents)}`;
  const tally =
    autoBid.bidsPlaced > 0 && autoBid.lastBidAmountCents !== null
      ? ` It has placed ${autoBid.bidsPlaced} ${autoBid.bidsPlaced === 1 ? 'bid' : 'bids'}, the last at ${money(autoBid.lastBidAmountCents)}.`
      : ' It has not placed a bid yet.';
  if (autoBid.status === 'ACTIVE') return `Auto-bidding is on: ${terms}.${tally}`;
  if (autoBid.status === 'LIMIT_REACHED') return `Auto-bidding stopped at your ${money(autoBid.maxCents)} limit.${tally}`;
  return 'Auto-bidding is off.';
}

export function statusReply(topic: StatusTopic, facts: SaleFacts, now: Date): string {
  switch (topic) {
    case 'price':
      return priceSentence(facts);
    case 'leading':
      return `${standingSentence(facts)} ${priceSentence(facts)}`;
    case 'time':
      return timeSentence(facts, now);
    case 'auto_bid':
      return autoBidSentence(facts.autoBid);
    default:
      return [
        priceSentence(facts),
        standingSentence(facts),
        timeSentence(facts, now),
        ...(facts.autoBid?.status === 'ACTIVE' ? [autoBidSentence(facts.autoBid)] : []),
      ].join(' ');
  }
}

export type AutoBidPlan =
  | { kind: 'propose'; reply: string; proposal: Terms }
  | { kind: 'ask'; reply: string; draft: Partial<Terms> }
  | { kind: 'refuse'; reply: string };

const dollarsToCents = (dollars: number | null) => (dollars === null ? undefined : Math.round(dollars * 100));

// Turns what was just said, plus what is already known, into either terms to
// confirm or the next question. It never starts anything.
export function planAutoBid(
  said: Pick<Interpretation, 'stepDollars' | 'maxDollars'>,
  draft: AgentMessageInput['draft'],
  facts: SaleFacts,
): AutoBidPlan {
  if (facts.isSeller) return { kind: 'refuse', reply: 'This is your lot, so you can’t bid on it.' };
  if (facts.status !== 'ACTIVE' && facts.status !== 'PAUSED') {
    return { kind: 'refuse', reply: 'Bidding isn’t open on this lot.' };
  }

  // What was just said wins, then what was said a moment ago, then the terms
  // already running ("raise my limit to 600" keeps the same step).
  const running = facts.autoBid?.status === 'ACTIVE' ? facts.autoBid : null;
  const stepCents = dollarsToCents(said.stepDollars) ?? draft?.stepCents ?? running?.stepCents;
  const maxCents = dollarsToCents(said.maxDollars) ?? draft?.maxCents ?? running?.maxCents;
  const keepMax = maxCents !== undefined && maxCents <= MAX_CENTS ? { maxCents } : {};

  if (stepCents !== undefined && (stepCents < MIN_STEP_CENTS || stepCents > MAX_CENTS)) {
    return {
      kind: 'ask',
      reply: `The smallest raise is ${money(MIN_STEP_CENTS)}. How much should I raise by?`,
      draft: keepMax,
    };
  }
  if (stepCents === undefined) {
    return { kind: 'ask', reply: 'How much should I raise by each time you’re outbid?', draft: keepMax };
  }
  if (maxCents === undefined) {
    return { kind: 'ask', reply: 'What’s the most you’re willing to pay?', draft: { stepCents } };
  }
  if (maxCents > MAX_CENTS) {
    return { kind: 'ask', reply: 'That limit is higher than I can handle. What’s your limit?', draft: { stepCents } };
  }
  const smallestMax = (facts.topBidCents ?? facts.startingPriceCents) + stepCents;
  if (maxCents < smallestMax) {
    return {
      kind: 'ask',
      reply: `Raising by ${money(stepCents)} from here needs a limit of at least ${money(smallestMax)}. What’s your limit?`,
      draft: { stepCents },
    };
  }
  return {
    kind: 'propose',
    reply: `I’ll bid ${money(stepCents)} over each outbid, up to ${money(maxCents)}. Bids are binding. Confirm to start.`,
    proposal: { stepCents, maxCents },
  };
}

export const FIXED_REPLIES = {
  singleBid: 'For a single bid, use the bid box. I can bid for you automatically if you give me a raise and a limit.',
  reserve: 'The reserve is private to the seller, so I don’t discuss it.',
  unknownItem: 'The listing doesn’t say.',
  help: 'I can bid for you, stop bidding, or answer questions about this lot. Try: “Raise by $7 whenever I’m outbid, up to $500.”',
  stopped: 'Auto-bidding is off. Bids it already placed still stand.',
  notRunning: 'Auto-bidding isn’t running.',
} as const;
