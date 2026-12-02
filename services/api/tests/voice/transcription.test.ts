// Transcribing speech, with the model faked: what is accepted, what is sent on,
// and which of the model's words are believed.
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/infrastructure/database/prisma';
import { MAX_AUDIO_BYTES, wavDurationMs } from '../../src/modules/voice/audio';

const app = createApp();
const realFetch = global.fetch;
const email = `test-voice-${Date.now()}@example.com`;
let token = '';
let fetchMock: jest.Mock;

// The same layout apps/web/lib/voice/wav.ts writes.
function wav(ms: number, change: (header: Buffer) => void = () => {}): Buffer {
  const dataBytes = Math.round(ms * 16) * 2;
  const file = Buffer.alloc(44 + dataBytes);
  file.write('RIFF', 0);
  file.writeUInt32LE(36 + dataBytes, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(16_000, 24);
  file.writeUInt32LE(32_000, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(dataBytes, 40);
  change(file);
  return file;
}

const segment = (text: string, change: object = {}) => ({
  text,
  no_speech_prob: 0.01,
  avg_logprob: -0.2,
  compression_ratio: 1.1,
  ...change,
});
const answers = (...segments: object[]) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ segments }), { status: 200 }));

const send = (body: Buffer, type = 'audio/wav') =>
  request(app)
    .post('/api/v1/voice/transcriptions')
    .set('Authorization', `Bearer ${token}`)
    .set('Content-Type', type)
    .send(body);

beforeAll(async () => {
  env.GROQ_API_KEY = 'test-key';
  const password = 'correct-horse-battery';
  await request(app).post('/api/v1/auth/register').send({ email, password, name: 'Voice Test' });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  token = res.body.accessToken as string;
});

beforeEach(() => {
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterAll(async () => {
  global.fetch = realFetch;
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
});

describe('checking the clip', () => {
  it('measures an acceptable one', () => {
    expect(wavDurationMs(wav(1500))).toBe(1500);
  });

  it('refuses other formats, wrong lengths and misleading headers', () => {
    expect(wavDurationMs(wav(100))).toBeNull();
    expect(wavDurationMs(wav(17_000))).toBeNull();
    expect(wavDurationMs(Buffer.from('not audio at all'))).toBeNull();
    expect(wavDurationMs(wav(1000, (h) => h.writeUInt16LE(2, 22)))).toBeNull(); // stereo
    expect(wavDurationMs(wav(1000, (h) => h.writeUInt32LE(48_000, 24)))).toBeNull();
    expect(wavDurationMs(wav(1000, (h) => h.writeUInt32LE(10, 40)))).toBeNull();
  });
});

describe('POST /api/v1/voice/transcriptions', () => {
  it('returns what was said', async () => {
    answers(segment(' Raise by $7'), segment(' up to $500.'));
    const res = await send(wav(2000));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ text: 'Raise by $7 up to $500.' });

    const [url, init] = fetchMock.mock.calls[0] as [string, { body: FormData }];
    expect(url).toBe(`${env.GROQ_BASE_URL}/audio/transcriptions`);
    expect(init.body.get('model')).toBe(env.GROQ_STT_MODEL);
    expect(init.body.get('response_format')).toBe('verbose_json');
    // A command word in the prompt could be echoed back as speech.
    expect(String(init.body.get('prompt'))).not.toMatch(/confirm|stop/i);
  });

  it('drops words the model was not sure it heard', async () => {
    answers(
      segment(' Confirm.', { no_speech_prob: 0.9 }),
      segment(' Stop.', { avg_logprob: -1.5 }),
      segment(' you you you you', { compression_ratio: 3 }),
    );
    expect((await send(wav(1000))).body).toEqual({ text: '' });
  });

  it('refuses a bad clip before spending any quota', async () => {
    for (const res of [
      await send(wav(100)),
      await send(Buffer.from('hello'), 'text/plain'),
      await send(wav(1000), 'application/octet-stream'),
    ]) {
      expect(res.status).toBe(400);
    }
    const big = await send(Buffer.alloc(MAX_AUDIO_BYTES + 1));
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('AUDIO_TOO_LARGE');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('needs a signed-in caller', async () => {
    const res = await request(app).post('/api/v1/voice/transcriptions').set('Content-Type', 'audio/wav').send(wav(1000));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says so plainly when the model is busy, down or answers oddly', async () => {
    fetchMock.mockResolvedValueOnce(new Response('slow down', { status: 429 }));
    expect((await send(wav(1000))).status).toBe(429);
    fetchMock.mockRejectedValueOnce(new Error('network'));
    expect((await send(wav(1000))).status).toBe(503);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ text: 'no segments' }), { status: 200 }));
    const odd = await send(wav(1000));
    expect(odd.status).toBe(503);
    expect(odd.body.error.code).toBe('AI_UNAVAILABLE');
  });
});
