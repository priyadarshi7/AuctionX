# 0050 — Renewing the access token

## Context

The access token lives in memory and lasts 15 minutes (ADR-0002, ADR-0015).
The web app exchanged the refresh cookie for a new one only on page load.

## Problem

After 15 minutes an open page held an expired token: signed requests were
refused, public ones were treated as anonymous, and both live sockets were
turned away. Renewing is delicate because the refresh token works once, and a
second use revokes the session (ADR-0004, ADR-0019).

## Options Considered

1. **Renew before expiry, and on refusal as a fallback** — chosen.
2. Renew only after a refusal — public reads and sockets never get a refusal
   that triggers it.
3. Longer-lived access tokens — simpler; a stolen token works for longer.
4. A grace period on the server for a just-used refresh token — tolerates
   collisions; weakens reuse detection.

## Decision

- Renew one minute before expiry, timed from the token's own lifetime
  (`exp - iat`), so the viewer's clock does not matter. Check again when a tab
  becomes visible or the network returns; retry after 30 s on a passing
  failure.
- If a request is refused as `TOKEN_EXPIRED`, renew and repeat it once. The
  API refuses before doing anything, so nothing can happen twice. It is not
  repeated if the signed-in user has changed meanwhile.
- Every call that spends or clears the cookie (renew, sign out) runs under one
  browser-wide lock (Web Locks API), so tabs take turns.
- Pages must not depend on the token's value: the auction query is keyed by
  viewer, and the auction socket reads the token when it connects.

## Tradeoffs

- Browsers without Web Locks run unguarded.
- If a renewal response is lost (network drop, or leaving the page mid-request)
  the next one is seen as reuse and signs the viewer out. More frequent renewal
  makes this slightly more likely.
- The notification socket reconnects at each renewal, then refetches once.
- Renewals count against the per-IP refresh limit (120 in 15 minutes,
  ADR-0047), about one per tab every 14 minutes.

## Verification

Headless Chrome against the development servers: a refused request was renewed
and repeated; shortened timers renewed without blanking the page or
resubscribing the auction; two tabs renewing at the same instant stayed signed
in with the lock and were signed out with the lock removed.

## Revisit Conditions

- Sign-outs from lost responses show up in practice (option 4).
