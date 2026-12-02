'use client';

import { useEffect, useRef, useState } from 'react';
import { isStopCommand } from '../agentCommands';
import { ApiError } from '../apiClient';
import { judge } from './heardRules';
import { transcribeRequest } from './transcribe';
import { END_OF_TURN_MS, startVoiceDetector } from './voiceDetector';
import { SAMPLE_RATE } from './wav';

// A little under what the API accepts.
const MAX_SENTENCE_SAMPLES = 15 * SAMPLE_RATE;
// An open microphone that nobody is using still spends quota on background talk.
const IDLE_OFF_MS = 5 * 60_000;

export type HandsFreeState = 'off' | 'starting' | 'listening' | 'hearing';

// When the viewer stopped speaking and when the text came back, for timing.
export type Heard = { endedAt: number; transcribedAt: number };

type Options = {
  accessToken: string;
  // Whether speaking should cut the host off.
  interrupt: boolean;
  // Quietens the host while true.
  setListening: (listening: boolean) => void;
  linesDuring: (from: number, to: number) => string[];
  onCommand: (text: string, heard: Heard) => void;
};

// Continuous listening (ADR-0054): the detector finds each sentence, the API
// turns it into text, and the rules decide whether it was really the viewer.
export function useHandsFree(options: Options) {
  const [state, setState] = useState<HandsFreeState>('off');
  const [note, setNote] = useState<string | null>(null);

  // The detector calls back long after the render that started it.
  const latestRef = useRef(options);
  useEffect(() => {
    latestRef.current = options;
  });

  // Changes whenever listening is turned off, to outdate work in progress.
  const sessionRef = useRef(0);
  const releaseRef = useRef<(() => void) | null>(null);
  const idleRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const startedAtRef = useRef(0);
  // Sentences are numbered so a slow transcription cannot overtake a newer one.
  const heardRef = useRef(0);
  const deliveredRef = useRef(0);

  function turnOff(message: string | null = null) {
    sessionRef.current += 1;
    clearTimeout(idleRef.current);
    releaseRef.current?.();
    releaseRef.current = null;
    latestRef.current.setListening(false);
    setState('off');
    setNote(message);
  }

  function restartIdleTimer() {
    clearTimeout(idleRef.current);
    idleRef.current = setTimeout(() => turnOff('Hands-free turned off after five quiet minutes.'), IDLE_OFF_MS);
  }

  async function handle(samples: Float32Array, from: number, session: number) {
    if (samples.length > MAX_SENTENCE_SAMPLES) {
      setNote('That was too long. Say one short command.');
      return;
    }
    // The detector reports the end only after the silence that proves it.
    const endedAt = Date.now() - END_OF_TURN_MS;
    const hostLines = latestRef.current.linesDuring(from, endedAt);
    const number = ++heardRef.current;

    let text: string;
    try {
      ({ text } = await transcribeRequest(latestRef.current.accessToken, samples));
    } catch (err) {
      if (session !== sessionRef.current) return;
      const reason = err instanceof ApiError ? err.message : 'I couldn’t reach the server.';
      turnOff(`Hands-free stopped: ${reason} If you said stop, use the Stop button. The mic button and typing still work.`);
      return;
    }

    // A stop is obeyed even if it arrives late or listening was just turned off.
    const isStop = isStopCommand(text);
    if (!isStop && (session !== sessionRef.current || number < deliveredRef.current)) return;

    const verdict = judge(text, hostLines);
    if (verdict === 'confirm_over_host') {
      setNote('I was still talking, so I didn’t take that as a confirmation. Say “confirm” again or tap the button.');
    }
    if (verdict !== 'act') return;

    deliveredRef.current = Math.max(deliveredRef.current, number);
    setNote(null);
    if (session === sessionRef.current) restartIdleTimer();
    latestRef.current.onCommand(text, { endedAt, transcribedAt: Date.now() });
  }

  // Must be called from a click: browsers only open audio after a user action.
  async function turnOn() {
    const session = ++sessionRef.current;
    setNote(null);
    setState('starting');
    const current = () => session === sessionRef.current;
    const quiet = () => {
      latestRef.current.setListening(false);
      setState('listening');
    };
    try {
      const release = await startVoiceDetector({
        onMaybeSpeech: () => {
          startedAtRef.current = Date.now();
        },
        onSpeech: () => {
          if (!current()) return;
          setState('hearing');
          if (latestRef.current.interrupt) latestRef.current.setListening(true);
        },
        onFalseAlarm: () => {
          if (current()) quiet();
        },
        onSentence: (samples) => {
          if (!current()) return;
          quiet();
          void handle(samples, startedAtRef.current, session);
        },
      });
      // Turned off while it was loading.
      if (!current()) {
        release();
        return;
      }
      releaseRef.current = release;
      setState('listening');
      restartIdleTimer();
    } catch (err) {
      if (current()) turnOff(err instanceof Error ? err.message : null);
    }
  }

  // Leaving the page must release the microphone.
  useEffect(
    () => () => {
      sessionRef.current += 1;
      clearTimeout(idleRef.current);
      releaseRef.current?.();
    },
    [],
  );

  return { state, note, turnOn: () => void turnOn(), turnOff: () => turnOff() };
}
