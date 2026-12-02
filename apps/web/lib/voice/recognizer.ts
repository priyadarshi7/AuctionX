// Speech to text using the browser's own recogniser (ADR-0053): free and with
// nothing to host. It is not private to the device (Chrome sends the audio to
// Google) and not everywhere (Firefox has none), so typing is always offered.

// Not in TypeScript's DOM types.
type RecognitionResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export const canListen = () => recognitionClass() !== null;

function problem(code: string): string {
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return 'Microphone access is blocked. Allow it in your browser, or type instead.';
  }
  if (code === 'no-speech') return 'I didn’t hear anything.';
  return 'Voice input isn’t available right now. Type instead.';
}

// Listens for one sentence. Returns a function that abandons it.
export function listen(handlers: {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): () => void {
  const Recognizer = recognitionClass();
  if (!Recognizer) {
    handlers.onError(problem('unsupported'));
    handlers.onEnd();
    return () => {};
  }
  const recognition = new Recognizer();
  recognition.lang = 'en-US';
  recognition.interimResults = true;
  recognition.continuous = false;

  let abandoned = false;
  let delivered = false;
  recognition.onresult = (event) => {
    if (abandoned || delivered) return;
    const results = Array.from(event.results);
    const text = results.map((result) => result[0]?.transcript ?? '').join('').trim();
    if (results.at(-1)?.isFinal) {
      delivered = true;
      if (text) handlers.onFinal(text);
    } else {
      handlers.onPartial(text);
    }
  };
  recognition.onerror = (event) => {
    if (!abandoned && event.error !== 'aborted') handlers.onError(problem(event.error));
  };
  recognition.onend = () => handlers.onEnd();

  try {
    recognition.start();
  } catch {
    handlers.onError(problem('unsupported'));
    handlers.onEnd();
  }
  return () => {
    abandoned = true;
    recognition.abort();
  };
}
