export type Profile = {
  modelId?: string
  modelName?: string
  attention?: 'error' | 'review'
  paused?: boolean
  igLoggedIn?: boolean
  unreadChatCount?: number
  unreadChatsCheckedAt?: number
  pendingRenameFrom?: string
  id: string
  name: string
  proxy?: string
  proxyType?: string
  fingerprintOs?: string
  cookiesJson?: string
  status?: string
  inUse?: boolean
}

export type ProfileEditValues = Pick<Profile, 'name' | 'proxy' | 'proxyType' | 'fingerprintOs' | 'cookiesJson'>
