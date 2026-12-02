'use client';

import { useId, type Ref } from 'react';
import styles from './auctioneer.module.css';

// What the host is doing. Talking is separate (the mouth follows `--mouth`),
// because the host can be announcing something in any of these.
export const HOST_MOODS = {
  idle: 'Waiting',
  listening: 'Listening',
  thinking: 'Thinking',
  confirming: 'Waiting for your yes',
  accepted: 'Bid accepted',
  outbid: 'You have been outbid',
  closed: 'Bidding closed',
  sold: 'Sold',
  won: 'You won',
  lost: 'Not this time',
} as const;

export type HostMood = keyof typeof HOST_MOODS;

// Mouth movement is written straight to the element, not through React state:
// it changes every animation frame and nothing else needs to re-render.
export function setMouthLevel(host: SVGSVGElement | null, level: number) {
  host?.style.setProperty('--mouth', level.toFixed(3));
}

export function Auctioneer({
  mood,
  paddleNumber,
  ref,
  className = '',
}: {
  mood: HostMood;
  // Shown on the viewer's paddle when the host raises it for them.
  paddleNumber: string;
  ref?: Ref<SVGSVGElement>;
  className?: string;
}) {
  // Definition ids must be unique if two hosts are ever on one page.
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const hatch = `hatch-${id}`;
  const aboveRostrum = `above-rostrum-${id}`;

  return (
    <svg
      ref={ref}
      viewBox="0 0 320 360"
      role="img"
      aria-label={`AI auction host. ${HOST_MOODS[mood]}.`}
      data-mood={mood}
      className={`${styles.host} ${className}`}
    >
      <defs>
        {/* Engraving-style shading. */}
        <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="5" className={styles.hatchLine} />
        </pattern>
        <clipPath id={aboveRostrum}>
          <rect width="320" height="278" />
        </clipPath>
      </defs>

      {/* Arch behind the rostrum. */}
      <path d="M40 300V130a120 120 0 0 1 240 0v170" className={styles.arch} />

      {/* The viewer's paddle, hidden below the rostrum until it is needed.
          The clip stays put while the paddle moves inside it. */}
      <g clipPath={`url(#${aboveRostrum})`}>
        <g className={styles.paddle}>
          <path d="M62 250v70" className={styles.handle} />
          <ellipse cx="62" cy="212" rx="32" ry="40" className={styles.paddleFace} />
          <text x="62" y="221" textAnchor="middle" className={styles.paddleText}>
            {paddleNumber}
          </text>
        </g>
      </g>

      <g className={styles.figure}>
        {/* Coat, lapels, shirt and bow tie. */}
        <path d="M82 300c2-62 24-92 52-100l26 16 26-16c28 8 50 38 52 100z" className={styles.paper} />
        <path d="M82 300c2-62 24-92 52-100l26 16 26-16c28 8 50 38 52 100z" fill={`url(#${hatch})`} />
        <path d="M134 200l26 68 26-68-26 16z" className={styles.paper} />
        <path d="M134 200l-14 34 40 44M186 200l14 34-40 44" className={styles.line} />
        <path d="M160 216l-20-10v22zM160 216l20-10v22z" className={styles.accentFill} />
        <circle cx="160" cy="216" r="5" className={styles.accentFill} />

        <g className={styles.head}>
          <path d="M144 170v34M176 170v34" className={styles.line} />
          <circle cx="104" cy="130" r="11" className={styles.paper} />
          <circle cx="216" cy="130" r="11" className={styles.paper} />
          <path d="M108 118c0-40 22-66 52-66s52 26 52 66c0 44-24 70-52 70s-52-26-52-70z" className={styles.paper} />
          <path
            d="M107 118c-6-46 20-74 56-74 34 0 56 22 50 70-8-6-12-18-14-30-22 14-50 8-62-4-4 18-16 32-30 38z"
            className={styles.ink}
          />

          <g className={styles.brows}>
            <path d="M121 101q14-8 27-1" className={styles.line} />
            <path d="M172 100q13-7 27 1" className={styles.line} />
          </g>
          <g className={styles.eyes}>
            <circle cx="136" cy="120" r="4.5" className={styles.ink} />
            <circle cx="184" cy="120" r="4.5" className={styles.ink} />
          </g>
          <circle cx="136" cy="120" r="18" className={styles.glass} />
          <circle cx="184" cy="120" r="18" className={styles.glass} />
          <path d="M154 118q6-5 12 0M118 119l-9 4M202 119l9 4" className={styles.line} />
          <path d="M161 126q-4 16-7 19 4 4 10 2" className={styles.line} />

          <ellipse cx="160" cy="173" rx="13" ry="10" className={styles.mouth} />
          <path d="M146 170q14 17 28 0" className={styles.smile} />
          <path d="M148 178q12-10 24 0" className={styles.frown} />
          <path
            d="M160 147c-8-7-22-4-27 3-4 6-11 6-14 1 0 12 14 15 23 10 8-4 14-5 18-3 4-2 10-1 18 3 9 5 23 2 23-10-3 5-10 5-14-1-5-7-19-10-27-3z"
            className={styles.ink}
          />
        </g>

        {/* Sound arriving at the ear. */}
        <g className={styles.waves}>
          <path d="M236 112q10 18 0 36" className={styles.accentLine} />
          <path d="M248 102q18 28 0 56" className={styles.accentLine} />
        </g>
      </g>

      <g className={styles.thought}>
        <circle cx="222" cy="64" r="4" className={styles.accentFill} />
        <circle cx="238" cy="48" r="6" className={styles.accentFill} />
        <circle cx="259" cy="32" r="8" className={styles.accentFill} />
      </g>

      {/* Rostrum. */}
      <path d="M44 278h232v16H44z" className={styles.paper} />
      <path d="M58 294h204l-10 62H68z" className={styles.paper} />
      <path d="M58 294h204l-10 62H68z" fill={`url(#${hatch})`} />
      <path d="M112 308h96v32h-96z" className={styles.paper} />
      <text x="160" y="329" textAnchor="middle" className={styles.plate}>
        AI HOST
      </text>

      {/* Sound block, the arm, and the gavel pivoting at the hand. */}
      <path d="M205 270h34v8h-34z" className={styles.paper} />
      <path d="M222 228c26-2 50 10 59 27l-15 12c-9-14-27-21-46-19z" className={styles.paper} />
      <path d="M222 228c26-2 50 10 59 27l-15 12c-9-14-27-21-46-19z" fill={`url(#${hatch})`} />
      <g className={styles.gavel}>
        <path d="M272 262l-40-4" className={styles.handle} />
        <rect x="212" y="238" width="24" height="34" rx="3" className={styles.accentFill} />
        <circle cx="272" cy="262" r="10" className={styles.paper} />
      </g>
      <g className={styles.knock}>
        <path d="M198 262l-12-6M200 248l-8-12M246 252l8-12" className={styles.accentLine} />
      </g>
    </svg>
  );
}
