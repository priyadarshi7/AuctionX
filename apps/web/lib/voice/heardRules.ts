// What to do with a sentence heard while hands-free (ADR-0054). The microphone
// is always open, so it can hear the host's own voice, and the host says
// things like "confirm to start". No runtime imports beyond the command
// matchers, so it can be tested directly.
import { isConfirmCommand, isStopCommand } from '../agentCommands.ts';

// Sound takes a moment to leave the speakers and die away.
export const ECHO_TAIL_MS = 800;

// Something the host said aloud. `endedAt` is null while it is still talking.
export type Spoken = { text: string; startedAt: number; endedAt: number | null };

// The host's lines that were audible at any point while the viewer's sentence
// was being captured.
export function linesAudibleDuring(spoken: readonly Spoken[], from: number, to: number): string[] {
  return spoken
    .filter((line) => line.startedAt <= to && (line.endedAt === null || line.endedAt + ECHO_TAIL_MS >= from))
    .map((line) => line.text);
}

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

// How much of what was heard has to be in the host's own words to count as an
// echo. Below 1 because transcription rarely returns a line exactly.
const ECHO_SHARE = 0.8;

export function soundsLikeEcho(heard: string, hostLines: readonly string[]): boolean {
  const heardWords = words(heard);
  if (heardWords.length === 0 || hostLines.length === 0) return false;
  const said = new Set(hostLines.flatMap(words));
  return heardWords.filter((word) => said.has(word)).length / heardWords.length >= ECHO_SHARE;
}

export type Verdict =
  // Treat it as the viewer speaking.
  | 'act'
  // Probably the host hearing itself.
  | 'echo'
  // A "confirm" that may have been the host's: ask for it again.
  | 'confirm_over_host'
  | 'nothing';

// `hostLines` are the lines audible while it was said; empty means the room
// was quiet as far as the host is concerned.
export function judge(heard: string, hostLines: readonly string[]): Verdict {
  if (words(heard).length === 0) return 'nothing';
  // Stop is always obeyed: it can only switch bidding off.
  if (isStopCommand(heard)) return 'act';
  // Confirm starts spending, so it counts only when the host was silent.
  if (hostLines.length > 0 && isConfirmCommand(heard)) return 'confirm_over_host';
  return soundsLikeEcho(heard, hostLines) ? 'echo' : 'act';
}
