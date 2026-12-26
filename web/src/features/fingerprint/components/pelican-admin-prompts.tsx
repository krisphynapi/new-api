import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@/components/ui/spinner'

import {
  createPelicanPrompt,
  deletePelicanPrompt,
  listPelicanPrompts,
  updatePelicanPrompt,
  type PelicanPrompt,
} from '../pelican-api'

export function PelicanAdminPrompts() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PelicanPrompt | null>(null)

  const promptsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'prompts'],
    queryFn: listPelicanPrompts,
    staleTime: 30_000,
  })

  const resetForm = () => {
    setTitle('')
    setPrompt('')
    setEnabled(true)
    setEditingId(null)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        title: title.trim() || t('Bicycle ride'),
        prompt: prompt.trim(),
        enabled,
      }
      if (editingId !== null) {
        return updatePelicanPrompt(editingId, payload)
      }
      return createPelicanPrompt(payload)
    },
    onSuccess: () => {
      toast.success(editingId !== null ? t('Prompt updated') : t('Prompt created'))
      resetForm()
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'admin', 'prompts'] })
    },
    onError: (error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('Failed to save prompt'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deletePelicanPrompt(id),
    onSuccess: () => {
      toast.success(t('Prompt deleted'))
      setPendingDelete(null)
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'admin', 'prompts'] })
    },
    onError: (error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('Failed to delete prompt'))
    },
  })

  const startEdit = (item: PelicanPrompt) => {
    setEditingId(item.id)
    setTitle(item.title)
    setPrompt(item.prompt)
    setEnabled(item.enabled)
  }

  const canSave = prompt.trim().length > 0 && !saveMutation.isPending

  return (
    <div className='grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]'>
      <form
        className='space-y-3 rounded-lg border p-3'
        onSubmit={(event) => {
          event.preventDefault()
          if (canSave) saveMutation.mutate()
        }}
      >
        <div className='flex items-center justify-between gap-2'>
          <h3 className='text-sm font-semibold'>
            {editingId !== null ? t('Edit prompt') : t('Add prompt')}
          </h3>
          {editingId !== null ? (
            <Button type='button' variant='ghost' size='sm' onClick={resetForm}>
              {t('Cancel')}
            </Button>
          ) : null}
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='pelican-prompt-title'>{t('Title')}</Label>
          <Input
            id='pelican-prompt-title'
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('Bicycle ride')}
            maxLength={40}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='pelican-prompt-content'>{t('Prompt')}</Label>
          <Textarea
            id='pelican-prompt-content'
            rows={8}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={t('Ask the model to draw a pelican riding a bicycle as SVG')}
          />
        </div>
        <div className='flex items-center justify-between'>
          <Label htmlFor='pelican-prompt-enabled'>{t('Enabled')}</Label>
          <Switch
            id='pelican-prompt-enabled'
            checked={enabled}
            onCheckedChange={(checked) => setEnabled(Boolean(checked))}
          />
        </div>
        <Button type='submit' className='w-full' disabled={!canSave}>
          {saveMutation.isPending ? (
            <Spinner className='size-4' />
          ) : editingId !== null ? (
            <Pencil className='size-4' />
          ) : (
            <Plus className='size-4' />
          )}
          {editingId !== null ? t('Save changes') : t('Add prompt')}
        </Button>
      </form>

      <div className='max-h-[55vh] space-y-2 overflow-y-auto pr-1'>
        {promptsQuery.isLoading ? (
          <div className='flex justify-center py-10'>
            <Spinner />
          </div>
        ) : promptsQuery.isError ? (
          <p className='text-destructive text-sm'>{t('Failed to load prompts')}</p>
        ) : promptsQuery.data?.length ? (
          promptsQuery.data.map((item) => (
            <div key={item.id} className='rounded-lg border p-3'>
              <div className='flex items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='flex items-center gap-2'>
                    <span className='truncate text-sm font-medium'>{item.title}</span>
                    <Badge variant={item.enabled ? 'default' : 'outline'}>
                      {item.enabled ? t('Enabled') : t('Disabled')}
                    </Badge>
                  </div>
                  <p className='text-muted-foreground mt-1 line-clamp-2 text-xs whitespace-pre-wrap'>
                    {item.prompt}
                  </p>
                </div>
                <div className='flex shrink-0 items-center gap-1'>
                  <Button variant='ghost' size='icon' onClick={() => startEdit(item)}>
                    <Pencil className='size-4' />
                    <span className='sr-only'>{t('Edit')}</span>
                  </Button>
                  <Button
                    variant='ghost'
                    size='icon'
                    onClick={() => setPendingDelete(item)}
                  >
                    <Trash2 className='size-4' />
                    <span className='sr-only'>{t('Delete')}</span>
                  </Button>
                </div>
              </div>
            </div>
          ))
        ) : (
          <p className='text-muted-foreground text-sm'>{t('No prompts yet')}</p>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={t('Delete prompt')}
        desc={t(
          'Deleted prompts will no longer be used for new drawings. Existing drawings keep their original prompt.'
        )}
        destructive
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
        }}
      />
    </div>
  )
}
