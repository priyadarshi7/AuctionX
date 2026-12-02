// Checks an uploaded clip before it costs any model quota (ADR-0054). Only
// the one format the web app produces is accepted: 16 kHz, 16-bit, mono PCM
// WAV (apps/web/lib/voice/wav.ts), so its length follows from its size.
const HEADER_BYTES = 44;
const BYTES_PER_SECOND = 16_000 * 2;

export const MIN_AUDIO_MS = 200;
export const MAX_AUDIO_MS = 16_000;
export const MAX_AUDIO_BYTES = HEADER_BYTES + (MAX_AUDIO_MS / 1000) * BYTES_PER_SECOND;

// The clip's length in milliseconds, or null if it is not acceptable.
export function wavDurationMs(file: Buffer): number | null {
  if (file.length <= HEADER_BYTES || file.length > MAX_AUDIO_BYTES) return null;
  const dataBytes = file.length - HEADER_BYTES;
  const valid =
    file.toString('latin1', 0, 4) === 'RIFF' &&
    file.toString('latin1', 8, 16) === 'WAVEfmt ' &&
    file.readUInt32LE(16) === 16 &&
    file.readUInt16LE(20) === 1 && // PCM
    file.readUInt16LE(22) === 1 && // mono
    file.readUInt32LE(24) === 16_000 &&
    file.readUInt16LE(34) === 16 &&
    file.toString('latin1', 36, 40) === 'data' &&
    // A header that lies about the length could hide a longer clip.
    file.readUInt32LE(40) === dataBytes &&
    dataBytes % 2 === 0;
  if (!valid) return null;
  const ms = (dataBytes / BYTES_PER_SECOND) * 1000;
  return ms < MIN_AUDIO_MS ? null : ms;
}
