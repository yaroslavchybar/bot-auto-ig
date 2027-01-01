import type { HttpRouter } from "convex/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { jsonResponse, parseBody, withErrorHandling } from "./shared";

export function registerRoutineRoutes(http: HttpRouter) {
  http.route({
    path: "/api/routines/ready",
    method: "POST",
    handler: withErrorHandling(async (ctx, request) => {
      const b = await parseBody(request);
      return jsonResponse(
        await ctx.runQuery(internal.routines.ready, {
          automationId: b.automationId as Id<"automations">,
          profileId: b.profileId as Id<"profiles">,
          checkpoint: b.checkpoint === true,
          now: Date.now(),
        }),
      );
    }),
  });
  http.route({
    path: "/api/routines/session",
    method: "POST",
    handler: withErrorHandling(async (ctx, request) => {
      const b = await parseBody(request);
      await ctx.runMutation(internal.routines.recordSession, {
        automationId: b.automationId as Id<"automations">,
        profileId: b.profileId as Id<"profiles">,
        activityCompleted: b.activityCompleted === true,
        issue: b.issue,
      });
      return jsonResponse({ ok: true });
    }),
  });
}