import type { AuctionStatus, AutoBid, AutoBidStatus, Prisma } from '@prisma/client';
import { prisma } from '../../infrastructure/database/prisma';

export type AutoBidTerms = { stepCents: number; maxCents: number };

// One live instruction together with what is true about its auction right now.
export type LiveAutoBid = AutoBidTerms & {
  id: string;
  auctionId: string;
  bidderId: string;
  auctionStatus: AuctionStatus;
  currentPriceCents: number;
  endTime: Date | null;
  leaderId: string | null;
};

export function findAutoBid(auctionId: string, bidderId: string): Promise<AutoBid | null> {
  return prisma.autoBid.findUnique({ where: { auctionId_bidderId: { auctionId, bidderId } } });
}

// Starting again replaces the previous instruction and its tallies.
export function saveAutoBid(auctionId: string, bidderId: string, terms: AutoBidTerms): Promise<AutoBid> {
  const fresh = { ...terms, status: 'ACTIVE' as const, bidsPlaced: 0, lastBidAmountCents: null };
  return prisma.autoBid.upsert({
    where: { auctionId_bidderId: { auctionId, bidderId } },
    create: { auctionId, bidderId, ...fresh },
    update: { ...fresh, createdAt: new Date() },
  });
}

export async function stopAutoBid(auctionId: string, bidderId: string): Promise<void> {
  await prisma.autoBid.updateMany({ where: { auctionId, bidderId, status: 'ACTIVE' }, data: { status: 'STOPPED' } });
}

// A single statement, so the prices and leaders it returns are consistent with
// each other. The least recently active instruction goes first, so two agents
// on one auction take turns. Scans every live instruction: fine at this scale,
// to be batched or made event-driven when it is not (ADR-0052).
export function findLiveAutoBids(): Promise<LiveAutoBid[]> {
  return prisma.$queryRaw<LiveAutoBid[]>`
    SELECT
      ab.id, ab."auctionId", ab."bidderId", ab."stepCents", ab."maxCents",
      a.status AS "auctionStatus", a."currentPriceCents", a."endTime",
      top."bidderId" AS "leaderId"
    FROM auto_bids ab
    JOIN auctions a ON a.id = ab."auctionId"
    LEFT JOIN LATERAL (
      SELECT b."bidderId" FROM bids b
      WHERE b."auctionId" = a.id
      ORDER BY b."amountCents" DESC
      LIMIT 1
    ) top ON true
    WHERE ab.status = 'ACTIVE'
    ORDER BY ab."updatedAt" ASC
  `;
}

// Both writes below name the terms they were decided on, so a decision made
// about an old instruction can never be applied to a newer one.
export async function finishAutoBid(
  id: string,
  terms: AutoBidTerms,
  status: Exclude<AutoBidStatus, 'ACTIVE' | 'STOPPED'>,
): Promise<boolean> {
  const { count } = await prisma.autoBid.updateMany({
    where: { id, status: 'ACTIVE', stepCents: terms.stepCents, maxCents: terms.maxCents },
    data: { status },
  });
  return count === 1;
}

// Runs inside the bid's own transaction. The UPDATE locks the instruction's
// row, so a Stop either lands first (nothing matches, the bid is abandoned) or
// waits until the bid has committed. False means "do not place this bid".
export async function claimAutoBidInTx(
  tx: Prisma.TransactionClient,
  id: string,
  terms: AutoBidTerms,
  amountCents: number,
): Promise<boolean> {
  const { count } = await tx.autoBid.updateMany({
    where: { id, status: 'ACTIVE', stepCents: terms.stepCents, maxCents: terms.maxCents },
    data: { bidsPlaced: { increment: 1 }, lastBidAmountCents: amountCents },
  });
  return count === 1;
}
