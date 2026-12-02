import type { Speaker } from './speaker';

// Stands in while the voice is off: "says" nothing, but takes as long as the
// line takes to read, so captions do not flash past.
export function createSilentSpeaker(): Speaker {
  let cancelCurrent: (() => void) | null = null;

  function stop() {
    cancelCurrent?.();
    cancelCurrent = null;
  }

  return {
    speak(text) {
      stop();
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, Math.min(7000, 1200 + text.length * 45));
        cancelCurrent = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    },
    stop,
    dispose: stop,
  };
}
