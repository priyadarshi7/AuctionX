import { logger } from '../../infrastructure/observability/logger';
import { NotFoundError } from '../../middleware/errors';
import { aiFailure } from '../ai/failure';
import { findAuctionById } from '../auctions/repository';
import { getAuctionForViewer, type RequestingUser } from '../auctions/service';
import { getOwnAutoBid, stopOwnAutoBid } from '../autobids/service';
import { findTopBid, hasBidFrom } from '../bids/repository';
import { answerAboutItem, interpret } from './model';
import { FIXED_REPLIES, planAutoBid, statusReply, type SaleFacts, type Terms } from './replies';
import type { AgentMessageInput } from './schema';

type Viewer = NonNullable<RequestingUser>;

export type AgentReply = {
  reply: string;
  // Terms awaiting the bidder's confirmation. Nothing has been started.
  proposal?: Terms;
  // Terms collected so far, to be sent back with the answer to the question.
  draft?: Partial<Terms>;
  // True when this message changed the instruction, so the page can refresh it.
  stopped?: boolean;
  // True when the message was not about this sale, so a hands-free page can
  // stay quiet about overheard talk (ADR-0054).
  unrelated?: boolean;
};

// Everything the host may say about this sale to this viewer: public facts and
// their own standing. The reserve and other bidders' identities are not in it.
async function saleFacts(viewer: Viewer, auctionId: string): Promise<SaleFacts> {
  const [auction, topBid, hasBid, autoBid] = await Promise.all([
    findAuctionById(auctionId),
    findTopBid(auctionId),
    hasBidFrom(auctionId, viewer.id),
    getOwnAutoBid(viewer, auctionId),
  ]);
  if (!auction) throw new NotFoundError('Auction not found');
  return {
    status: auction.status,
    startingPriceCents: auction.startingPriceCents,
    topBidCents: topBid?.amountCents ?? null,
    leading: topBid?.bidderId === viewer.id,
    hasBid,
    isSeller: auction.sellerId === viewer.id,
    endTime: auction.endTime,
    autoBid,
  };
}

// The one write it can make is Stop, the direction that cannot cost money.
// Starting or changing is returned as a proposal for the bidder to confirm.
async function respond(viewer: Viewer, auctionId: string, input: AgentMessageInput): Promise<AgentReply> {
  // Refuses a lot the viewer is not allowed to see, before any model call.
  const auction = await getAuctionForViewer(viewer, auctionId);
  const understood = await interpret(input);
  logger.info({ auctionId, userId: viewer.id, intent: understood.intent }, 'agent.message');

  switch (understood.intent) {
    case 'stop': {
      const before = await getOwnAutoBid(viewer, auctionId);
      if (before?.status !== 'ACTIVE') return { reply: FIXED_REPLIES.notRunning };
      await stopOwnAutoBid(viewer, auctionId);
      return { reply: FIXED_REPLIES.stopped, stopped: true };
    }
    case 'auto_bid': {
      const plan = planAutoBid(understood, input.draft, await saleFacts(viewer, auctionId));
      if (plan.kind === 'propose') return { reply: plan.reply, proposal: plan.proposal };
      if (plan.kind === 'ask') return { reply: plan.reply, draft: plan.draft };
      return { reply: plan.reply };
    }
    case 'status':
      return { reply: statusReply(understood.topic, await saleFacts(viewer, auctionId), new Date()) };
    case 'item_question': {
      const { found, answer } = await answerAboutItem(auction, input.message);
      return { reply: found && answer ? `From the seller’s listing: ${answer}` : FIXED_REPLIES.unknownItem };
    }
    case 'single_bid':
      return { reply: FIXED_REPLIES.singleBid };
    case 'reserve':
      return { reply: FIXED_REPLIES.reserve };
    default:
      return { reply: FIXED_REPLIES.help, unrelated: true };
  }
}

export async function talkToHost(viewer: Viewer, auctionId: string, input: AgentMessageInput): Promise<AgentReply> {
  try {
    return await respond(viewer, auctionId, input);
  } catch (err) {
    // The auction works without the host's ears: the form and Stop button
    // are unaffected.
    throw aiFailure(err);
  }
}
