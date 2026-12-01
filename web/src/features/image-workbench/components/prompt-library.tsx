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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookMarked,
  Copy,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  deletePromptAsset,
  getPromptAssets,
  markPromptAssetUsed,
  savePromptAsset,
  type PromptAsset,
} from '../api'
import {
  extractPromptVariables,
  applyPromptVariables,
} from '../lib/prompt-variables'

interface PromptLibraryProps {
  /** 套用提示词到工作台。 */
  onApply: (content: string) => void
  className?: string
}

/**
 * 提示词库（spec 244）。
 *
 * 支持：收藏/编辑/删除、按分类与关键词检索、
 * {变量} 模板占位符（套用时填值）。
 */
export function PromptLibrary(props: PromptLibraryProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const [editing, setEditing] = useState<PromptAsset | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [draftCategory, setDraftCategory] = useState('')
  const [draftTags, setDraftTags] = useState('')
  const [variableValues, setVariableValues] = useState<Record<string, string>>(
    {}
  )
  const [variableTarget, setVariableTarget] = useState<PromptAsset | null>(null)

  const assetsQuery = useQuery({
    queryKey: ['image-workbench', 'prompt-assets', keyword, category],
    queryFn: () => getPromptAssets({ keyword, category }),
    staleTime: 30_000,
  })
  const assets = assetsQuery.data?.assets ?? []
  const categories = useMemo(
    () => Object.entries(assetsQuery.data?.categories ?? {}),
    [assetsQuery.data?.categories]
  )

  const saveMutation = useMutation({
    mutationFn: savePromptAsset,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['image-workbench', 'prompt-assets'],
      })
      setEditing(null)
      toast.success(t('Saved'))
    },
    onError: (error: { message?: string }) => {
      toast.error(error?.message || t('Operation failed'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deletePromptAsset,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['image-workbench', 'prompt-assets'],
      })
      toast.success(t('Deleted'))
    },
    onError: () => toast.error(t('Operation failed')),
  })

  useEffect(() => {
    if (!variableTarget) {
      setVariableValues({})
    }
  }, [variableTarget])

  const openEditor = (asset: PromptAsset | null) => {
    setEditing(asset)
    setDraftTitle(asset?.title ?? '')
    setDraftContent(asset?.content ?? '')
    setDraftCategory(asset?.category ?? '')
    setDraftTags(asset?.tags ?? '')
  }

  const handleApply = (asset: PromptAsset) => {
    const variables = extractPromptVariables(asset.content)
    if (variables.length > 0) {
      setVariableTarget(asset)
      setVariableValues({})
      return
    }
    void markPromptAssetUsed(asset.id)
    props.onApply(asset.content)
    toast.success(t('Prompt applied'))
  }

  const variables = variableTarget
    ? extractPromptVariables(variableTarget.content)
    : []

  return (
    <div className={cn('space-y-2', props.className)}>
      <div className='flex items-center gap-2'>
        <div className='relative min-w-0 flex-1'>
          <Search className='text-muted-foreground absolute top-1/2 left-2 size-3.5 -translate-y-1/2' />
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('Search prompts')}
            className='h-8 pl-8 text-xs'
            aria-label={t('Search prompts')}
          />
        </div>
        <Button
          type='button'
          size='sm'
          variant='outline'
          className='h-8 shrink-0'
          onClick={() => openEditor(null)}
        >
          <Plus className='mr-1 size-3.5' />
          {t('New')}
        </Button>
      </div>

      {categories.length > 0 ? (
        <div className='flex flex-wrap gap-1'>
          <button
            type='button'
            onClick={() => setCategory('')}
            className={cn(
              'rounded-full border px-2 py-0.5 text-[10px] transition-colors',
              category === ''
                ? 'border-primary/50 bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted/60'
            )}
          >
            {t('All')}
          </button>
          {categories.map(([name, count]) => (
            <button
              key={name}
              type='button'
              onClick={() => setCategory(name)}
              className={cn(
                'rounded-full border px-2 py-0.5 text-[10px] transition-colors',
                category === name
                  ? 'border-primary/50 bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted/60'
              )}
            >
              {name} ({count})
            </button>
          ))}
        </div>
      ) : null}

      {editing ? (
        <div className='border-primary/40 bg-primary/5 space-y-2 rounded-lg border p-2.5'>
          <div className='flex items-center justify-between'>
            <span className='flex items-center gap-1 text-xs font-medium'>
              <BookMarked className='size-3.5' />
              {editing.id ? t('Edit prompt') : t('New prompt')}
            </span>
            <Button
              type='button'
              size='icon-sm'
              variant='ghost'
              aria-label={t('Close')}
              onClick={() => setEditing(null)}
            >
              <X className='size-3.5' />
            </Button>
          </div>
          <Input
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            placeholder={t('Title')}
            className='h-8 text-xs'
            aria-label={t('Title')}
          />
          <Textarea
            value={draftContent}
            onChange={(event) => setDraftContent(event.target.value)}
            placeholder={t('Prompt content, {variable} supported')}
            className='min-h-20 text-xs'
          />
          <div className='grid grid-cols-2 gap-2'>
            <Input
              value={draftCategory}
              onChange={(event) => setDraftCategory(event.target.value)}
              placeholder={t('Category')}
              className='h-8 text-xs'
              aria-label={t('Category')}
            />
            <Input
              value={draftTags}
              onChange={(event) => setDraftTags(event.target.value)}
              placeholder={t('Tags (comma separated)')}
              className='h-8 text-xs'
              aria-label={t('Tags (comma separated)')}
            />
          </div>
          <div className='flex justify-end gap-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              className='h-7 text-xs'
              onClick={() => setEditing(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              size='sm'
              className='h-7 text-xs'
              disabled={!draftTitle.trim()}
              onClick={() =>
                saveMutation.mutate({
                  id: editing.id,
                  title: draftTitle,
                  content: draftContent,
                  category: draftCategory,
                  tags: draftTags,
                })
              }
            >
              {t('Save')}
            </Button>
          </div>
        </div>
      ) : null}

      {variableTarget ? (
        <div className='border-primary/40 bg-primary/5 space-y-2 rounded-lg border p-2.5'>
          <div className='flex items-center justify-between'>
            <span className='flex items-center gap-1 text-xs font-medium'>
              <Wand2 className='size-3.5' />
              {t('Fill in variables')}
            </span>
            <Button
              type='button'
              size='icon-sm'
              variant='ghost'
              aria-label={t('Close')}
              onClick={() => setVariableTarget(null)}
            >
              <X className='size-3.5' />
            </Button>
          </div>
          {variables.map((name) => (
            <Input
              key={name}
              value={variableValues[name] ?? ''}
              onChange={(event) =>
                setVariableValues((prev) => ({
                  ...prev,
                  [name]: event.target.value,
                }))
              }
              placeholder={`{${name}}`}
              className='h-8 text-xs'
              aria-label={name}
            />
          ))}
          <Button
            type='button'
            size='sm'
            className='h-7 w-full text-xs'
            onClick={() => {
              props.onApply(
                applyPromptVariables(variableTarget.content, variableValues)
              )
              void markPromptAssetUsed(variableTarget.id)
              setVariableTarget(null)
              toast.success(t('Prompt applied'))
            }}
          >
            {t('Apply')}
          </Button>
        </div>
      ) : null}

      <div className='max-h-64 space-y-1.5 overflow-y-auto pr-1'>
        {assets.length === 0 ? (
          <p className='text-muted-foreground py-3 text-center text-xs'>
            {t('No prompts saved yet')}
          </p>
        ) : (
          assets.map((asset) => (
            <div
              key={asset.id}
              className='group border-border/60 bg-card hover:border-primary/40 rounded-lg border p-2 transition-colors'
            >
              <div className='flex items-start gap-1.5'>
                <div className='min-w-0 flex-1'>
                  <p className='truncate text-xs font-medium'>{asset.title}</p>
                  <p
                    className='text-muted-foreground line-clamp-2 text-[11px] leading-relaxed'
                    title={asset.content}
                  >
                    {asset.content}
                  </p>
                  <div className='mt-1 flex flex-wrap items-center gap-1'>
                    {asset.category ? (
                      <Badge
                        variant='secondary'
                        className='h-4 px-1 text-[10px]'
                      >
                        {asset.category}
                      </Badge>
                    ) : null}
                    {extractPromptVariables(asset.content).length > 0 ? (
                      <Badge className='h-4 px-1 text-[10px]'>
                        {t('{{count}} vars', {
                          count: extractPromptVariables(asset.content).length,
                        })}
                      </Badge>
                    ) : null}
                    {asset.usage_count > 0 ? (
                      <span className='text-muted-foreground text-[10px]'>
                        {t('Used {{count}} times', {
                          count: asset.usage_count,
                        })}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className='flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100'>
                  <Button
                    type='button'
                    size='icon-sm'
                    variant='ghost'
                    aria-label={t('Apply')}
                    onClick={() => handleApply(asset)}
                  >
                    <Copy className='size-3.5' />
                  </Button>
                  <Button
                    type='button'
                    size='icon-sm'
                    variant='ghost'
                    aria-label={t('Edit')}
                    onClick={() => openEditor(asset)}
                  >
                    <Pencil className='size-3.5' />
                  </Button>
                  <Button
                    type='button'
                    size='icon-sm'
                    variant='ghost'
                    aria-label={t('Delete')}
                    onClick={() => deleteMutation.mutate(asset.id)}
                  >
                    <Trash2 className='size-3.5' />
                  </Button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
