import type { SessionResult } from './sessions.js';
import type { ActionLogger, StopCheck } from './actions/shared.js';
import { addLogContext } from '../shared/logger.js';

type BrowseControls = {
  stopped: StopCheck;
  now: () => number;
  random: (min: number, max: number) => number;
  sleep: (ms: number) => Promise<void>;
  log: ActionLogger;
};

const MAX_BROWSING_STALLS = 3;
const pauseBeforeBrowsing = async (deadline: number, reason: string, controls: BrowseControls, stalls: number) => {
  if (reason === 'stalled') {
    if (stalls >= MAX_BROWSING_STALLS || controls.now() >= deadline) {
      const stall = { reason, attempts: stalls, deadlineReached: controls.now() >= deadline,
        remainingMs: Math.max(0, deadline - controls.now()) };
      addLogContext({ browsingStall: stall });
      controls.log({ event: 'automation.routine.browsing_unavailable', ...stall, outcome: 'error' });
      return false;
    }
    controls.log({ event: 'automation.routine.browsing_retry', reason, attempts: stalls,
      remainingSeconds: Math.max(0, deadline - controls.now()) / 1000 });
  }
  const delay = Math.min(controls.random(1000, 3000), Math.max(0, deadline - controls.now()));
  if (delay > 0) await controls.sleep(delay);
  return reason !== 'stalled' || controls.now() < deadline;
};

export async function browseUntilEnd(
  session: { deadline: number; browse: (minutes: number) => Promise<SessionResult['reason']> }, controls: BrowseControls,
): Promise<SessionResult['reason']> {
  let stalls = 0;
  while (!controls.stopped() && controls.now() < session.deadline) {
    const reason = await session.browse((session.deadline - controls.now()) / 60_000);
    if (reason === 'skipped' || reason === 'stopped' || controls.stopped()) return reason;
    stalls = reason === 'stalled' ? stalls + 1 : 0;
    if (!await pauseBeforeBrowsing(session.deadline, reason, controls, stalls)) return 'stalled';
  }
  return controls.stopped() ? 'stopped' : 'finished';
}