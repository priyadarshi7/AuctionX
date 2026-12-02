import { apiFetch } from './apiClient';

// The signed-in bidder's standing instruction on one auction (ADR-0052). The
// server places the bids; this only starts, reads and stops it.
export type AutoBid = {
  auctionId: string;
  stepCents: number;
  maxCents: number;
  status: 'ACTIVE' | 'STOPPED' | 'LIMIT_REACHED' | 'ENDED' | 'FAILED';
  bidsPlaced: number;
  lastBidAmountCents: number | null;
  updatedAt: string;
};

type AutoBidResponse = { autoBid: AutoBid | null };

// Matches the API's minimum (modules/autobids/schema.ts).
export const MIN_STEP_CENTS = 100;

const path = (auctionId: string) => `/auctions/${auctionId}/auto-bid`;

// Shared by the form and the host, which can both change the instruction.
export const autoBidKey = (auctionId: string, userId: string) => ['auctions', 'auto-bid', auctionId, userId];

export function getAutoBidRequest(accessToken: string, auctionId: string): Promise<AutoBidResponse> {
  return apiFetch<AutoBidResponse>(path(auctionId), { accessToken });
}

export function startAutoBidRequest(
  accessToken: string,
  auctionId: string,
  terms: { stepCents: number; maxCents: number },
): Promise<AutoBidResponse> {
  return apiFetch<AutoBidResponse>(path(auctionId), { method: 'PUT', body: terms, accessToken });
}

export function stopAutoBidRequest(accessToken: string, auctionId: string): Promise<AutoBidResponse> {
  return apiFetch<AutoBidResponse>(path(auctionId), { method: 'DELETE', accessToken });
}
