# 0051 — Who may see the reserve price

## Context

A seller can set a reserve: the lowest price at which the lot will sell
(ADR-0023).

## Problem

`GET /auctions` and `GET /auctions/:id` sent the whole row, so anyone could
read another seller's reserve and bid exactly to it.

## Options Considered

1. **Remove it in the public responses for everyone but the seller and admins**
   — chosen.
2. Never store it with the listing (separate table) — stronger by design;
   migration and query changes for one field.
3. Show everyone only whether a reserve exists or has been met — a product
   feature, not decided here.

## Decision

`toAuctionView` in the auctions service drops `reservePriceCents` unless the
viewer is the owner or an admin. The field is omitted rather than set to
`null`, which would read as "no reserve". The cache still holds the full row;
the filter runs on every response. Search results never carried the field.

## Tradeoffs

- It is a filter at the edge: a new endpoint that returns auctions must use it.
- Bidders cannot tell whether a lot has a reserve until it closes unsold.
- An admin demoted within the token's lifetime still sees it for up to 15
  minutes.

## Revisit Conditions

- More confidential fields appear on listings (option 2).
- Bidders need a "reserve met" indicator (option 3).
