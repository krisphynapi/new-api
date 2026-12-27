import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Mountain,
  Palette,
  PawPrint,
  Pencil,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

import {
  createPelicanPoolItem,
  deletePelicanPoolItem,
  listPelicanPoolItems,
  updatePelicanPoolItem,
  type PelicanPoolCategory,
  type PelicanPoolItem,
} from '../pelican-api'

const POOL_QUERY_KEY = ['pelican', 'admin', 'pool']

const CATEGORIES = [
  {
    key: 'subject' as const,
    icon: PawPrint,
    title: 'Characters & animals',
    description:
      'Who rides the bicycle. One enabled item is picked for each drawing.',
  },
  {
    key: 'style' as const,
    icon: Palette,
    title: 'Visual styles',
    description: 'The look and rendering style of the illustration.',
  },
  {
    key: 'scene' as const,
    icon: Mountain,
    title: 'Scenes',
    description:
      'Where the ride happens. Each scene can add a short background hint.',
  },
]

export function PelicanAdminPool() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [formCategory, setFormCategory] = useState<PelicanPoolCategory | null>(
    null
  )
  const [editing, setEditing] = useState<PelicanPoolItem | null>(null)
  const [name, setName] = useState('')
  const [hint, setHint] = useState('')
  const [unit, setUnit] = useState('一只')
  const [pendingDelete, setPendingDelete] = useState<PelicanPoolItem | null>(
    null
  )

  const poolQuery = useQuery({
    queryKey: POOL_QUERY_KEY,
    queryFn: listPelicanPoolItems,
    staleTime: 30_000,
  })
  const items = poolQuery.data ?? []
  const term = keyword.trim().toLowerCase()
  const filteredItems = useMemo(() => {
    if (!term) return items
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(term) ||
        item.hint.toLowerCase().includes(term)
    )
  }, [items, term])

  const enabledCount = (category: PelicanPoolCategory) =>
    items.filter((item) => item.category === category && item.enabled).length
  const totalCount = (category: PelicanPoolCategory) =>
    items.filter((item) => item.category === category).length
  const combinations =
    enabledCount('subject') * enabledCount('style') * enabledCount('scene')

  const resetForm = () => {
    setFormCategory(null)
    setEditing(null)
    setName('')
    setHint('')
    setUnit('一只')
  }

  const openCreate = (category: PelicanPoolCategory) => {
    setFormCategory(category)
    setEditing(null)
    setName('')
    setHint('')
    setUnit('一只')
  }

  const openEdit = (item: PelicanPoolItem) => {
    setFormCategory(item.category)
    setEditing(item)
    setName(item.name)
    setHint(item.hint)
    setUnit(item.unit || '一只')
  }

  const toggleMutation = useMutation({
    mutationFn: (input: { id: number; enabled: boolean }) =>
      updatePelicanPoolItem(input.id, { enabled: input.enabled }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: POOL_QUERY_KEY })
      const previous =
        queryClient.getQueryData<PelicanPoolItem[]>(POOL_QUERY_KEY)
      queryClient.setQueryData<PelicanPoolItem[]>(
        POOL_QUERY_KEY,
        (current = []) =>
          current.map((item) =>
            item.id === input.id ? { ...item, enabled: input.enabled } : item
          )
      )
      return { previous }
    },
    onError: (error: unknown, _input, context) => {
      if (context?.previous) {
        queryClient.setQueryData(POOL_QUERY_KEY, context.previous)
      }
      toast.error(
        error instanceof Error ? error.message : t('Failed to save pool item')
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: POOL_QUERY_KEY })
    },
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!formCategory) throw new Error('invalid pool category')
      const payload = {
        name: name.trim(),
        hint: hint.trim(),
        unit: formCategory === 'subject' ? unit.trim() || '一只' : '',
      }
      if (editing) {
        return updatePelicanPoolItem(editing.id, payload)
      }
      return createPelicanPoolItem({ category: formCategory, ...payload })
    },
    onSuccess: () => {
      toast.success(editing ? t('Pool item updated') : t('Pool item created'))
      resetForm()
      void queryClient.invalidateQueries({ queryKey: POOL_QUERY_KEY })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to save pool item')
      )
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deletePelicanPoolItem(id),
    onSuccess: () => {
      toast.success(t('Pool item deleted'))
      setPendingDelete(null)
      void queryClient.invalidateQueries({ queryKey: POOL_QUERY_KEY })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to delete pool item')
      )
    },
  })

  if (poolQuery.isLoading) {
    return (
      <div className='flex justify-center py-10'>
        <Spinner />
      </div>
    )
  }

  if (poolQuery.isError) {
    return (
      <div className='border-destructive/30 bg-destructive/5 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm'>
        <span className='text-destructive'>
          {t('Failed to load prompt pools')}
        </span>
        <Button
          variant='outline'
          size='sm'
          onClick={() => void poolQuery.refetch()}
        >
          {t('Retry')}
        </Button>
      </div>
    )
  }

  return (
    <div className='space-y-3.5'>
      <div className='bg-muted/20 flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3.5'>
        <div className='flex min-w-0 items-start gap-2.5'>
          <span className='bg-primary/10 text-primary mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md'>
            <Shuffle className='size-3.5' />
          </span>
          <div className='min-w-0'>
            <h3 className='text-sm font-semibold'>{t('Prompt pools')}</h3>
            <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
              {t(
                'Each new drawing randomly combines one enabled character/animal, one style, and one scene. Items in each pool rotate by least recent use.'
              )}
            </p>
          </div>
        </div>
        <Badge variant='secondary' className='shrink-0 tabular-nums'>
          {t('Possible combinations')}: {combinations}
        </Badge>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='relative w-full sm:w-64'>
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
        <span className='text-muted-foreground text-xs tabular-nums'>
          {filteredItems.length}/{items.length}
        </span>
      </div>

      <div className='grid items-start gap-3 lg:grid-cols-3'>
        {CATEGORIES.map((meta) => {
          const Icon = meta.icon
          const list = filteredItems.filter(
            (item) => item.category === meta.key
          )
          const editingHere = formCategory === meta.key
          return (
            <section key={meta.key} className='bg-background rounded-lg border'>
              <div className='space-y-3 p-3.5'>
                <div className='flex items-start gap-2.5'>
                  <span className='bg-muted text-foreground flex size-7 shrink-0 items-center justify-center rounded-md'>
                    <Icon className='size-3.5' />
                  </span>
                  <div className='min-w-0 flex-1'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <h4 className='text-sm font-semibold'>{t(meta.title)}</h4>
                      <Badge variant='outline' className='tabular-nums'>
                        {enabledCount(meta.key)}/{totalCount(meta.key)}
                      </Badge>
                    </div>
                    <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
                      {t(meta.description)}
                    </p>
                  </div>
                </div>

                {editingHere ? (
                  <form
                    className='bg-muted/20 space-y-2 rounded-md border p-2.5'
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (name.trim() && !saveMutation.isPending) {
                        saveMutation.mutate()
                      }
                    }}
                  >
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-xs font-medium'>
                        {editing ? t('Edit') : t('Add custom item')}
                      </span>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        aria-label={t('Cancel')}
                        onClick={resetForm}
                      >
                        <X className='size-3.5' />
                      </Button>
                    </div>
                    <div className='flex gap-2'>
                      <Input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder={t('Item name')}
                        aria-label={t('Item name')}
                        maxLength={40}
                        className='h-8 min-w-0 flex-1 text-xs'
                        autoFocus
                      />
                      {meta.key === 'subject' ? (
                        <Input
                          value={unit}
                          onChange={(event) => setUnit(event.target.value)}
                          placeholder={t('Measure word')}
                          aria-label={t('Measure word')}
                          maxLength={8}
                          className='h-8 w-16 text-xs'
                        />
                      ) : null}
                    </div>
                    <Input
                      value={hint}
                      onChange={(event) => setHint(event.target.value)}
                      placeholder={t('Optional hint')}
                      aria-label={t('Optional hint')}
                      maxLength={160}
                      className='h-8 text-xs'
                    />
                    <div className='flex justify-end gap-1.5'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        onClick={resetForm}
                      >
                        {t('Cancel')}
                      </Button>
                      <Button
                        type='submit'
                        size='sm'
                        disabled={!name.trim() || saveMutation.isPending}
                      >
                        {saveMutation.isPending ? (
                          <Spinner className='size-3.5' />
                        ) : (
                          <Check className='size-3.5' />
                        )}
                        {t('Save')}
                      </Button>
                    </div>
                  </form>
                ) : null}

                {list.length > 0 ? (
                  <ul className='space-y-1.5'>
                    {list.map((item) => (
                      <li
                        key={item.id}
                        className={cn(
                          'rounded-md border px-2.5 py-2 transition-colors',
                          item.enabled
                            ? 'bg-background'
                            : 'bg-muted/30 opacity-70'
                        )}
                      >
                        <div className='flex items-start gap-2'>
                          <div className='min-w-0 flex-1'>
                            <div className='flex items-center gap-1.5'>
                              <span className='truncate text-sm font-medium'>
                                {item.name}
                              </span>
                              {item.category === 'subject' && item.unit ? (
                                <span className='text-muted-foreground shrink-0 text-[11px]'>
                                  {item.unit}
                                </span>
                              ) : null}
                            </div>
                            {item.hint ? (
                              <p className='text-muted-foreground mt-0.5 line-clamp-2 text-xs leading-relaxed break-words'>
                                {item.hint}
                              </p>
                            ) : null}
                          </div>
                          <div className='flex shrink-0 items-center gap-0.5'>
                            <Switch
                              checked={item.enabled}
                              disabled={toggleMutation.isPending}
                              aria-label={`${item.name} ${t('Enabled')}`}
                              onCheckedChange={(checked) =>
                                toggleMutation.mutate({
                                  id: item.id,
                                  enabled: Boolean(checked),
                                })
                              }
                            />
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon-sm'
                              aria-label={t('Edit')}
                              title={t('Edit')}
                              onClick={() => openEdit(item)}
                            >
                              <Pencil className='size-3.5' />
                            </Button>
                            {item.is_builtin ? null : (
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon-sm'
                                className='text-muted-foreground hover:text-destructive'
                                aria-label={t('Delete')}
                                title={t('Delete')}
                                onClick={() => setPendingDelete(item)}
                              >
                                <Trash2 className='size-3.5' />
                              </Button>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className='text-muted-foreground rounded-md border border-dashed px-3 py-5 text-center text-xs'>
                    {t('No matching pool items')}
                  </div>
                )}

                {!editingHere ? (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='w-full'
                    onClick={() => openCreate(meta.key)}
                  >
                    <Plus className='size-3.5' />
                    {t('Add custom item')}
                  </Button>
                ) : null}
              </div>
            </section>
          )
        })}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null)
        }}
        title={t('Delete pool item')}
        desc={t(
          'This custom pool item will be removed from the pool. This cannot be undone.'
        )}
        destructive
        isLoading={deleteMutation.isPending}
        confirmText={t('Delete')}
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
        }}
      />
    </div>
  )
}
