# 0054 — Hands-free voice

## Context

A bidder can talk to the host (ADR-0053), but taps the microphone for every
sentence, using the browser's recogniser. We want a continuous voice agent:
speak at any time, interrupt the host, and hear an answer quickly, at no cost.

## Problem

An open microphone hears silence, room noise, other people and the host itself.
The host says "confirm to start" aloud, and a confirmation places binding bids.
Transcription quota is shared by every user. Stopping must stay reliable.

## Options Considered

**Finding sentences**

1. **Silero voice detection in the browser** (`@ricky0123/vad-web`) — chosen:
   silence never leaves the device. Costs a dependency and a first-use download
   of about 17 MB (model and WebAssembly runtime, before compression).
2. A loudness threshold — no dependency, but triggers on keyboards and fans.
3. Stream all audio to the server — central control; uses bandwidth and quota
   on silence and sends everything heard.

**Speech to text**

1. **Whisper on Groq, one finished sentence per request** — chosen.
2. The browser recogniser — free and live, but cannot be fed the detector's
   audio, and Firefox has none. It stays as the tap-to-talk button.
3. A streaming transcription service — lower delay; paid beyond a free credit.

**Transport**

1. **One HTTP upload per sentence** — chosen: commands are short.
2. WebSocket or WebRTC streaming — needed for long, overlapping conversation.

**Where transcription goes**

1. **A separate endpoint returning text** — chosen: the page keeps its local
   "stop" and "confirm" handling and the agent endpoint is unchanged.
2. Audio straight into the agent — one request fewer, but "stop" would depend
   on the language model.

## Decision

```mermaid
sequenceDiagram
  participant M as Microphone
  participant V as Detector (browser)
  participant P as Page
  participant A as API
  participant G as Groq
  M->>V: audio
  V->>P: speech began (host stops, if interruption is on)
  V->>P: sentence, after 700 ms of silence
  P->>A: POST /api/v1/voice/transcriptions (16 kHz WAV)
  A->>G: Whisper
  G-->>A: segments with confidence scores
  A-->>P: text (doubtful segments dropped)
  P->>P: echo and confirmation rules
  P->>A: agent request, or DELETE for a plain stop
```

**Rules for what was heard** (`lib/voice/heardRules.ts`, in this order):

1. A whole-message "stop" is always obeyed.
2. "Confirm" is refused if the host was audible during the sentence or within
   800 ms before it.
3. If the host was audible and at least 80% of the words are its own, the
   sentence is dropped as echo.

**Guards**

- Interruption can be switched off, for speakers the microphone picks up.
- Talk the agent finds unrelated to the sale gets no spoken reply.
- Upload: only 16 kHz mono PCM WAV of 0.2–16 s, checked before any model call.
- Segments are dropped above 0.6 no-speech probability, below −1 average log
  probability, or above 2.4 compression ratio (the original Whisper decoder's
  cut-offs).
- The transcription prompt contains no command words, so noise cannot echo one.
- Limits: 12 a minute per user, 200 an hour per IP, 18 a minute for the
  deployment (Groq documents 20 a minute as the base account limit).
- Neither audio nor text is stored or logged; scores and timings are.
- The microphone is released after five minutes without a command.

## Failure Behaviour

- Transcription fails or is rate limited: hands-free turns off, releases the
  microphone and says so, including to use the Stop button if "stop" was said.
- Detector cannot load or microphone is blocked: a message; typing, the
  tap-to-talk button and every on-screen control still work.
- A slow transcription that arrives after a newer one is discarded, unless it
  is a stop.
- Echo triggers interruption: the host keeps cutting itself off; the bidder
  turns interruption off.

## Tradeoffs

- A spoken stop now depends on Groq. The Stop button does not.
- A pause longer than 700 ms splits a sentence; the agent then asks for the
  missing amount.
- Every sentence heard is sent to Groq, including other people's talk. The page
  says so.
- Anyone near the microphone can say "stop", or "confirm" while a proposal is
  open. There is no speaker recognition.
- The echo rules compare words, so they can drop a real command that repeats
  the host, or miss a badly transcribed echo.
- Groq bills each request as at least 10 seconds.

## Verification

Unit tests cover the WAV encoder and the rules; API tests, with a faked model,
cover validation, the confidence filter and failures. In headless Chrome
against the development servers, with synthesised speech fed in as the
microphone and a silent stand-in for the host's voice, against the real models:
proposal, confirm refused over the host and accepted after it, question,
unrelated talk, stop over the host, interruption on and off, release of the
microphone, and a blocked transcription request. Over five turns the reply
began 1.2–1.6 s after speech ended (text after 1.0–1.2 s), on a development
machine and without a real voice engine's start-up (0.4–0.7 s in ADR-0049).

**Not tested:** a real microphone, a human voice, room noise, real speakers
(whether the host is heard), and the production build host.

## Revisit Conditions

- The echo test (`/voice-lab`) shows the microphone hears the host: default
  interruption off, or play the voice through audio the browser can cancel.
- Real speech is often cut off or slow to answer: tune the silence wait.
- Confidence cut-offs reject short real commands such as "stop".
- Users exceed the shared quota, or need continuous conversation: streaming.
