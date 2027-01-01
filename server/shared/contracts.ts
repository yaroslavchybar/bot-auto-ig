export type ProfileRecord = {
  paused?: boolean
  pendingRenameFrom?: string
  id: string
  igAccountId?: string
  name: string
  igLoggedIn?: boolean
  unreadChatCount?: number
  unreadChatsCheckedAt?: number
  createdAt?: number
  proxy?: string
  proxyType?: string
  status?: string
  inUse: boolean
  fingerprintOs?: string
  fingerprintSeed?: number
  cookiesJson?: string
  modelId?: string
  lastOpenedAt?: number
}

export type SocketTopic = 'all' | 'displays'

export type WebSocketEventType =
  | 'automation_status'
  | 'error'
  | 'session_started'
  | 'profile_started'
  | 'profile_completed'
  | 'model_setup_after_session'
  | 'session_decision'
  | 'session_ended'
  | 'worker_waiting'
  | 'display_allocated'
  | 'display_released'

type EventFields = {
  decision?: import('./sessionDecision.js').SessionDecision | null
  displayId?: string
  dueAt?: number
  automationId?: string
  id?: string
  status?: string
  profileName?: string
  profileId?: string
  error?: string
  vncPort?: number
  displayNum?: number
  ts?: string | number
}

export type WorkerEvent = {
  [Kind in WebSocketEventType]: EventFields & { type: Kind }
}[WebSocketEventType]
