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
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import {
  adminCreateWildMonkeyPreset,
  adminDeleteWildMonkeyPreset,
  adminListWildMonkeyPresets,
  adminUpdateWildMonkeyPreset,
  type WildMonkeyPreset,
} from '../api'

/**
 * WildMonkeyPresetManager 运营侧的内置提示词管理。
 *
 * 这里配的提示词会出现在所有用户的渠道表单里，用户单选一个就替代自己
 * 写的注入词。所以命名和摘要要写清楚「这份提示词干什么用的」——
 * 用户看到的是名字，不是正文。
 */
export function WildMonkeyPresetManager() {
  const currentUser = useAuthStore((state) => state.auth.user)
  const canConfigure = hasPermission(currentUser, 'injection', 'configure')
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [editing, setEditing] = useState<WildMonkeyPreset | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [summary, setSummary] = useState('')
  const [prompt, setPrompt] = useState('')
  const [sort, setSort] = useState(0)
  const [enabled, setEnabled] = useState(true)
  const [pendingDelete, setPendingDelete] = useState<WildMonkeyPreset | null>(null)

  const presetsQuery = useQuery({
    queryKey: ['wild-monkey-admin-presets'],
    queryFn: adminListWildMonkeyPresets,
  })

  const invalidate = () =>
    void queryClient.invalidateQueries({
      queryKey: ['wild-monkey-admin-presets'],
    })

  const resetForm = () => {
    setEditing(null)
    setCreating(false)
    setName('')
    setSummary('')
    setPrompt('')
    setSort(0)
    setEnabled(true)
  }

  const startCreate = () => {
    resetForm()
    setCreating(true)
  }

  const startEdit = (p: WildMonkeyPreset) => {
    setCreating(false)
    setEditing(p)
    setName(p.name)
    setSummary(p.summary)
    setPrompt(p.prompt)
    setSort(p.sort)
    setEnabled(p.enabled)
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = { name, summary, prompt, sort, enabled }
      return editing
        ? adminUpdateWildMonkeyPreset(editing.id, payload)
        : adminCreateWildMonkeyPreset(payload)
    },
    onSuccess: (res) => {
      if ((res as { success?: boolean }).success) {
        toast.success(t('Prompt saved'))
        resetForm()
        invalidate()
      } else {
        toast.error(
          (res as { message?: string }).message || t('Failed to save prompt')
        )
      }
    },
    onError: () => toast.error(t('Failed to save prompt')),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => adminDeleteWildMonkeyPreset(id),
    onSuccess: (res) => {
      if ((res as { success?: boolean }).success) {
        toast.success(t('Prompt deleted'))
        setPendingDelete(null)
        invalidate()
      } else {
        toast.error(
          (res as { message?: string }).message || t('Failed to delete prompt')
        )
      }
    },
    onError: () => toast.error(t('Failed to delete prompt')),
  })

  const presets = presetsQuery.data ?? []
  const formOpen = creating || editing !== null

  return (
    <Card size='sm'>
      <CardHeader>
        <CardTitle className='text-base'>{t('Built-in prompts')}</CardTitle>
        <CardDescription>
          {t(
            'Published here, every user can pick one as a replacement for their own prompt. One per channel, never stacked.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-3'>
        <div className='flex justify-end'>
          <Button size='sm' variant='outline' disabled={!canConfigure} onClick={startCreate}>
            <Plus className='size-3.5' aria-hidden='true' />
            {t('New prompt')}
          </Button>
        </div>

        {presets.length === 0 ? (
          <p className='text-muted-foreground text-xs'>
            {t('No built-in prompts yet.')}
          </p>
        ) : (
          <div className='space-y-2'>
            {presets.map((p) => (
              <div
                key={p.id}
                className='flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs'
              >
                <span className='font-medium'>{p.name}</span>
                <Badge variant={p.enabled ? 'default' : 'secondary'}>
                  {p.enabled ? t('Enabled') : t('Disabled')}
                </Badge>
                {p.summary ? (
                  <span className='text-muted-foreground truncate'>
                    {p.summary}
                  </span>
                ) : null}
                <Button
                  size='sm'
                  variant='outline'
                  className='ml-auto h-7 text-xs'
                  disabled={!canConfigure}
                  onClick={() => startEdit(p)}
                >
                  <Pencil className='size-3' aria-hidden='true' />
                  {t('Edit')}
                </Button>
                <Button
                  size='sm'
                  variant='ghost'
                  className='text-destructive h-7 text-xs'
                  disabled={!canConfigure}
                  onClick={() => setPendingDelete(p)}
                >
                  <Trash2 className='size-3' aria-hidden='true' />
                </Button>
              </div>
            ))}
          </div>
        )}

        {formOpen && (
          <div className='bg-muted/20 space-y-3 rounded-lg border p-3'>
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-2'>
                <Label htmlFor='wm-preset-name'>{t('Name')}</Label>
                <Input
                  id='wm-preset-name'
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('Short, recognisable name')}
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='wm-preset-summary'>{t('Summary')}</Label>
                <Input
                  id='wm-preset-summary'
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder={t('One line about what it does')}
                />
              </div>
            </div>
            <div className='space-y-2'>
              <Label htmlFor='wm-preset-prompt'>{t('Prompt text')}</Label>
              <Textarea
                id='wm-preset-prompt'
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={t(
                  'Leave a blank line between paragraphs — each paragraph becomes its own system message.'
                )}
                rows={6}
              />
            </div>
            <div className='flex flex-wrap items-center gap-4'>
              <div className='flex items-center gap-2'>
                <Switch
                  id='wm-preset-enabled'
                  checked={enabled}
                  onCheckedChange={(v) => setEnabled(!!v)}
                />
                <Label
                  htmlFor='wm-preset-enabled'
                  className='cursor-pointer text-xs'
                >
                  {t('Enabled')}
                </Label>
              </div>
              <div className='flex items-center gap-2'>
                <Label htmlFor='wm-preset-sort' className='text-xs'>
                  {t('Order')}
                </Label>
                <Input
                  id='wm-preset-sort'
                  type='number'
                  value={sort}
                  onChange={(e) => setSort(Number(e.target.value || 0))}
                  className='h-7 w-20 text-xs'
                />
              </div>
              <Button
                size='sm'
                disabled={!canConfigure || saveMutation.isPending || !name.trim() || !prompt.trim()}
                onClick={() => saveMutation.mutate()}
              >
                {editing ? t('Save changes') : t('Create prompt')}
              </Button>
              <Button size='sm' variant='ghost' onClick={resetForm}>
                {t('Cancel')}
              </Button>
            </div>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={t('Delete prompt')}
        desc={t(
          'Channels using it will fall back to no built-in prompt. Their own prompt text is untouched.'
        )}
        destructive
        isLoading={deleteMutation.isPending}
        confirmText={t('Delete')}
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
        }}
      />
    </Card>
  )
}
