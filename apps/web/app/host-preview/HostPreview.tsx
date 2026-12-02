'use client';

import { useEffect, useRef, useState } from 'react';
import { createBrowserSpeaker, pickBrowserVoice } from '@/lib/voice/browserSpeaker';
import { createKokoroSpeaker, KOKORO_VOICES, type KokoroSpeaker, type KokoroVoice } from '@/lib/voice/kokoroSpeaker';
import type { Speaker } from '@/lib/voice/speaker';
import { Auctioneer, HOST_MOODS, setMouthLevel, type HostMood } from '../components/host/Auctioneer';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { PageHeader } from '../components/ui/Page';

// Sample lines only: nothing here reads or touches a real auction.
const SCENES: { mood: HostMood; label: string; line: string }[] = [
  {
    mood: 'idle',
    label: 'Welcome',
    line: 'Good evening, and welcome. Next on the rostrum is a brass ship’s clock. Bidding opens at one hundred dollars.',
  },
  { mood: 'idle', label: 'New bid', line: 'A new bid. We are now at three hundred and forty dollars.' },
  { mood: 'confirming', label: 'Confirm', line: 'Shall I bid three hundred and sixty dollars for you?' },
  { mood: 'accepted', label: 'Accepted', line: 'Done. Your bid of three hundred and sixty dollars is in. You are leading.' },
  { mood: 'outbid', label: 'Outbid', line: 'You have been outbid. The price is now four hundred dollars.' },
  { mood: 'idle', label: 'Final seconds', line: 'Ten seconds left. Any late bid adds thirty seconds to the clock.' },
  { mood: 'sold', label: 'Sold', line: 'Sold, for four hundred and twenty dollars!' },
  { mood: 'won', label: 'You won', line: 'Congratulations, the lot is yours. Next, add your delivery address and pay.' },
  { mood: 'lost', label: 'Lost', line: 'Not this time. The lot went to another bidder.' },
];

// Returns a function giving the milliseconds since this call.
function startTimer() {
  const from = performance.now();
  return () => Math.round(performance.now() - from);
}

type Engine = 'browser' | 'kokoro';
type Download = { status: 'none' } | { status: 'loading'; fraction: number } | { status: 'ready' };

export function HostPreview() {
  const hostRef = useRef<SVGSVGElement>(null);
  const browserRef = useRef<Speaker | null>(null);
  const kokoroRef = useRef<KokoroSpeaker | null>(null);
  // Only the newest line may change the screen when it ends.
  const lineRef = useRef(0);

  const [mood, setMood] = useState<HostMood>('idle');
  const [engine, setEngine] = useState<Engine>('browser');
  const [voice, setVoice] = useState<KokoroVoice>('bm_george');
  const [download, setDownload] = useState<Download>({ status: 'none' });
  const [text, setText] = useState(SCENES[0].line);
  const [caption, setCaption] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [delayMs, setDelayMs] = useState<number | null>(null);
  const [browserVoice, setBrowserVoice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    // Created on arrival so the voice list is loaded before the first line.
    browserRef.current = createBrowserSpeaker();
    return () => {
      browserRef.current?.dispose();
      kokoroRef.current?.dispose();
      browserRef.current = null;
      kokoroRef.current = null;
    };
  }, []);

  function stop() {
    lineRef.current += 1;
    browserRef.current?.stop();
    kokoroRef.current?.stop();
    setSpeaking(false);
    setMouthLevel(hostRef.current, 0);
  }

  async function loadNaturalVoice() {
    setError('');
    setDownload({ status: 'loading', fraction: 0 });
    try {
      kokoroRef.current ??= createKokoroSpeaker(voice);
      await kokoroRef.current.load((fraction) => setDownload({ status: 'loading', fraction }));
      setDownload({ status: 'ready' });
      setEngine('kokoro');
    } catch (cause) {
      setDownload({ status: 'none' });
      setError(`The natural voice did not load: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }

  async function say(line: string) {
    stop();
    const id = lineRef.current;
    setError('');
    setDelayMs(null);
    // The caption does not wait for audio: it is the fallback if there is none.
    setCaption(line);

    let speaker: Speaker;
    if (engine === 'kokoro' && kokoroRef.current) {
      kokoroRef.current.setVoice(voice);
      speaker = kokoroRef.current;
    } else {
      speaker = browserRef.current ??= createBrowserSpeaker();
      setBrowserVoice(pickBrowserVoice()?.name ?? 'the browser default');
    }

    const elapsed = startTimer();
    setSpeaking(true);
    try {
      await speaker.speak(line, {
        onStart: () => setDelayMs(elapsed()),
        onLevel: (level) => setMouthLevel(hostRef.current, level),
      });
    } catch (cause) {
      if (id === lineRef.current) setError(cause instanceof Error ? cause.message : 'The voice failed');
    }
    if (id === lineRef.current) setSpeaking(false);
  }

  const choice = 'border px-3 py-1.5 text-sm transition-colors';
  const chosen = (active: boolean) =>
    active ? 'border-accent bg-accent-soft' : 'border-border hover:border-border-strong';

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
      <PageHeader title="Meet the auction host" subtitle="A preview of its look, moods and voice." />

      <div className="grid items-start gap-10 lg:grid-cols-2">
        <div className="panel p-5">
          <Auctioneer ref={hostRef} mood={mood} paddleNumber="27" className="mx-auto w-full max-w-sm" />
          <p className="eyebrow mt-4 border-t border-border pt-4">AI host · {HOST_MOODS[mood]}</p>
          <p aria-live="polite" className="mt-2 min-h-16 font-serif text-xl leading-8">
            {caption || 'Choose a moment to hear the host.'}
          </p>
        </div>

        <div className="flex flex-col gap-8">
          <section>
            <h2 className="mb-3 text-2xl">Moments</h2>
            <div className="flex flex-wrap gap-2">
              {SCENES.map((scene) => (
                <button
                  key={scene.label}
                  type="button"
                  className={`${choice} ${chosen(text === scene.line)}`}
                  onClick={() => {
                    setMood(scene.mood);
                    setText(scene.line);
                    void say(scene.line);
                  }}
                >
                  {scene.label}
                </button>
              ))}
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-2xl">Moods</h2>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(HOST_MOODS) as HostMood[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={mood === key}
                  className={`${choice} ${chosen(mood === key)}`}
                  onClick={() => setMood(key)}
                >
                  {HOST_MOODS[key]}
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-2xl">Voice</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={engine === 'browser'}
                className={`${choice} ${chosen(engine === 'browser')}`}
                onClick={() => {
                  stop();
                  setEngine('browser');
                }}
              >
                Browser voice
              </button>
              <button
                type="button"
                aria-pressed={engine === 'kokoro'}
                disabled={download.status === 'loading'}
                className={`${choice} ${chosen(engine === 'kokoro')}`}
                onClick={() => {
                  stop();
                  if (download.status === 'ready') setEngine('kokoro');
                  else void loadNaturalVoice();
                }}
              >
                {download.status === 'loading'
                  ? `Downloading ${Math.round(download.fraction * 100)}%`
                  : download.status === 'ready'
                    ? 'Natural voice'
                    : 'Natural voice (slow, about 110 MB)'}
              </button>
            </div>
            <p className="text-sm text-muted-foreground">
              {engine === 'kokoro'
                ? 'This one runs on your device and can take 7 seconds or more before a line starts.'
                : browserVoice
                  ? `Speaking with ${browserVoice}.`
                  : 'Starts at once. Microsoft Edge usually has the most natural voices.'}
            </p>
            {engine === 'kokoro' && (
              <label className="flex flex-col gap-1.5">
                <span className="eyebrow">Speaker</span>
                <select
                  value={voice}
                  onChange={(event) => setVoice(event.target.value as KokoroVoice)}
                  className="border border-border-strong bg-surface px-3 py-2 text-sm"
                >
                  {KOKORO_VOICES.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1.5">
              <span className="eyebrow">Try your own line</span>
              <textarea
                value={text}
                maxLength={400}
                rows={3}
                onChange={(event) => setText(event.target.value)}
                className="border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" onClick={() => void say(text)} disabled={!text.trim()}>
                Speak
              </Button>
              <Button type="button" variant="secondary" onClick={stop} disabled={!speaking}>
                Stop
              </Button>
              <p className="figures text-sm text-muted-foreground">
                {delayMs !== null
                  ? `Sound started after ${(delayMs / 1000).toFixed(1)} s`
                  : speaking
                    ? 'Preparing…'
                    : ''}
              </p>
            </div>
            {error && <Notice tone="error">{error}</Notice>}
          </section>
        </div>
      </div>
    </main>
  );
}
