'use client';

import { IconMicrophone, IconPlayerStopFilled } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { type AgentTerms, talkToHostRequest } from '@/lib/agent';
import { isConfirmCommand, isStopCommand } from '@/lib/agentCommands';
import { getAiStatusRequest } from '@/lib/ai';
import { ApiError } from '@/lib/apiClient';
import { type AutoBid, autoBidKey, startAutoBidRequest, stopAutoBidRequest } from '@/lib/autoBid';
import { formatSpokenCents as money } from '@/lib/format';
import { canListen, listen } from '@/lib/voice/recognizer';
import { type Heard, useHandsFree } from '@/lib/voice/useHandsFree';
import { readInterruptPreference, saveInterruptPreference } from '@/lib/voice/interruptPreference';
import { Button } from '../../components/ui/Button';
import { inputClass } from '../../components/ui/Field';
import { Notice } from '../../components/ui/Notice';

type Exchange = { asked: string; reply: string };

const HANDS_FREE_STATUS = {
  off: '',
  starting: 'Starting the microphone…',
  listening: 'Listening. Just say a command.',
  hearing: 'I’m hearing you…',
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const STOP_FAILED = 'I couldn’t stop it, so auto-bidding may still be on. Try again, or use the Stop button below.';

// The conversation with the host (ADR-0053). The model behind it can only
// describe, ask and propose: bidding starts when the viewer confirms, through
// the same request the auto-bid form uses.
export function HostTalk({
  auctionId,
  userId,
  accessToken,
  caption,
  say,
  setListening,
  linesDuring,
}: {
  auctionId: string;
  userId: string;
  accessToken: string;
  caption: string;
  say: (text: string, onStart?: () => void) => void;
  setListening: (listening: boolean) => void;
  linesDuring: (from: number, to: number) => string[];
}) {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => getAiStatusRequest(accessToken) });

  const [text, setText] = useState('');
  const [heard, setHeard] = useState<string | null>(null);
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const [proposal, setProposal] = useState<AgentTerms>();
  const [draft, setDraft] = useState<Partial<AgentTerms>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [interrupt, setInterrupt] = useState(readInterruptPreference);
  // How long the last spoken command took, measured from when it was said.
  const [timing, setTiming] = useState<{ textMs: number; replyMs: number } | null>(null);

  // Only the answer to the newest request is used; a Stop outdates the rest.
  const turnRef = useRef(0);
  const startingRef = useRef<Promise<unknown> | null>(null);
  const cancelListenRef = useRef<(() => void) | null>(null);
  const submitRef = useRef<(message: string, heard?: Heard) => void>(() => {});
  // Set while the command being answered was heard hands-free.
  const heardRef = useRef<Heard | null>(null);

  const handsFree = useHandsFree({
    accessToken,
    interrupt,
    setListening,
    linesDuring,
    onCommand: (message, heard) => submitRef.current(message, heard),
  });

  const answer = (asked: string, reply: string) => {
    setExchange({ asked, reply });
    const heard = heardRef.current;
    heardRef.current = null;
    if (!heard) {
      say(reply);
      return;
    }
    say(reply, () => {
      const measured = { textMs: heard.transcribedAt - heard.endedAt, replyMs: Date.now() - heard.endedAt };
      console.info('voice.turn', measured);
      setTiming(measured);
    });
  };

  // Shows the auto-bid panel the new state at once.
  const showAutoBid = async (autoBid: AutoBid | null) => {
    const queryKey = autoBidKey(auctionId, userId);
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, { autoBid });
  };

  async function stop(asked: string) {
    const turn = ++turnRef.current;
    setProposal(undefined);
    setDraft(undefined);
    setError(null);
    setBusy(true);
    try {
      const starting = startingRef.current;
      let result = await stopAutoBidRequest(accessToken, auctionId);
      // A start still on its way could arrive after that, so stop once more.
      if (starting) {
        await starting.catch(() => {});
        result = await stopAutoBidRequest(accessToken, auctionId);
      }
      await showAutoBid(result.autoBid);
      if (turn !== turnRef.current) return;
      answer(
        asked,
        result.autoBid?.status === 'STOPPED'
          ? 'Auto-bidding is off. Bids it already placed still stand.'
          : 'Auto-bidding isn’t running.',
      );
    } catch {
      setError(STOP_FAILED);
      say(STOP_FAILED);
    } finally {
      if (turn === turnRef.current) setBusy(false);
    }
  }

  async function confirm(terms: AgentTerms, asked: string) {
    const turn = ++turnRef.current;
    setError(null);
    setBusy(true);
    const request = startAutoBidRequest(accessToken, auctionId, terms);
    startingRef.current = request;
    try {
      const result = await request;
      if (turn !== turnRef.current) return;
      await showAutoBid(result.autoBid);
      setProposal(undefined);
      setDraft(undefined);
      answer(
        asked,
        `It’s on. I’ll raise by ${money(terms.stepCents)} whenever you’re outbid, up to ${money(terms.maxCents)}. Say stop at any time.`,
      );
    } catch (err) {
      if (turn !== turnRef.current) return;
      setProposal(undefined);
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        // The price moved past the limit while it was waiting.
        setDraft({ stepCents: terms.stepCents });
        answer(asked, 'The price has moved past that limit. What’s your new limit?');
      } else {
        setError(err instanceof ApiError ? err.message : 'It didn’t start. Please try again.');
      }
    } finally {
      if (startingRef.current === request) startingRef.current = null;
      if (turn === turnRef.current) setBusy(false);
    }
  }

  async function ask(message: string) {
    const turn = ++turnRef.current;
    setError(null);
    setBusy(true);
    try {
      const result = await talkToHostRequest(accessToken, auctionId, { message, ...(draft ? { draft } : {}) });
      if (turn !== turnRef.current) return;
      // A question asked in passing leaves what is being set up alone.
      if (result.proposal || result.draft || result.stopped) {
        setProposal(result.proposal);
        setDraft(result.draft);
      }
      if (result.stopped) void queryClient.invalidateQueries({ queryKey: autoBidKey(auctionId, userId) });
      // Hands-free hears the room too: talk about something else gets no reply aloud.
      if (result.unrelated && heardRef.current) {
        heardRef.current = null;
        setExchange({ asked: message, reply: 'That didn’t sound like it was about this sale.' });
        return;
      }
      answer(message, result.reply);
    } catch (err) {
      if (turn !== turnRef.current) return;
      const reason = err instanceof ApiError ? err.message : 'I couldn’t reach the server.';
      setError(`${reason} Saying “stop” and the buttons below still work.`);
    } finally {
      if (turn === turnRef.current) setBusy(false);
    }
  }

  function submit(raw: string, heard?: Heard) {
    const message = raw.trim().slice(0, 300);
    if (!message) return;
    if (isStopCommand(message)) {
      heardRef.current = heard ?? null;
      setText('');
      void stop(message);
    } else if (!busy) {
      heardRef.current = heard ?? null;
      setText('');
      if (proposal && isConfirmCommand(message)) void confirm(proposal, message);
      else void ask(message);
    } else {
      // Kept in the box until the current answer arrives.
      setText(message);
    }
  }

  // The recogniser calls back long after the render that started it.
  useEffect(() => {
    submitRef.current = submit;
  });
  useEffect(() => () => cancelListenRef.current?.(), []);

  function toggleHandsFree() {
    if (handsFree.state !== 'off') {
      handsFree.turnOff();
      return;
    }
    // The two microphones are alternatives.
    cancelListenRef.current?.();
    setHeard(null);
    setError(null);
    handsFree.turnOn();
  }

  function toggleMicrophone() {
    if (heard !== null) {
      cancelListenRef.current?.();
      setHeard(null);
      setListening(false);
      return;
    }
    setError(null);
    setHeard('');
    // The host goes quiet, or it would hear itself.
    setListening(true);
    cancelListenRef.current = listen({
      onPartial: setHeard,
      onFinal: (sentence) => {
        setListening(false);
        submitRef.current(sentence);
      },
      onError: setError,
      onEnd: () => {
        setHeard(null);
        setListening(false);
      },
    });
  }

  if (!status.data?.auctionAgent) return null;
  const listening = heard !== null;
  const canGoHandsFree = !!status.data.voiceTranscription && !!navigator.mediaDevices?.getUserMedia;
  const handsFreeOn = handsFree.state !== 'off';

  return (
    <div className="col-span-2 flex min-w-0 flex-col gap-3 border-t border-border pt-3">
      {exchange && (
        <div className="break-words text-sm">
          <p className="text-muted-foreground">You: {exchange.asked}</p>
          {/* Usually already in the host's caption above. */}
          {exchange.reply !== caption && <p className="mt-1">{exchange.reply}</p>}
        </div>
      )}

      {proposal && (
        <div role="group" aria-label="Confirm auto-bid" className="border border-border-strong p-3">
          <p className="figures text-lg">
            Raise by {money(proposal.stepCents)}, up to {money(proposal.maxCents)}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => void confirm(proposal, 'Confirm')}>
              Confirm and start
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                turnRef.current += 1;
                setBusy(false);
                setProposal(undefined);
                answer('Not now', 'Okay, nothing changed.');
              }}
            >
              Not now
            </Button>
          </div>
        </div>
      )}

      {error && <Notice tone="error">{error}</Notice>}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(text);
        }}
        className="flex gap-2"
      >
        <label htmlFor="host-message" className="sr-only">
          Message to the auction host
        </label>
        <input
          id="host-message"
          type="text"
          autoComplete="off"
          maxLength={300}
          readOnly={listening}
          value={listening ? heard : text}
          placeholder={listening ? 'Listening…' : 'Ask or instruct'}
          onChange={(event) => setText(event.target.value)}
          className={`${inputClass(false)} min-w-0 flex-1`}
        />
        {canListen() && !handsFreeOn && (
          <Button
            type="button"
            variant="secondary"
            aria-pressed={listening}
            aria-label={listening ? 'Stop listening' : 'Speak to the host'}
            onClick={toggleMicrophone}
          >
            {listening ? (
              <IconPlayerStopFilled aria-hidden className="size-4 text-urgent" />
            ) : (
              <IconMicrophone aria-hidden className="size-4" />
            )}
          </Button>
        )}
        <Button type="submit" disabled={listening || !text.trim()}>
          {busy ? '…' : 'Send'}
        </Button>
      </form>

      {canGoHandsFree && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            type="button"
            size="sm"
            variant={handsFreeOn ? 'primary' : 'secondary'}
            aria-pressed={handsFreeOn}
            onClick={toggleHandsFree}
          >
            {handsFreeOn ? 'Stop listening' : 'Talk hands-free'}
          </Button>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={interrupt}
              onChange={(event) => {
                setInterrupt(event.target.checked);
                saveInterruptPreference(event.target.checked);
              }}
            />
            Let me interrupt the host (best with headphones)
          </label>
          <p role="status" className="w-full text-xs text-muted-foreground empty:hidden">
            {HANDS_FREE_STATUS[handsFree.state]}
            {timing && handsFreeOn
              ? ` Last reply began ${seconds(timing.replyMs)} after you spoke (text after ${seconds(timing.textMs)}).`
              : ''}
          </p>
          {handsFree.note && (
            <div className="w-full">
              <Notice tone="info">{handsFree.note}</Notice>
            </div>
          )}
        </div>
      )}

      <p className="text-xs leading-5 text-muted-foreground">
        Try “raise by $7 up to $500” or “am I winning?”. Only you get the answers. Messages are read by an AI service
        {canGoHandsFree ? '; hands-free also sends each sentence it hears there to be transcribed' : ''}
        {canListen() ? '; the mic button uses your browser’s speech service, which may send audio to its maker' : ''}.
      </p>
    </div>
  );
}
