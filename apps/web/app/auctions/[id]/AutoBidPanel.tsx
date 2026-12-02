'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { ApiError } from '@/lib/apiClient';
import {
  type AutoBid,
  autoBidKey,
  getAutoBidRequest,
  MIN_STEP_CENTS,
  startAutoBidRequest,
  stopAutoBidRequest,
} from '@/lib/autoBid';
import { formatCents } from '@/lib/format';
import type { Auction } from '@/lib/types/auction';
import { Button } from '../../components/ui/Button';
import { Field, inputClass } from '../../components/ui/Field';
import { Notice } from '../../components/ui/Notice';

// While it is on, the server is acting, so the panel keeps asking what it did.
const POLL_MS = 2_000;

const toCents = (value: string) => Math.round(Number(value) * 100);

const schema = z.object({
  step: z
    .string()
    .trim()
    .refine((value) => toCents(value) >= MIN_STEP_CENTS, `At least ${formatCents(MIN_STEP_CENTS)}`),
  max: z
    .string()
    .trim()
    .refine((value) => toCents(value) > 0, 'Enter your limit'),
});
type FormValues = z.infer<typeof schema>;

function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  // The only server-side check the form cannot see coming: the price moved.
  if (error.code === 'VALIDATION_ERROR') return 'Your limit is too low for the current price. Raise it and try again.';
  return error.message;
}

function outcome(autoBid: AutoBid): string {
  switch (autoBid.status) {
    case 'STOPPED':
      return 'Auto-bidding is off. Bids it already placed still stand.';
    case 'LIMIT_REACHED':
      return `Auto-bidding stopped: another ${formatCents(autoBid.stepCents)} would pass your ${formatCents(autoBid.maxCents)} limit.`;
    case 'ENDED':
      return 'The auction closed, so auto-bidding finished.';
    default:
      return 'Auto-bidding stopped because your account can’t place bids right now.';
  }
}

const tally = (autoBid: AutoBid) =>
  autoBid.bidsPlaced === 0 || autoBid.lastBidAmountCents === null
    ? 'No bids placed yet.'
    : `${autoBid.bidsPlaced} ${autoBid.bidsPlaced === 1 ? 'bid' : 'bids'} placed, the last at ${formatCents(autoBid.lastBidAmountCents)}.`;

export function AutoBidPanel({
  auction,
  userId,
  accessToken,
  isLeading,
}: {
  auction: Auction;
  userId: string;
  accessToken: string;
  isLeading: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = autoBidKey(auction.id, userId);
  const query = useQuery({
    queryKey,
    queryFn: () => getAutoBidRequest(accessToken, auction.id),
    refetchInterval: (current) => (current.state.data?.autoBid?.status === 'ACTIVE' ? POLL_MS : false),
  });

  // A poll already in flight must not overwrite the answer to Start or Stop.
  const apply = async (result: { autoBid: AutoBid | null }) => {
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, result);
  };
  const start = useMutation({
    mutationFn: (values: FormValues) =>
      startAutoBidRequest(accessToken, auction.id, { stepCents: toCents(values.step), maxCents: toCents(values.max) }),
    onSuccess: apply,
  });
  const stop = useMutation({
    mutationFn: () => stopAutoBidRequest(accessToken, auction.id),
    onSuccess: apply,
  });

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { step: '', max: '' } });
  const [step, max] = useWatch({ control, name: ['step', 'max'] });

  const autoBid = query.data?.autoBid ?? null;
  const open = auction.status === 'ACTIVE' || auction.status === 'PAUSED';
  const active = autoBid?.status === 'ACTIVE';
  if (query.isPending || (!open && !autoBid)) return null;

  const stepCents = toCents(step);
  const nextCents = auction.currentPriceCents + stepCents;
  const previewable = stepCents >= MIN_STEP_CENTS && toCents(max) >= nextCents;

  const onSubmit = (values: FormValues) => {
    const smallestMax = auction.currentPriceCents + toCents(values.step);
    if (toCents(values.max) < smallestMax) {
      setError('max', { message: `At least ${formatCents(smallestMax)}: the current price plus your step` });
      return;
    }
    stop.reset();
    start.mutate(values);
  };

  const stopButton = (
    <Button
      type="button"
      variant="secondary"
      className="w-full"
      disabled={stop.isPending}
      onClick={() => stop.mutate()}
    >
      {stop.isPending ? 'Stopping…' : 'Stop auto-bidding'}
    </Button>
  );

  return (
    <section aria-labelledby="auto-bid-heading" className="panel flex flex-col gap-4 p-5 sm:p-6">
      <div>
        <h2 id="auto-bid-heading" className="text-2xl font-medium">
          Auto-bid
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          We bid for you whenever you&apos;re outbid, up to your limit, even if you close this page. Only you can see
          these settings.
        </p>
      </div>

      {query.isError && !query.data ? (
        <>
          <Notice tone="error">We couldn&apos;t check your auto-bid. It may still be on.</Notice>
          <Button type="button" onClick={() => void query.refetch()}>
            Check again
          </Button>
          {stopButton}
        </>
      ) : active && autoBid ? (
        <>
          <div aria-live="polite">
            <Notice tone="success">
              <p className="font-medium">
                On: {formatCents(autoBid.stepCents)} over each outbid, up to {formatCents(autoBid.maxCents)}.
              </p>
              <p className="mt-1">
                {auction.status === 'PAUSED' ? 'The auction is paused, so it’s waiting. ' : ''}
                {tally(autoBid)}
              </p>
            </Notice>
          </div>
          {query.isError && <Notice tone="error">Can&apos;t reach the server to refresh this. Retrying.</Notice>}
          {stopButton}
        </>
      ) : (
        <>
          {autoBid && (
            <div aria-live="polite">
              <Notice tone="info">
                <p>{outcome(autoBid)}</p>
                {autoBid.bidsPlaced > 0 && <p className="mt-1">{tally(autoBid)}</p>}
              </Notice>
            </div>
          )}
          {open && (
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Raise by ($)" htmlFor="auto-bid-step" error={errors.step?.message}>
                  <input
                    id="auto-bid-step"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="7.00"
                    aria-invalid={errors.step ? true : undefined}
                    aria-describedby={errors.step ? 'auto-bid-step-error' : undefined}
                    {...register('step')}
                    className={`${inputClass(!!errors.step)} figures text-lg!`}
                  />
                </Field>
                <Field label="Up to ($)" htmlFor="auto-bid-max" error={errors.max?.message}>
                  <input
                    id="auto-bid-max"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="500.00"
                    aria-invalid={errors.max ? true : undefined}
                    aria-describedby={errors.max ? 'auto-bid-max-error' : undefined}
                    {...register('max')}
                    className={`${inputClass(!!errors.max)} figures text-lg!`}
                  />
                </Field>
              </div>
              {/* What pressing Start will do, before it is pressed: bids are binding. */}
              {previewable && (
                <p className="text-sm">
                  {auction.status === 'PAUSED'
                    ? 'It starts bidding when the auction resumes.'
                    : isLeading
                      ? 'You’re leading, so it waits until you’re outbid.'
                      : `It will bid ${formatCents(nextCents)} within a few seconds.`}{' '}
                  Bids are binding.
                </p>
              )}
              <Button type="submit" disabled={start.isPending} className="w-full">
                {start.isPending ? 'Starting…' : 'Start auto-bidding'}
              </Button>
            </form>
          )}
        </>
      )}

      {start.isError && <Notice tone="error">{errorMessage(start.error)}</Notice>}
      {stop.isError && (
        <Notice tone="error">Stop didn&apos;t go through, so auto-bidding may still be on. Try again.</Notice>
      )}
    </section>
  );
}
