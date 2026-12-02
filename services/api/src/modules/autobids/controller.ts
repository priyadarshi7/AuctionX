import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../middleware/errors';
import type { AutoBidTermsInput } from './schema';
import { getOwnAutoBid, startAutoBid, stopOwnAutoBid, type AutoBidView } from './service';

// All three act on the signed-in user's own instruction; there is no way to
// name somebody else's.
function handle(act: (req: Request, viewer: NonNullable<Request['user']>) => Promise<AutoBidView | null>) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError('UNAUTHENTICATED');
      }
      res.status(200).json({ autoBid: await act(req, req.user) });
    } catch (err) {
      next(err);
    }
  };
}

export const getAutoBidHandler = handle((req, viewer) => getOwnAutoBid(viewer, req.params.auctionId as string));

export const startAutoBidHandler = handle((req, viewer) =>
  startAutoBid(viewer, req.params.auctionId as string, req.body as AutoBidTermsInput),
);

export const stopAutoBidHandler = handle((req, viewer) => stopOwnAutoBid(viewer, req.params.auctionId as string));
