'use client';

import { useEffect, useRef, useState } from 'react';
import { formatSpokenCents as money } from '../format';
import { createBrowserSpeaker } from '../voice/browserSpeaker';
import { linesAudibleDuring, type Spoken } from '../voice/heardRules';
import { createSilentSpeaker } from '../voice/silentSpeaker';
import { createLineQueue, type LineQueue } from './lineQueue';
import { announceTime, introduce, narrate, type HostMemory, type HostSnapshot, type LineMood } from './narrator';
import { canSpeakNow, readVoicePreference, saveVoicePreference } from './voicePreference';

// How long a reaction (a smile, raised brows) lingers after its line.
const MOOD_LINGER_MS = 4000;
const CLOCK_TICK_MS = 250;
// Enough past lines to judge a sentence the microphone has just heard.
const SPOKEN_KEPT = 8;

// Connects the narrator to a voice and the avatar. `snapshot` is null until
// the auction, its bids and the viewer's identity are all known.
export function useAuctionHost(snapshot: HostSnapshot | null, onMouthLevel: (level: number) => void) {
  const [caption, setCaption] = useState('');
  const [mood, setMood] = useState<LineMood>('idle');
  // A viewer who chose the voice keeps it from lot to lot. After a full page
  // load it has to wait for their first click. Read on first render, which is
  // always in the browser: the host appears only once data has loaded.
  const [start] = useState(() => {
    const wanted = readVoicePreference();
    return { on: wanted && canSpeakNow(), waiting: wanted && !canSpeakNow() };
  });
  const [voiceOn, setVoiceOn] = useState(start.on);
  const [voiceWaiting, setVoiceWaiting] = useState(start.waiting);
  const [voiceFailed, setVoiceFailed] = useState(false);

  const voiceOnRef = useRef(start.on);
  const listeningRef = useRef(false);
  // What was said aloud and when, so hands-free listening can recognise the
  // host in its own microphone.
  const spokenRef = useRef<Spoken[]>([]);
  const queueRef = useRef<LineQueue | null>(null);
  const memoryRef = useRef<HostMemory | null>(null);
  const mouthRef = useRef(onMouthLevel);
  const snapshotRef = useRef(snapshot);

  useEffect(() => {
    mouthRef.current = onMouthLevel;
    snapshotRef.current = snapshot;
  });

  // Declared first: the effects below speak through this queue.
  useEffect(() => {
    const voice = createBrowserSpeaker();
    const silent = createSilentSpeaker();
    let turn = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;

    const queue = createLineQueue({
      play: async (line) => {
        const mine = ++turn;
        clearTimeout(settle);
        setCaption(line.text);
        setMood(line.mood);
        // Captions only while the viewer is speaking.
        const aloud = voiceOnRef.current && !listeningRef.current;
        const spoken: Spoken | null = aloud ? { text: line.text, startedAt: Date.now(), endedAt: null } : null;
        if (spoken) spokenRef.current = [...spokenRef.current.slice(1 - SPOKEN_KEPT), spoken];
        else line.onStart?.();
        try {
          await (aloud ? voice : silent).speak(line.text, {
            onLevel: (level) => mouthRef.current(level),
            ...(aloud && line.onStart ? { onStart: line.onStart } : {}),
          });
          if (spoken) spoken.endedAt = Date.now();
        } catch {
          if (spoken) spoken.endedAt = Date.now();
          if (mine !== turn) return;
          // No usable voice: carry on with captions and say so.
          voiceOnRef.current = false;
          setVoiceOn(false);
          setVoiceFailed(true);
          await silent.speak(line.text);
        }
        // An interrupted line must not reset the mood of the one after it.
        // The final result keeps its pose.
        if (mine === turn && line.kind !== 'result') {
          settle = setTimeout(() => setMood('idle'), MOOD_LINGER_MS);
        }
      },
      interrupt: () => {
        voice.stop();
        silent.stop();
      },
    });
    queueRef.current = queue;

    return () => {
      turn += 1;
      clearTimeout(settle);
      queue.clear();
      voice.dispose();
      silent.dispose();
      queueRef.current = null;
      // A remounted host greets the viewer again.
      memoryRef.current = null;
    };
  }, []);

  // Safe to run on every render: unchanged data produces no lines.
  useEffect(() => {
    if (!snapshot || !queueRef.current) return;
    const { memory, lines } = narrate(memoryRef.current, snapshot, Date.now(), money);
    memoryRef.current = memory;
    for (const line of lines) queueRef.current.push(line);
  }, [snapshot]);

  const endsAt = snapshot?.status === 'ACTIVE' ? snapshot.endsAt : null;
  useEffect(() => {
    if (endsAt === null) return;
    let previous = endsAt - Date.now();
    const timer = setInterval(() => {
      const remaining = endsAt - Date.now();
      const line = announceTime(previous, remaining);
      previous = remaining;
      if (line) queueRef.current?.push(line);
    }, CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, [endsAt]);

  function catchUp() {
    const line = snapshotRef.current && introduce(snapshotRef.current, Date.now(), money);
    if (line) queueRef.current?.replace(line);
  }

  // An answer to the viewer comes at once, over whatever was being said.
  function say(text: string, onStart?: () => void) {
    queueRef.current?.replace({
      text,
      mood: 'idle',
      priority: 3,
      kind: 'reply',
      ttlMs: 60_000,
      ...(onStart ? { onStart } : {}),
    });
  }

  // The lines audible at any point between two moments.
  function linesDuring(from: number, to: number): string[] {
    return linesAudibleDuring(spokenRef.current, from, to);
  }

  function setListening(listening: boolean) {
    if (listening && !listeningRef.current) {
      queueRef.current?.clear();
      setMood('idle');
    }
    listeningRef.current = listening;
  }

  // Brings a remembered voice back on the first click anywhere on the page.
  useEffect(() => {
    if (!voiceWaiting) return;
    const resume = () => {
      setVoiceWaiting(false);
      // The click may have been the voice button itself, already handled.
      if (voiceOnRef.current) return;
      voiceOnRef.current = true;
      setVoiceOn(true);
      catchUp();
    };
    window.addEventListener('click', resume, { once: true });
    return () => window.removeEventListener('click', resume);
    // catchUp reads only refs, so the listener never goes stale.
  }, [voiceWaiting]);

  // Must run inside the click: browsers only start speech from a user action.
  function toggleVoice() {
    const next = !voiceOnRef.current;
    voiceOnRef.current = next;
    setVoiceOn(next);
    setVoiceWaiting(false);
    setVoiceFailed(false);
    saveVoicePreference(next);
    if (next) {
      catchUp();
    } else {
      queueRef.current?.clear();
      setMood('idle');
    }
  }

  return { caption, mood, voiceOn, voiceWaiting, voiceFailed, toggleVoice, catchUp, say, setListening, linesDuring };
}
