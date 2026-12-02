'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { renewSession } from '@/lib/session';
import { renewalDelayMs } from '@/lib/sessionTiming';
import { useAuthStore } from '@/store/authStore';

// How soon to try again after a renewal fails for a passing reason.
const RENEW_RETRY_MS = 30_000;

// The access token lives only in memory (store/authStore.ts) and lasts 15
// minutes, while the httpOnly refresh cookie lasts much longer. This recovers
// the session on page load and renews the token before it runs out (ADR-0050).
function SessionKeeper({ children }: { children: React.ReactNode }) {
  const setChecking = useAuthStore((state) => state.setChecking);
  const clearSession = useAuthStore((state) => state.clearSession);
  const accessToken = useAuthStore((state) => state.accessToken);
  // React's Strict Mode mounts effects twice in development; once is enough.
  const hasStarted = useRef(false);

  useEffect(() => {
    if (hasStarted.current) return;
    hasStarted.current = true;

    setChecking();
    // A failure here just means "not logged in", not an error to surface.
    renewSession().catch(() => clearSession());
  }, [setChecking, clearSession]);

  useEffect(() => {
    const delay = accessToken ? renewalDelayMs(accessToken) : null;
    if (delay === null) return;
    const dueAt = Date.now() + delay;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const renew = () => {
      renewSession().catch(() => {
        if (!cancelled) timer = setTimeout(renew, RENEW_RETRY_MS);
      });
    };
    timer = setTimeout(renew, delay);
    // Timers stall while a laptop sleeps or a tab is frozen: check on return.
    const renewIfDue = () => {
      if (document.visibilityState !== 'visible' || Date.now() < dueAt) return;
      clearTimeout(timer);
      renew();
    };
    document.addEventListener('visibilitychange', renewIfDue);
    window.addEventListener('online', renewIfDue);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', renewIfDue);
      window.removeEventListener('online', renewIfDue);
    };
  }, [accessToken]);

  return <>{children}</>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  // useState, not a module-level singleton — a QueryClient holds an
  // in-memory cache that must not be shared across requests on the server,
  // and must survive re-renders (not be recreated on every one) on the
  // client. Constructing it lazily inside useState's initializer gives
  // both: one instance per component instance, created exactly once.
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <SessionKeeper>{children}</SessionKeeper>
    </QueryClientProvider>
  );
}
