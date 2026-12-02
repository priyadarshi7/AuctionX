import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import {
  buildAuthorizationUrl,
  exchangeCodeForProfile,
  isGoogleConfigured,
  randomToken,
} from '../../infrastructure/auth/googleOAuth';
import { logger } from '../../infrastructure/observability/logger';
import { ACCESS_TOKEN_TTL_SECONDS } from '../../infrastructure/security/tokens';
import { setRefreshCookie } from './controller';
import { createHandoff, GoogleRefusedError, redeemHandoff, resolveGoogleUser } from './google.service';

// Holds what must be the same at the start and at the callback. Lax is enough
// (Google sends the user back with a top-level navigation), and the path keeps
// it off every other request.
const FLOW_COOKIE = 'googleSignIn';
const flowCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/api/v1/auth/google',
};
const FLOW_TTL_MS = 10 * 60 * 1000;

const base64Url43 = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);
const flowSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  codeVerifier: z.string().min(1),
  challenge: base64Url43,
});

export const googleSessionSchema = z.object({
  code: base64Url43,
  verifier: base64Url43,
});

// Must match a redirect URL registered with Google exactly. Derived from the
// request unless set; a forged Host header only produces a URL Google refuses.
function redirectUri(req: Request): string {
  return (
    env.GOOGLE_REDIRECT_URI ?? `${req.protocol}://${req.get('host')}/api/v1/auth/google/callback`
  );
}

// These are page navigations, so failures go back to the login page rather
// than showing the user raw JSON.
function backToLogin(res: Response, reason: string): void {
  res.redirect(`${env.FRONTEND_URL}/login?error=${reason}`);
}

function readFlowCookie(req: Request): z.infer<typeof flowSchema> | null {
  const raw = (req.cookies as Record<string, string | undefined>)[FLOW_COOKIE];
  if (!raw) return null;
  try {
    return flowSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function googleStart(req: Request, res: Response): void {
  const challenge = base64Url43.safeParse(req.query.challenge);
  if (!isGoogleConfigured()) return backToLogin(res, 'google_unavailable');
  if (!challenge.success) return backToLogin(res, 'google_failed');

  const flow = {
    state: randomToken(),
    nonce: randomToken(),
    codeVerifier: randomToken(),
    challenge: challenge.data,
  };
  res.cookie(FLOW_COOKIE, JSON.stringify(flow), { ...flowCookieOptions, maxAge: FLOW_TTL_MS });
  res.redirect(buildAuthorizationUrl({ redirectUri: redirectUri(req), ...flow }));
}

export async function googleCallback(req: Request, res: Response): Promise<void> {
  const flow = readFlowCookie(req);
  // One attempt per cookie, whatever happens next.
  res.clearCookie(FLOW_COOKIE, flowCookieOptions);

  if (!isGoogleConfigured()) return backToLogin(res, 'google_unavailable');
  if (req.query.error === 'access_denied') return backToLogin(res, 'google_cancelled');
  // `state` ties this callback to a flow THIS browser started (CSRF).
  const { code, state } = req.query;
  if (!flow || typeof code !== 'string' || state !== flow.state) {
    return backToLogin(res, 'google_failed');
  }

  try {
    const profile = await exchangeCodeForProfile({
      code,
      codeVerifier: flow.codeVerifier,
      nonce: flow.nonce,
      redirectUri: redirectUri(req),
    });
    const user = await resolveGoogleUser(profile);
    const handoff = await createHandoff(user.id, flow.challenge);
    // In the fragment: it is never sent to a server or written to its logs.
    res.redirect(`${env.FRONTEND_URL}/auth/google#code=${handoff}`);
  } catch (err) {
    if (err instanceof GoogleRefusedError) return backToLogin(res, err.reason);
    logger.error({ err }, 'auth.google.callback_failed');
    backToLogin(res, 'google_failed');
  }
}

export async function googleSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { code, verifier } = req.body as z.infer<typeof googleSessionSchema>;
    const { user, accessToken, refreshToken, refreshTokenExpiresAt } = await redeemHandoff(code, verifier, {
      ...(req.headers['user-agent'] ? { userAgent: req.headers['user-agent'] } : {}),
      ...(req.ip ? { ip: req.ip } : {}),
    });
    setRefreshCookie(res, refreshToken, refreshTokenExpiresAt);
    res.status(200).json({ user, accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS });
  } catch (err) {
    next(err);
  }
}

export function providers(_req: Request, res: Response): void {
  res.status(200).json({ google: isGoogleConfigured() });
}
