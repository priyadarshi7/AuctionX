import { GroqError } from '../../infrastructure/ai/groqClient';
import { AppError } from '../../middleware/errors';

// A model failure is a clear 429 or 503 for the caller. Anything else is
// passed through unchanged.
export function aiFailure(err: unknown): unknown {
  if (!(err instanceof GroqError)) return err;
  return new AppError(
    err.reason === 'rate_limited' ? 429 : 503,
    err.reason === 'not_configured' ? 'AI_NOT_CONFIGURED' : 'AI_UNAVAILABLE',
    err.message,
  );
}
