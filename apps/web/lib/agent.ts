import { apiFetch } from './apiClient';

// Mirrors services/api/src/modules/agent/service.ts.
export type AgentTerms = { stepCents: number; maxCents: number };

export type AgentReply = {
  reply: string;
  // Waiting for the bidder to confirm. Nothing has started.
  proposal?: AgentTerms;
  // Sent back with the next message while the host is asking for the rest.
  draft?: Partial<AgentTerms>;
  stopped?: boolean;
  // The message was not about this sale.
  unrelated?: boolean;
};

export function talkToHostRequest(
  accessToken: string,
  auctionId: string,
  body: { message: string; draft?: Partial<AgentTerms> },
): Promise<AgentReply> {
  return apiFetch<AgentReply>(`/auctions/${auctionId}/agent`, { method: 'POST', body, accessToken });
}
