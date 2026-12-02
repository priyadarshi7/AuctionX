// Keeping the viewer signed in (ADR-0050).
import { useAuthStore } from '@/store/authStore';
import { ApiError, setTokenRenewer } from './apiClient';
import { logoutRequest, refreshRequest } from './auth';

const LOCK_NAME = 'auctionx-session';

// The refresh cookie works once, and presenting a used one signs out that
// whole session (ADR-0004, ADR-0019). So everything that spends or clears it
// takes turns, across all open tabs. Browsers without the Web Locks API run
// unguarded, as before.
function withSessionLock<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(LOCK_NAME, work) as Promise<T>;
  }
  return work();
}

let renewing: Promise<string | null> | null = null;

// Exchanges the refresh cookie for a new session. Resolves with the new access
// token, or null (signed out) if the server will not renew. Rejects on a
// passing problem such as no network, leaving the session as it was. Callers
// in the same tab share one request.
export function renewSession(): Promise<string | null> {
  renewing ??= withSessionLock(refreshRequest)
    .then((session) => {
      useAuthStore.getState().setSession(session.user, session.accessToken);
      return session.accessToken;
    })
    .catch((error: unknown) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        useAuthStore.getState().clearSession();
        return null;
      }
      throw error;
    })
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

// Waits its turn, so a renewal in flight cannot restore the session afterwards.
export function endSession(): Promise<void> {
  return withSessionLock(logoutRequest);
}

// For a request the API refused because its token had expired: returns a
// token to repeat it with, or null if it must not be repeated.
setTokenRenewer(async (expiredToken) => {
  const before = useAuthStore.getState();
  // Already renewed while that request was in flight.
  if (before.accessToken && before.accessToken !== expiredToken) return before.accessToken;
  const token = await renewSession().catch(() => null);
  // Another tab may have signed in as someone else. An action started by one
  // person must never be repeated as another.
  return useAuthStore.getState().user?.id === before.user?.id ? token : null;
});
