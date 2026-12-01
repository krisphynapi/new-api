import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Download,
  Image as ImageIcon,
  RefreshCw,
  Trash2,
  Video,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import { IconBadge } from '@/components/ui/icon-badge'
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
  createImageTask,
  deleteImageTask,
  getGroupMediaModels,
  getImageQuota,
  getImageTasks,
  getMediaGroups,
  getUserTokens,
  type ImageQuotaInfo,
  type UserTokenOption,
} from './api'
import { AudioProcessingPanel } from './audio'
import {
  loadMediaPrefs,
  prefNumber,
  prefString,
  saveMediaPrefs,
} from './media-prefs'
import { tokensForGroup } from './token-groups'
import type { ImageTask } from './types'
import { VideoProcessingPanel } from './video'

/**
 * 常用图片尺寸（spec 184）。
 *
 * 覆盖市面主流比例与分辨率：正方形 / 竖版 / 横版 / 16:9 / 9:16 / 4:3 / 3:2，
 * 以及 2K 档位。服务商定价矩阵之外的尺寸由「自定义」输入兜底，
 * 用户可直接填写 WxH —— 是否被上游接受由上游决定，前端不再限制。
 */
const SIZE_OPTIONS = [
  { label: '512x512 (1:1)', value: '512x512' },
  { label: '768x768 (1:1)', value: '768x768' },
  { label: '1024x1024 (1:1)', value: '1024x1024' },
  { label: '1024x1536 (2:3 竖版)', value: '1024x1536' },
  { label: '1536x1024 (3:2 横版)', value: '1536x1024' },
  { label: '1024x1792 (9:16 竖版)', value: '1024x1792' },
  { label: '1792x1024 (16:9 横版)', value: '1792x1024' },
  { label: '720x1280 (9:16)', value: '720x1280' },
  { label: '1280x720 (16:9)', value: '1280x720' },
  { label: '1080x1920 (9:16 全高清)', value: '1080x1920' },
  { label: '1920x1080 (16:9 全高清)', value: '1920x1080' },
  { label: '1152x896 (9:7)', value: '1152x896' },
  { label: '896x1152 (7:9)', value: '896x1152' },
  { label: '2048x2048 (2K 正方形)', value: '2048x2048' },
  { label: '2048x1152 (2K 16:9)', value: '2048x1152' },
]

const QUALITY_OPTIONS = [
  { label: 'Auto', value: 'auto' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' },
]

const N_OPTIONS = [1, 2, 3, 4]

function statusBadge(t: (k: string) => string, status: ImageTask['status']) {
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

function formatTime(ts: number) {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function ImageGenerator({
  initialTab = 'image',
}: {
  initialTab?: 'image' | 'audio' | 'video'
} = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  // spec 189：进入页面时回填上次使用的配置（分组/密钥/模型/尺寸/质量/张数/提示词）
  const initialPrefs = useMemo(() => loadMediaPrefs('image'), [])
  const [group, setGroup] = useState(() => prefString(initialPrefs, 'group'))
  const [tokenId, setTokenId] = useState(() =>
    prefNumber(initialPrefs, 'tokenId', 0)
  )
  const [model, setModel] = useState(() => prefString(initialPrefs, 'model'))
  const [taskType, setTaskType] = useState(() =>
    prefString(initialPrefs, 'taskType', 'generate')
  )
  const [prompt, setPrompt] = useState(() => prefString(initialPrefs, 'prompt'))
  const [size, setSize] = useState(() =>
    prefString(initialPrefs, 'size', '1024x1024')
  )
  // spec 184：自定义尺寸（格式 WxH）。非空时优先于下拉选择。
  const [customSize, setCustomSize] = useState(() =>
    prefString(initialPrefs, 'customSize')
  )
  const effectiveSize = customSize.trim() || size
  const [quality, setQuality] = useState(() =>
    prefString(initialPrefs, 'quality', 'auto')
  )
  const [count, setCount] = useState(() => prefNumber(initialPrefs, 'count', 1))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<ImageTask | null>(null)
  const [deleting, setDeleting] = useState(false)
  // 媒体处理三个子页：图像处理 / 音频处理 / 视频处理（spec 174）
  const mediaTab = initialTab
  let panelTitle = t('Image Processing')
  if (mediaTab === 'audio') panelTitle = t('Audio Processing')
  else if (mediaTab === 'video') panelTitle = t('Video Processing')
  let panelIcon: ReactNode = <ImageIcon className='size-4' />
  if (mediaTab === 'video') panelIcon = <Video className='size-4' />

  // 用户密钥列表
  const tokensQuery = useQuery({
    queryKey: ['image-generator', 'tokens'],
    queryFn: getUserTokens,
    staleTime: 30_000,
  })
  const tokensData = tokensQuery.data
  const tokens: UserTokenOption[] = useMemo(
    () => tokensData ?? [],
    [tokensData]
  )

  // 用户生图空间配额（实时刷新：任务增删后对账 + 每 10s 轮询）
  const quotaQuery = useQuery({
    queryKey: ['image-generator', 'quota'],
    queryFn: getImageQuota,
    refetchInterval: 10_000,
    staleTime: 5_000,
  })
  const quota: ImageQuotaInfo | null = quotaQuery.data ?? null
  // 空间不足告警
  const quotaExceeded =
    !!quota && quota.quota_bytes > 0 && quota.used_bytes >= quota.quota_bytes

  // spec 177：可用分组走服务端接口 —— 只返回当前用户持有密钥、且在分组定价里
  // 打了 image 标签的分组。之前这里是从密钥列表直接去重，导致所有分组都冒出来。
  const mediaGroupsQuery = useQuery({
    queryKey: ['image-generator', 'media-groups', 'image'],
    queryFn: () => getMediaGroups('image'),
    staleTime: 60_000,
    retry: false,
  })
  const mediaGroupsData = mediaGroupsQuery.data
  const mediaGroups = useMemo(() => mediaGroupsData ?? [], [mediaGroupsData])
  const groups = useMemo(() => ({ list: mediaGroups }), [mediaGroups])

  // spec 189：配置变化时记住，下次进页面自动回填
  useEffect(() => {
    saveMediaPrefs('image', {
      group,
      tokenId,
      model,
      taskType,
      prompt,
      size,
      customSize,
      quality,
      count,
    })
  }, [
    group,
    tokenId,
    model,
    taskType,
    prompt,
    size,
    customSize,
    quality,
    count,
  ])

  // 切换分组时重置密钥/模型
  useEffect(() => {
    if (groups.list.length > 0 && (!group || !groups.list.includes(group))) {
      setGroup(groups.list[0])
    }
  }, [groups.list, group])

  // 当前分组下的可用密钥（密钥必须覆盖该分组，支持多分组密钥）
  const groupTokens = useMemo(
    () => tokensForGroup(tokens, group),
    [tokens, group]
  )

  // 模型列表（批量取当前分组下所有密钥的明文 key，用第一个可用 key 查生图模型）
  const modelsQuery = useQuery({
    queryKey: ['image-generator', 'models', group],
    queryFn: () => getGroupMediaModels(group, 'image'),
    enabled: !!group,
    staleTime: 60_000,
    retry: false,
  })
  const models = modelsQuery.data ?? []

  // 任务列表（轮询刷新，每 4s；响应同时带回云空间 used_bytes 供对账）
  const tasksQuery = useQuery({
    queryKey: ['image-generator', 'tasks'],
    queryFn: () => getImageTasks(),
    refetchInterval: 4_000,
    staleTime: 2_000,
  })
  const tasks: ImageTask[] = useMemo(
    () =>
      (tasksQuery.data?.data ?? []).filter(
        (x) => x.media_type !== 'audio' && x.media_type !== 'video'
      ),
    [tasksQuery.data]
  )
  const total = tasks.length

  // 任务列表响应中的实时占用，用于任务与云空间联动一致
  const listUsedBytes = tasksQuery.data?.used_bytes
  useEffect(() => {
    if (typeof listUsedBytes === 'number') {
      queryClient.setQueryData(
        ['image-generator', 'quota'],
        (old: ImageQuotaInfo | null | undefined) => {
          const next = old
            ? { ...old, used_bytes: listUsedBytes }
            : { used_bytes: listUsedBytes, quota_bytes: 20 << 20 }
          return next
        }
      )
    }
  }, [listUsedBytes, queryClient])

  // 下载图片
  const downloadImage = (url: string) => {
    const a = document.createElement('a')
    a.href = url
    a.download = `image-task-${Date.now()}.png`
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const removeTask = (id: number) => {
    // 删除确认走项目统一弹窗（ConfirmDialog），不用浏览器原生 confirm
    setDeleteTarget({ id } as ImageTask)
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

  const submit = async () => {
    setError('')
    if (!group) return setError(t('Please select a group'))
    if (!tokenId) return setError(t('Please select a key'))
    if (!model) return setError(t('Please select a model'))
    if (!prompt.trim()) return setError(t('Please enter a prompt'))

    setSubmitting(true)
    try {
      await createImageTask({
        group,
        token_id: tokenId,
        task_type: taskType,
        model,
        prompt: prompt.trim(),
        size: effectiveSize,
        quality,
        n: count,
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

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{panelTitle}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <IconBadge className='size-9'>{panelIcon}</IconBadge>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div
          key={mediaTab}
          className='animate-in fade-in-0 slide-in-from-bottom-2 duration-200'
        >
          {mediaTab === 'audio' && <AudioProcessingPanel />}
          {mediaTab === 'video' && <VideoProcessingPanel />}
          {mediaTab === 'image' && (
            <>
              <p className='text-muted-foreground mb-3 text-sm'>
                {t(
                  'Tasks run on the server independently. You can leave the page and come back later for the results.'
                )}
              </p>
              {quota && (
                <div
                  className={cn(
                    'mb-3 rounded-md border p-2 text-xs',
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
                      {formatBytes(quota.used_bytes)} /{' '}
                      {formatBytes(quota.quota_bytes)}
                    </span>
                  </div>
                  {quotaExceeded && (
                    <p className='mt-1.5 flex items-center gap-1 text-red-600'>
                      <AlertTriangle className='size-3.5 shrink-0' />
                      {t(
                        'Cloud storage full: new images will replace the oldest ones automatically. Delete some tasks to free space.'
                      )}
                    </p>
                  )}
                </div>
              )}

              {/* 第一步：选择分组 + 密钥 */}
              <Card className='mb-4'>
                <CardHeader>
                  <CardTitle className='text-sm'>
                    {t('Select group and key')}
                  </CardTitle>
                  {groups.list.length === 0 && !mediaGroupsQuery.isLoading && (
                    <CardDescription>
                      {t('Please select a key')}
                    </CardDescription>
                  )}
                </CardHeader>
                <CardContent className='grid gap-3 sm:grid-cols-2'>
                  <div>
                    <label className='mb-1.5 block text-sm font-medium'>
                      {t('Group')}
                    </label>
                    <Combobox
                      options={groups.list.map((g) => ({ value: g, label: g }))}
                      value={group}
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
                    {group && groupTokens.length === 0 && (
                      <p className='text-destructive mt-1 text-xs'>
                        {t(
                          'No available keys in this group. Please create one first.'
                        )}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* 第二步：任务配置 */}
              <Card className='mb-4'>
                <CardHeader>
                  <CardTitle className='text-sm'>
                    {t('Task configuration')}
                  </CardTitle>
                </CardHeader>
                <CardContent className='grid gap-3'>
                  <div className='grid gap-3 sm:grid-cols-3'>
                    <div>
                      <label className='mb-1.5 block text-sm font-medium'>
                        {t('Task type')}
                      </label>
                      <Select
                        value={taskType}
                        onValueChange={(v) => v !== null && setTaskType(v)}
                      >
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value='generate'>generate</SelectItem>
                          <SelectItem value='edits'>edits</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className='sm:col-span-2'>
                      <label className='mb-1.5 block text-sm font-medium'>
                        {t('Model')}
                      </label>
                      <Combobox
                        options={models.map((m) => ({
                          value: m.value,
                          label: m.label,
                        }))}
                        value={model}
                        onValueChange={(v) => v !== null && setModel(v)}
                        placeholder={t('Select a model')}
                        searchPlaceholder={t('Search models')}
                        emptyText={t('No results')}
                        className='w-full'
                      />
                      {groupTokens.length === 0 && (
                        <p className='text-muted-foreground mt-1 text-xs'>
                          {t('Select a key to load models first.')}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className='mb-1.5 block text-sm font-medium'>
                      {t('Prompt')}
                    </label>
                    <Textarea
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder={t('Describe the image you want')}
                      rows={3}
                    />
                  </div>

                  <div className='grid gap-3 sm:grid-cols-3'>
                    <div>
                      <label className='mb-1.5 block text-sm font-medium'>
                        {t('Size')}
                      </label>
                      <Combobox
                        options={SIZE_OPTIONS}
                        allowCustomValue
                        value={effectiveSize}
                        onValueChange={(v) => {
                          const next = v ?? ''
                          const preset = SIZE_OPTIONS.some(
                            (o) => o.value === next
                          )
                          if (preset) {
                            setSize(next)
                            setCustomSize('')
                          } else {
                            setCustomSize(next)
                          }
                        }}
                        placeholder={t('Select or type a size')}
                        searchPlaceholder={t('Search sizes')}
                        emptyText={t('Type any WxH, e.g. 1280x960')}
                        className='w-full'
                      />
                      <p className='text-muted-foreground mt-1 text-xs'>
                        {t(
                          'You can type any size as WxH; support depends on the upstream model.'
                        )}
                      </p>
                    </div>
                    <div>
                      <label className='mb-1.5 block text-sm font-medium'>
                        {t('Quality')}
                      </label>
                      <Select
                        value={quality}
                        onValueChange={(v) => v !== null && setQuality(v)}
                      >
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {QUALITY_OPTIONS.map((q) => (
                            <SelectItem key={q.value} value={q.value}>
                              {q.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className='mb-1.5 block text-sm font-medium'>
                        {t('Image count')}
                      </label>
                      <Select
                        value={String(count)}
                        onValueChange={(v) => v !== null && setCount(Number(v))}
                      >
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {N_OPTIONS.map((n) => (
                            <SelectItem key={n} value={String(n)}>
                              {n}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {error && <p className='text-destructive text-sm'>{error}</p>}

                  <div className='flex justify-end'>
                    <Button onClick={submit} disabled={submitting}>
                      <RefreshCw className={submitting ? 'animate-spin' : ''} />
                      {submitting ? t('Creating') : t('Create task')}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* 任务列表 */}
              <Card>
                <CardHeader className='flex-row items-center justify-between'>
                  <CardTitle className='text-sm'>
                    {t('Tasks')}{' '}
                    <span className='text-muted-foreground text-xs'>
                      ({total})
                    </span>
                  </CardTitle>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() =>
                      queryClient.invalidateQueries({
                        queryKey: ['image-generator', 'tasks'],
                      })
                    }
                  >
                    <RefreshCw />
                  </Button>
                </CardHeader>
                <CardContent className='space-y-3'>
                  {tasksQuery.isLoading && tasks.length === 0 && (
                    <div className='space-y-2'>
                      {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className='h-20 w-full' />
                      ))}
                    </div>
                  )}
                  {!tasksQuery.isLoading && tasks.length === 0 && (
                    <p className='text-muted-foreground py-3 text-sm'>
                      {t('No tasks yet')}
                    </p>
                  )}
                  {tasks.map((task) => (
                    <div key={task.id} className='rounded-lg border p-3'>
                      <div className='mb-2 flex items-center justify-between gap-2'>
                        <div className='flex items-center gap-2'>
                          {statusBadge(t, task.status)}
                          <span className='text-sm font-medium'>
                            {task.model}
                          </span>
                        </div>
                        <div className='flex items-center gap-2'>
                          <span className='text-muted-foreground text-xs'>
                            {formatTime(task.submit_time)}
                          </span>
                          <Button
                            variant='ghost'
                            size='icon'
                            onClick={() => removeTask(task.id)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </div>

                      {task.prompt && (
                        <p className='text-muted-foreground mb-2 text-sm'>
                          {task.prompt}
                        </p>
                      )}

                      {task.status === 'failed' && task.fail_reason && (
                        <p className='text-destructive mb-2 text-xs'>
                          {task.fail_reason}
                        </p>
                      )}

                      {task.status === 'success' && task.image_url && (
                        <div className='mt-2 flex flex-wrap gap-2'>
                          {task.image_url
                            .split('\n')
                            .filter(Boolean)
                            .map((url, i) => {
                              const size = task.image_sizes?.[i] ?? 0
                              return (
                                <div key={url} className='w-28'>
                                  <div className='group relative overflow-hidden rounded-lg border'>
                                    <img
                                      src={url}
                                      alt={task.prompt || `image-${i}`}
                                      className='h-28 w-28 object-cover'
                                    />
                                    <button
                                      type='button'
                                      onClick={() => downloadImage(url)}
                                      className='absolute top-1 right-1 rounded bg-black/60 p-1 text-white transition hover:bg-black/80'
                                      title={t('Download')}
                                    >
                                      <Download className='size-3.5' />
                                    </button>
                                  </div>
                                  {size > 0 && (
                                    <p className='text-muted-foreground mt-0.5 text-center text-[10px] tabular-nums'>
                                      {formatBytes(size)}
                                    </p>
                                  )}
                                </div>
                              )
                            })}
                        </div>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
              <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                  if (!open) setDeleteTarget(null)
                }}
                title={t('Delete task')}
                desc={t(
                  'Delete this task? Its images will be freed from cloud storage.'
                )}
                confirmText={t('Delete')}
                destructive
                isLoading={deleting}
                handleConfirm={confirmDelete}
              />
            </>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

/** 字节数格式化为可读字符串 */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`
}
