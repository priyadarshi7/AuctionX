// Voice activity detection in the browser (ADR-0054). The Silero model scores
// each slice of microphone audio for speech; silence never leaves the device.
// The library and its model are loaded only when listening is first turned on.

// How much silence ends a sentence. Shorter answers sooner but cuts off people
// who pause; the library's own default is 1400.
export const END_OF_TURN_MS = 700;
// "Stop" is short, so the library's 400 ms minimum would be risky.
const MIN_SPEECH_MS = 250;
// Audio kept from just before speech was detected, so first words are whole.
const LEAD_IN_MS = 300;
// The detector's files, copied here by scripts/copy-vad-assets.mjs.
const ASSETS = '/vad/';

export type VoiceDetectorEvents = {
  // Something that may be speech has begun.
  onMaybeSpeech: () => void;
  // It has lasted long enough to be speech.
  onSpeech: () => void;
  // The sentence is over: mono samples at 16 kHz.
  onSentence: (samples: Float32Array) => void;
  // It was too short to be speech after all.
  onFalseAlarm: () => void;
};

function problem(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access is blocked. Allow it in your browser, or type instead.';
  }
  if (name === 'NotFoundError') return 'No microphone was found.';
  return 'Hands-free listening couldn’t start in this browser.';
}

// Opens the microphone. Resolves with a function that releases it.
export async function startVoiceDetector(events: VoiceDetectorEvents): Promise<() => void> {
  try {
    const { MicVAD } = await import('@ricky0123/vad-web');
    const detector = await MicVAD.new({
      baseAssetPath: ASSETS,
      onnxWASMBasePath: ASSETS,
      redemptionMs: END_OF_TURN_MS,
      minSpeechMs: MIN_SPEECH_MS,
      preSpeechPadMs: LEAD_IN_MS,
      ortConfig: (ort) => {
        ort.env.logLevel = 'error';
        // More threads need cross-origin isolation, which this site lacks.
        ort.env.wasm.numThreads = 1;
      },
      onSpeechStart: events.onMaybeSpeech,
      onSpeechRealStart: events.onSpeech,
      onSpeechEnd: events.onSentence,
      onVADMisfire: events.onFalseAlarm,
    });
    return () => void detector.destroy();
  } catch (error) {
    console.warn('voice detector failed to start', error);
    throw new Error(problem(error));
  }
}
