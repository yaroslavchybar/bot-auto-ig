import type { Page } from "playwright-core";
import {
  routineReady,
  routineRecordSession,
  type DbAutomationRow,
} from "../shared/convexClient.js";
import { runBrowsingSession } from "./sessions.js";
import type { ActionLogger, StopCheck } from "./actions/shared.js";
import { assertInstagramReady } from './actions/instagram-state.js';

const dependencies = {
  ready: routineReady,
  record: routineRecordSession,
  session: runBrowsingSession,
  instagram: assertInstagramReady,
};

export async function runRoutineSession(
  automation: DbAutomationRow,
  profileId: string,
  page: Page,
  log: ActionLogger,
  stopped: StopCheck,
  deps = dependencies,
  liveAccess?: () => boolean,
) {
  const shouldStop = () => stopped() || Boolean(liveAccess && !liveAccess());
  let activityCompleted = false, hadActivity = false;
  let issue: string | undefined;
  try {
    if (shouldStop() || !await deps.ready(automation._id, profileId, true)) return;
    await deps.instagram(page);
    if (shouldStop()) return;
    if (/\/accounts\/login|\/challenge|\/checkpoint/.test(page.url()))
      throw new Error("Instagram login or challenge needs attention");
    const result = await deps.session(
      profileId,
      automation._id,
      { ...automation.routine!.activity,
        warmup_labels: automation.routine!.interests?.map(interest => interest.label),
        warmup_topics: automation.routine!.interests?.map(interest => interest.description ?? interest.label) ?? automation.routine!.activity.warmup_topics },
      page,
      log,
      shouldStop,
    );
    hadActivity = result.minutes > 0;
    activityCompleted = hadActivity && result.reason === 'finished';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cancelled = stopped() && message === 'Browser worker stopped';
    if (!cancelled) issue = message;
    log({ event: 'automation.routine_result', error, outcome: cancelled ? 'cancelled' : 'error' });
  } finally {
    await deps.record(automation._id, profileId, activityCompleted, issue);
  }
  return hadActivity && !issue;
}
