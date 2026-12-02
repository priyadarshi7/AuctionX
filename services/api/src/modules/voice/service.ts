import { groqTranscribe, type TranscriptSegment } from '../../infrastructure/ai/groqClient';
import { logger } from '../../infrastructure/observability/logger';
import { aiFailure } from '../ai/failure';

// A person is waiting in a conversation.
const TIMEOUT_MS = 8_000;

// Vocabulary only. It deliberately holds no command words: on noise, Whisper
// can repeat its prompt back, and "confirm" must never be invented.
const PROMPT = 'A bidder at a live auction talks about bids, dollar amounts and their limit.';

// Whisper writes plausible words for silence and noise. These cut-offs are the
// ones the original Whisper decoder uses; tune them against real recordings.
const MAX_NO_SPEECH = 0.6;
const MIN_AVG_LOGPROB = -1;
const MAX_COMPRESSION_RATIO = 2.4; // higher means repeated text

export const isTrustworthy = (segment: TranscriptSegment): boolean =>
  segment.no_speech_prob <= MAX_NO_SPEECH &&
  segment.avg_logprob >= MIN_AVG_LOGPROB &&
  segment.compression_ratio <= MAX_COMPRESSION_RATIO;

// Returns an empty string when nothing was said clearly enough. Neither the
// audio nor the text is stored or logged; the scores are, for tuning.
export async function transcribe(userId: string, wav: Buffer, audioMs: number): Promise<{ text: string }> {
  const startedAt = Date.now();
  try {
    const segments = await groqTranscribe({ wav, prompt: PROMPT, timeoutMs: TIMEOUT_MS });
    const kept = segments.filter(isTrustworthy);
    logger.info(
      {
        userId,
        audioMs: Math.round(audioMs),
        latencyMs: Date.now() - startedAt,
        segments: segments.length,
        kept: kept.length,
        scores: segments.map((s) => [s.no_speech_prob, s.avg_logprob, s.compression_ratio]),
      },
      'voice.transcribed',
    );
    return { text: kept.map((segment) => segment.text).join('').trim().slice(0, 300) };
  } catch (err) {
    throw aiFailure(err);
  }
}
