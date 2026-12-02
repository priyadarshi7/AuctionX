# 0053 — Talking to the auction host

> Extended by [ADR-0054](0054-hands-free-voice.md): hands-free listening with
> server-side transcription. The browser recogniser stays as tap-to-talk.

## Context

The host announces the sale (ADR-0049) and the server can bid on a standing
instruction (ADR-0052). A bidder wants to give that instruction by speaking or
typing, stop it the same way, and ask questions that only they hear answered.

## Problem

A language model must understand free speech without being able to spend the
bidder's money, state a wrong price, leak the reserve, or be steered by text a
seller wrote. Stopping must work when the model does not.

## Options Considered

What the model may do:

1. **Read the message into an intent and amounts; code does the rest** — chosen.
2. An agent with tools (read the sale, start bidding). Handles longer
   conversations, but a misheard sentence or planted instruction can act.
3. Fixed phrase matching. No cost or model, but "five bucks at a time, no more
   than 120" would not be understood.

Starting bids:

1. **A proposal the bidder confirms** (button, or the word "confirm") — chosen.
2. Start at once. One mishearing would place binding bids.

Speech:

1. **The browser's recogniser** — chosen: free, nothing to host.
2. A speech model on the server — private from the browser maker and works in
   Firefox, but costs quota or hosting and uploads audio to us.

## Decision

`POST /api/v1/auctions/:id/agent` with `{message, draft?}` returns
`{reply, proposal?, draft?, stopped?}`.

```mermaid
flowchart TD
  M[Speech or text] --> S{Plain stop?}
  S -- yes --> D[DELETE auto-bid, no model]
  S -- no --> I[Model: intent and amounts<br/>sees only the message]
  I -- auto_bid --> P[Code validates against the database]
  P --> C[Proposal] -- bidder confirms --> U[PUT auto-bid, ADR-0052]
  I -- stop --> D2[Stop this bidder's instruction]
  I -- status --> T[Templated answer from the database]
  I -- item question --> Q[Second model call<br/>sees only the public listing and question]
```

- **No path from the model to a bid.** The only write the endpoint can make is
  Stop. Starting uses the same request as the form.
- **Two isolated calls.** The command reader never sees seller-written text. The
  item answerer sees four public fields and returns only text, shown as coming
  from the listing.
- **Facts come from code.** Prices, standing, time and auto-bid state are
  templates over database reads. The reserve is never in a prompt or a reply.
- **Stateless.** While the host is asking for a missing amount, the page sends
  back what was collected. It is the caller's own data and is confirmed anyway.
- **Local commands.** A whole-message "stop" goes straight to `DELETE`; a
  whole-message "confirm" accepts the proposal.
- **Limits** (shared model quota): 20 per 5 minutes per user, 100 an hour per
  IP, 500 an hour for the deployment. 10 s timeout, one retry on unreadable
  output, none on 429.
- Messages are not logged; the intent is. A request the provider rejects logs
  its error text, which can quote the model's output.

## Failure Behaviour

- Model down, slow, rate limited or not configured: 503 or 429 with a plain
  message. The form, the Stop button and a spoken or typed "stop" still work.
  Without a key the box is hidden.
- Stop pressed while a start is in flight: stop is sent again after it.
- Price passes the limit before confirmation: the start is refused and the host
  asks for a new limit.
- No microphone, blocked, or unsupported browser: typing.

## Tradeoffs

- Messages go to Groq. Chrome's recogniser sends audio to Google; Firefox has
  none. The page says so.
- One sentence at a time: no memory beyond the amounts being collected.
- A phrasing like "stop bidding for good, thanks" needs the model, so it fails
  if the model does. The button does not.
- An item answer can still be wrong, or coloured by what the seller wrote.
- English only.

## Verification

Unit tests for the planning and answering rules and the local commands;
integration tests with a faked model, including that nothing starts without
confirmation and the reserve reaches neither prompt nor reply. Against the real
model, 20 of 20 sample phrases were read as expected and an instruction planted
in a listing was ignored (a sample, not a guarantee). Headless Chrome against
the development servers covered the conversation, with the microphone faked.
Speech recognition with a real microphone has not been tested.

## Revisit Conditions

- Misread phrases in real use (collect them as test cases).
- Firefox users or privacy needs speech (server-side transcription).
- Conversations need memory.
