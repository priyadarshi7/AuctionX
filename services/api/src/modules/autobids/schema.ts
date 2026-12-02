import { z } from 'zod';

// Same money ceiling as bids and auction prices (ADR-0007).
const MAX_CENTS = 2_000_000_000;
// A one-cent step against another agent would mean tens of thousands of bids.
export const MIN_STEP_CENTS = 100;

export const autoBidTermsSchema = z.object({
  stepCents: z.number().int().min(MIN_STEP_CENTS).max(MAX_CENTS),
  maxCents: z.number().int().positive().max(MAX_CENTS),
});

export type AutoBidTermsInput = z.infer<typeof autoBidTermsSchema>;
