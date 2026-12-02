// The one interface the auction host speaks through (ADR-0049). Anything
// that can say a line and report how open the mouth should be can replace an
// engine without the host or the avatar changing.

export type SpeakOptions = {
  // Fires once, when sound actually starts.
  onStart?: () => void;
  // 0 (closed) to 1 (wide open), roughly once per animation frame.
  onLevel?: (level: number) => void;
};

export interface Speaker {
  // Resolves when the line has finished or stop() cut it off; rejects if the
  // engine could not say it. Calling it again interrupts the previous line.
  speak(text: string, options?: SpeakOptions): Promise<void>;
  stop(): void;
  dispose(): void;
}

// Short pieces let the first sentence play while the rest is still being
// generated, and avoid the long-utterance cut-off some browser voices have.
export function splitSentences(text: string): string[] {
  return (text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?]+|$)(?:["')\]]+)?/g) ?? [text])
    .reduce<string[]>((parts, piece) => {
      const previous = parts[parts.length - 1];
      // "$1.5" is not two sentences: rejoin a split that fell inside a number.
      if (previous && /\d\.$/.test(previous) && /^\d/.test(piece)) {
        parts[parts.length - 1] = previous + piece;
      } else {
        parts.push(piece);
      }
      return parts;
    }, [])
    .map((part) => part.trim())
    .filter(Boolean);
}
