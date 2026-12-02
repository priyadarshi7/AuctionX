import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/infrastructure/database/prisma';
import { runAutoBid, runAutoBidsOnce } from '../../src/modules/autobids/engine';
import { findLiveAutoBids } from '../../src/modules/autobids/repository';

const app = createApp();

const runId = Date.now();
let counter = 0;
const testEmails: string[] = [];
const auctionIds: string[] = [];

type Person = { token: string; id: string };

async function person(label: string, verified = true): Promise<Person> {
  counter += 1;
  const email = `test-autobid-${runId}-${counter}-${label}@example.com`;
  testEmails.push(email);
  const password = 'correct-horse-battery';
  await request(app).post('/api/v1/auth/register').send({ email, password, name: 'Auto Bid Test' });
  if (verified) await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return { token: res.body.accessToken as string, id: res.body.user.id as string };
}

let seller: Person;
let alice: Person;
let bo: Person;
let carol: Person;

async function lot(startingPriceCents = 4000): Promise<string> {
  const auction = await prisma.auction.create({
    data: {
      sellerId: seller.id,
      title: 'Auto Bid Lot',
      description: 'desc',
      category: 'OTHER',
      condition: 'GOOD',
      startingPriceCents,
      currentPriceCents: startingPriceCents,
      status: 'ACTIVE',
      startTime: new Date(),
      endTime: new Date(Date.now() + 3_600_000),
    },
  });
  auctionIds.push(auction.id);
  return auction.id;
}

const url = (auctionId: string) => `/api/v1/auctions/${auctionId}/auto-bid`;
const bearer = (who: Person) => ({ Authorization: `Bearer ${who.token}` });
const start = (auctionId: string, who: Person, stepCents: number, maxCents: number) =>
  request(app).put(url(auctionId)).set(bearer(who)).send({ stepCents, maxCents });
const stop = (auctionId: string, who: Person) => request(app).delete(url(auctionId)).set(bearer(who));
const status = async (auctionId: string, who: Person) =>
  (await request(app).get(url(auctionId)).set(bearer(who))).body.autoBid;
const manualBid = (auctionId: string, who: Person, amountCents: number) =>
  request(app)
    .post(`/api/v1/auctions/${auctionId}/bids`)
    .set(bearer(who))
    .send({ amountCents, idempotencyKey: randomUUID() });

const live = async (auctionId: string) => (await findLiveAutoBids()).filter((row) => row.auctionId === auctionId);
// One worker scan, limited to this test's auction.
async function scan(auctionId: string) {
  for (const row of await live(auctionId)) await runAutoBid(row);
}
const bids = (auctionId: string) =>
  prisma.bid.findMany({ where: { auctionId }, orderBy: { amountCents: 'asc' } });
const amounts = async (auctionId: string) => (await bids(auctionId)).map((bid) => bid.amountCents);

beforeAll(async () => {
  [seller, alice, bo, carol] = [await person('seller'), await person('alice'), await person('bo'), await person('carol')];
});

afterAll(async () => {
  await prisma.outboxEvent.deleteMany({ where: { key: { in: auctionIds } } });
  await prisma.bid.deleteMany({ where: { auctionId: { in: auctionIds } } });
  await prisma.auction.deleteMany({ where: { id: { in: auctionIds } } });
  await prisma.user.deleteMany({ where: { email: { in: testEmails } } });
  await prisma.$disconnect();
});

describe('starting and stopping', () => {
  it('requires a signed-in, verified bidder who is not the seller', async () => {
    const auctionId = await lot();
    expect((await request(app).put(url(auctionId)).send({ stepCents: 700, maxCents: 50000 })).status).toBe(401);
    expect((await start(auctionId, seller, 700, 50000)).status).toBe(403);
    const unverified = await person('unverified', false);
    const refused = await start(auctionId, unverified, 700, 50000);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('rejects a step under $1 and a limit with no room for one bid', async () => {
    const auctionId = await lot(4000);
    expect((await start(auctionId, alice, 99, 50000)).status).toBe(400);
    expect((await start(auctionId, alice, 700, 4699)).status).toBe(400);
    expect((await start(auctionId, alice, 700, 4700)).status).toBe(200);
  });

  it('rejects an auction that is not running', async () => {
    const auctionId = await lot();
    await prisma.auction.update({ where: { id: auctionId }, data: { status: 'ENDED' } });
    const res = await start(auctionId, alice, 700, 50000);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AUCTION_NOT_ACTIVE');
  });

  it('shows the instruction to its owner only', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    expect(await status(auctionId, alice)).toMatchObject({ stepCents: 700, maxCents: 50000, status: 'ACTIVE' });
    expect(await status(auctionId, bo)).toBeNull();
    expect(await status(auctionId, seller)).toBeNull();
    expect((await request(app).get(url(auctionId))).status).toBe(401);
    // Stopping "mine" cannot stop somebody else's.
    await stop(auctionId, bo);
    expect((await status(auctionId, alice)).status).toBe('ACTIVE');
  });

  it('places no bid once stopped, and stopping twice is harmless', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    expect((await stop(auctionId, alice)).body.autoBid.status).toBe('STOPPED');
    expect((await stop(auctionId, alice)).status).toBe(200);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([]);
  });
});

describe('bidding', () => {
  it('bids when not leading, waits while leading, and answers each outbid until the limit', async () => {
    const auctionId = await lot(4000);
    await start(auctionId, alice, 700, 7000);

    await scan(auctionId);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4700]);

    expect((await manualBid(auctionId, bo, 5200)).status).toBe(201);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4700, 5200, 5900]);

    // 6400 + 700 = 7100, over the 7000 limit: no smaller last bid.
    await manualBid(auctionId, bo, 6400);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4700, 5200, 5900, 6400]);
    expect(await status(auctionId, alice)).toMatchObject({
      status: 'LIMIT_REACHED',
      bidsPlaced: 2,
      lastBidAmountCents: 5900,
    });
  });

  it('works through the worker entry point', async () => {
    const auctionId = await lot(1000);
    await start(auctionId, alice, 500, 1500);
    await runAutoBidsOnce();
    expect(await amounts(auctionId)).toEqual([1500]);
  });

  it('waits through a pause and bids after the auction resumes', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    await prisma.auction.update({ where: { id: auctionId }, data: { status: 'PAUSED' } });
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([]);
    expect((await status(auctionId, alice)).status).toBe('ACTIVE');

    await prisma.auction.update({ where: { id: auctionId }, data: { status: 'ACTIVE' } });
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4700]);
  });

  it('finishes when the auction ends', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    await prisma.auction.update({ where: { id: auctionId }, data: { status: 'ENDED', endedAt: new Date() } });
    await scan(auctionId);
    expect((await status(auctionId, alice)).status).toBe('ENDED');
  });

  it('gives up if the account may no longer bid', async () => {
    const auctionId = await lot();
    const suspended = await person('suspended');
    await start(auctionId, suspended, 700, 50000);
    await prisma.user.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } });
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([]);
    expect((await status(auctionId, suspended)).status).toBe('FAILED');
  });
});

describe('races', () => {
  it('abandons a bid when Stop lands between the decision and the bid', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    const [seen] = await live(auctionId);
    await stop(auctionId, alice);
    await runAutoBid(seen!);
    expect(await amounts(auctionId)).toEqual([]);
    expect(await status(auctionId, alice)).toMatchObject({ status: 'STOPPED', bidsPlaced: 0 });
  });

  it('abandons a bid decided on terms that have since been replaced', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    const [seen] = await live(auctionId);
    await start(auctionId, alice, 100, 4200);
    await runAutoBid(seen!);
    expect(await amounts(auctionId)).toEqual([]);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4100]);
  });

  it('recalculates when the price moves under it, even though its old amount would still be accepted', async () => {
    const auctionId = await lot(4000);
    await start(auctionId, alice, 700, 50000);
    const [seen] = await live(auctionId);
    await manualBid(auctionId, bo, 4001);

    await runAutoBid(seen!); // would bid 4700: only 699 over the new price
    expect(await amounts(auctionId)).toEqual([4001]);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4001, 4701]);
  });

  it('does not outbid its owner’s own manual bid', async () => {
    const auctionId = await lot(4000);
    await start(auctionId, alice, 700, 50000);
    const [seen] = await live(auctionId);
    await manualBid(auctionId, alice, 4100);
    await runAutoBid(seen!);
    await scan(auctionId);
    expect(await amounts(auctionId)).toEqual([4100]);
  });

  it('places one bid when two workers act on the same moment', async () => {
    const auctionId = await lot();
    await start(auctionId, alice, 700, 50000);
    const [seen] = await live(auctionId);
    await Promise.all(Array.from({ length: 8 }, () => runAutoBid(seen!)));
    expect(await amounts(auctionId)).toEqual([4700]);
    expect((await status(auctionId, alice)).bidsPlaced).toBe(1);
  });

  it('settles a duel between two agents without either passing its limit', async () => {
    const auctionId = await lot(1000);
    await start(auctionId, alice, 700, 6000);
    await start(auctionId, bo, 500, 8000);
    for (let round = 0; round < 40 && (await live(auctionId)).length === 2; round += 1) await scan(auctionId);

    const history = await bids(auctionId);
    const winner = history[history.length - 1]!;
    expect(winner.bidderId).toBe(bo.id);
    for (const [index, bid] of history.entries()) {
      const previous = index === 0 ? 1000 : history[index - 1]!.amountCents;
      expect(bid.amountCents - previous).toBe(bid.bidderId === alice.id ? 700 : 500);
      expect(bid.amountCents).toBeLessThanOrEqual(bid.bidderId === alice.id ? 6000 : 8000);
      if (index > 0) expect(bid.bidderId).not.toBe(history[index - 1]!.bidderId);
    }
    expect((await status(auctionId, alice)).status).toBe('LIMIT_REACHED');
    expect((await status(auctionId, bo)).status).toBe('ACTIVE');
  });

  it('keeps every agent bid exactly one step above the bid before it while people bid at the same time', async () => {
    const auctionId = await lot(1000);
    await start(auctionId, alice, 700, 1_000_000);
    for (let round = 1; round <= 8; round += 1) {
      const price = (await prisma.auction.findUniqueOrThrow({ where: { id: auctionId } })).currentPriceCents;
      await Promise.all([
        scan(auctionId),
        manualBid(auctionId, bo, price + 100),
        manualBid(auctionId, carol, price + 900),
        scan(auctionId),
      ]);
    }
    await scan(auctionId);

    const history = await bids(auctionId);
    const agentBids = history.filter((bid) => bid.bidderId === alice.id);
    expect(agentBids.length).toBeGreaterThan(0);
    for (const bid of agentBids) {
      const index = history.indexOf(bid);
      const previous = index === 0 ? 1000 : history[index - 1]!.amountCents;
      expect(bid.amountCents - previous).toBe(700);
    }
    expect(history[history.length - 1]!.bidderId).toBe(alice.id);
    expect((await status(auctionId, alice)).bidsPlaced).toBe(agentBids.length);
  });
});
