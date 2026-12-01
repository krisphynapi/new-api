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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Clapperboard, Download, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  createVideoTask,
  deleteImageTask,
  getGroupMediaModels,
  getImageQuota,
  getImageTasks,
  getMediaGroups,
  getUserTokens,
} from './api'
import {
  loadMediaPrefs,
  prefNumber,
  prefString,
  saveMediaPrefs,
} from './media-prefs'
import { tokensForGroup } from './token-groups'
import type { ImageTask } from './types'

const SECOND_OPTIONS = [4, 5, 6, 8, 10]
const RESOLUTION_OPTIONS = ['', '720p', '1080p']

function formatBytes(bytes: number) {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function formatTime(ts: number) {
  if (!ts) return '—'
  return new Date(ts * 1000).toLocaleString()
}

function statusBadge(t: (key: string) => string, status: ImageTask['status']) {
  switch (status) {
    case 'queued':
      return <Badge variant='secondary'>{t('Queued')}</Badge>
    case 'running':
      return (
        <Badge className='bg-amber-500/15 text-amber-600'>{t('Running')}</Badge>
      )
    case 'success':
      return (
        <Badge className='bg-emerald-500/15 text-emerald-600'>
          {t('Succeeded')}
        </Badge>
      )
    case 'failed':
      return <Badge variant='destructive'>{t('Failed')}</Badge>
    default:
      return null
  }
}

/**
 * 视频处理（spec 174）：与图像/音频处理共用离线任务系统（media_type=video）。
 * 任务走 /v1/videos 提交并按任务 ID 轮询，成片落盘到自托管存储，可随时回来下载。
 */
export function VideoProcessingPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  // spec 189：回填上次使用的配置（分组/密钥/模型/时长/分辨率/提示词）
  const initialPrefs = useMemo(() => loadMediaPrefs('video'), [])
  const [group, setGroup] = useState(() => prefString(initialPrefs, 'group'))
  const [tokenId, setTokenId] = useState(() =>
    prefNumber(initialPrefs, 'tokenId', 0)
  )
  const [model, setModel] = useState(() => prefString(initialPrefs, 'model'))
  const [prompt, setPrompt] = useState(() => prefString(initialPrefs, 'prompt'))
  const [seconds, setSeconds] = useState(() =>
    prefNumber(initialPrefs, 'seconds', 5)
  )
  const [resolution, setResolution] = useState(() =>
    prefString(initialPrefs, 'resolution')
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<ImageTask | null>(null)
  const [deleting, setDeleting] = useState(false)

  const tokensQuery = useQuery({
    queryKey: ['image-generator', 'tokens'],
    queryFn: getUserTokens,
    staleTime: 60_000,
  })
  const tokens = useMemo(() => tokensQuery.data ?? [], [tokensQuery.data])

  // spec 174：只列打了 video 标签、且当前用户可用的分组
  const mediaGroupsQuery = useQuery({
    queryKey: ['image-generator', 'media-groups', 'video'],
    queryFn: () => getMediaGroups('video'),
    staleTime: 60_000,
    retry: false,
  })
  const groups = useMemo(
    () => mediaGroupsQuery.data ?? [],
    [mediaGroupsQuery.data]
  )
  const activeGroup = group || groups[0] || ''
  // spec 177：密钥必须覆盖该分组，支持绑定多个分组的密钥。
  const groupTokens = useMemo(
    () => tokensForGroup(tokens, activeGroup),
    [tokens, activeGroup]
  )
  useEffect(() => {
    if (groups.length > 0 && !groups.includes(group)) {
      setGroup(groups[0])
    }
  }, [groups, group])

  const modelsQuery = useQuery({
    queryKey: ['image-generator', 'video-models', activeGroup],
    queryFn: () => getGroupMediaModels(activeGroup, 'video'),
    enabled: !!activeGroup,
    staleTime: 60_000,
    retry: false,
  })
  const models = modelsQuery.data ?? []

  const tasksQuery = useQuery({
    queryKey: ['image-generator', 'tasks'],
    queryFn: () => getImageTasks(),
    refetchInterval: 5_000,
    staleTime: 2_000,
  })
  const tasks = useMemo(
    () => (tasksQuery.data?.data ?? []).filter((x) => x.media_type === 'video'),
    [tasksQuery.data]
  )

  const quotaQuery = useQuery({
    queryKey: ['image-generator', 'quota'],
    queryFn: getImageQuota,
    refetchInterval: 15_000,
  })
  const quota = quotaQuery.data ?? null
  const quotaExceeded =
    !!quota && quota.quota_bytes > 0 && quota.used_bytes >= quota.quota_bytes

  // spec 189：配置变化时记住，下次进页面自动回填
  useEffect(() => {
    saveMediaPrefs('video', {
      group,
      tokenId,
      model,
      prompt,
      seconds,
      resolution,
    })
  }, [group, tokenId, model, prompt, seconds, resolution])

  const submit = async () => {
    setError('')
    if (!activeGroup) return setError(t('Please select a group'))
    if (!tokenId) return setError(t('Please select a key'))
    if (!model.trim()) return setError(t('Please select a model'))
    if (!prompt.trim()) return setError(t('Please enter a prompt'))
    setSubmitting(true)
    try {
      await createVideoTask({
        group: activeGroup,
        token_id: tokenId,
        model: model.trim(),
        prompt: prompt.trim(),
        seconds,
        ...(resolution ? { resolution } : {}),
      })
      setPrompt('')
      queryClient.invalidateQueries({ queryKey: ['image-generator', 'tasks'] })
      queryClient.invalidateQueries({ queryKey: ['image-generator', 'quota'] })
    } catch (e) {
      setError((e as Error)?.message || t('Failed to create task'))
    } finally {
      setSubmitting(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await deleteImageTask(deleteTarget.id)
      queryClient.invalidateQueries({ queryKey: ['image-generator', 'tasks'] })
      queryClient.invalidateQueries({ queryKey: ['image-generator', 'quota'] })
    } catch {
      /* ignore */
    } finally {
      setDeleting(false)
      setDeleteTarget(null)
    }
  }

  return (
    <div className='space-y-4'>
      <p className='text-muted-foreground text-sm'>
        {t(
          'Video tasks run on the server independently. You can leave the page and come back later for the results.'
        )}
      </p>

      {quota && (
        <div
          className={cn(
            'rounded-md border p-2 text-xs',
            quotaExceeded ? 'border-red-500/60 bg-red-50' : ''
          )}
        >
          <div className='flex items-center gap-3'>
            <span className='text-muted-foreground shrink-0'>
              {t('Cloud storage')}
            </span>
            <div className='bg-muted h-1.5 min-w-0 flex-1 overflow-hidden rounded-full'>
              <div
                className={cn(
                  'h-full rounded-full',
                  quota.used_bytes >= quota.quota_bytes
                    ? 'bg-red-500'
                    : 'bg-emerald-500'
                )}
                style={{
                  width: `${quota.quota_bytes > 0 ? Math.min(100, (quota.used_bytes / quota.quota_bytes) * 100) : 0}%`,
                }}
              />
            </div>
            <span
              className={cn(
                'shrink-0 tabular-nums',
                quotaExceeded
                  ? 'font-medium text-red-600'
                  : 'text-muted-foreground'
              )}
            >
              {formatBytes(quota.used_bytes)} / {formatBytes(quota.quota_bytes)}
            </span>
          </div>
          {quotaExceeded && (
            <p className='mt-1.5 text-red-600'>
              {t(
                'Cloud storage full: old files will be removed automatically. Delete some tasks to free space.'
              )}
            </p>
          )}
        </div>
      )}

      {groups.length === 0 && !mediaGroupsQuery.isLoading && (
        <div className='text-muted-foreground rounded-md border border-dashed p-3 text-xs leading-5'>
          {t('Please select a key')}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{t('Select group and key')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3 sm:grid-cols-2'>
          <div>
            <label className='mb-1.5 block text-sm font-medium'>
              {t('Group')}
            </label>
            <Combobox
              options={groups.map((g) => ({ value: g, label: g }))}
              value={activeGroup}
              onValueChange={(v) => {
                if (v !== null) {
                  setGroup(v)
                  setTokenId(0)
                  setModel('')
                }
              }}
              placeholder={t('Select a group')}
              searchPlaceholder={t('Search groups')}
              emptyText={t('No results')}
              className='w-full'
            />
          </div>
          <div>
            <label className='mb-1.5 block text-sm font-medium'>
              {t('Key')}
            </label>
            <Combobox
              options={groupTokens.map((tk) => ({
                value: String(tk.id),
                label: tk.name || `#${tk.id}`,
              }))}
              value={tokenId ? String(tokenId) : ''}
              onValueChange={(v) => v !== null && setTokenId(Number(v))}
              placeholder={t('Select a key')}
              searchPlaceholder={t('Search keys')}
              emptyText={t('No results')}
              className='w-full'
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{t('Task configuration')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <div>
            <label className='mb-1.5 block text-sm font-medium'>
              {t('Model')}
            </label>
            <Combobox
              options={models.map((m) => ({ value: m.value, label: m.label }))}
              value={model}
              onValueChange={(v) => v !== null && setModel(v)}
              placeholder={t('Select a model')}
              searchPlaceholder={t('Search models')}
              emptyText={t('No results')}
              className='w-full'
            />
            {activeGroup && models.length === 0 && !modelsQuery.isLoading && (
              <p className='text-muted-foreground mt-1 text-xs'>
                {t(
                  'No video model in this group. Enable a video channel or update the group tag.'
                )}
              </p>
            )}
          </div>
          <div>
            <label className='mb-1.5 block text-sm font-medium'>
              {t('Prompt')}
            </label>
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t(
                'Describe the video: subject, action, camera movement, style…'
              )}
              rows={4}
            />
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div>
              <label className='mb-1.5 block text-sm font-medium'>
                {t('Duration (seconds)')}
              </label>
              <Select
                value={String(seconds)}
                onValueChange={(v) => v !== null && setSeconds(Number(v))}
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SECOND_OPTIONS.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s}s
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className='mb-1.5 block text-sm font-medium'>
                {t('Resolution')}
              </label>
              <Select
                value={resolution || 'auto'}
                onValueChange={(v) =>
                  v !== null && setResolution(v === 'auto' ? '' : v)
                }
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESOLUTION_OPTIONS.map((r) => (
                    <SelectItem key={r || 'auto'} value={r || 'auto'}>
                      {r || t('Upstream default')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {error && <p className='text-destructive text-sm'>{error}</p>}

          <div className='flex justify-end'>
            <Button onClick={submit} disabled={submitting}>
              {submitting ? (
                <RefreshCw className='mr-2 h-4 w-4 animate-spin' />
              ) : (
                <Clapperboard className='mr-2 h-4 w-4' />
              )}
              {t('Generate video')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{t('Video tasks')}</CardTitle>
        </CardHeader>
        <CardContent className='space-y-3'>
          {tasksQuery.isLoading && <Skeleton className='h-20 w-full' />}
          {!tasksQuery.isLoading && tasks.length === 0 && (
            <p className='text-muted-foreground text-sm'>
              {t('No video tasks yet.')}
            </p>
          )}
          {tasks.map((task) => (
            <div key={task.id} className='rounded-md border p-3'>
              <div className='flex flex-wrap items-center gap-2'>
                {statusBadge(t, task.status)}
                <span className='text-sm font-medium'>{task.model}</span>
                <span className='text-muted-foreground text-xs'>
                  {task.group} · {formatTime(task.submit_time)}
                </span>
                <div className='ml-auto flex items-center gap-2'>
                  {task.status === 'success' && task.video_url && (
                    <a
                      href={task.video_url}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='inline-flex items-center gap-1 text-xs underline'
                    >
                      <Download className='h-3.5 w-3.5' />
                      {t('Download')}
                    </a>
                  )}
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => setDeleteTarget(task)}
                  >
                    <Trash2 className='h-3.5 w-3.5' />
                  </Button>
                </div>
              </div>
              <p className='text-muted-foreground mt-1 line-clamp-2 text-xs'>
                {task.prompt}
              </p>
              {task.status === 'success' && task.video_url && (
                <video
                  className='mt-2 max-h-72 w-full rounded-md bg-black'
                  controls
                  preload='metadata'
                  src={task.video_url}
                />
              )}
              {task.status === 'failed' && task.fail_reason && (
                <p className='text-destructive mt-1 text-xs'>
                  {task.fail_reason}
                </p>
              )}
              {task.status === 'success' && !!task.video_size && (
                <p className='text-muted-foreground mt-1 text-xs tabular-nums'>
                  {formatBytes(task.video_size)}
                  {task.seconds ? ` · ${task.seconds}s` : ''}
                  {task.resolution ? ` · ${task.resolution}` : ''}
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t('Delete this task?')}
        desc={t('The video will be removed from your cloud storage.')}
        destructive
        isLoading={deleting}
        handleConfirm={confirmDelete}
        confirmText={t('Delete')}
      />
    </div>
  )
}
