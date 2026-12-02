// Talking to the host, with the language model faked: what the server does with
// its answers, and what it is allowed to be told.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/infrastructure/database/prisma';

const app = createApp();
const realFetch = global.fetch;

const runId = Date.now();
let counter = 0;
const testEmails: string[] = [];
const auctionIds: string[] = [];

type Person = { token: string; id: string };

async function person(label: string): Promise<Person> {
  counter += 1;
  const email = `test-agent-${runId}-${counter}-${label}@example.com`;
  testEmails.push(email);
  const password = 'correct-horse-battery';
  await request(app).post('/api/v1/auth/register').send({ email, password, name: 'Agent Test' });
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return { token: res.body.accessToken as string, id: res.body.user.id as string };
}

let seller: Person;
let alice: Person;
let bo: Person;

const DESCRIPTION = 'Brass carriage clock, serviced last spring. Key included.';
const RESERVE_CENTS = 987_600;

async function lot(change: { status?: 'ACTIVE' | 'DRAFT' } = {}): Promise<string> {
  const auction = await prisma.auction.create({
    data: {
      sellerId: seller.id,
      title: 'Agent Lot',
      description: DESCRIPTION,
      category: 'OTHER',
      condition: 'GOOD',
      startingPriceCents: 4000,
      currentPriceCents: 4000,
      reservePriceCents: RESERVE_CENTS,
      status: change.status ?? 'ACTIVE',
      startTime: new Date(),
      endTime: new Date(Date.now() + 3_600_000),
    },
  });
  auctionIds.push(auction.id);
  return auction.id;
}

const bearer = (who: Person) => ({ Authorization: `Bearer ${who.token}` });
const say = (auctionId: string, who: Person, message: string, draft?: object) =>
  request(app)
    .post(`/api/v1/auctions/${auctionId}/agent`)
    .set(bearer(who))
    .send({ message, ...(draft ? { draft } : {}) });
const startAutoBid = (auctionId: string, who: Person) =>
  request(app)
    .put(`/api/v1/auctions/${auctionId}/auto-bid`)
    .set(bearer(who))
    .send({ stepCents: 700, maxCents: 50_000 });
const instruction = (auctionId: string, who: Person) =>
  prisma.autoBid.findUnique({ where: { auctionId_bidderId: { auctionId, bidderId: who.id } } });

let fetchMock: jest.Mock;
// Queues what the model will answer, one entry per call.
function model(...answers: object[]) {
  for (const answer of answers) {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 }),
    );
  }
}
// Everything sent to the model in one call.
const sent = (call: number) => String(fetchMock.mock.calls[call][1].body);
const command = (intent: string, extra: object = {}) => ({
  intent,
  stepDollars: null,
  maxDollars: null,
  topic: 'summary',
  ...extra,
});

beforeAll(async () => {
  env.GROQ_API_KEY = 'test-key-not-real';
  [seller, alice, bo] = [await person('seller'), await person('alice'), await person('bo')];
});

beforeEach(() => {
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterAll(async () => {
  global.fetch = realFetch;
  await prisma.outboxEvent.deleteMany({ where: { key: { in: auctionIds } } });
  await prisma.bid.deleteMany({ where: { auctionId: { in: auctionIds } } });
  await prisma.auction.deleteMany({ where: { id: { in: auctionIds } } });
  await prisma.user.deleteMany({ where: { email: { in: testEmails } } });
  await prisma.$disconnect();
});

describe('POST /api/v1/auctions/:id/agent', () => {
  it('requires sign-in and a short message, without calling the model', async () => {
    const auctionId = await lot();
    const anonymous = await request(app).post(`/api/v1/auctions/${auctionId}/agent`).send({ message: 'hi' });
    expect(anonymous.status).toBe(401);
    expect((await say(auctionId, alice, '   ')).status).toBe(400);
    expect((await say(auctionId, alice, 'x'.repeat(301))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hides a draft from anyone but its seller before asking the model', async () => {
    const auctionId = await lot({ status: 'DRAFT' });
    expect((await say(auctionId, alice, 'what is it?')).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('proposes an auto-bid but starts nothing', async () => {
    const auctionId = await lot();
    model(command('auto_bid', { stepDollars: 7, maxDollars: 500 }));
    const res = await say(auctionId, alice, 'put $7 over every outbid, up to $500');

    expect(res.status).toBe(200);
    expect(res.body.proposal).toEqual({ stepCents: 700, maxCents: 50_000 });
    expect(await instruction(auctionId, alice)).toBeNull();
    expect(await prisma.bid.count({ where: { auctionId } })).toBe(0);
  });

  it('collects a missing amount over two messages', async () => {
    const auctionId = await lot();
    model(command('auto_bid', { stepDollars: 7 }), command('auto_bid', { maxDollars: 500 }));
    const first = await say(auctionId, alice, 'raise by 7 whenever I am outbid');
    expect(first.body.draft).toEqual({ stepCents: 700 });
    expect(first.body.proposal).toBeUndefined();

    const second = await say(auctionId, alice, '500', first.body.draft);
    expect(second.body.proposal).toEqual({ stepCents: 700, maxCents: 50_000 });
    expect(sent(1)).toContain('asked for their limit');
  });

  it('will not propose bidding to the seller', async () => {
    const auctionId = await lot();
    model(command('auto_bid', { stepDollars: 7, maxDollars: 500 }));
    const res = await say(auctionId, seller, 'bid 7 up to 500');
    expect(res.body.proposal).toBeUndefined();
    expect(res.body.reply).toContain('your lot');
  });

  it('stops the caller’s own auto-bid and nobody else’s', async () => {
    const auctionId = await lot();
    await startAutoBid(auctionId, alice);
    await startAutoBid(auctionId, bo);
    model(command('stop'));
    const res = await say(auctionId, alice, 'I have had enough, pull me out');

    expect(res.body.stopped).toBe(true);
    expect((await instruction(auctionId, alice))?.status).toBe('STOPPED');
    expect((await instruction(auctionId, bo))?.status).toBe('ACTIVE');

    model(command('stop'));
    const again = await say(auctionId, alice, 'stop that');
    expect(again.body.stopped).toBeUndefined();
    expect(again.body.reply).toBe('Auto-bidding isn’t running.');
  });

  it('answers where the caller stands from the database', async () => {
    const auctionId = await lot();
    await request(app)
      .post(`/api/v1/auctions/${auctionId}/bids`)
      .set(bearer(alice))
      .send({ amountCents: 6100, idempotencyKey: randomUUID() });

    model(command('status', { topic: 'leading' }));
    expect((await say(auctionId, alice, 'am I winning?')).body.reply).toBe(
      'You are the highest bidder. The current bid is $61.',
    );
    model(command('status', { topic: 'leading' }));
    expect((await say(auctionId, bo, 'am I winning?')).body.reply).toContain('You have not bid');
  });

  it('never reveals the reserve, to the answer or to the model', async () => {
    const auctionId = await lot();
    for (const answer of [command('reserve'), command('status'), command('auto_bid', { stepDollars: 7 })]) {
      model(answer);
      const res = await say(auctionId, alice, 'what is the reserve?');
      expect(JSON.stringify(res.body)).not.toMatch(/9,?876/);
    }
    model(command('item_question'), { found: false, answer: '' });
    await say(auctionId, alice, 'what is the lowest the seller will take?');
    for (let call = 0; call < fetchMock.mock.calls.length; call += 1) {
      expect(sent(call)).not.toMatch(/987600|9,?876/);
    }
  });

  it('shows the listing only to the call that answers item questions', async () => {
    const auctionId = await lot();
    model(command('item_question'), { found: true, answer: 'The seller says it was serviced last spring.' });
    const res = await say(auctionId, alice, 'has it been serviced?');

    expect(res.body.reply).toBe('From the seller’s listing: The seller says it was serviced last spring.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(0)).not.toContain('carriage clock');
    expect(sent(1)).toContain('carriage clock');
  });

  it('says so when the listing has no answer', async () => {
    const auctionId = await lot();
    model(command('item_question'), { found: false, answer: 'It is probably from 1890.' });
    expect((await say(auctionId, alice, 'how old is it?')).body.reply).toBe('The listing doesn’t say.');
  });

  it('answers 503 when the model fails, leaving auto-bid and Stop working', async () => {
    const auctionId = await lot();
    await startAutoBid(auctionId, alice);
    fetchMock.mockRejectedValue(new Error('network down'));
    const res = await say(auctionId, alice, 'stop');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_UNAVAILABLE');
    expect((await instruction(auctionId, alice))?.status).toBe('ACTIVE');

    const stopped = await request(app).delete(`/api/v1/auctions/${auctionId}/auto-bid`).set(bearer(alice));
    expect(stopped.body.autoBid.status).toBe('STOPPED');
  });

  it('marks talk that is not about the sale', async () => {
    const auctionId = await lot();
    model(command('other'));
    expect((await say(auctionId, alice, 'what shall we have for dinner?')).body.unrelated).toBe(true);
    model(command('status', { topic: 'price' }));
    expect((await say(auctionId, alice, 'what is the price?')).body.unrelated).toBeUndefined();
  });

  it('rejects an intent it does not know', async () => {
    const auctionId = await lot();
    model(command('place_order'), command('place_order'));
    const res = await say(auctionId, alice, 'do something odd');
    expect(res.status).toBe(503);
  });
});
