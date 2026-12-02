import { Prisma, type User } from '@prisma/client';
import { pkceChallenge, randomToken, type GoogleProfile } from '../../infrastructure/auth/googleOAuth';
import { redis } from '../../infrastructure/redis/client';
import { hashOpaqueToken } from '../../infrastructure/security/tokens';
import { AppError, UnauthorizedError } from '../../middleware/errors';
import { createUserWithGoogle, findUserByGoogleSubject, linkGoogleAccount } from './google.repository';
import { findUserByEmail, findUserById } from './repository';
import { issueTokenPair, toPublicUser, type PublicUser, type RequestMeta, type TokenPair } from './service';

// Why a Google sign-in was refused, as shown on the login page.
export type GoogleRefusal = 'google_unverified' | 'account_disabled';

export class GoogleRefusedError extends Error {
  constructor(public readonly reason: GoogleRefusal) {
    super(reason);
    this.name = 'GoogleRefusedError';
  }
}

function assertActive(user: User): User {
  if (user.status !== 'ACTIVE') throw new GoogleRefusedError('account_disabled');
  return user;
}

function displayName(profile: GoogleProfile, email: string): string {
  return (profile.name?.trim() || email.split('@')[0] || 'Member').slice(0, 100);
}

async function findLinkOrCreate(profile: GoogleProfile): Promise<User> {
  // 1. Seen this Google account before: that settles who it is, even if the
  //    email on either side has since changed.
  const linked = await findUserByGoogleSubject(profile.subject);
  if (linked) return assertActive(linked);

  // 2. First time. From here the email decides, so Google must vouch for it.
  if (!profile.emailVerified) throw new GoogleRefusedError('google_unverified');
  const email = profile.email.trim().toLowerCase();
  const name = displayName(profile, email);

  const existing = await findUserByEmail(email);
  if (!existing) return createUserWithGoogle({ email, name, subject: profile.subject });

  // 3. An account with this email already exists (see linkGoogleAccount for
  //    what happens when nobody ever proved they own it).
  assertActive(existing);
  return linkGoogleAccount({ userId: existing.id, name, subject: profile.subject });
}

export async function resolveGoogleUser(profile: GoogleProfile): Promise<User> {
  try {
    return await findLinkOrCreate(profile);
  } catch (err) {
    // Two sign-ins at once: the unique indexes let only one create or link.
    // The loser looks again and finds the winner's row.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return findLinkOrCreate(profile);
    }
    throw err;
  }
}

// The callback is a page navigation, so it cannot hand the web app an access
// token, and a refresh cookie set during it is not visible to the web app in
// browsers that partition or block third-party cookies. Instead the callback
// passes a short-lived, single-use code, which the web app trades for a
// session with an ordinary request, exactly as password login does.
export const HANDOFF_TTL_SECONDS = 60;
const handoffKey = (code: string) => `google-handoff:${hashOpaqueToken(code)}`;

export async function createHandoff(userId: string, challenge: string): Promise<string> {
  const code = randomToken();
  await redis.set(handoffKey(code), JSON.stringify({ userId, challenge }), 'EX', HANDOFF_TTL_SECONDS);
  return code;
}

export async function redeemHandoff(
  code: string,
  verifier: string,
  meta: RequestMeta,
): Promise<{ user: PublicUser } & TokenPair> {
  let stored: string | null;
  try {
    // GETDEL: read and destroy in one step, so a code works once.
    stored = await redis.getdel(handoffKey(code));
  } catch {
    throw new AppError(503, 'SIGN_IN_UNAVAILABLE', 'Google sign-in is unavailable right now. Try again shortly.');
  }
  const invalid = new UnauthorizedError(
    'INVALID_SIGN_IN_CODE',
    'This sign-in link has expired. Try signing in again.',
  );
  if (!stored) throw invalid;

  const { userId, challenge } = JSON.parse(stored) as { userId: string; challenge: string };
  // Only the browser that started the sign-in holds the verifier. Without
  // this, someone could send you a link that signs you in to THEIR account.
  if (pkceChallenge(verifier) !== challenge) throw invalid;

  const user = await findUserById(userId);
  if (!user || user.status !== 'ACTIVE') {
    throw new UnauthorizedError('ACCOUNT_DISABLED', 'This account is not active');
  }
  const tokens = await issueTokenPair(user, meta);
  return { user: toPublicUser(user), ...tokens };
}
