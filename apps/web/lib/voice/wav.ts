// Wraps the detector's audio in a WAV file (ADR-0054): a 44-byte header
// followed by 16-bit samples. Uncompressed, so about 32 KB per second at
// 16 kHz, and identical in every browser. No imports, so it can be tested
// directly.

export const SAMPLE_RATE = 16_000;
export const WAV_HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;

// `samples` are mono, between -1 and 1.
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): ArrayBuffer {
  const dataBytes = samples.length * BYTES_PER_SAMPLE;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };

  // WAV numbers are little-endian, hence the `true` on every write.
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true); // size of everything after this field
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true); // size of the format block
  view.setUint16(20, 1, true); // 1 = uncompressed PCM
  view.setUint16(22, 1, true); // one channel
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * BYTES_PER_SAMPLE, true); // bytes per second
  view.setUint16(32, BYTES_PER_SAMPLE, true); // bytes per sample frame
  view.setUint16(34, 8 * BYTES_PER_SAMPLE, true); // bits per sample
  text(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i += 1) {
    // Out-of-range values would wrap around into loud clicks.
    const sample = Math.max(-1, Math.min(1, samples[i]));
    // The 16-bit range is lopsided: -32768 to 32767.
    view.setInt16(WAV_HEADER_BYTES + i * BYTES_PER_SAMPLE, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}
