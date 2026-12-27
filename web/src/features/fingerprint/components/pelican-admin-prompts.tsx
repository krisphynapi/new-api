import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  createPelicanPrompt,
  deletePelicanPrompt,
  listPelicanPrompts,
  updatePelicanPrompt,
  type PelicanPrompt,
} from '../pelican-api'

const MAX_PROMPT_LENGTH = 8000

export function PelicanAdminPrompts() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PelicanPrompt | null>(null)
  const [keyword, setKeyword] = useState('')

  const promptsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'prompts'],
    queryFn: listPelicanPrompts,
    staleTime: 30_000,
  })

  const prompts = promptsQuery.data ?? []
  const enabledCount = useMemo(
    () => prompts.filter((item) => item.enabled).length,
    [prompts]
  )
  const filteredPrompts = useMemo(() => {
    const term = keyword.trim().toLowerCase()
    if (!term) return prompts
    return prompts.filter(
      (item) =>
        item.title.toLowerCase().includes(term) ||
        item.prompt.toLowerCase().includes(term)
    )
  }, [keyword, prompts])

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
      toast.success(
        editingId !== null ? t('Prompt updated') : t('Prompt created')
      )
      resetForm()
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'prompts'],
      })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to save prompt')
      )
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deletePelicanPrompt(id),
    onSuccess: () => {
      toast.success(t('Prompt deleted'))
      setPendingDelete(null)
      if (editingId === pendingDelete?.id) resetForm()
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'prompts'],
      })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to delete prompt')
      )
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
    <div className='grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]'>
      <form
        className='bg-muted/20 space-y-3.5 rounded-lg border p-3.5'
        onSubmit={(event) => {
          event.preventDefault()
          if (canSave) saveMutation.mutate()
        }}
      >
        <div className='flex items-center justify-between gap-2'>
          <h3 className='flex items-center gap-1.5 text-sm font-semibold'>
            {editingId !== null ? (
              <Pencil className='size-3.5' />
            ) : (
              <Plus className='size-3.5' />
            )}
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
          <p className='text-muted-foreground text-right text-[11px] tabular-nums'>
            {title.length}/40
          </p>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='pelican-prompt-content'>{t('Prompt')}</Label>
          <Textarea
            id='pelican-prompt-content'
            rows={9}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={t('Prompt')}
            maxLength={MAX_PROMPT_LENGTH}
            className='min-h-40 resize-y'
          />
          <p className='text-muted-foreground text-right text-[11px] tabular-nums'>
            {prompt.length}/{MAX_PROMPT_LENGTH}
          </p>
        </div>

        <div className='bg-background flex items-center justify-between rounded-md border px-3 py-2'>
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

      <div className='min-w-0 space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <h3 className='text-sm font-semibold'>{t('Prompts')}</h3>
            <Badge variant='secondary'>{prompts.length}</Badge>
            <span className='text-muted-foreground text-xs'>
              {enabledCount} {t('Enabled')}
            </span>
          </div>
          <div className='relative w-full sm:w-56'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
            <Input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={t('Search')}
              aria-label={t('Search')}
              className='h-8 pr-8 pl-8 text-xs'
            />
            {keyword ? (
              <button
                type='button'
                aria-label={t('Clear')}
                className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2'
                onClick={() => setKeyword('')}
              >
                <X className='size-3.5' />
              </button>
            ) : null}
          </div>
        </div>

        {promptsQuery.isLoading ? (
          <div className='flex justify-center py-10'>
            <Spinner />
          </div>
        ) : promptsQuery.isError ? (
          <div className='border-destructive/30 bg-destructive/5 rounded-md border p-3 text-sm'>
            <p className='text-destructive'>{t('Failed to load prompts')}</p>
          </div>
        ) : filteredPrompts.length ? (
          <div className='space-y-2'>
            {filteredPrompts.map((item) => (
              <div
                key={item.id}
                className='bg-background hover:border-primary/30 rounded-lg border p-3 transition-colors'
              >
                <div className='flex items-start gap-3'>
                  <div className='min-w-0 flex-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='truncate text-sm font-semibold'>
                        {item.title}
                      </span>
                      <Badge variant={item.enabled ? 'default' : 'outline'}>
                        {item.enabled ? t('Enabled') : t('Disabled')}
                      </Badge>
                    </div>
                    <p className='text-muted-foreground mt-1.5 line-clamp-3 text-xs leading-relaxed break-words whitespace-pre-wrap'>
                      {item.prompt}
                    </p>
                  </div>
                  <div className='flex shrink-0 items-center gap-1'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Edit')}
                      title={t('Edit')}
                      onClick={() => startEdit(item)}
                    >
                      <Pencil className='size-4' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      className='text-muted-foreground hover:text-destructive'
                      aria-label={t('Delete')}
                      title={t('Delete')}
                      onClick={() => setPendingDelete(item)}
                    >
                      <Trash2 className='size-4' />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className='text-muted-foreground rounded-lg border border-dashed px-3 py-8 text-center text-sm'>
            {t('No prompts yet')}
          </div>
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
