import type { Id } from './_generated/dataModel'
import type { MutationCtx } from './_generated/server'

export async function setProfilePaused(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  paused: boolean,
) {
  const profile = await ctx.db.get(profileId)
  if (!profile || profile.status === 'deleting' || profile.pendingRenameFrom)
    throw new Error('Profile unavailable')
  if (profile.paused !== paused) await ctx.db.patch(profileId, { paused })
}
