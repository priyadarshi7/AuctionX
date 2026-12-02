import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env';
import { logger } from '../observability/logger';

// Google sign-in, OpenID Connect authorization-code flow with PKCE
// (ADR-0048). This file only talks to Google; what an identity means for our
// users is decided in modules/auth/google.service.ts.

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const TIMEOUT_MS = 10_000;

export type GoogleProfile = {
  // Google's permanent id for the account. The only safe thing to match on.
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | undefined;
};

export class GoogleSignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleSignInError';
  }
}

export function isGoogleConfigured(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

// PKCE's S256: the challenge can be shown to anyone; only whoever holds the
// verifier can later prove they started the flow.
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function buildAuthorizationUrl(input: {
  redirectUri: string;
  state: string;
  nonce: string;
  codeVerifier: string;
}): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: input.state,
    nonce: input.nonce,
    code_challenge: pkceChallenge(input.codeVerifier),
    code_challenge_method: 'S256',
    // Always ask which account, so a shared browser does not silently reuse
    // the last one.
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

const claimsSchema = z.object({
  iss: z.string(),
  aud: z.string(),
  sub: z.string().min(1),
  exp: z.number(),
  nonce: z.string(),
  email: z.string().email(),
  email_verified: z.union([z.boolean(), z.enum(['true', 'false'])]),
  name: z.string().optional(),
});

// The signature is deliberately not checked: this token comes straight from
// Google's token endpoint over TLS, which already proves who sent it (OpenID
// Connect Core §3.1.3.7). NEVER reuse this for a token received from a
// browser — that one would need its signature verified.
export function readIdToken(idToken: string, expectedNonce: string): GoogleProfile {
  const parsed = claimsSchema.safeParse(jwt.decode(idToken));
  if (!parsed.success) throw new GoogleSignInError('ID token is missing claims');
  const claims = parsed.data;

  if (!ISSUERS.includes(claims.iss)) throw new GoogleSignInError('ID token has the wrong issuer');
  if (claims.aud !== env.GOOGLE_CLIENT_ID) {
    throw new GoogleSignInError('ID token was issued to a different application');
  }
  if (claims.exp * 1000 < Date.now()) throw new GoogleSignInError('ID token has expired');
  if (claims.nonce !== expectedNonce) throw new GoogleSignInError('ID token nonce does not match');

  return {
    subject: claims.sub,
    email: claims.email,
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: claims.name,
  };
}

export async function exchangeCodeForProfile(input: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  nonce: string;
}): Promise<GoogleProfile> {
  // No retry: an authorization code can only be redeemed once, and the user
  // can simply click the button again.
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri,
      client_id: env.GOOGLE_CLIENT_ID ?? '',
      client_secret: env.GOOGLE_CLIENT_SECRET ?? '',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => ({}))) as {
    id_token?: unknown;
    error?: unknown;
  };

  if (!response.ok || typeof body.id_token !== 'string') {
    // Only Google's short error code (e.g. invalid_client), never the body.
    logger.warn({ status: response.status, googleError: body.error }, 'auth.google.exchange_failed');
    throw new GoogleSignInError('Google rejected the sign-in code');
  }
  return readIdToken(body.id_token, input.nonce);
}
