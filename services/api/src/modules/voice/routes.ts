import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { AppError, ValidationError } from '../../middleware/errors';
import { voiceGlobalRateLimit, voiceIpRateLimit, voiceRateLimit } from '../../middleware/rateLimit';
import { MAX_AUDIO_BYTES, wavDurationMs } from './audio';
import { transcribe } from './service';

// Mounted at /api/v1/voice.
export const voiceRoutes = Router();

const readAudio = express.raw({ type: 'audio/wav', limit: MAX_AUDIO_BYTES });

// express.raw reports an oversized body with its own error shape.
function audioBody(req: Request, res: Response, next: NextFunction): void {
  readAudio(req, res, (err?: unknown) => {
    if ((err as { type?: string } | undefined)?.type === 'entity.too.large') {
      next(new AppError(413, 'AUDIO_TOO_LARGE', 'That recording is too long.'));
      return;
    }
    next(err);
  });
}

// The limits run before the body is read, so a blocked caller uploads for
// nothing and spends no model quota.
voiceRoutes.post(
  '/transcriptions',
  authenticate,
  voiceRateLimit,
  voiceIpRateLimit,
  voiceGlobalRateLimit,
  audioBody,
  async (req, res, next) => {
    try {
      // Without the audio/wav content type the body is left unread.
      const body: unknown = req.body;
      const audioMs = Buffer.isBuffer(body) ? wavDurationMs(body) : null;
      if (!Buffer.isBuffer(body) || audioMs === null) {
        throw new ValidationError(undefined, 'Send a 16 kHz mono WAV clip of up to 16 seconds.');
      }
      res.status(200).json(await transcribe(req.user!.id, body, audioMs));
    } catch (err) {
      next(err);
    }
  },
);
