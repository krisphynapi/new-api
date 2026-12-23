/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { ArrowDown, ArrowUp, Folder, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import {
  parseGroupCategorySetting,
  type GroupCategory,
} from '@/lib/group-categories'
import { getLobeIcon, getLobeIconNames } from '@/lib/lobe-icon'

// Keep the most common provider icons near the top for quick access. The
// picker still exposes the complete installed LobeHub provider icon library
// below these, so any provider available in the built-in library can be used.
const PREFERRED_ICON_NAMES = [
  'OpenAI',
  'Claude.Color',
  'Anthropic',
  'Gemini.Color',
  'Google.Color',
  'Grok',
  'DeepSeek.Color',
  'Kimi.Color',
  'Moonshot',
  'Qwen.Color',
  'Doubao.Color',
  'Minimax.Color',
  'Zhipu.Color',
  'Hailuo.Color',
  'Mistral.Color',
  'Meta.Color',
  'ChatGLM.Color',
  'Spark.Color',
  'XAI',
  'Perplexity.Color',
  'Nvidia.Color',
]

type GroupCategoryManagerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: string
  onApply: (nextJson: string) => void
}

function createCategoryId(existing: Set<string>): string {
  let id = ''
  do {
    id = `cat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  } while (existing.has(id))
  return id
}

export function GroupCategoryManagerDialog({
  open,
  onOpenChange,
  value,
  onApply,
}: GroupCategoryManagerDialogProps) {
  const { t } = useTranslation()
  const parsed = useMemo(() => parseGroupCategorySetting(value), [value])
  const iconOptions = useMemo(() => {
    const allNames = getLobeIconNames()
    const available = new Set(allNames)
    const preferred = PREFERRED_ICON_NAMES.filter((name) => available.has(name))
    const preferredSet = new Set(preferred)
    const orderedNames = [
      ...preferred,
      ...allNames.filter((name) => !preferredSet.has(name)),
    ]
    return orderedNames.map((name) => ({
      value: name,
      label: name,
      icon: getLobeIcon(name, 16),
    }))
  }, [])
  const [draft, setDraft] = useState<GroupCategory[]>(parsed.categories)

  useEffect(() => {
    if (open) setDraft(parseGroupCategorySetting(value).categories)
  }, [open, value])

  const validationError = useMemo(() => {
    const names = new Map<string, number>()
    for (const category of draft) {
      const name = category.name.trim()
      if (!name) return t('Category name cannot be empty')
      const key = name.toLowerCase()
      const count = (names.get(key) ?? 0) + 1
      if (count > 1) return t('Category names must be unique')
      names.set(key, count)
    }
    return ''
  }, [draft, t])

  const updateCategory = (index: number, patch: Partial<GroupCategory>) => {
    setDraft((current) =>
      current.map((category, i) =>
        i === index ? { ...category, ...patch } : category
      )
    )
  }

  const moveCategory = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction
    setDraft((current) => {
      if (nextIndex < 0 || nextIndex >= current.length) return current
      const next = [...current]
      ;[next[index], next[nextIndex]] = [next[nextIndex], next[index]]
      return next
    })
  }

  const removeCategory = (index: number) => {
    setDraft((current) => current.filter((_, i) => i !== index))
  }

  const addCategory = () => {
    if (draft.length >= 64) return
    setDraft((current) => [
      ...current,
      {
        id: createCategoryId(new Set(current.map((category) => category.id))),
        name: '',
        icon: '',
      },
    ])
  }

  const apply = () => {
    if (validationError) return
    const categories = draft.map((category) => {
      const name = category.name.trim()
      const icon = (category.icon ?? '').trim()
      return icon ? { id: category.id, name, icon } : { id: category.id, name }
    })
    const validIds = new Set(categories.map((category) => category.id))
    const assignments = Object.fromEntries(
      Object.entries(parsed.assignments).filter(([, categoryId]) =>
        validIds.has(categoryId)
      )
    )
    onApply(JSON.stringify({ categories, assignments }, null, 2))
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Manage group categories')}
      description={t(
        'Create and order categories, then choose a category for each group in the table.'
      )}
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            size='sm'
            onClick={apply}
            disabled={Boolean(validationError)}
          >
            {t('Apply')}
          </Button>
        </>
      }
    >
      <div className='space-y-3'>
        {draft.length === 0 ? (
          <p className='text-muted-foreground rounded-lg border border-dashed px-3 py-6 text-center text-sm'>
            {t('No categories yet. Add one to organize groups.')}
          </p>
        ) : (
          <div className='space-y-2'>
            {draft.map((category, index) => {
              const icon = category.icon?.trim()
                ? getLobeIcon(category.icon.trim(), 16)
                : null
              return (
                <div
                  key={category.id}
                  className='bg-background/40 space-y-2 rounded-lg border p-3'
                >
                  <div className='flex items-center gap-2'>
                    <span className='text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-md border'>
                      {icon ?? <Folder className='size-3.5' aria-hidden />}
                    </span>
                    <Input
                      value={category.name}
                      onChange={(event) =>
                        updateCategory(index, { name: event.target.value })
                      }
                      placeholder={t('Category name')}
                      aria-label={t('Category name')}
                    />
                    <div className='flex shrink-0 items-center gap-0.5'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='size-7'
                        onClick={() => moveCategory(index, -1)}
                        disabled={index === 0}
                        aria-label={t('Move up')}
                      >
                        <ArrowUp className='size-3.5' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='size-7'
                        onClick={() => moveCategory(index, 1)}
                        disabled={index === draft.length - 1}
                        aria-label={t('Move down')}
                      >
                        <ArrowDown className='size-3.5' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='text-muted-foreground hover:text-destructive size-7'
                        onClick={() => removeCategory(index)}
                        aria-label={t('Delete category')}
                      >
                        <Trash2 className='size-3.5' />
                      </Button>
                    </div>
                  </div>
                  <div className='flex items-center gap-1.5'>
                    <Combobox
                      options={iconOptions}
                      value={category.icon ?? ''}
                      onValueChange={(next) =>
                        updateCategory(index, { icon: next ?? '' })
                      }
                      allowCustomValue
                      searchPlaceholder={t('Search icons or enter an icon key')}
                      emptyText={t('No matching icons')}
                      aria-label={t('Category icon')}
                      className='min-w-0 flex-1 text-xs'
                    />
                    {category.icon ? (
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='text-muted-foreground size-7 shrink-0'
                        onClick={() => updateCategory(index, { icon: '' })}
                        aria-label={t('Clear')}
                      >
                        <X className='size-3.5' />
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {validationError ? (
          <p className='text-destructive text-xs' role='alert'>
            {validationError}
          </p>
        ) : null}

        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={addCategory}
          disabled={draft.length >= 64}
        >
          <Plus className='mr-1.5 size-4' />
          {t('Add category')}
        </Button>
      </div>
    </Dialog>
  )
}
