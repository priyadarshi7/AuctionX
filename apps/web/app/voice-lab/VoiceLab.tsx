'use client';

import { useEffect, useRef, useState } from 'react';
import { createBrowserSpeaker } from '@/lib/voice/browserSpeaker';
import { judge, linesAudibleDuring, type Spoken, type Verdict } from '@/lib/voice/heardRules';
import type { Speaker } from '@/lib/voice/speaker';
import { transcribeRequest } from '@/lib/voice/transcribe';
import { END_OF_TURN_MS, startVoiceDetector } from '@/lib/voice/voiceDetector';
import { encodeWav, SAMPLE_RATE } from '@/lib/voice/wav';
import { useAuthStore } from '@/store/authStore';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/Page';

// The sentences most likely to cause trouble if the microphone hears them.
const HOST_LINES = [
  'I’ll bid seven dollars over each outbid, up to five hundred dollars. Bids are binding. Confirm to start.',
  'You have been outbid. The price is now four hundred dollars.',
  'It’s on. I’ll raise whenever you’re outbid. Say stop at any time.',
];

type Test = 'quiet' | 'over' | 'free';

const TESTS: { id: Test; button: string; instructions: string }[] = [
  { id: 'quiet', button: '1. Host talks, stay silent', instructions: 'Say nothing until the host finishes.' },
  { id: 'over', button: '2. Talk over the host', instructions: 'While the host talks, say “how long is left”.' },
  { id: 'free', button: '3. Just listen to me', instructions: 'Say commands, for example “fifteen”, then “fifty”.' },
];

const VERDICTS: Record<Verdict, string> = {
  act: 'would act on it',
  echo: 'ignored as the host’s own voice',
  confirm_over_host: 'confirmation refused: the host was talking',
  nothing: 'nothing to act on',
};

type Clip = {
  id: number;
  test: Test;
  seconds: string;
  url: string;
  overHost: boolean;
  text?: string;
  verdict?: Verdict;
};

// When a sentence that has just been reported actually ended.
const sentenceEnd = () => Date.now() - END_OF_TURN_MS;

// Says a line, noting when it was audible.
async function sayAndRecord(speaker: Speaker, text: string, record: Spoken[]) {
  const spoken: Spoken = { text, startedAt: Date.now(), endedAt: null };
  record.push(spoken);
  await speaker.speak(text);
  spoken.endedAt = Date.now();
}

export function VoiceLab() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const [running, setRunning] = useState<Test | null>(null);
  const [output, setOutput] = useState('speakers');
  const [clips, setClips] = useState<Clip[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [error, setError] = useState('');

  const speakerRef = useRef<Speaker | null>(null);
  const releaseRef = useRef<(() => void) | null>(null);
  const runRef = useRef(0);
  const spokenRef = useRef<Spoken[]>([]);
  const startedAtRef = useRef(0);
  const countRef = useRef(0);
  const nextIdRef = useRef(0);
  const urlsRef = useRef<string[]>([]);

  function stopEverything() {
    runRef.current += 1;
    releaseRef.current?.();
    releaseRef.current = null;
    speakerRef.current?.stop();
  }

  useEffect(() => {
    speakerRef.current = createBrowserSpeaker();
    const urls = urlsRef.current;
    return () => {
      stopEverything();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  async function keep(test: Test, samples: Float32Array) {
    const hostLines = linesAudibleDuring(spokenRef.current, startedAtRef.current, sentenceEnd());
    const url = URL.createObjectURL(new Blob([encodeWav(samples)], { type: 'audio/wav' }));
    urlsRef.current.push(url);
    countRef.current += 1;
    const id = ++nextIdRef.current;
    const seconds = (samples.length / SAMPLE_RATE).toFixed(1);
    setClips((all) => [{ id, test, seconds, url, overHost: hostLines.length > 0 }, ...all]);
    if (!accessToken) return;
    const update = (change: Partial<Clip>) =>
      setClips((all) => all.map((clip) => (clip.id === id ? { ...clip, ...change } : clip)));
    try {
      const { text } = await transcribeRequest(accessToken, samples);
      update({ text, verdict: judge(text, hostLines) });
    } catch (err) {
      update({ text: err instanceof Error ? `Not transcribed: ${err.message}` : 'Not transcribed' });
    }
  }

  async function run(test: Test) {
    stopEverything();
    const mine = runRef.current;
    const current = () => mine === runRef.current;
    setError('');
    setRunning(test);
    countRef.current = 0;
    spokenRef.current = [];
    try {
      const release = await startVoiceDetector({
        onMaybeSpeech: () => {
          startedAtRef.current = Date.now();
        },
        onSpeech: () => {},
        onFalseAlarm: () => {},
        onSentence: (samples) => void keep(test, samples),
      });
      if (!current()) {
        release();
        return;
      }
      releaseRef.current = release;
      if (test === 'free') return;

      for (const text of HOST_LINES) {
        if (speakerRef.current) await sayAndRecord(speakerRef.current, text, spokenRef.current);
        if (!current()) return;
      }
      // Time for the last sentence to be reported.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      if (!current()) return;
      const heard = countRef.current;
      const verdict =
        test === 'quiet'
          ? heard === 0
            ? 'Good: the microphone did not hear the host.'
            : `The microphone heard the host ${heard} time(s). Turn interruption off, or use headphones.`
          : heard === 0
            ? 'Your voice was not picked up over the host.'
            : `Picked up ${heard} sentence(s) while the host was talking. Play them to check whose voice it is.`;
      setResults((all) => [`${TESTS.find((t) => t.id === test)?.button} (${output}): ${verdict}`, ...all]);
      stopEverything();
      setRunning(null);
    } catch (err) {
      if (!current()) return;
      setError(err instanceof Error ? err.message : 'The test failed.');
      stopEverything();
      setRunning(null);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-8">
      <PageHeader title="Voice lab" />
      <p className="text-sm text-muted-foreground">
        Development only. Checks whether your microphone picks up the host’s own voice.
        {accessToken ? ' Clips are transcribed.' : ' Log in to also see what is transcribed.'}
      </p>
      <label className="text-sm">
        Sound is playing through{' '}
        <select
          value={output}
          onChange={(event) => setOutput(event.target.value)}
          className="rounded border border-border bg-surface px-2 py-1"
        >
          <option value="speakers">speakers</option>
          <option value="headphones">headphones</option>
        </select>
      </label>

      <div className="flex flex-wrap gap-2">
        {TESTS.map((test) => (
          <Button
            key={test.id}
            type="button"
            variant="secondary"
            size="sm"
            disabled={running !== null}
            onClick={() => void run(test.id)}
          >
            {test.button}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          disabled={running === null}
          onClick={() => {
            stopEverything();
            setRunning(null);
          }}
        >
          Stop
        </Button>
      </div>
      <p role="status" className="min-h-5 text-sm font-medium">
        {running ? TESTS.find((test) => test.id === running)?.instructions : ''}
      </p>
      {error && <Notice tone="error">{error}</Notice>}

      {results.length > 0 && (
        <ul aria-label="Results" className="flex flex-col gap-2 text-sm">
          {results.map((result, index) => (
            <li key={results.length - index} className="border border-border p-3">
              {result}
            </li>
          ))}
        </ul>
      )}

      <ul aria-label="Heard clips" className="flex flex-col gap-3">
        {clips.map((clip) => (
          <li key={clip.id} className="flex flex-col gap-1 border border-border p-3 text-sm">
            <p>
              Test {TESTS.findIndex((test) => test.id === clip.test) + 1}: {clip.seconds} s
              {clip.overHost ? ', while the host was talking' : ''}
            </p>
            <audio controls src={clip.url} aria-label={`Clip ${clip.id}`} className="w-full" />
            {clip.text !== undefined && (
              <p>
                Transcribed: “{clip.text}”{clip.verdict ? ` (${VERDICTS[clip.verdict]})` : ''}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
