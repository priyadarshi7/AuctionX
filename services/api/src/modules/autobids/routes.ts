import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { bidRateLimit } from '../../middleware/rateLimit';
import { validateBody } from '../../middleware/validate';
import { getAutoBidHandler, startAutoBidHandler, stopAutoBidHandler } from './controller';
import { autoBidTermsSchema } from './schema';

// mergeParams: mounted under /api/v1/auctions/:auctionId/auto-bid.
export const autoBidRoutes = Router({ mergeParams: true });

autoBidRoutes.get('/', authenticate, getAutoBidHandler);
autoBidRoutes.put('/', authenticate, bidRateLimit, validateBody(autoBidTermsSchema), startAutoBidHandler);
// No extra rate limit on stopping: it must not be refused because the bidder
// has just been busy.
autoBidRoutes.delete('/', authenticate, stopAutoBidHandler);
