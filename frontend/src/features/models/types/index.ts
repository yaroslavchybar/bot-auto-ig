export type Model = {
  id: string
  name: string
  defaultOs?: 'windows' | 'macos'
  pauseNewProfiles?: boolean
}

export type ModelContentItem = {
  id: string
  kind: 'posts' | 'avatars'
  name: string
  variantCount: number
  usedCount: number
}
