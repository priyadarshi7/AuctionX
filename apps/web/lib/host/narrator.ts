// What the auction host says (ADR-0049). Pure functions: server data in,
// lines out. Every sentence is a template filled from what the API returned,
// so the host cannot announce something that did not happen. No runtime
// imports, so it can be tested without a browser or a build.
import type { AuctionStatus } from '../types/auction';

export type LineMood = 'idle' | 'accepted' | 'outbid' | 'closed' | 'sold' | 'won' | 'lost';

export type HostLine = {
  text: string;
  mood: LineMood;
  // A line interrupts one with a lower priority.
  priority: number;
  // A waiting line is replaced by a newer one of the same kind.
  // 'reply' answers something the viewer asked.
  kind: 'intro' | 'bid' | 'standing' | 'clock' | 'status' | 'result' | 'reply';
  // How long it may wait for its turn before it is no longer worth saying.
  ttlMs: number;
  // Called when the line begins to be heard, or is shown if the voice is off.
  onStart?: () => void;
};

// How an ended auction turned out, as far as this viewer can prove it:
// 'won' and 'sold' mean an order exists; 'unsold' means this viewer should
// have an order if it had sold and does not; 'unknown' means no way to tell.
export type AuctionResult = 'pending' | 'won' | 'sold' | 'unsold' | 'unknown';

export type HostSnapshot = {
  status: AuctionStatus;
  title: string;
  startingPriceCents: number;
  currentPriceCents: number;
  endsAt: number | null;
  bids: { id: string; bidderId: string; amountCents: number; unconfirmed: boolean }[];
  // How many bids a response can hold; a full page of new ones means more.
  bidPageSize: number;
  viewerId: string | null;
  isSeller: boolean;
  result: AuctionResult;
};

export type HostMemory = {
  status: AuctionStatus;
  endsAt: number | null;
  seenBidIds: ReadonlySet<string>;
  leading: boolean;
  hasBid: boolean;
};

export type Money = (cents: number) => string;

const MINUTE = 60_000;

export function spokenDuration(ms: number): string {
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (ms < MINUTE) return plural(Math.max(1, Math.round(ms / 1000)), 'second');
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return minutes % 60 ? `${plural(hours, 'hour')} and ${plural(minutes % 60, 'minute')}` : plural(hours, 'hour');
  }
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${plural(days, 'day')} and ${plural(hours % 24, 'hour')}` : plural(days, 'day');
}

function topBid(snapshot: HostSnapshot) {
  return snapshot.bids.reduce<HostSnapshot['bids'][number] | null>(
    (best, bid) => (best === null || bid.amountCents > best.amountCents ? bid : best),
    null,
  );
}

// The auction and its bid list are fetched separately. Speak only when they
// describe the same moment and nothing shown is still a guess (ADR-0037).
export function isSettled(snapshot: HostSnapshot): boolean {
  if (snapshot.bids.some((bid) => bid.unconfirmed)) return false;
  const top = topBid(snapshot);
  return snapshot.currentPriceCents === (top ? top.amountCents : snapshot.startingPriceCents);
}

function remember(snapshot: HostSnapshot, previous: HostMemory | null): HostMemory {
  const mine = (bidderId: string) => snapshot.viewerId !== null && bidderId === snapshot.viewerId;
  const top = topBid(snapshot);
  return {
    status: snapshot.status,
    endsAt: snapshot.endsAt,
    seenBidIds: new Set(snapshot.bids.map((bid) => bid.id)),
    leading: !!top && mine(top.bidderId),
    // Sticky: an early bid of the viewer's can fall off the newest page.
    hasBid: (previous?.hasBid ?? false) || snapshot.bids.some((bid) => mine(bid.bidderId)),
  };
}

function resultLine(snapshot: HostSnapshot, memory: HostMemory, money: Money): HostLine {
  const price = money(snapshot.currentPriceCents);
  const line = (mood: LineMood, text: string): HostLine => ({
    mood,
    text,
    priority: 4,
    kind: 'result',
    ttlMs: 60_000,
  });

  if (snapshot.bids.length === 0) return line('idle', 'Bidding has closed. There were no bids.');
  if (snapshot.result === 'won') {
    return line('won', `Sold, to you, for ${price}. Congratulations! Open your orders to add your address and pay.`);
  }
  if (snapshot.result === 'sold') return line('sold', `Sold, for ${price}.`);
  if (snapshot.result === 'unsold') {
    return line('lost', `Bidding closed at ${price}. The reserve was not met, so it was not sold.`);
  }
  if (memory.hasBid) return line('lost', `Bidding has closed at ${price}. This one is not yours.`);
  return line('closed', `Bidding has closed. The final bid was ${price}.`);
}

// A greeting that also catches the viewer up. Used on arrival and on demand.
// Null while there is nothing trustworthy to say yet.
export function introduce(snapshot: HostSnapshot, now: number, money: Money): HostLine | null {
  if (!isSettled(snapshot)) return null;
  const memory = remember(snapshot, null);
  const title = snapshot.title.length > 80 ? `${snapshot.title.slice(0, 77).trimEnd()}...` : snapshot.title;
  const parts = [`Welcome. On the rostrum: ${title.replace(/[.!?]+$/, '')}.`];

  if (snapshot.status === 'ENDED') {
    if (snapshot.result === 'pending') return null;
    parts.push(resultLine(snapshot, memory, money).text);
  } else if (snapshot.status === 'CANCELLED') {
    parts.push('This sale has been cancelled.');
  } else {
    parts.push(
      snapshot.bids.length
        ? `The current bid is ${money(snapshot.currentPriceCents)}.`
        : `There are no bids yet. The starting price is ${money(snapshot.startingPriceCents)}.`,
    );
    if (snapshot.isSeller) parts.push('This is your lot.');
    else if (memory.leading) parts.push('You are the highest bidder.');
    else if (memory.hasBid) parts.push('You have been outbid.');

    if (snapshot.status === 'PAUSED') {
      parts.push('Bidding is paused.');
    } else if (snapshot.endsAt !== null && snapshot.endsAt > now) {
      parts.push(`It closes in ${spokenDuration(snapshot.endsAt - now)}.`);
      parts.push('A bid in the last thirty seconds extends the clock by thirty seconds.');
    }
  }
  // Lowest priority: any live news cuts the introduction off.
  return { text: parts.join(' '), mood: 'idle', priority: 0, kind: 'intro', ttlMs: 60_000 };
}

// Compares the latest data with what the host last saw. Returns the memory
// unchanged when the data is not ready to be spoken about.
export function narrate(
  memory: HostMemory | null,
  snapshot: HostSnapshot,
  now: number,
  money: Money,
): { memory: HostMemory | null; lines: HostLine[] } {
  const nothing = { memory, lines: [] };
  if (!isSettled(snapshot)) return nothing;
  // Hold the ending back until its outcome is known.
  if (snapshot.status === 'ENDED' && snapshot.result === 'pending') return nothing;

  if (memory === null) {
    const greeting = introduce(snapshot, now, money);
    return { memory: remember(snapshot, null), lines: greeting ? [greeting] : [] };
  }

  const next = remember(snapshot, memory);
  const lines: HostLine[] = [];
  const price = money(snapshot.currentPriceCents);
  const fresh = snapshot.bids.filter((bid) => !memory.seenBidIds.has(bid.id));
  const iBidNow = fresh.some((bid) => bid.bidderId === snapshot.viewerId);
  const extended =
    snapshot.status === 'ACTIVE' && memory.endsAt !== null && snapshot.endsAt !== null && snapshot.endsAt > memory.endsAt;
  const clockNote =
    extended && snapshot.endsAt !== null
      ? ` The clock is extended: ${spokenDuration(snapshot.endsAt - now)} left.`
      : '';
  const closing = snapshot.status === 'ENDED' && memory.status !== 'ENDED';

  // The result line states the final price, so late bids are not read twice.
  if (fresh.length > 0 && !closing) {
    if (next.leading && iBidNow) {
      lines.push({
        text: `Your bid of ${price} is in. You are leading.${clockNote}`,
        mood: 'accepted',
        priority: 3,
        kind: 'standing',
        ttlMs: 20_000,
      });
    } else if (!next.leading && (memory.leading || iBidNow)) {
      lines.push({
        text: `You have been outbid. The bid is now ${price}.${clockNote}`,
        mood: 'outbid',
        priority: 3,
        kind: 'standing',
        ttlMs: 20_000,
      });
    } else {
      const count =
        fresh.length === 1
          ? `A new bid: ${price}.`
          : fresh.length >= snapshot.bidPageSize
            ? `A flurry of bids. We are now at ${price}.`
            : `${fresh.length} new bids. We are now at ${price}.`;
      lines.push({
        text: `${count}${clockNote}`,
        mood: 'idle',
        priority: extended ? 2 : 1,
        kind: 'bid',
        ttlMs: 20_000,
      });
    }
  } else if (extended) {
    lines.push({ text: clockNote.trim(), mood: 'idle', priority: 2, kind: 'clock', ttlMs: 10_000 });
  }

  if (snapshot.status !== memory.status) {
    const status = (text: string): HostLine => ({ text, mood: 'idle', priority: 4, kind: 'status', ttlMs: 30_000 });
    if (snapshot.status === 'ENDED') lines.push(resultLine(snapshot, next, money));
    else if (snapshot.status === 'PAUSED') lines.push(status('Bidding is paused.'));
    else if (snapshot.status === 'CANCELLED') lines.push(status('This sale has been cancelled.'));
    else if (snapshot.status === 'ACTIVE') {
      lines.push(
        status(memory.status === 'PAUSED' ? `Bidding has resumed at ${price}.` : `Bidding is open at ${price}.`),
      );
    }
  }

  return { memory: next, lines };
}

const CLOCK_CALLS = [
  { at: 5 * MINUTE, text: 'Five minutes remaining.' },
  { at: MINUTE, text: 'One minute remaining.' },
  { at: 30_000, text: 'Thirty seconds.' },
  { at: 10_000, text: 'Ten seconds.' },
  { at: 0, text: 'Time. Waiting for the result.' },
];

// The countdown call for time that has just passed. It uses the viewer's
// clock, so it only announces; the server decides when the auction ends.
// If several marks passed at once (a background tab), only the latest counts.
export function announceTime(previousMs: number, remainingMs: number): HostLine | null {
  const passed = CLOCK_CALLS.filter((call) => previousMs > call.at && remainingMs <= call.at);
  const call = passed[passed.length - 1];
  return call ? { text: call.text, mood: 'idle', priority: 2, kind: 'clock', ttlMs: 4_000 } : null;
}
