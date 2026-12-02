'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/apiClient';
import { googleSessionRequest } from '@/lib/auth';
import { takeGoogleVerifier } from '@/lib/googleSignIn';
import { useAuthStore } from '@/store/authStore';
import { ButtonLink } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { PageLoading } from '../../components/ui/Page';

// Where the API sends the browser after Google (ADR-0048): trade the one-time
// code in the address for a session.
export default function GoogleReturnPage() {
  const router = useRouter();
  const status = useAuthStore((state) => state.status);
  const setSession = useAuthStore((state) => state.setSession);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Wait for the on-load session check (app/providers.tsx) to finish, or its
    // "not signed in" answer could arrive late and undo this sign-in.
    if (status === 'idle' || status === 'checking' || started.current) return;
    started.current = true;

    const code = new URLSearchParams(window.location.hash.slice(1)).get('code');
    const verifier = takeGoogleVerifier();
    // Take the code out of the address bar and history.
    window.history.replaceState(null, '', window.location.pathname);

    const exchange =
      code && verifier
        ? googleSessionRequest(code, verifier)
        : Promise.reject(new ApiError(401, 'INVALID_SIGN_IN_CODE', 'This sign-in link has expired. Try signing in again.'));

    exchange
      .then((session) => {
        setSession(session.user, session.accessToken);
        router.replace('/');
      })
      .catch((err: unknown) => {
        setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      });
  }, [status, setSession, router]);

  if (!error) return <PageLoading />;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-3xl font-medium tracking-tight">Sign-in didn&apos;t finish</h1>
      <Notice tone="error">{error}</Notice>
      <ButtonLink href="/login">Back to log in</ButtonLink>
    </main>
  );
}
