import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/infrastructure/database/prisma';

const app = createApp();

const runId = Date.now();
const testEmails: string[] = [];
const createdAuctionIds: string[] = [];

async function signIn(label: string, role: 'USER' | 'ADMIN' = 'USER') {
  const email = `test-reserve-${runId}-${label}@example.com`;
  testEmails.push(email);
  const password = 'correct-horse-battery';
  await request(app).post('/api/v1/auth/register').send({ email, password, name: 'Reserve Test' });
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date(), role } });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return res.body.accessToken as string;
}

// ADR-0051: the reserve is the seller's confidential minimum.
describe('who receives the reserve price', () => {
  let seller: string;
  let other: string;
  let admin: string;
  let auctionId: string;
  let sellerId: string;

  beforeAll(async () => {
    seller = await signIn('seller');
    other = await signIn('other');
    admin = await signIn('admin', 'ADMIN');
    const created = await request(app)
      .post('/api/v1/auctions')
      .set('Authorization', `Bearer ${seller}`)
      .send({
        title: 'Reserve Test Lot',
        description: 'desc',
        category: 'OTHER',
        condition: 'GOOD',
        startingPriceCents: 1000,
        reservePriceCents: 5000,
      });
    auctionId = created.body.auction.id as string;
    sellerId = created.body.auction.sellerId as string;
    createdAuctionIds.push(auctionId);
    const endTime = new Date(Date.now() + 3_600_000).toISOString();
    await request(app)
      .post(`/api/v1/auctions/${auctionId}/publish`)
      .set('Authorization', `Bearer ${seller}`)
      .send({ endTime });
    await request(app).post(`/api/v1/auctions/${auctionId}/start`).set('Authorization', `Bearer ${seller}`);
  });

  const read = (token?: string) => {
    const req = request(app).get(`/api/v1/auctions/${auctionId}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const listed = async (token?: string) => {
    const req = request(app).get('/api/v1/auctions').query({ sellerId });
    const res = await (token ? req.set('Authorization', `Bearer ${token}`) : req);
    return (res.body.auctions as Record<string, unknown>[]).find((auction) => auction.id === auctionId);
  };

  it('sends it to the seller and to an admin', async () => {
    expect((await read(seller)).body.auction.reservePriceCents).toBe(5000);
    expect((await read(admin)).body.auction.reservePriceCents).toBe(5000);
    expect(await listed(seller)).toHaveProperty('reservePriceCents', 5000);
  });

  // The seller read first, so these are served from the shared cache entry.
  it('withholds it from an anonymous visitor and from another user', async () => {
    for (const token of [undefined, other]) {
      const res = await read(token);
      expect(res.status).toBe(200);
      expect(res.body.auction.title).toBe('Reserve Test Lot');
      expect(res.body.auction).not.toHaveProperty('reservePriceCents');
      const entry = await listed(token);
      expect(entry).toBeDefined();
      expect(entry).not.toHaveProperty('reservePriceCents');
    }
  });

  it('still sends it to the seller after others have read the cached copy', async () => {
    await read();
    expect((await read(seller)).body.auction.reservePriceCents).toBe(5000);
  });
});

afterAll(async () => {
  await prisma.auction.deleteMany({ where: { id: { in: createdAuctionIds } } });
  await prisma.user.deleteMany({ where: { email: { in: testEmails } } });
  await prisma.$disconnect();
});
