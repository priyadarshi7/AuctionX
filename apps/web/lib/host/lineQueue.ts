// Decides what the host says next when events arrive faster than it can talk
// (ADR-0049): important lines interrupt, newer lines replace older ones of the
// same kind, and stale lines are dropped. The host never builds a backlog.
import type { HostLine } from './narrator';

export type LineQueue = {
  push(line: HostLine): void;
  // Drops everything and says this at once.
  replace(line: HostLine): void;
  clear(): void;
};

export function createLineQueue({
  play,
  interrupt,
  now = Date.now,
}: {
  // Resolves when the line is over, however it ended.
  play: (line: HostLine) => Promise<void>;
  interrupt: () => void;
  now?: () => number;
}): LineQueue {
  let current: HostLine | null = null;
  // Only the newest playback may move the queue on when it finishes.
  let turn = 0;
  const waiting = new Map<HostLine['kind'], { line: HostLine; since: number }>();

  function start(line: HostLine) {
    current = line;
    const mine = ++turn;
    const done = () => {
      if (mine !== turn) return;
      current = null;
      advance();
    };
    play(line).then(done, done);
  }

  function advance() {
    for (const [kind, item] of waiting) {
      if (now() - item.since > item.line.ttlMs) waiting.delete(kind);
    }
    // Highest priority first; among equals, the one waiting longest.
    const next = [...waiting.values()].sort((a, b) => b.line.priority - a.line.priority || a.since - b.since)[0];
    if (!next) return;
    waiting.delete(next.line.kind);
    start(next.line);
  }

  function clear() {
    waiting.clear();
    turn += 1;
    if (current) {
      current = null;
      interrupt();
    }
  }

  return {
    push(line) {
      // A newer line of a kind makes the waiting one out of date.
      waiting.delete(line.kind);
      if (!current) {
        start(line);
      } else if (line.priority > current.priority) {
        interrupt();
        start(line);
      } else {
        waiting.set(line.kind, { line, since: now() });
      }
    },
    replace(line) {
      clear();
      start(line);
    },
    clear,
  };
}
