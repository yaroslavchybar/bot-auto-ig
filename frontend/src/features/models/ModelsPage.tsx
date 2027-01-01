import { ModelContentProvider } from './hooks/useModelContent'
import { ConfirmDeleteDialog } from '@/components/shared/ConfirmDeleteDialog'
import { ModelCreateForm } from './components/ModelCreateForm'
import { ModelsList } from './components/ModelsList'
import { ModelContentPanel } from './components/ModelContentPanel'
import { ModelIdentityPanel } from './components/ModelIdentityPanel'
import { ModelProfilesPanel } from './components/ModelProfilesPanel'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ChevronRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useModelsPage } from './hooks/useModelsPage'
import { useParams, useNavigate, Navigate, Link } from '@/lib/router'
import { useFleet } from './hooks/useFleet'
import { ModelOverview } from './components/ModelOverview'
import { ModelRun } from './components/ModelRun'
import { ModelAutomation } from '../automations/components/ModelAutomation'
import type { Model } from './types'
import { createPortal } from 'react-dom'
import { useHeaderSlot, useHeaderToolbarSlot } from '@/components/layout/useHeaderSlot'

export function ModelsPage() {
  return (
    <ModelContentProvider>
      <ModelsPageContent />
    </ModelContentProvider>
  )
}

function ModelsPageContent() {
  const { modelId, tab = 'overview' } = useParams()
  const navigate = useNavigate()
  const state = useModelsPage()
  const model = state.models.find((item) => item.id === modelId)
  if (modelId) {
    if (state.loading) return <p className="p-6 text-sm text-muted-copy">Loading model…</p>
    if (!model) return <Navigate to="/models" replace />
    return <Workspace key={model.id} model={model} models={state.models} tab={tab} />
  }
  return (
    <div className="flex h-full flex-col bg-shell text-ink">
      <ListsHeader loading={state.loading} saving={state.saving} onCreate={state.handleCreate} />
      <div className="flex-1 overflow-auto p-4 md:p-6">
        <div className="mx-auto max-w-[1680px]">
          <ModelsList
            models={state.models}
            loading={state.loading}
            onOpenContent={(model) => navigate('/models/' + model.id)}
            onEdit={(model) => navigate('/models/' + model.id + '/settings')}
            onDelete={state.handleDeleteClick}
          />
        </div>
      </div>
      <ModelsDialogs state={state} />
    </div>
  )
}

const tabs = [
  ['overview', 'Overview'],
  ['profiles', 'Profiles'],
  ['content', 'Content bank'],
  ['automation', 'Automation'],
  ['settings', 'Settings'],
] as const

function Workspace({ model, models, tab }: { model: Model; models: Model[]; tab: string }) {
  const headerSlot = useHeaderSlot('model-header-slot')
  const fleet = useFleet(model.id, tab === 'overview' || tab === 'profiles')
  const group = fleet.group(model.id)
  const base = '/models/' + model.id
  if (!tabs.some(([key]) => key === tab)) return <Navigate to={base} replace />
  const navigation = (
    <nav aria-label="Model" className="flex min-w-0 gap-0.5 overflow-x-auto text-[13px]">
      {tabs.map(([key, label]) => (
        <Link
          key={key}
          to={base + '/' + key}
          className={
            'shrink-0 rounded-md px-3 py-1.5 font-medium transition-colors ' +
            (tab === key
              ? 'bg-panel-selected text-ink'
              : 'text-muted-copy hover:bg-panel-hover hover:text-ink')
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  )
  const header = (
    <div className="flex w-full min-w-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <Link to="/models" className="shrink-0 text-sm text-muted-copy hover:text-ink">
          Models
        </Link>
        <ChevronRight className="size-3.5 shrink-0 text-subtle-copy" />
        <h1 className="max-w-48 truncate text-sm font-semibold">{model.name}</h1>
      </div>
      <div className="hidden min-w-0 lg:block">{navigation}</div>
      <ModelRun
        id={model.id}
        automation={group.automation}
        disabled={fleet.loading && !group.automation}
        editing={tab === 'automation'}
      />
    </div>
  )
  return (
    <div className="flex h-full flex-col text-ink">
      {headerSlot ? (
        createPortal(header, headerSlot)
      ) : (
        <header className="px-4 py-2">{header}</header>
      )}
      <div className="shrink-0 border-b border-line-soft px-2 py-1 lg:hidden">{navigation}</div>
      <div className="min-h-0 flex-1">
        {tab === 'overview' && (
          <ModelOverview
            model={model}
            models={models}
            group={group}
            loading={fleet.loading}
            now={fleet.now}
          />
        )}
        {tab === 'profiles' && (
          <ModelProfilesPanel
            now={fleet.now}
            model={model}
            models={models}
            group={group}
            loading={fleet.loading}
          />
        )}
        {tab === 'content' && <ModelContentPanel model={model} />}
        {tab === 'settings' && <ModelIdentityPanel model={model} />}
        {tab === 'automation' &&
          (fleet.loading && !group.automation ? (
            <p className="p-6">Loading…</p>
          ) : (
            <ModelAutomation
              key={group.automation?._id ?? 'new'}
              automation={group.automation}
              model={model}
            />
          ))}
      </div>
    </div>
  )
}

function ListsHeader({
  loading,
  saving,
  onCreate,
}: {
  loading: boolean
  saving: boolean
  onCreate: () => void
}) {
  const headerSlot = useHeaderToolbarSlot('models-header-slot', 160)
  const button = (
    <Button
      onClick={onCreate}
      disabled={loading || saving}
      className="shrink-0 brand-button font-medium"
    >
      <Plus className="mr-2 h-3.5 w-3.5" /> Create Model
    </Button>
  )
  return headerSlot ? (
    createPortal(button, headerSlot)
  ) : (
    <div className="relative z-10 flex flex-none justify-end px-4 py-2 md:px-6 md:py-3">
      {button}
    </div>
  )
}

function ModelsDialogs({ state }: { state: ReturnType<typeof useModelsPage> }) {
  return (
    <>
      <Dialog open={state.isCreateOpen} onOpenChange={state.setIsCreateOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col border-line bg-panel text-ink sm:max-w-[800px]">
          <DialogHeader className="shrink-0">
            <DialogTitle className="page-title-gradient">Create Model</DialogTitle>
          </DialogHeader>
          <ModelCreateForm
            key={state.isCreateOpen ? 'create-open' : 'create-closed'}
            saving={state.saving}
            onSave={state.handleSave}
            onCancel={state.handleCloseCreate}
          />
        </DialogContent>
      </Dialog>

      {state.deleteModelTarget ? (
        <ConfirmDeleteDialog
          open={Boolean(state.deleteModelTarget)}
          title="Delete Model?"
          entityLabel="Removes content and automation. Profiles stay unassigned."
          itemName={state.deleteModelTarget.name}
          confirmLabel="Delete Model"
          saving={state.saving}
          error={null}
          onConfirm={state.handleDelete}
          onCancel={() => state.setDeleteModelTargetId(null)}
        />
      ) : null}
    </>
  )
}
