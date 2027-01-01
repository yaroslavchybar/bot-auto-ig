import { useCallback, useMemo, useState } from 'react'
import { useMutation } from 'convex/react'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { useNavigate } from '@/lib/router'
import { useModels } from './useModels'
import type { Model } from '../types'
import { useErrorHandler } from '@/hooks/useErrorHandler'

export function useModelsPage() {
  const navigate = useNavigate()
  const { models, loading } = useModels()
  const { handleError } = useErrorHandler()
  const createModel = useMutation(api.models.create)
  const deleteModel = useMutation(api.models.remove)
  const renameModel = useMutation(api.models.update)
  const [editor, setEditor] = useState<Model | 'new' | null>(null)
  const [deleteModelTargetId, setDeleteModelTargetId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const deleteModelTarget = useMemo(
    () => models.find((model) => model.id === deleteModelTargetId) ?? null,
    [deleteModelTargetId, models],
  )

  const handleSave = useCallback(
    async (name: string) => {
      if (!editor) return
      setSaving(true)
      try {
        if (editor === 'new') {
          const created = await createModel({ name })
          if (created) navigate('/models/' + created._id)
        } else {
          await renameModel({ id: editor.id as Id<'models'>, name })
        }
        setEditor(null)
      } catch (error) {
        handleError(error, editor === 'new' ? 'Create model' : 'Rename model')
      } finally {
        setSaving(false)
      }
    },
    [createModel, editor, renameModel, handleError, navigate],
  )

  const handleDelete = useCallback(async () => {
    if (!deleteModelTargetId) return
    setSaving(true)
    try {
      await deleteModel({ id: deleteModelTargetId as Id<'models'> })
      setDeleteModelTargetId(null)
    } catch (error) {
      handleError(error, 'Delete model')
    } finally {
      setSaving(false)
    }
  }, [deleteModelTargetId, deleteModel, handleError])

  return {
    models,
    loading,
    saving,
    editor,
    deleteModelTarget,
    setDeleteModelTargetId,
    handleCreate: () => setEditor('new'),
    handleRename: (model: Model) => setEditor(model),
    handleDeleteClick: (model: Model) => setDeleteModelTargetId(model.id),
    closeEditor: () => {
      if (!saving) setEditor(null)
    },
    handleSave,
    handleDelete,
  }
}
