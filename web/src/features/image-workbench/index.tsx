import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  ChevronDown,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  Dices,
  Plus,
  Trash2,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react'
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
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  deleteImageTask,
  getGroupMediaModels,
  uploadImageReference,
  getImageQuota,
  getMediaGroups,
  getUserTokens,
  type ImageQuotaInfo,
} from '@/features/image-generator/api'
import { tokensForGroup } from '@/features/image-generator/token-groups'
import type { ImageTask } from '@/features/image-generator/types'
import { MOTION_TRANSITION } from '@/lib/motion'
import { cn } from '@/lib/utils'

import { PromptLibrary } from './components/prompt-library'
import { ImageTaskStatsPanel } from './components/stats-panel'
import {
  parseBatchPrompts,
  submitBatchPrompts,
  useWorkbenchCanvas,
} from './lib/batch'
import {
  exportPromptsAsText,
  parseImportedPrompts,
  randomSeed,
} from './lib/prompt-io'
import { createZipBlob, downloadBlob, fetchImageBytes } from './lib/zip'

const SIZE_OPTIONS = [
  { label: '1024x1024 (1:1)', value: '1024x1024' },
  { label: '1024x1536 (2:3)', value: '1024x1536' },
  { label: '1536x1024 (3:2)', value: '1536x1024' },
  { label: '1024x1792 (9:16)', value: '1024x1792' },
  { label: '1792x1024 (16:9)', value: '1792x1024' },
  { label: '2048x2048 (2K)', value: '2048x2048' },
]

const QUALITY_OPTIONS = [
  { label: 'Auto', value: 'auto' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' },
]

const N_OPTIONS = [1, 2, 3, 4]

/** 批次记录：提示词 → 任务 id 的映射，存 localStorage，刷新后画布仍能显示提示词。 */
const BATCH_STORAGE_KEY = 'image_workbench_prompt_map'

function loadPromptMap(): Map<number, string> {
  if (typeof window === 'undefined') return new Map()
  try {
    const raw = window.localStorage.getItem(BATCH_STORAGE_KEY)
    if (!raw) return new Map()
    const parsed = JSON.parse(raw) as Record<string, string>
    return new Map(
      Object.entries(parsed).map(([id, prompt]) => [Number(id), prompt])
    )
  } catch {
    return new Map()
  }
}

function savePromptMap(map: Map<number, string>) {
  if (typeof window === 'undefined') return
  try {
    const obj: Record<string, string> = {}
    map.forEach((prompt, id) => {
      obj[String(id)] = prompt
    })
    // 只保留最近 500 条，避免 localStorage 无限增长。
    const entries = Object.entries(obj).slice(-500)
    window.localStorage.setItem(
      BATCH_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries))
    )
  } catch {
    // 忽略存储失败
  }
}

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

/** 可折叠区块：与站内 CollapsibleCard 一样的展开/收起动画（高度 + 透明度）。 */
function CollapsibleSection(props: {
  title: string
  description?: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(props.defaultOpen ?? false)
  return (
    <Card className='gap-0 overflow-hidden rounded-lg py-0'>
      <button
        type='button'
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className='hover:bg-muted/40 flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition'
      >
        <div className='min-w-0'>
          <div className='truncate text-sm font-semibold'>{props.title}</div>
          {props.description ? (
            <div className='text-muted-foreground truncate text-xs'>
              {props.description}
            </div>
          ) : null}
        </div>
        <ChevronDown
          className={cn(
            'text-muted-foreground size-4 shrink-0 transition-transform duration-200',
            open && 'rotate-180'
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={MOTION_TRANSITION.fast}
            className='overflow-hidden'
          >
            <div className='border-t px-4 py-3'>{props.children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </Card>
  )
}

/** 画布单元格的预览区：成功显示图、失败显示原因、其余显示进行中。 */
function renderTaskPreview(
  task: ImageTask,
  prompt: string,
  t: (key: string) => string
) {
  if (task.status === 'success' && task.image_url) {
    const urls = task.image_url.split('\n').filter(Boolean)
    return (
      <div className='grid size-full grid-cols-2 gap-0.5 overflow-hidden'>
        {urls.map((url) => (
          <img
            key={`${task.id}-${url}`}
            src={url}
            alt={`${prompt || task.prompt} (${urls.length > 1 ? `${urls.indexOf(url) + 1}/` : ''}${urls.length})`}
            loading='lazy'
            decoding='async'
            className='size-full min-h-0 min-w-0 object-cover transition-transform duration-300 group-hover:scale-[1.03]'
          />
        ))}
      </div>
    )
  }
  if (task.status === 'failed') {
    return (
      <div className='text-muted-foreground px-3 text-center text-xs'>
        {task.fail_reason || t('Failed')}
      </div>
    )
  }
  return (
    <div className='text-muted-foreground flex flex-col items-center gap-1.5 text-xs'>
      <Loader2 className='size-4 animate-spin' />
      {statusBadge(t, task.status)}
    </div>
  )
}

export function ImageWorkbench() {
  const { t } = useTranslation()
  const [group, setGroup] = useState('')
  const [tokenId, setTokenId] = useState(0)
  const [model, setModel] = useState('')
  const [taskType, setTaskType] = useState('generate')
  const [size, setSize] = useState('1024x1024')
  const [quality, setQuality] = useState('auto')
  const [n, setN] = useState(1)
  const [promptMode, setPromptMode] = useState<'lines' | 'blocks'>('lines')
  const [promptText, setPromptText] = useState('')
  // spec246：参考图（图生图 / 参考图生成）
  const [referenceImages, setReferenceImages] = useState<string[]>([])
  const [referenceInput, setReferenceInput] = useState('')
  const [uploadingReference, setUploadingReference] = useState(false)
  const referenceFileRef = useRef<HTMLInputElement | null>(null)
  // spec249：蒙版（局部重绘）
  const [maskImage, setMaskImage] = useState('')
  // spec249：随机种子（复现同一次生成）
  const [seed, setSeed] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  // spec247：批量下载 ZIP
  const [zipping, setZipping] = useState(false)
  // spec248：画布筛选与批量清理
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'success' | 'failed' | 'running'
  >('all')
  const [modelFilter, setModelFilter] = useState('all')
  const [selectedTaskIds, setSelectedTaskIds] = useState<number[]>([])
  const [clearing, setClearing] = useState(false)
  const [concurrency, setConcurrency] = useState(2)
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [error, setError] = useState('')
  const [promptMap, setPromptMap] = useState<Map<number, string>>(new Map())

  useEffect(() => {
    setPromptMap(loadPromptMap())
  }, [])

  // 云空间配额（合并自「图像处理」页，spec250）
  const quotaQuery = useQuery({
    queryKey: ['image-workbench', 'quota'],
    queryFn: getImageQuota,
    refetchInterval: 10_000,
    staleTime: 5_000,
  })
  const quota: ImageQuotaInfo | null = quotaQuery.data ?? null
  const quotaExceeded =
    !!quota && quota.quota_bytes > 0 && quota.used_bytes >= quota.quota_bytes

  const groupsQuery = useQuery({
    queryKey: ['image-workbench', 'groups'],
    queryFn: () => getMediaGroups('image'),
    staleTime: 60_000,
    retry: false,
  })
  const groups = useMemo(() => groupsQuery.data ?? [], [groupsQuery.data])

  const tokensQuery = useQuery({
    queryKey: ['image-workbench', 'tokens'],
    queryFn: getUserTokens,
    staleTime: 30_000,
  })
  const tokens = useMemo(() => tokensQuery.data ?? [], [tokensQuery.data])
  // 复用站内已有的分组匹配（支持多分组密钥的逗号分隔）。
  const groupTokens = useMemo(
    () => tokensForGroup(tokens, group),
    [tokens, group]
  )

  const modelsQuery = useQuery({
    queryKey: ['image-workbench', 'models', group],
    queryFn: () => getGroupMediaModels(group, 'image'),
    enabled: !!group,
    staleTime: 60_000,
    retry: false,
  })
  const models = useMemo(() => modelsQuery.data ?? [], [modelsQuery.data])

  useEffect(() => {
    if (groups.length > 0 && (!group || !groups.includes(group))) {
      setGroup(groups[0])
    }
  }, [groups, group])

  // 自动选中该分组下第一个可用密钥，避免每次进来都要手动选。
  useEffect(() => {
    if (groupTokens.length === 0) {
      if (tokenId !== 0) setTokenId(0)
      return
    }
    if (!groupTokens.some((tk) => tk.id === tokenId)) {
      setTokenId(groupTokens[0].id)
    }
  }, [groupTokens, tokenId])

  // 自动选中第一个可用模型。
  useEffect(() => {
    if (models.length === 0) {
      if (model !== '') setModel('')
      return
    }
    if (!models.some((m) => m.value === model)) {
      setModel(models[0].value)
    }
  }, [models, model])

  const canvas = useWorkbenchCanvas(promptMap)

  const prompts = useMemo(
    () => parseBatchPrompts(promptText, promptMode),
    [promptText, promptMode]
  )

  // spec 258：把本地图片上传成自托管 URL，再作为参考图/蒙版使用。
  const handleReferenceFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return
      setUploadingReference(true)
      try {
        const uploaded: string[] = []
        for (const file of files) {
          try {
            const result = await uploadImageReference(file)
            uploaded.push(result.url)
          } catch {
            toast.error(t('Failed to upload reference image'))
          }
        }
        if (uploaded.length > 0) {
          setReferenceImages((prev) => [
            ...prev,
            ...uploaded.filter((url) => !prev.includes(url)),
          ])
        }
      } finally {
        setUploadingReference(false)
        if (referenceFileRef.current) referenceFileRef.current.value = ''
      }
    },
    [t]
  )

  const handleSubmit = useCallback(async () => {
    if (!group || !tokenId || !model) {
      setError(t('Please complete the group, key and model first'))
      return
    }
    if (prompts.length === 0) {
      setError(t('Please enter at least one prompt'))
      return
    }
    setError('')
    setSubmitting(true)
    setProgress({ done: 0, total: prompts.length })
    try {
      const result = await submitBatchPrompts(prompts, {
        group,
        tokenId,
        taskType,
        model,
        size,
        quality,
        n,
        concurrency,
        referenceImages,
        maskImage,
        seed,
        onProgress: (done, total) => setProgress({ done, total }),
        onTaskCreated: (taskId, prompt) => {
          setPromptMap((prev) => {
            const next = new Map(prev)
            next.set(taskId, prompt)
            savePromptMap(next)
            return next
          })
        },
        onError: () => undefined,
      })
      await canvas.refresh()
      if (result.failed > 0) {
        setError(
          t('{{count}} prompts failed to submit', { count: result.failed })
        )
      }
    } catch {
      setError(t('Submission failed'))
    } finally {
      setSubmitting(false)
    }
  }, [
    canvas,
    concurrency,
    group,
    maskImage,
    model,
    n,
    prompts,
    quality,
    referenceImages,
    seed,
    size,
    t,
    taskType,
    tokenId,
  ])

  // 画布筛选（spec248）：状态 + 模型。
  const modelOptions = useMemo(() => {
    const set = new Set<string>()
    for (const item of canvas.items) {
      if (item.task.model) set.add(item.task.model)
    }
    return [...set]
  }, [canvas.items])

  const visibleItems = useMemo(
    () =>
      canvas.items.filter((item) => {
        if (statusFilter === 'success' && item.task.status !== 'success') {
          return false
        }
        if (statusFilter === 'failed' && item.task.status !== 'failed') {
          return false
        }
        if (
          statusFilter === 'running' &&
          item.task.status !== 'queued' &&
          item.task.status !== 'running'
        ) {
          return false
        }
        if (modelFilter !== 'all' && item.task.model !== modelFilter) {
          return false
        }
        return true
      }),
    [canvas.items, modelFilter, statusFilter]
  )

  const succeeded = canvas.items.filter(
    (item) => item.task.status === 'success'
  )
  const failed = canvas.items.filter((item) => item.task.status === 'failed')
  const running = canvas.items.filter(
    (item) => item.task.status === 'queued' || item.task.status === 'running'
  )

  // spec247：批量打包成 ZIP（零依赖，用浏览器原生 CompressionStream）。
  const downloadZip = useCallback(async () => {
    if (succeeded.length === 0) return
    setZipping(true)
    try {
      const entries = [] as Array<{ name: string; data: Uint8Array }>
      for (const [index, item] of succeeded.entries()) {
        if (!item.task.image_url) continue
        const urls = item.task.image_url.split('\n').filter(Boolean)
        for (const [imageIndex, url] of urls.entries()) {
          const bytes = await fetchImageBytes(url)
          if (!bytes) continue
          const ext = url.split('?')[0].split('.').pop() || 'png'
          entries.push({
            name: `image-${String(index + 1).padStart(3, '0')}-${String(imageIndex + 1).padStart(2, '0')}.${ext}`,
            data: bytes,
          })
        }
      }
      if (entries.length === 0) {
        toast.error(t('Failed to fetch images'))
        return
      }
      const blob = await createZipBlob(entries)
      downloadBlob(blob, `workbench-${entries.length}.zip`)
    } catch {
      toast.error(t('Failed to package images'))
    } finally {
      setZipping(false)
    }
  }, [succeeded, t])

  // 批量清理选中的任务（spec248）。
  const clearSelectedTasks = useCallback(async () => {
    if (selectedTaskIds.length === 0) return
    setClearing(true)
    try {
      for (const id of selectedTaskIds) {
        try {
          await deleteImageTask(id)
        } catch {
          // 单个失败不影响其它
        }
      }
      setSelectedTaskIds([])
      await canvas.refresh()
    } finally {
      setClearing(false)
    }
  }, [canvas, selectedTaskIds])

  const downloadAll = useCallback(() => {
    succeeded.forEach((item, index) => {
      if (!item.task.image_url) return
      item.task.image_url
        .split('\n')
        .filter(Boolean)
        .forEach((url, imageIndex) => {
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = `workbench-${index + 1}-${imageIndex + 1}.png`
          anchor.target = '_blank'
          anchor.rel = 'noopener noreferrer'
          document.body.appendChild(anchor)
          anchor.click()
          document.body.removeChild(anchor)
        })
    })
  }, [succeeded])

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Image Workbench')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <IconBadge className='size-9'>
          <WandSparkles />
        </IconBadge>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]'>
          {/* 左：参数栏 */}
          <div className='flex min-w-0 flex-col gap-3'>
            {quota ? (
              <div
                className={cn(
                  'rounded-lg border p-2 text-xs',
                  quotaExceeded
                    ? 'border-red-500/60 bg-red-50 dark:bg-red-950/20'
                    : ''
                )}
              >
                <div className='flex items-center gap-2'>
                  <span className='text-muted-foreground shrink-0'>
                    {t('Cloud storage')}
                  </span>
                  <div className='bg-muted h-1.5 min-w-0 flex-1 overflow-hidden rounded-full'>
                    <div
                      className={cn(
                        'h-full rounded-full',
                        quotaExceeded ? 'bg-red-500' : 'bg-emerald-500'
                      )}
                      style={{
                        width: `${
                          quota.quota_bytes > 0
                            ? Math.min(
                                100,
                                (quota.used_bytes / quota.quota_bytes) * 100
                              )
                            : 0
                        }%`,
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
                {quotaExceeded ? (
                  <p className='mt-1 flex items-center gap-1 text-red-600'>
                    <AlertTriangle className='size-3 shrink-0' />
                    {t(
                      'Cloud storage full: new images will replace the oldest ones automatically.'
                    )}
                  </p>
                ) : null}
              </div>
            ) : null}

            <Card className='gap-0 overflow-hidden rounded-lg py-0'>
              <CardHeader className='border-b p-3'>
                <CardTitle className='flex items-center gap-2 text-sm'>
                  <WandSparkles className='size-4' />
                  {t('Workbench settings')}
                </CardTitle>
              </CardHeader>
              <CardContent className='space-y-3 p-3'>
                <div className='space-y-1.5'>
                  <Label className='text-xs'>{t('Group')}</Label>
                  <Combobox
                    options={groups.map((g) => ({ value: g, label: g }))}
                    value={group}
                    onValueChange={(v) => {
                      if (v === null) return
                      setGroup(v)
                      setTokenId(0)
                      setModel('')
                    }}
                    placeholder={t('Select a group')}
                    searchPlaceholder={t('Search groups')}
                    emptyText={t('No results')}
                    className='w-full'
                  />
                </div>

                <div className='space-y-1.5'>
                  <Label className='text-xs'>{t('Key')}</Label>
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

                <div className='space-y-1.5'>
                  <Label className='text-xs'>{t('Model')}</Label>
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
                </div>

                <div className='grid grid-cols-2 gap-2'>
                  <div className='space-y-1.5'>
                    <Label className='text-xs'>{t('Task type')}</Label>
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
                  <div className='space-y-1.5'>
                    <Label className='text-xs'>{t('Images per prompt')}</Label>
                    <Select
                      value={String(n)}
                      onValueChange={(v) => v !== null && setN(Number(v))}
                    >
                      <SelectTrigger className='w-full'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {N_OPTIONS.map((option) => (
                          <SelectItem key={option} value={String(option)}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className='grid grid-cols-2 gap-2'>
                  <div className='space-y-1.5'>
                    <Label className='text-xs'>{t('Size')}</Label>
                    <Select
                      value={size}
                      onValueChange={(v) => v !== null && setSize(v)}
                    >
                      <SelectTrigger className='w-full'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SIZE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className='space-y-1.5'>
                    <Label className='text-xs'>{t('Quality')}</Label>
                    <Select
                      value={quality}
                      onValueChange={(v) => v !== null && setQuality(v)}
                    >
                      <SelectTrigger className='w-full'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {QUALITY_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </CardContent>
            </Card>

            <CollapsibleSection
              title={t('Reference images')}
              description={t(
                'Optional: image-to-image with reference pictures'
              )}
            >
              <div className='space-y-2'>
                <input
                  ref={referenceFileRef}
                  type='file'
                  accept='image/png,image/jpeg,image/webp,image/gif'
                  multiple
                  className='hidden'
                  onChange={(event) =>
                    void handleReferenceFiles(event.target.files)
                  }
                />
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  className='h-8 w-full text-xs'
                  disabled={uploadingReference}
                  onClick={() => referenceFileRef.current?.click()}
                >
                  {uploadingReference ? (
                    <Loader2 className='mr-1 size-3 animate-spin' />
                  ) : (
                    <Upload className='mr-1 size-3' />
                  )}
                  {uploadingReference
                    ? t('Uploading…')
                    : t('Upload image from device')}
                </Button>
                <div className='flex gap-2'>
                  <Input
                    value={referenceInput}
                    onChange={(event) => setReferenceInput(event.target.value)}
                    placeholder={t('Image URL or data:base64')}
                    className='h-8 text-xs'
                    aria-label={t('Image URL or data:base64')}
                  />
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-8 shrink-0'
                    onClick={() => {
                      const value = referenceInput.trim()
                      if (!value) return
                      setReferenceImages((prev) =>
                        prev.includes(value) ? prev : [...prev, value]
                      )
                      setReferenceInput('')
                    }}
                  >
                    <Plus className='mr-1 size-3.5' />
                    {t('Add')}
                  </Button>
                </div>
                {referenceImages.length > 0 ? (
                  <div className='flex flex-wrap gap-1.5'>
                    {referenceImages.map((item) => (
                      <span
                        key={item.slice(0, 64)}
                        className='border-primary/40 bg-primary/10 text-primary inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]'
                      >
                        <span className='max-w-40 truncate'>
                          {item.slice(0, 40)}
                        </span>
                        <button
                          type='button'
                          aria-label={t('Remove')}
                          onClick={() =>
                            setReferenceImages((prev) =>
                              prev.filter((value) => value !== item)
                            )
                          }
                          className='hover:text-destructive'
                        >
                          <X className='size-3' />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className='flex gap-2'>
                  <Input
                    value={maskImage}
                    onChange={(event) => setMaskImage(event.target.value)}
                    placeholder={t('Mask image (optional, for inpainting)')}
                    className='h-8 text-xs'
                    aria-label={t('Mask image (optional, for inpainting)')}
                  />
                  {maskImage ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='h-8 shrink-0'
                      onClick={() => setMaskImage('')}
                    >
                      {t('Clear')}
                    </Button>
                  ) : null}
                </div>
                <p className='text-muted-foreground text-[11px] leading-relaxed'>
                  {t(
                    'Reference images are sent to the model as-is; whether they are honored depends on the model.'
                  )}
                </p>
              </div>
            </CollapsibleSection>

            <CollapsibleSection
              title={t('Prompt library')}
              description={t('Save and reuse prompts with {variables}')}
            >
              <PromptLibrary onApply={(content) => setPromptText(content)} />
            </CollapsibleSection>

            <CollapsibleSection
              title={t('Batch prompts')}
              description={t('Submit many prompts at once')}
              defaultOpen
            >
              <div className='space-y-3'>
                <div className='space-y-1.5'>
                  <Label className='text-xs'>{t('Prompt parsing')}</Label>
                  <Select
                    value={promptMode}
                    onValueChange={(v) =>
                      v !== null && setPromptMode(v as 'lines' | 'blocks')
                    }
                  >
                    <SelectTrigger className='w-full'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='lines'>
                        {t('One prompt per line')}
                      </SelectItem>
                      <SelectItem value='blocks'>
                        {t('Blocks separated by blank lines')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Textarea
                  value={promptText}
                  onChange={(event) => setPromptText(event.target.value)}
                  placeholder={t(
                    'One prompt per line, or separate blocks with blank lines'
                  )}
                  className='min-h-32 resize-y text-xs'
                />

                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <span className='text-muted-foreground text-xs'>
                    {t('{{count}} prompts detected', { count: prompts.length })}
                  </span>
                  <div className='flex items-center gap-1.5'>
                    <input
                      ref={fileInputRef}
                      type='file'
                      accept='.txt,.csv,text/plain,text/csv'
                      className='hidden'
                      onChange={async (event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (!file) return
                        try {
                          const content = await file.text()
                          const parsed = parseImportedPrompts(
                            content,
                            file.name
                          )
                          if (parsed.length === 0) {
                            toast.error(t('No prompts found in the file'))
                            return
                          }
                          setPromptText(parsed.join('\n'))
                          toast.success(
                            t('Imported {{count}} prompts', {
                              count: parsed.length,
                            })
                          )
                        } catch {
                          toast.error(t('Failed to read the file'))
                        }
                      }}
                    />
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='h-6 px-2 text-xs'
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className='mr-1 size-3' />
                      {t('Import')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      className='h-6 px-2 text-xs'
                      disabled={prompts.length === 0}
                      onClick={() => {
                        const blob = new Blob([exportPromptsAsText(prompts)], {
                          type: 'text/plain;charset=utf-8',
                        })
                        downloadBlob(blob, 'prompts.txt')
                      }}
                    >
                      <Download className='mr-1 size-3' />
                      {t('Export')}
                    </Button>
                  </div>
                </div>
                <div className='flex items-center gap-2'>
                  <Input
                    value={seed}
                    onChange={(event) => setSeed(event.target.value)}
                    placeholder={t('Seed (optional, for reproducing results)')}
                    className='h-8 text-xs'
                    aria-label={t('Seed (optional, for reproducing results)')}
                  />
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-8 shrink-0'
                    onClick={() => setSeed(String(randomSeed()))}
                  >
                    <Dices className='mr-1 size-3.5' />
                    {t('Random')}
                  </Button>
                </div>

                <div className='flex items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5'>
                    <Label className='text-muted-foreground text-xs'>
                      {t('Concurrency')}
                    </Label>
                    <Select
                      value={String(concurrency)}
                      onValueChange={(v) =>
                        v !== null && setConcurrency(Number(v))
                      }
                    >
                      <SelectTrigger className='h-7 w-16'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[1, 2, 3, 4].map((option) => (
                          <SelectItem key={option} value={String(option)}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {error ? (
                  <p className='text-destructive flex items-center gap-1 text-xs'>
                    <AlertTriangle className='size-3.5 shrink-0' />
                    {error}
                  </p>
                ) : null}

                {submitting ? (
                  <p className='text-muted-foreground flex items-center gap-1 text-xs'>
                    <Loader2 className='size-3.5 animate-spin' />
                    {t('Submitting {{done}} / {{total}}', {
                      done: progress.done,
                      total: progress.total,
                    })}
                  </p>
                ) : null}

                <Button
                  className='w-full'
                  onClick={() => void handleSubmit()}
                  disabled={submitting || prompts.length === 0}
                >
                  <Layers className='mr-1 size-4' />
                  {t('Submit {{count}} prompts', { count: prompts.length })}
                </Button>
              </div>
            </CollapsibleSection>
          </div>

          {/* 右：画布 */}
          <div className='flex min-w-0 flex-col gap-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <Badge variant='secondary'>
                  {t('Total')}: {canvas.items.length}
                </Badge>
                <Badge className='bg-emerald-500/15 text-emerald-600'>
                  {t('Succeeded')}: {succeeded.length}
                </Badge>
                <Badge className='bg-amber-500/15 text-amber-600'>
                  {t('Running')}: {running.length}
                </Badge>
                {failed.length > 0 ? (
                  <Badge variant='destructive'>
                    {t('Failed')}: {failed.length}
                  </Badge>
                ) : null}
              </div>
              <Button
                variant='outline'
                size='sm'
                onClick={() => void downloadZip()}
                disabled={succeeded.length === 0 || zipping}
              >
                <Download className='mr-1 size-3.5' />
                {zipping ? t('Packaging...') : t('Download ZIP')}
              </Button>
              <Button
                variant='ghost'
                size='sm'
                onClick={downloadAll}
                disabled={succeeded.length === 0}
              >
                {t('Download all')}
              </Button>
            </div>

            <Card className='gap-0 overflow-hidden rounded-lg py-0'>
              <CardContent className='p-3'>
                <ImageTaskStatsPanel />
              </CardContent>
            </Card>

            <div className='flex flex-wrap items-center gap-2'>
              <Select
                value={statusFilter}
                onValueChange={(v) =>
                  v !== null && setStatusFilter(v as typeof statusFilter)
                }
              >
                <SelectTrigger className='h-7 w-28 text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{t('All')}</SelectItem>
                  <SelectItem value='success'>{t('Succeeded')}</SelectItem>
                  <SelectItem value='running'>{t('Running')}</SelectItem>
                  <SelectItem value='failed'>{t('Failed')}</SelectItem>
                </SelectContent>
              </Select>
              {modelOptions.length > 0 ? (
                <Select
                  value={modelFilter}
                  onValueChange={(v) => v !== null && setModelFilter(v)}
                >
                  <SelectTrigger className='h-7 w-40 text-xs'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='all'>{t('All models')}</SelectItem>
                    {modelOptions.map((model) => (
                      <SelectItem key={model} value={model}>
                        {model}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <span className='text-muted-foreground text-xs'>
                {t('{{shown}} / {{total}} shown', {
                  shown: visibleItems.length,
                  total: canvas.items.length,
                })}
              </span>
              {selectedTaskIds.length > 0 ? (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  className='ml-auto h-7 text-xs'
                  disabled={clearing}
                  onClick={() => void clearSelectedTasks()}
                >
                  <Trash2 className='mr-1 size-3.5' />
                  {t('Delete selected ({{count}})', {
                    count: selectedTaskIds.length,
                  })}
                </Button>
              ) : null}
            </div>

            {visibleItems.length === 0 ? (
              <Card className='border-dashed'>
                <CardContent className='flex flex-col items-center gap-2 py-12 text-center'>
                  <IconBadge tone='neutral' size='lg'>
                    <ImageIcon />
                  </IconBadge>
                  <p className='text-sm font-medium'>{t('No images yet')}</p>
                  <p className='text-muted-foreground max-w-sm text-xs'>
                    {t(
                      'Write prompts on the left and submit them; results will stream in here and keep running on the server.'
                    )}
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4'>
                {visibleItems.map(({ task, prompt }) => (
                  <motion.div
                    key={task.id}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={MOTION_TRANSITION.fast}
                    className='group border-border/60 bg-card overflow-hidden rounded-lg border'
                  >
                    <div className='bg-muted/40 relative flex aspect-square items-center justify-center overflow-hidden'>
                      <label
                        className='absolute top-1.5 left-1.5 z-10 flex size-4 items-center justify-center'
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type='checkbox'
                          className='accent-primary size-3.5 rounded'
                          checked={selectedTaskIds.includes(task.id)}
                          onChange={(event) => {
                            setSelectedTaskIds((prev) =>
                              event.target.checked
                                ? [...prev, task.id]
                                : prev.filter((id) => id !== task.id)
                            )
                          }}
                          aria-label={t('Select')}
                        />
                      </label>
                      {renderTaskPreview(task, prompt, t)}
                      {task.status === 'success' ? (
                        <div className='absolute top-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100'>
                          <Button
                            size='icon-sm'
                            variant='secondary'
                            aria-label={t('Download')}
                            onClick={() => {
                              if (!task.image_url) return
                              const anchor = document.createElement('a')
                              anchor.href = task.image_url
                              anchor.download = `workbench-${task.id}.png`
                              anchor.target = '_blank'
                              anchor.rel = 'noopener noreferrer'
                              document.body.appendChild(anchor)
                              anchor.click()
                              document.body.removeChild(anchor)
                            }}
                          >
                            <Download className='size-3.5' />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    <div className='space-y-1 p-2'>
                      <div className='flex items-center justify-between gap-2'>
                        <span className='text-muted-foreground truncate font-mono text-[10px]'>
                          {task.model || '-'}
                        </span>
                        {statusBadge(t, task.status)}
                      </div>
                      {prompt ? (
                        <p
                          className='text-muted-foreground line-clamp-2 text-[11px] leading-relaxed'
                          title={prompt}
                        >
                          {prompt}
                        </p>
                      ) : null}
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

/** 字节数转可读字符串（合并自「图像处理」页）。 */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let index = 0
  let value = bytes
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`
}
