// When to renew an access token (ADR-0050). No imports, so it can be tested
// without a browser.

// Renew this long before the token runs out.
export const RENEW_MARGIN_MS = 60_000;
// Never renew sooner than this, whatever the token claims.
export const MIN_RENEW_DELAY_MS = 10_000;

// How long after receiving a token to renew it. Based on the token's own
// lifetime (exp - iat), so a wrong clock on the viewer's machine does not
// matter. Null if the token cannot be read. Nothing here trusts the token: the
// server still decides whether it is valid.
export function renewalDelayMs(token: string): number | null {
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp, iat } = JSON.parse(atob(encoded)) as { exp?: unknown; iat?: unknown };
    if (typeof exp !== 'number' || typeof iat !== 'number') return null;
    return Math.max(MIN_RENEW_DELAY_MS, (exp - iat) * 1000 - RENEW_MARGIN_MS);
  } catch {
    return null;
  }
}
