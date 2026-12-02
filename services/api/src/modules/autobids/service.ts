import type { AutoBid } from '@prisma/client';
import { logger } from '../../infrastructure/observability/logger';
import { ConflictError, ForbiddenError, ValidationError } from '../../middleware/errors';
import { getAuctionForViewer, type RequestingUser } from '../auctions/service';
import { findUserById } from '../auth/repository';
import { assertAccountCanBid } from '../bids/service';
import { findAutoBid, saveAutoBid, stopAutoBid } from './repository';
import type { AutoBidTermsInput } from './schema';

type Viewer = NonNullable<RequestingUser>;

// What the owner is shown. Nobody else ever receives any of it: a bidder's
// limit is as confidential as a seller's reserve.
export type AutoBidView = Pick<
  AutoBid,
  'auctionId' | 'stepCents' | 'maxCents' | 'status' | 'bidsPlaced' | 'lastBidAmountCents' | 'updatedAt'
>;

function toView(row: AutoBid): AutoBidView {
  const { auctionId, stepCents, maxCents, status, bidsPlaced, lastBidAmountCents, updatedAt } = row;
  return { auctionId, stepCents, maxCents, status, bidsPlaced, lastBidAmountCents, updatedAt };
}

export async function getOwnAutoBid(viewer: Viewer, auctionId: string): Promise<AutoBidView | null> {
  const row = await findAutoBid(auctionId, viewer.id);
  return row ? toView(row) : null;
}

// Checks here are for a prompt, clear answer. Every bid the instruction later
// places is validated again, under the auction's lock, by the normal bid path.
export async function startAutoBid(viewer: Viewer, auctionId: string, terms: AutoBidTermsInput): Promise<AutoBidView> {
  const [account, auction] = await Promise.all([findUserById(viewer.id), getAuctionForViewer(viewer, auctionId)]);
  assertAccountCanBid(account);

  if (auction.sellerId === viewer.id) {
    throw new ForbiddenError('You cannot bid on your own auction');
  }
  if (auction.status !== 'ACTIVE' && auction.status !== 'PAUSED') {
    throw new ConflictError('AUCTION_NOT_ACTIVE', `This auction is ${auction.status}, not accepting bids`);
  }
  if (auction.status === 'ACTIVE' && auction.endTime && new Date(auction.endTime) <= new Date()) {
    throw new ConflictError('AUCTION_SCHEDULE_EXPIRED', "This auction's scheduled end time has already passed");
  }
  const nextBidCents = auction.currentPriceCents + terms.stepCents;
  if (terms.maxCents < nextBidCents) {
    throw new ValidationError({
      maxCents: [`Your limit must be at least ${nextBidCents} cents: the current price plus your step`],
    });
  }

  const row = await saveAutoBid(auctionId, viewer.id, terms);
  // Never the limit itself: it is private to the bidder.
  logger.info({ auctionId, bidderId: viewer.id }, 'autobid.started');
  return toView(row);
}

// Safe to repeat: stopping something already finished changes nothing.
export async function stopOwnAutoBid(viewer: Viewer, auctionId: string): Promise<AutoBidView | null> {
  await stopAutoBid(auctionId, viewer.id);
  logger.info({ auctionId, bidderId: viewer.id }, 'autobid.stopped');
  return getOwnAutoBid(viewer, auctionId);
}
