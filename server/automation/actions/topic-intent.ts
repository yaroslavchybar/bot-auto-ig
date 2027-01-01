import type { FeedPostContext } from '../../shared/warmupTopics.js'
import type { BrowseSession } from './session.js'

type TopicContext = Pick<FeedPostContext, 'text' | 'relationship'>
export type TopicMatcher = typeof topicContentMatches

function words(value: string) {
  return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu)?.join(' ') ?? ''
}

export async function topicContentMatches({ text }: TopicContext, topics: readonly string[], session: BrowseSession) {
  session.check()
  const content = ' ' + words(text) + ' '
  return topics.some(topic => {
    const phrase = words(topic)
    return phrase !== '' && content.includes(' ' + phrase + ' ')
  })
}
