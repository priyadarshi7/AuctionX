# 0048 — Sign in with Google

## Context

Sign-in was email and password only (ADR-0002, ADR-0003). A multi-provider
account table was deferred until a second method was actually wanted.

## Problem

Let people sign in with Google without changing how sessions, roles or bidding
work, without opening a way into other people's accounts, and across a web app
and API on different sites.

## Options Considered

1. **Authorization-code flow with PKCE, on our API** — standard OpenID Connect,
   our own button, no third-party script. More code; needs a client secret.
2. **Google's button, posting an ID token** — less code; we would have to
   verify signatures against Google's keys and load Google's script.
3. **A hosted auth service** — quick for many providers; replaces much of the
   existing auth and adds an outside dependency.

## Decision

Option 1, using `fetch` and the existing `jsonwebtoken`; no new dependency.

- **Google proves identity, we issue the session.** After the callback the same
  access and refresh tokens are issued as for password login.
- **Checks:** `state` (ties the callback to this browser), PKCE, `nonce`, and
  the ID token's issuer, audience and expiry. Its signature is not verified
  because it is read directly from Google's token endpoint over TLS (OpenID
  Connect Core §3.1.3.7).
- **Handoff:** the callback redirects to the web app with a single-use code
  (Redis, 60 s) that the web app trades for a session. The code is bound to a
  secret held by the tab that started the flow. A cookie set during the
  redirect alone would not reach the web app in browsers that partition or
  block third-party cookies.
- **Data:** `oauth_accounts` keyed by (`provider`, Google's `sub`);
  `users.passwordHash` becomes nullable. A Google-only user can set a password
  through "forgot password".
- **Matching an existing account**, only when Google says the email is
  verified:

  | Existing account | Action |
  |---|---|
  | none | create it, verified |
  | verified email | link |
  | never verified | link, remove the password, revoke sessions and emailed links |
  | suspended or banned | refuse, link nothing |

  The third row stops someone who registered your address first from keeping
  access.

## Tradeoffs

- Linking to a verified account trusts Google's `email_verified`. For addresses
  Google does not host (not Gmail or Workspace) that proof can be old: a former
  holder of an address could still have a Google account for it. Tightening
  this means requiring the password before linking such addresses.
- In the third row, an access token already issued to the earlier registrant
  stays valid until it expires (15 minutes).
- Google sign-in needs Redis; password sign-in does not.
- The refresh cookie is still cross-site, so browsers that block third-party
  cookies lose the session on reload, for both sign-in methods. A shared parent
  domain for web and API would fix it.
- There is no screen to unlink Google yet.

## Consequences

- Production needs the `20261128000000_google_sign_in` migration and the two
  `GOOGLE_` variables. Without the variables the button is hidden.
- Request logs no longer record `set-cookie`, redirect `location` or the
  callback's query string. `set-cookie` had been logging refresh tokens.

## Revisit Conditions

- A second provider.
- Web and API move under one domain (the handoff could be simplified).
