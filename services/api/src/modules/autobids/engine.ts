import { logger } from '../../infrastructure/observability/logger';
import { AppError, ConflictError, ForbiddenError } from '../../middleware/errors';
import { placeBid } from '../bids/service';
import { decide } from './decide';
import { claimAutoBidInTx, findLiveAutoBids, finishAutoBid, type LiveAutoBid } from './repository';

// The auction or the instruction changed between looking and bidding.
const staleError = () => new ConflictError('AUTO_BID_STALE', 'The auction moved on before this bid was placed');

// Acts once on one instruction, through the same path as a manual bid, so every
// bidding rule, anti-sniping and outbid notification applies unchanged.
export async function runAutoBid(live: LiveAutoBid, now = new Date()): Promise<void> {
  const decision = decide(live, now);
  if (decision.action === 'wait') return;

  const { id, auctionId, bidderId } = live;
  if (decision.action === 'finish') {
    if (await finishAutoBid(id, live, decision.status)) {
      logger.info({ auctionId, bidderId, status: decision.status }, 'autobid.finished');
    }
    return;
  }

  const { amountCents } = decision;
  try {
    await placeBid(
      bidderId,
      auctionId,
      // One key per price answered: two workers acting on the same moment can
      // only ever produce one bid.
      { amountCents, idempotencyKey: `autobid:${id}:${live.currentPriceCents}` },
      {
        guard: async (tx, locked) => {
          // The price only rises, so an unchanged price means the same leader:
          // nobody, including this bidder by hand, has bid since we looked.
          if (locked.currentPriceCents !== live.currentPriceCents) throw staleError();
          if (!(await claimAutoBidInTx(tx, id, live, amountCents))) throw staleError();
        },
      },
    );
    logger.info({ auctionId, bidderId, amountCents }, 'autobid.bid_placed');
  } catch (err) {
    // The account may no longer bid (suspended, unverified): stop for good.
    if (err instanceof ForbiddenError) {
      await finishAutoBid(id, live, 'FAILED');
      logger.warn({ auctionId, bidderId, code: err.code }, 'autobid.failed');
      return;
    }
    // Any other rule refusal means the facts changed; the next scan decides again.
    if (err instanceof AppError) return;
    throw err;
  }
}

export async function runAutoBidsOnce(): Promise<void> {
  // Sequential, so at most one bid per auction per scan: the second agent on a
  // lot sees a moved price and waits its turn.
  for (const live of await findLiveAutoBids()) {
    try {
      await runAutoBid(live);
    } catch (err) {
      // One instruction failing must not stop the rest; it is retried next scan.
      logger.error({ err, auctionId: live.auctionId }, 'Auto-bid attempt failed');
    }
  }
}
