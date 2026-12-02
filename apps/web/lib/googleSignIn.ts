// The browser's half of Google sign-in (ADR-0048). Before leaving for Google
// we keep a random secret in this tab and send only its hash. The code that
// comes back is useless without the secret, so a link carrying someone else's
// code cannot sign this browser in to their account.

const STORAGE_KEY = 'auctionx.google-verifier';
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function startGoogleSignIn(): Promise<void> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  // sessionStorage survives the round trip to Google in the same tab. It
  // holds no credential: on its own the verifier opens nothing.
  sessionStorage.setItem(STORAGE_KEY, verifier);
  // A full navigation on purpose: this leaves the app for the API and Google.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`${API_BASE_URL}/auth/google?challenge=${base64Url(new Uint8Array(digest))}`);
}

export function takeGoogleVerifier(): string | null {
  const verifier = sessionStorage.getItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
  return verifier;
}
