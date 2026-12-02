import { z } from 'zod';

// Same money ceiling as bids and auction prices (ADR-0007).
const cents = z.number().int().positive().max(2_000_000_000);

export const agentMessageSchema = z.object({
  message: z.string().trim().min(1).max(300),
  // Terms already collected, sent back while the host is asking for the rest.
  // Only ever the caller's own, and they still have to be confirmed.
  draft: z.object({ stepCents: cents, maxCents: cents }).partial().optional(),
});

export type AgentMessageInput = z.infer<typeof agentMessageSchema>;

const amount = z.number().positive().finite().nullable().catch(null);

// The model's reading of one message. Model output is untrusted input
// (Section 28): an unknown intent is rejected, a bad amount becomes "not said".
export const interpretationSchema = z.object({
  intent: z.enum(['auto_bid', 'stop', 'single_bid', 'status', 'reserve', 'item_question', 'other']),
  stepDollars: amount,
  maxDollars: amount,
  topic: z.enum(['price', 'leading', 'time', 'auto_bid', 'summary']).catch('summary'),
});

export type Interpretation = z.infer<typeof interpretationSchema>;
export type StatusTopic = Interpretation['topic'];

// The reply already says where the answer comes from, so the model saying it
// again is dropped.
const LEAD_IN = /^(?:the|this) (?:seller[’']?s )?listing (?:states|says|mentions|indicates|describes)(?: that)?[\s,:]+/i;

export const itemAnswerSchema = z.object({
  found: z.boolean(),
  answer: z
    .string()
    .catch('')
    .transform((text) => {
      const answer = text.trim().replace(LEAD_IN, '').slice(0, 400);
      return answer.charAt(0).toUpperCase() + answer.slice(1);
    }),
});
