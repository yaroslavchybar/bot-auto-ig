import { useEffect } from 'react'
import { usePaginatedQuery } from 'convex/react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import type { Model, ModelContentItem } from '../types'

function useHistory(model: Model, sourceId: string, archived: boolean) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.models.publications,
    {
      modelId: model.id as Id<'models'>,
      sourceId,
      archived,
    },
    { initialNumItems: 100 },
  )
  useEffect(() => {
    if (status === 'CanLoadMore') loadMore(100)
  }, [status, loadMore])
  return { results, loading: status !== 'Exhausted' }
}

export function PublicationHistory({
  model,
  item,
  onClose,
}: {
  model: Model
  item: ModelContentItem
  onClose: () => void
}) {
  const current = useHistory(model, item.id, false)
  const history = useHistory(model, item.id, true)
  const posts = [...current.results, ...history.results].sort((a, b) =>
    b.date.localeCompare(a.date),
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[80dvh] overflow-auto bg-panel text-ink">
        <DialogHeader>
          <DialogTitle>Publication history</DialogTitle>
        </DialogHeader>
        <p className="truncate text-sm text-muted-copy">{item.name}</p>
        <p className="text-sm">
          {posts.length} published · {item.usedCount} assigned
        </p>
        {posts.map((post) => (
          <div
            key={post.profileId}
            className="flex justify-between border-t border-line-soft pt-2 text-sm"
          >
            <span>{post.name}</span>
            <span className="text-muted-copy">{post.date}</span>
          </div>
        ))}
        {(current.loading || history.loading) && <p>Loading…</p>}
      </DialogContent>
    </Dialog>
  )
}
