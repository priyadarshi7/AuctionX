import { apiFetch } from '../apiClient';
import { encodeWav } from './wav';

// One finished sentence to text (ADR-0054). An empty string means nothing was
// heard clearly.
export function transcribeRequest(accessToken: string, samples: Float32Array): Promise<{ text: string }> {
  return apiFetch<{ text: string }>('/voice/transcriptions', {
    method: 'POST',
    body: new Blob([encodeWav(samples)], { type: 'audio/wav' }),
    accessToken,
  });
}
