import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { GOOGLE_TOKEN_URL, pkceChallenge, randomToken } from '../../src/infrastructure/auth/googleOAuth';
import { prisma } from '../../src/infrastructure/database/prisma';

const app = createApp();
const runId = Date.now();
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const testEmails: string[] = [];
const realFetch = global.fetch;

function uniqueEmail(label: string): string {
  const email = `test-google-${runId}-${label}@example.com`.toLowerCase();
  testEmails.push(email);
  return email;
}

type Claims = Record<string, unknown>;

// Stands in for Google's token endpoint. The ID token's signature is never
// checked in this flow, so any key will do.
function fakeGoogle(claims: Claims | null) {
  const spy = jest.fn(async (url: unknown, _init?: { body?: unknown }) => {
    expect(url).toBe(GOOGLE_TOKEN_URL);
    return claims
      ? new Response(JSON.stringify({ id_token: jwt.sign(claims, 'test-only') }), { status: 200 })
      : new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
  });
  global.fetch = spy as unknown as typeof fetch;
  return spy;
}

// Runs start -> Google -> callback the way a browser would.
async function signInWithGoogle(profile: Claims, tamper: { state?: string; claims?: Claims } = {}) {
  const verifier = randomToken();
  const start = await request(app).get('/api/v1/auth/google').query({ challenge: pkceChallenge(verifier) });
  const authorize = new URL(start.headers.location as string);
  const cookie = ([] as string[]).concat(start.headers['set-cookie'] ?? []);

  const tokenCall = fakeGoogle({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: authorize.searchParams.get('nonce'),
    email_verified: true,
    ...profile,
    ...tamper.claims,
  });
  const callback = await request(app)
    .get('/api/v1/auth/google/callback')
    .set('Cookie', cookie)
    .query({ code: 'google-code', state: tamper.state ?? authorize.searchParams.get('state') });

  const location = new URL(callback.headers.location as string);
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  return { start, authorize, callback, location, code, verifier, tokenCall };
}

const redeem = (code: string | null, verifier: string) =>
  request(app).post('/api/v1/auth/google/session').send({ code, verifier });

beforeAll(() => {
  env.GOOGLE_CLIENT_ID = CLIENT_ID;
  env.GOOGLE_CLIENT_SECRET = 'test-secret';
});

afterEach(() => {
  global.fetch = realFetch;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: testEmails } } });
  await prisma.$disconnect();
});

describe('Google sign-in: starting', () => {
  it('sends the browser to Google with state, nonce and PKCE, and remembers them', async () => {
    const { start, authorize } = await signInWithGoogle({ sub: `s-start-${runId}`, email: uniqueEmail('start') });

    expect(start.status).toBe(302);
    expect(authorize.origin).toBe('https://accounts.google.com');
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(authorize.searchParams.get('redirect_uri')).toMatch(/\/api\/v1\/auth\/google\/callback$/);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('state')).toBeTruthy();
    expect(authorize.toString()).not.toContain('test-secret');
    const cookie = String(start.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('is switched off without credentials', async () => {
    env.GOOGLE_CLIENT_ID = undefined;
    try {
      expect((await request(app).get('/api/v1/auth/providers')).body).toEqual({ google: false });
      const start = await request(app).get('/api/v1/auth/google').query({ challenge: pkceChallenge('x') });
      expect(start.headers.location).toBe(`${env.FRONTEND_URL}/login?error=google_unavailable`);
    } finally {
      env.GOOGLE_CLIENT_ID = CLIENT_ID;
    }
  });
});

describe('Google sign-in: signing in', () => {
  it('creates a verified account and gives a session, once per code', async () => {
    const email = uniqueEmail('new');
    const { code, verifier, location, tokenCall } = await signInWithGoogle({
      sub: `s-new-${runId}`,
      email,
      name: 'New Person',
    });
    expect(location.pathname).toBe('/auth/google');
    // The PKCE verifier and secret go to Google's token endpoint.
    const sent = tokenCall.mock.calls[0]?.[1]?.body as URLSearchParams;
    expect(sent.get('code_verifier')).toBeTruthy();
    expect(sent.get('client_secret')).toBe('test-secret');

    const session = await redeem(code, verifier);
    expect(session.status).toBe(200);
    expect(session.body.user).toMatchObject({ email, name: 'New Person', role: 'USER' });
    expect(session.body.user.emailVerifiedAt).not.toBeNull();
    expect(session.body.user.passwordHash).toBeUndefined();
    expect(String(session.headers['set-cookie'])).toMatch(/refreshToken=/);

    const again = await redeem(code, verifier);
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('INVALID_SIGN_IN_CODE');
  });

  it('recognises a returning user by Google id, even if their email changed', async () => {
    const email = uniqueEmail('returning');
    const sub = `s-returning-${runId}`;
    const first = await signInWithGoogle({ sub, email });
    const firstSession = await redeem(first.code, first.verifier);

    const second = await signInWithGoogle({ sub, email: uniqueEmail('returning-changed') });
    const secondSession = await redeem(second.code, second.verifier);

    expect(secondSession.body.user.id).toBe(firstSession.body.user.id);
    expect(secondSession.body.user.email).toBe(email);
  });

  it('does not let another browser use the code', async () => {
    const { code, verifier } = await signInWithGoogle({ sub: `s-stolen-${runId}`, email: uniqueEmail('stolen') });

    expect((await redeem(code, randomToken())).status).toBe(401);
    // A failed attempt destroys the code too.
    expect((await redeem(code, verifier)).status).toBe(401);
  });

  it('refuses password sign-in for an account that has no password', async () => {
    const email = uniqueEmail('nopassword');
    await signInWithGoogle({ sub: `s-nopassword-${runId}`, email });

    const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'anything-at-all' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('Google sign-in: existing accounts', () => {
  const password = 'correct-horse-battery';
  const register = (email: string) =>
    request(app).post('/api/v1/auth/register').send({ email, password, name: 'Registered' });
  const login = (email: string) => request(app).post('/api/v1/auth/login').send({ email, password });

  it('links to a verified account and keeps its password', async () => {
    const email = uniqueEmail('verified');
    const registered = await register(email);
    await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });

    const flow = await signInWithGoogle({ sub: `s-verified-${runId}`, email: email.toUpperCase() });
    const session = await redeem(flow.code, flow.verifier);

    expect(session.body.user.id).toBe(registered.body.user.id);
    expect(session.body.user.name).toBe('Registered');
    expect((await login(email)).status).toBe(200);
  });

  it('takes over a never-verified account: old password and sessions stop working', async () => {
    const email = uniqueEmail('squatted');
    // Someone registers an address that is not theirs, and signs in.
    const registered = await register(email);
    const intruder = await login(email);
    expect(intruder.status).toBe(200);

    const flow = await signInWithGoogle({ sub: `s-squatted-${runId}`, email, name: 'Real Owner' });
    const owner = await redeem(flow.code, flow.verifier);

    expect(owner.body.user.id).toBe(registered.body.user.id);
    expect(owner.body.user.name).toBe('Real Owner');
    expect((await login(email)).status).toBe(401);
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', ([] as string[]).concat(intruder.headers['set-cookie'] ?? []));
    expect(refresh.status).toBe(401);
  });

  it('will not match an email Google has not verified', async () => {
    const email = uniqueEmail('unverified-google');
    await register(email);

    const flow = await signInWithGoogle({ sub: `s-unverified-${runId}`, email, email_verified: false });

    expect(flow.location.search).toBe('?error=google_unverified');
    expect(await prisma.oAuthAccount.count({ where: { user: { email } } })).toBe(0);
    expect((await login(email)).status).toBe(200);
  });

  it('refuses a suspended account without linking it', async () => {
    const email = uniqueEmail('suspended');
    await register(email);
    await prisma.user.update({ where: { email }, data: { status: 'SUSPENDED' } });

    const flow = await signInWithGoogle({ sub: `s-suspended-${runId}`, email });

    expect(flow.location.search).toBe('?error=account_disabled');
    expect(await prisma.oAuthAccount.count({ where: { user: { email } } })).toBe(0);
  });
});

describe('Google sign-in: forged or broken callbacks', () => {
  it('rejects a state that does not match, without calling Google', async () => {
    const flow = await signInWithGoogle(
      { sub: `s-state-${runId}`, email: uniqueEmail('state') },
      { state: 'someone-elses-state' },
    );
    expect(flow.location.search).toBe('?error=google_failed');
    expect(flow.tokenCall).not.toHaveBeenCalled();
  });

  it('rejects a callback this browser never started', async () => {
    const res = await request(app).get('/api/v1/auth/google/callback').query({ code: 'c', state: 's' });
    expect(res.headers.location).toBe(`${env.FRONTEND_URL}/login?error=google_failed`);
  });

  it.each([
    ['another application', { aud: 'someone-else.apps.googleusercontent.com' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['a replayed nonce', { nonce: 'old-nonce' }],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 60 }],
  ])('rejects an ID token for %s', async (_name, claims) => {
    const email = uniqueEmail(`claims-${Object.keys(claims)[0]}`);
    const flow = await signInWithGoogle({ sub: `s-${Object.keys(claims)[0]}-${runId}`, email }, { claims });

    expect(flow.location.search).toBe('?error=google_failed');
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it('reports a cancelled consent screen', async () => {
    const verifier = randomToken();
    const start = await request(app).get('/api/v1/auth/google').query({ challenge: pkceChallenge(verifier) });
    const res = await request(app)
      .get('/api/v1/auth/google/callback')
      .set('Cookie', ([] as string[]).concat(start.headers['set-cookie'] ?? []))
      .query({ error: 'access_denied' });
    expect(res.headers.location).toBe(`${env.FRONTEND_URL}/login?error=google_cancelled`);
  });
});
