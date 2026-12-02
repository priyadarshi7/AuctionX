# 0052 — Auto-bidding

## Context

A bidder wants to say once "bid $7 over whoever outbids me, up to $500", and be
able to stop it. It is the engine under the auction host acting as a personal
agent (ADR-0049); talking to it comes later.

## Problem

Something has to bid for a user who may have closed the page, without ever
exceeding their limit, bidding after they said stop, or breaking any rule a
manual bid obeys.

## Options Considered

Where it runs:

1. **Server** — chosen.
2. Browser — no new table, but stops when the tab closes or the phone sleeps,
   and depends on the session staying alive.

How it learns it was outbid:

1. **A worker that checks the database every 2 seconds** — chosen. One query;
   recovers by itself after pauses, errors and restarts; no Kafka dependency.
2. A consumer of the `bid.outbid` event — scales better, but needs a second
   mechanism for starting, resuming from a pause and retrying, and stops when
   Kafka does.
3. Answering inside the incoming bid's transaction — instant, but lengthens the
   lock on the hottest row and lets one bid set off a chain of others.

At the limit:

1. **Stop when one more step would pass it** — chosen: the step is what the
   bidder asked for.
2. Place a last bid of exactly the limit.

What decides: plain code (`decide`). A language model may later translate speech
into `{step, limit}` for the user to confirm; it never places a bid.

## Decision

- `auto_bids`: one row per (auction, bidder) holding step, limit and status
  (`ACTIVE`, `STOPPED`, `LIMIT_REACHED`, `ENDED`, `FAILED`).
- `PUT | GET | DELETE /api/v1/auctions/:id/auto-bid`, own row only. The limit is
  private and is not logged.
- The worker bids through `placeBid`, so validation, anti-sniping, the outbox
  and notifications are unchanged.
- Two checks run inside the bid transaction, under the auction's row lock: the
  price is the one the decision was made on, and an `UPDATE` of the instruction
  still matches `ACTIVE` with the same terms. Either failing abandons the bid.
  The same `UPDATE` keeps the tally, so bid and tally commit together.
- Idempotency key `autobid:{id}:{price answered}`: two workers (several API
  instances) cannot answer the same price twice.
- Smallest step $1.

```mermaid
sequenceDiagram
  participant W as Worker (every 2 s)
  participant DB as PostgreSQL
  W->>DB: active instructions with price and leader
  W->>W: decide()
  W->>DB: BEGIN, lock auction
  W->>DB: price unchanged? instruction still ACTIVE?
  W->>DB: insert bid, update price, outbox
  W->>DB: COMMIT (or roll back)
```

Lock order is auction then instruction. Stop touches only the instruction, so
the two cannot deadlock: Stop either wins (no bid) or waits for the bid to
commit.

## Failure Behaviour

- API restarts: instructions are rows; the next scan carries on.
- Database error on one instruction: logged, retried next scan.
- Redis down: as for manual bids.
- Account suspended or unverified: `FAILED`.
- Auction paused: waits. Ended or cancelled: `ENDED`.

## Tradeoffs

- Reaction takes up to about 2 seconds, so a bid in the last moments relies on
  anti-sniping extending the auction.
- Every scan reads all active instructions, one bid at a time. That needs
  batching or events when there are many.
- A duel between agents is many bids, many outbid notifications and many
  refetches by everyone watching, and it keeps extending the auction until a
  limit is hit. Anonymous viewers' rate limit (60 requests a minute) is likely
  to be reached during one.
- Fixed steps, not eBay-style proxy bidding (which settles a duel in one move).
- On a host that sleeps when idle, bidding pauses with it.
- Only the latest instruction per auction is kept; the bids remain.
- Ending at the limit raises no notification of its own (the outbid one does).

## Verification

Unit tests for the rule; integration tests for stop, replaced terms, a moved
price, the owner's own manual bid, parallel workers and two agents. The four
tests aimed at the in-transaction checks fail when those checks are removed.
Headless Chrome against the development servers: start, answered outbids, limit,
bidding with the page closed, stop, and no bid afterwards.

## Revisit Conditions

- Scans slow down or reaction time matters (events).
- Duels become a nuisance (proxy resolution, batched notifications).
