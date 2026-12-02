import { runAutoBidsOnce } from '../../modules/autobids/engine';
import { logger } from '../observability/logger';

// Also the pace of a duel between two agents: one bid per auction per scan, slow
// enough for people watching to follow.
const SCAN_INTERVAL_MS = 2_000;

let intervalHandle: NodeJS.Timeout | undefined;
let scanning = false;

export function startAutoBidWorker(): void {
  if (intervalHandle) {
    return;
  }
  intervalHandle = setInterval(() => {
    // A slow scan must not have a second one started on top of it.
    if (scanning) return;
    scanning = true;
    void runAutoBidsOnce()
      .catch((err: unknown) => {
        logger.error({ err }, 'Auto-bid worker scan failed');
      })
      .finally(() => {
        scanning = false;
      });
  }, SCAN_INTERVAL_MS);
}

export function stopAutoBidWorker(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = undefined;
  }
}
