import { splitSentences, type Speaker, type SpeakOptions } from './speaker';

// How long to wait for a voice to begin before calling it broken. Some
// browsers accept an utterance and then never say or report anything.
const START_TIMEOUT_MS = 5000;

export function isBrowserSpeechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

// Browsers list voices in no useful order, and the default is often the most
// robotic one. Prefer the natural-sounding English voices where they exist
// (Edge names them "Natural"; Chrome ships "Google" voices), then a male one
// to match the drawing, then British. Null until the browser has loaded its
// list; the default voice is used meanwhile.
export function pickBrowserVoice(): SpeechSynthesisVoice | null {
  if (!isBrowserSpeechAvailable()) return null;
  const rank = (voice: SpeechSynthesisVoice) =>
    (/natural/i.test(voice.name) ? 8 : 0) +
    (/google/i.test(voice.name) ? 4 : 0) +
    // \b keeps "Female" from counting.
    (/\b(male|ryan|thomas|george|guy)\b/i.test(voice.name) ? 2 : 0) +
    (voice.lang === 'en-GB' ? 1 : 0);
  const english = window.speechSynthesis.getVoices().filter((voice) => voice.lang.startsWith('en'));
  return english.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

// The built-in voice: instant and free, but it varies by device and exposes
// no audio, so the mouth movement is simulated while it talks.
export function createBrowserSpeaker(): Speaker {
  let cancelCurrent: (() => void) | null = null;
  // The first request starts the browser loading its voice list.
  if (isBrowserSpeechAvailable()) window.speechSynthesis.getVoices();

  function stop() {
    cancelCurrent?.();
    cancelCurrent = null;
  }

  function speak(text: string, { onStart, onLevel }: SpeakOptions = {}): Promise<void> {
    stop();
    if (!isBrowserSpeechAvailable()) {
      return Promise.reject(new Error('This browser has no built-in voice'));
    }
    const parts = splitSentences(text);
    if (parts.length === 0) return Promise.resolve();

    return new Promise((resolve, reject) => {
      let frame = 0;
      let started = false;
      let settled = false;
      // Held so the browser cannot garbage-collect an utterance mid-speech,
      // which silently drops its end event in some versions of Chrome.
      const utterances = parts.map((part) => new SpeechSynthesisUtterance(part));

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        cancelAnimationFrame(frame);
        onLevel?.(0);
        utterances.length = 0;
        cancelCurrent = null;
        if (error) reject(error);
        else resolve();
      };

      const watchdog = setTimeout(() => {
        window.speechSynthesis.cancel();
        finish(new Error('The browser voice did not start'));
      }, START_TIMEOUT_MS);

      const animate = (time: number) => {
        // Two out-of-step waves read as talking rather than as a metronome.
        onLevel?.(Math.abs(Math.sin(time / 90) * Math.sin(time / 233)) * 0.85 + 0.1);
        frame = requestAnimationFrame(animate);
      };

      cancelCurrent = () => {
        finish();
        window.speechSynthesis.cancel();
      };

      const voice = pickBrowserVoice();
      utterances.forEach((utterance, index) => {
        utterance.voice = voice;
        utterance.lang = voice?.lang ?? 'en-GB';
        utterance.onstart = () => {
          if (started || settled) return;
          started = true;
          clearTimeout(watchdog);
          onStart?.();
          frame = requestAnimationFrame(animate);
        };
        utterance.onerror = () => finish(new Error('The browser voice failed'));
        if (index === utterances.length - 1) utterance.onend = () => finish();
        window.speechSynthesis.speak(utterance);
      });
    });
  }

  return { speak, stop, dispose: stop };
}
