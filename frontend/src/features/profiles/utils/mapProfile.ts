import type { Profile } from '../types'
import type { Doc } from '../../../../../convex/_generated/dataModel'

export function mapProfileRecord(
  record: Pick<
    Doc<'profiles'>,
    | '_id'
    | 'name'
    | 'modelId'
    | 'proxy'
    | 'proxyType'
    | 'fingerprintOs'
    | 'status'
    | 'inUse'
    | 'paused'
    | 'pendingRenameFrom'
    | 'igLoggedIn'
    | 'unreadChatCount'
    | 'unreadChatsCheckedAt'
    | 'cookiesJson'
  > & { modelName?: string; attention?: Profile['attention'] },
  options?: { includeCookies?: boolean },
): Profile {
  return {
    id: record._id,
    attention: record.attention,
    name: record.name,
    modelId: record.modelId,
    modelName: record.modelName,
    proxy: record.proxy,
    proxyType: record.proxyType,
    fingerprintOs: record.fingerprintOs,
    status: record.status,
    inUse: record.inUse,
    paused: record.paused,
    pendingRenameFrom: record.pendingRenameFrom,
    igLoggedIn: record.igLoggedIn,
    unreadChatCount: record.unreadChatCount,
    unreadChatsCheckedAt: record.unreadChatsCheckedAt,
    ...(options?.includeCookies ? { cookiesJson: record.cookiesJson } : {}),
  }
}
