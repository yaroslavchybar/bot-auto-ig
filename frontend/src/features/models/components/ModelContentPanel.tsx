import { PublicationHistory } from './PublicationHistory'
import { useModelContent } from '../hooks/useModelContent'
import { useState } from 'react'
import { CircleAlert, Images, Layers, RefreshCw, Trash2, Upload, UserRound } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { ConfirmDeleteDialog } from '@/components/shared/ConfirmDeleteDialog'
import { ModelCopiesDialog } from './ModelCopiesDialog'
import { ModelImage } from './ModelImage'
import type { Model, ModelContentItem } from '../types'

const kinds = [
  { kind: 'posts' as const, label: 'Post images', icon: Images },
  { kind: 'avatars' as const, label: 'Avatars', icon: UserRound },
]

export function ModelContentPanel({ model, compact = false }: { model: Model; compact?: boolean }) {
  const { items, loading, error: loadError, reload } = useModelContent(model.id)
  const [busy, setBusy] = useState(false)
  const [generatingId, setGeneratingId] = useState<string | null>(null)
  const [history, setHistory] = useState<ModelContentItem | null>(null)
  const [viewer, setViewer] = useState<ModelContentItem | null>(null)
  const [deleting, setDeleting] = useState<ModelContentItem | null>(null)
  const [deleteSaving, setDeleteSaving] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [error, setError] = useState('')
  const contentPath = `/api/ig-accounts/models/${encodeURIComponent(model.id)}/content`

  async function upload(kind: 'posts' | 'avatars', files: File[]) {
    if (busy || !files.length) return
    setBusy(true)
    setError('')
    try {
      const failed: string[] = []
      for (const file of files) {
        try {
          await apiFetch(`${contentPath}/${kind}?name=${encodeURIComponent(file.name)}`, {
            method: 'POST',
            body: file,
          })
        } catch (cause) {
          failed.push(
            file.name + ' · ' + (cause instanceof Error ? cause.message : 'Upload failed'),
          )
        }
      }
      if (failed.length) setError(failed.join(', '))
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function generateCopies(item: ModelContentItem) {
    if (generatingId) return
    setGeneratingId(item.id)
    setError('')
    try {
      await apiFetch(`${contentPath}/${item.kind}/${encodeURIComponent(item.id)}/copies`, {
        method: 'POST',
        timeout: 30 * 60_000,
      })
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setGeneratingId(null)
    }
  }

  async function removeImage() {
    if (!deleting || deleteSaving) return
    setDeleteSaving(true)
    setDeleteError(null)
    try {
      await apiFetch(`${contentPath}/${deleting.kind}/${encodeURIComponent(deleting.id)}`, {
        method: 'DELETE',
      })
      setDeleting(null)
      await reload()
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : String(e))
    } finally {
      setDeleteSaving(false)
    }
  }

  return (
    <div className={compact ? 'p-4' : 'h-full min-h-0 overflow-y-auto p-4'}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">{busy ? 'Uploading…' : 'Content bank'}</h2>
        {!compact &&
          kinds.map(({ kind }) => (
            <Button
              key={kind}
              variant="outline"
              disabled={busy}
              size="sm"
              className="button-panel font-medium"
              asChild
            >
              <label className="cursor-pointer focus-within:ring-2 focus-within:ring-ring/60">
                <Upload className="h-3.5 w-3.5" />
                {busy ? 'Uploading…' : `Upload ${kind === 'posts' ? 'post' : 'avatar'}`}
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={busy}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    void upload(kind, files)
                  }}
                />
              </label>
            </Button>
          ))}
      </div>

      {history && (
        <PublicationHistory model={model} item={history} onClose={() => setHistory(null)} />
      )}
      {(error || loadError) && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-status-danger-border bg-status-danger-soft px-4 py-2.5 text-sm text-status-danger"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{error || loadError}</span>
          {loadError && (
            <Button variant="outline" onClick={() => void reload().catch(() => {})}>
              Retry
            </Button>
          )}
        </div>
      )}
      {loading ? (
        <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4" /> Loading content...
        </div>
      ) : compact ? (
        <div className="grid grid-cols-2 gap-3">
          {kinds.map(({ kind, icon: Icon }) => (
            <label
              key={kind}
              className="flex cursor-pointer flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-panel-subtle px-3 py-5 text-xs text-muted-copy focus-within:ring-2 hover:border-line-strong hover:text-ink"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void upload(kind, Array.from(e.dataTransfer.files))
              }}
            >
              <Icon className="size-4" />
              {kind === 'posts' ? 'Upload posts' : 'Upload avatars'}
              <input
                className="sr-only"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  void upload(kind, files)
                }}
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {kinds.map(({ kind, label, icon: Icon }) => {
            const rows = items.filter((item) => item.kind === kind)
            return (
              <section key={kind}>
                <div className="mb-3 flex items-center gap-2">
                  <Icon className="h-4 w-4 text-copy" />
                  <h3 className="text-sm font-semibold text-copy">{label}</h3>
                  <span className="text-xs text-subtle-copy">
                    {rows.length} ·{' '}
                    {rows.reduce(
                      (sum, row) => sum + Math.max(0, row.variantCount - row.usedCount),
                      0,
                    )}{' '}
                    unassigned copies
                  </span>
                </div>
                {rows.length === 0 ? (
                  <p className="rounded-xl border-2 border-dashed border-line-soft px-3 py-8 text-center text-sm text-subtle-copy">
                    No {kind === 'posts' ? 'post images' : 'avatars'} yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                    {rows.map((item) => {
                      const generating = generatingId === item.id
                      const hasCopies = item.variantCount > 0
                      return (
                        <div
                          key={item.id}
                          className="min-w-0 overflow-hidden rounded-xl border border-line-soft bg-panel"
                        >
                          <div className="relative aspect-square overflow-hidden bg-panel-muted">
                            {hasCopies ? (
                              <button
                                type="button"
                                onClick={() => setViewer(item)}
                                title="View all copies"
                                className="block h-full w-full cursor-zoom-in"
                              >
                                <ModelImage
                                  modelId={model.id}
                                  item={item}
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            ) : (
                              <ModelImage
                                modelId={model.id}
                                item={item}
                                className="h-full w-full object-cover"
                              />
                            )}
                            <div className="absolute top-1.5 right-1.5 flex gap-1.5">
                              {!hasCopies && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  type="button"
                                  onClick={() => void generateCopies(item)}
                                  disabled={generating || busy}
                                  title="Generate 50 copies"
                                  aria-label={`Generate copies for ${item.name}`}
                                  className="rounded-lg bg-black/60 text-white hover:bg-black/80 disabled:opacity-50"
                                >
                                  {generating ? (
                                    <RefreshCw className="h-4 w-4" />
                                  ) : (
                                    <Layers className="h-4 w-4" />
                                  )}
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                type="button"
                                onClick={() => {
                                  setDeleteError(null)
                                  setDeleting(item)
                                }}
                                disabled={busy || generating}
                                title="Delete image"
                                aria-label={`Delete ${item.name}`}
                                className="rounded-lg bg-black/60 text-white hover:bg-black/80 disabled:opacity-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                          <div className="p-2">
                            <p className="truncate text-xs text-ink" title={item.name}>
                              {item.name}
                            </p>
                            <p className="mt-0.5 text-[11px] text-subtle-copy tabular-nums">
                              {generating
                                ? 'Generating copies...'
                                : hasCopies
                                  ? `${item.usedCount}/${item.variantCount} assigned`
                                  : 'No copies yet'}
                            </p>
                            {kind === 'posts' && (
                              <button
                                className="mt-1 text-xs brand-link"
                                onClick={() => setHistory(item)}
                              >
                                Publication history
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
      <ModelCopiesDialog modelId={model.id} item={viewer} onClose={() => setViewer(null)} />
      <ConfirmDeleteDialog
        open={Boolean(deleting)}
        title="Delete image"
        entityLabel={
          deleting && deleting.variantCount > 0 ? `and its ${deleting.variantCount} copies` : ''
        }
        itemName={deleting?.name ?? ''}
        confirmLabel="Delete"
        saving={deleteSaving}
        error={deleteError}
        extraDescription={
          deleting && deleting.usedCount > 0
            ? `${deleting.usedCount} copies are already assigned to accounts. Used posts stay published; the rest will be gone.`
            : undefined
        }
        onConfirm={() => void removeImage()}
        onCancel={() => {
          if (!deleteSaving) setDeleting(null)
        }}
      />
    </div>
  )
}
