'use client';

import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { authProvidersRequest } from '@/lib/auth';
import { startGoogleSignIn } from '@/lib/googleSignIn';
import { Button } from './Button';
import { Notice } from './Notice';

const ERRORS: Record<string, string> = {
  google_cancelled: 'Google sign-in was cancelled.',
  google_failed: "Google sign-in didn't complete. Try again.",
  google_unverified: "Google hasn't verified that email address. Use your password instead.",
  google_unavailable: "Google sign-in isn't available right now.",
  account_disabled: 'This account is not active.',
};

// Why the API sent the browser back here (?error=...). Only known reasons are
// shown: the text never comes from the URL itself.
function ReturnError() {
  const reason = useSearchParams().get('error');
  const message = reason ? ERRORS[reason] : undefined;
  return message ? <Notice tone="error">{message}</Notice> : null;
}

// Google's own mark, in its required colours.
function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="size-4">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function GoogleSignIn() {
  const [leaving, setLeaving] = useState(false);
  const providers = useQuery({
    queryKey: ['auth', 'providers'],
    queryFn: authProvidersRequest,
    retry: false,
    staleTime: 5 * 60_000,
  });

  // Coming back with the browser's Back button restores this page as it was.
  useEffect(() => {
    const restored = () => setLeaving(false);
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  return (
    <div className="mb-4 flex flex-col gap-4 empty:hidden">
      <Suspense fallback={null}>
        <ReturnError />
      </Suspense>
      {providers.data?.google && (
        <>
          <Button
            type="button"
            variant="secondary"
            className="w-full gap-2.5"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              startGoogleSignIn().catch(() => setLeaving(false));
            }}
          >
            <GoogleMark />
            {leaving ? 'Opening Google…' : 'Continue with Google'}
          </Button>
          <div className="eyebrow flex items-center gap-3">
            <span aria-hidden className="h-px flex-1 bg-border" />
            or with email
            <span aria-hidden className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
    </div>
  );
}
