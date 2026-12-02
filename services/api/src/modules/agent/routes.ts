import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { UnauthorizedError } from '../../middleware/errors';
import { agentGlobalRateLimit, agentIpRateLimit, agentRateLimit } from '../../middleware/rateLimit';
import { validateBody } from '../../middleware/validate';
import { agentMessageSchema, type AgentMessageInput } from './schema';
import { talkToHost } from './service';

// mergeParams: mounted under /api/v1/auctions/:auctionId/agent.
export const agentRoutes = Router({ mergeParams: true });

// Synchronous (Section 57): someone is waiting for the answer. It is nowhere
// near the bid path (Section 24).
agentRoutes.post(
  '/',
  authenticate,
  agentRateLimit,
  agentIpRateLimit,
  agentGlobalRateLimit,
  validateBody(agentMessageSchema),
  async (req, res, next) => {
    try {
      if (!req.user) throw new UnauthorizedError('UNAUTHENTICATED');
      const { auctionId } = req.params as { auctionId: string };
      res.status(200).json(await talkToHost(req.user, auctionId, req.body as AgentMessageInput));
    } catch (err) {
      next(err);
    }
  },
);
