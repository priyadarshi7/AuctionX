import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { createRequireTrustedOrigin } from '../../middleware/csrf';
import { env } from '../../config/env';
import {
  authRateLimit,
  forgotPasswordEmailRateLimit,
  forgotPasswordIpRateLimit,
  googleSignInRateLimit,
  refreshRateLimit,
  resendVerificationRateLimit,
} from '../../middleware/rateLimit';
import {
  googleCallback,
  googleSession,
  googleSessionSchema,
  googleStart,
  providers,
} from './google.controller';
import { validateBody } from '../../middleware/validate';
import {
  deleteAccountHandler,
  forgotPassword,
  login,
  logout,
  me,
  refresh,
  register,
  resendVerificationHandler,
  resetPasswordHandler,
  verifyEmailHandler,
} from './controller';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './schema';

export const authRoutes = Router();

// Only actually enforces in production — SameSite=Lax (dev/test) is
// already a complete CSRF defense on its own (middleware/csrf.ts). Applied
// to /refresh and /logout specifically: the two endpoints whose only
// credential is the ambient refresh cookie, not a request body the caller
// had to know (unlike /login's email+password).
const requireTrustedOrigin = createRequireTrustedOrigin(env.FRONTEND_URL, env.NODE_ENV === 'production');

// authRateLimit stacks on top of the global apiRateLimit already applied in
// app.ts — these routes are pre-authentication by nature (no identity to key
// by), so they need their own strict, IP-keyed ceiling regardless of the
// generous authenticated-user quota the global limiter would otherwise give
// out (Section 30: "Login: strict"). /refresh has a looser one (ADR-0047).
authRoutes.post('/register', authRateLimit, validateBody(registerSchema), register);
authRoutes.post('/login', authRateLimit, validateBody(loginSchema), login);
authRoutes.post('/refresh', refreshRateLimit, requireTrustedOrigin, refresh);
authRoutes.post('/logout', requireTrustedOrigin, logout);

// Google sign-in (ADR-0048). The first two are page navigations; the last is
// the web app trading the one-time code for a session.
authRoutes.get('/providers', providers);
authRoutes.get('/google', googleSignInRateLimit, googleStart);
authRoutes.get('/google/callback', googleSignInRateLimit, googleCallback);
authRoutes.post(
  '/google/session',
  googleSignInRateLimit,
  requireTrustedOrigin,
  validateBody(googleSessionSchema),
  googleSession,
);

authRoutes.get('/me', authenticate, me);
// No dedicated rate limiter — self-only, destructive-but-rare (the global
// apiRateLimit already applied to /api/v1/* in app.ts is enough).
authRoutes.delete('/me', authenticate, deleteAccountHandler);

// Both rate limiters run before validation, same as the other auth routes —
// protects against payload-varying spam too, not just well-formed requests.
authRoutes.post(
  '/forgot-password',
  forgotPasswordIpRateLimit,
  forgotPasswordEmailRateLimit,
  validateBody(forgotPasswordSchema),
  forgotPassword,
);
authRoutes.post(
  '/reset-password',
  authRateLimit,
  validateBody(resetPasswordSchema),
  resetPasswordHandler,
);

authRoutes.post(
  '/verify-email',
  authRateLimit,
  validateBody(verifyEmailSchema),
  verifyEmailHandler,
);
authRoutes.post(
  '/resend-verification',
  authenticate,
  resendVerificationRateLimit,
  resendVerificationHandler,
);
