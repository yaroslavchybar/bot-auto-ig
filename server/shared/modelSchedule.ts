const dates = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Kyiv',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function modelDay(now: number) {
  const parts = dates.formatToParts(now)
  return ['year', 'month', 'day']
    .map((key) => parts.find((part) => part.type === key)?.value)
    .join('-')
}

export function afterDays(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}

export function modelMidnight(date: string) {
  const utc = Date.parse(date)
  for (let offset = 3; offset >= 0; offset--) {
    const time = utc - offset * 3600000
    if (modelDay(time) === date) return time
  }
  return utc
}

type Activity = Record<string, boolean | number | string>
type Progress = {
  startedAt?: number
  usernameDone?: boolean
  fullNameDone?: boolean
  avatarDone?: boolean
  lastPost?: string
  posts: number
  postTarget?: number
}

export function modelAction(progress: Progress, activity: Activity) {
  if (!progress.startedAt) return
  const start = modelDay(progress.startedAt)
  if (!progress.avatarDone && activity.setup_enabled !== false)
    return {
      name: 'Profile setup',
      date: afterDays(start, progress.usernameDone && progress.fullNameDone ? 3 : 2),
    }
  if (activity.posting_enabled === false || progress.posts >= (progress.postTarget ?? 9)) return
  const earliest = afterDays(start, 3)
  const interval = Number(activity.post_interval_days ?? 1)
  const next = progress.lastPost ? afterDays(progress.lastPost, interval) : earliest
  return { name: 'Publish photo', date: next > earliest ? next : earliest }
}
