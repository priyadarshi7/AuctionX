'use client';

import { IconPlayerPlay, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { isOptimisticBid } from '@/lib/bids';
import type { AuctionResult, HostSnapshot } from '@/lib/host/narrator';
import { useAuctionHost } from '@/lib/host/useAuctionHost';
import { listMyOrdersRequest } from '@/lib/orders';
import type { Auction, Bid } from '@/lib/types/auction';
import { useAuthStore } from '@/store/authStore';
import { Auctioneer, setMouthLevel } from '../../components/host/Auctioneer';
import { Button } from '../../components/ui/Button';
import { HostTalk } from './HostTalk';

// Matches listBidsRequest's default page.
const BID_PAGE_SIZE = 20;

// A stable three-digit number for the viewer's paddle. Presentation only.
function paddleNumber(userId: string | null): string {
  if (!userId) return 'X';
  return String((parseInt(userId.replace(/-/g, '').slice(0, 6), 16) % 900) + 100);
}

// The viewer's personal auction host (ADR-0049). Its announcements are made
// from the data the page shows; talking to it is HostTalk (ADR-0053). The
// reserve price is deliberately never given to it.
export function AuctionHost({ auction, bids }: { auction: Auction; bids: Bid[] | undefined }) {
  const hostRef = useRef<SVGSVGElement>(null);
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const authStatus = useAuthStore((state) => state.status);
  const viewerId = user?.id ?? null;
  const isSeller = viewerId === auction.sellerId;

  const topBid = bids?.reduce<Bid | null>((best, bid) => (!best || bid.amountCents > best.amountCents ? bid : best), null);
  // The seller and the highest bidder would have an order if the lot sold, so
  // for them the outcome can be proved. Nobody else can tell from here.
  const canProve =
    auction.status === 'ENDED' && !!accessToken && !!topBid && (isSeller || topBid.bidderId === viewerId);
  const orders = useQuery({
    queryKey: ['orders', 'auction-host', auction.id, viewerId],
    queryFn: () => listMyOrdersRequest(accessToken as string),
    enabled: canProve,
  });

  let result: AuctionResult = 'unknown';
  if (canProve) {
    const order = orders.data?.orders.find((candidate) => candidate.auctionId === auction.id);
    if (orders.isPending) result = 'pending';
    else if (order) result = order.buyerId === viewerId ? 'won' : 'sold';
    else if (orders.isSuccess) result = 'unsold';
  }

  // Until the session is resolved the host cannot know who it is talking to.
  const knowsViewer = authStatus === 'authenticated' || authStatus === 'anonymous';
  const snapshot: HostSnapshot | null =
    bids && knowsViewer
      ? {
          status: auction.status,
          title: auction.title,
          startingPriceCents: auction.startingPriceCents,
          currentPriceCents: auction.currentPriceCents,
          endsAt: auction.endTime ? new Date(auction.endTime).getTime() : null,
          bids: bids.map((bid) => ({
            id: bid.id,
            bidderId: bid.bidderId,
            amountCents: bid.amountCents,
            unconfirmed: isOptimisticBid(bid),
          })),
          bidPageSize: BID_PAGE_SIZE,
          viewerId,
          isSeller,
          result,
        }
      : null;

  const { caption, mood, voiceOn, voiceWaiting, voiceFailed, toggleVoice, catchUp, say, setListening, linesDuring } =
    useAuctionHost(snapshot, (level) => setMouthLevel(hostRef.current, level));

  return (
    // On a phone the caption gets the full width under the avatar and buttons;
    // on wider screens it sits beside the avatar.
    <section
      aria-label="Auction host"
      className="panel grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-4 gap-y-3 p-4"
    >
      <Auctioneer
        ref={hostRef}
        mood={mood}
        paddleNumber={paddleNumber(viewerId)}
        className="w-28 sm:row-span-2 sm:w-36"
      />
      <div className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1">
        <p className="eyebrow">AI host</p>
        {/* Announced by screen readers only while the host itself is silent. */}
        <p aria-live={voiceOn ? 'off' : 'polite'} className="mt-1 min-h-14 break-words font-serif text-lg leading-7">
          {caption || 'One moment…'}
        </p>
      </div>
      <div className="col-start-2 row-start-1 flex flex-col items-start gap-2 self-center sm:row-start-2 sm:flex-row sm:flex-wrap sm:self-start">
        <Button type="button" size="sm" variant="secondary" aria-pressed={voiceOn} onClick={toggleVoice}>
          {voiceOn ? <IconVolumeOff aria-hidden className="size-4" /> : <IconVolume aria-hidden className="size-4" />}
          {voiceOn ? 'Mute' : 'Turn on voice'}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={catchUp} disabled={!snapshot}>
          <IconPlayerPlay aria-hidden className="size-4" />
          Catch me up
        </Button>
      </div>
      {voiceWaiting && (
        <p role="status" className="col-span-2 text-xs text-muted-foreground">
          The voice will come back with your first click on this page.
        </p>
      )}
      {voiceFailed && (
        <p role="status" className="col-span-2 text-xs text-muted-foreground">
          The voice isn&apos;t available in this browser, so the host will use captions.
        </p>
      )}
      {accessToken && user && (
        <HostTalk
          key={user.id}
          auctionId={auction.id}
          userId={user.id}
          accessToken={accessToken}
          caption={caption}
          say={say}
          setListening={setListening}
          linesDuring={linesDuring}
        />
      )}
      {authStatus === 'anonymous' && (
        <p className="col-span-2 border-t border-border pt-3 text-xs text-muted-foreground">
          Log in to ask the host questions or have it bid for you.
        </p>
      )}
    </section>
  );
}
