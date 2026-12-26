import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, Pause, Play, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  createAudioTask,
  deleteImageTask,
  getGroupMediaModels,
  getGroupVoices,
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

const FORMAT_OPTIONS = ['mp3', 'wav', 'ogg', 'opus', 'flac', 'aac']

function formatTime(ts: number) {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  return d.toLocaleString()
}

/**
 * 音频处理（离线异步任务）：与图像处理共用后端任务系统（media_type=audio）。
 * TTS 等上游渠道后续接入；此处先行提供创建/异步轮询/试听/删除能力。
 */
export function AudioProcessingPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  // spec 189：回填上次使用的配置（分组/密钥/模型/音色/格式/文本）
  const initialPrefs = useMemo(() => loadMediaPrefs('audio'), [])
  const [group, setGroup] = useState(() => prefString(initialPrefs, 'group'))
  const [tokenId, setTokenId] = useState(() =>
    prefNumber(initialPrefs, 'tokenId', 0)
  )
  const [model, setModel] = useState(() => prefString(initialPrefs, 'model'))
  const [text, setText] = useState(() => prefString(initialPrefs, 'text'))
  const [voice, setVoice] = useState(() => prefString(initialPrefs, 'voice'))
  const [format, setFormat] = useState(() =>
    prefString(initialPrefs, 'format', 'mp3')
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
  // spec 177：与图像/视频页一致，分组走服务端接口（只含打了 audio 标签、
  // 且用户持有对应密钥的分组），密钥按多分组匹配。
  const mediaGroupsQuery = useQuery({
    queryKey: ['image-generator', 'media-groups', 'audio'],
    queryFn: () => getMediaGroups('audio'),
    staleTime: 60_000,
    retry: false,
  })
  const groups = useMemo(
    () => mediaGroupsQuery.data ?? [],
    [mediaGroupsQuery.data]
  )
  const activeGroup = group || groups[0] || ''
  const groupTokens = useMemo(
    () => tokensForGroup(tokens, activeGroup),
    [tokens, activeGroup]
  )
  useEffect(() => {
    if (groups.length > 0 && !groups.includes(group)) {
      setGroup(groups[0])
    }
  }, [groups, group])

  // 切换分组后旧密钥可能不再覆盖新分组，清掉选择并自动选中第一个可用密钥。
  useEffect(() => {
    if (groupTokens.some((token) => token.id === tokenId)) return
    setTokenId(groupTokens[0]?.id ?? 0)
  }, [groupTokens, tokenId])

  const tasksQuery = useQuery({
    queryKey: ['image-generator', 'tasks'],
    queryFn: () => getImageTasks(),
    refetchInterval: 10_000,
    staleTime: 5_000,
  })
  const tasks = useMemo(
    () => (tasksQuery.data?.data ?? []).filter((x) => x.media_type === 'audio'),
    [tasksQuery.data]
  )

  // 音频模型列表（从当前密钥可用的 /v1/models 里筛选音频模型）
  const modelsQuery = useQuery({
    queryKey: ['image-generator', 'audio-models', activeGroup],
    queryFn: () => getGroupMediaModels(activeGroup, 'audio'),
    enabled: !!activeGroup,
    staleTime: 60_000,
    retry: false,
  })
  const audioModels = modelsQuery.data ?? []

  // 音色列表：从上游 /v1/voices 拉取，随分组/模型变化。
  const voicesQuery = useQuery({
    queryKey: ['image-generator', 'voices', activeGroup, model],
    queryFn: () => getGroupVoices(activeGroup, model),
    enabled: !!group && !!model,
    staleTime: 5 * 60_000,
  })
  const voiceOptions = (voicesQuery.data ?? []).map((v) => ({
    value: v.id,
    label: [v.name || v.id, v.language, v.gender].filter(Boolean).join(' · '),
  }))

  // 空间配额：与图像处理共用同一个配额（同一 /api/image-tasks/quota）。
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
    saveMediaPrefs('audio', { group, tokenId, model, text, voice, format })
  }, [group, tokenId, model, text, voice, format])

  const submit = async () => {
    setError('')
    if (!tokenId) return setError(t('Please select a key'))
    if (!model.trim()) return setError(t('Please enter a model'))
    if (!text.trim()) return setError(t('Please enter the text'))
    setSubmitting(true)
    try {
      await createAudioTask({
        group: activeGroup,
        token_id: tokenId,
        model: model.trim(),
        text: text.trim(),
        voice: voice.trim(),
        format,
      })
      setText('')
      queryClient.invalidateQueries({ queryKey: ['image-generator', 'tasks'] })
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
          'Audio tasks run on the server independently. You can leave the page and come back later for the results.'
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
              options={audioModels.map((m) => ({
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
            {tokenId === 0 && (
              <p className='text-muted-foreground mt-1 text-xs'>
                {t('Select a key to load models first.')}
              </p>
            )}
          </div>
          <div>
            <label className='mb-1.5 block text-sm font-medium'>
              {t('Text')}
            </label>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('Enter the text to synthesize')}
              rows={3}
            />
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div>
              <label className='mb-1.5 block text-sm font-medium'>
                {t('Voice')}
              </label>
              <Combobox
                options={voiceOptions}
                allowCustomValue
                value={voice}
                onValueChange={(v) => setVoice(v ?? '')}
                placeholder={t('Select a voice')}
                searchPlaceholder={t('Search voices')}
                emptyText={t('No results')}
                className='w-full'
              />
            </div>
            <div>
              <label className='mb-1.5 block text-sm font-medium'>
                {t('Format')}
              </label>
              <Select
                value={format}
                onValueChange={(v) => v !== null && setFormat(v)}
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_OPTIONS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f}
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

      <Card>
        <CardHeader className='flex-row items-center justify-between'>
          <CardTitle className='text-sm'>
            {t('Tasks')}{' '}
            <span className='text-muted-foreground text-xs'>
              ({tasks.length})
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
          {tasks.length === 0 && (
            <p className='text-muted-foreground py-3 text-sm'>
              {t('No tasks yet')}
            </p>
          )}
          {tasks.map((task) => (
            <div key={task.id} className='rounded-lg border p-3'>
              <div className='mb-2 flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <span className='text-xs font-medium uppercase'>
                    {task.status}
                  </span>
                  <span className='text-sm font-medium'>{task.model}</span>
                </div>
                <div className='flex items-center gap-2'>
                  <span className='text-muted-foreground text-xs'>
                    {formatTime(task.submit_time)}
                  </span>
                  <Button
                    variant='ghost'
                    size='icon'
                    onClick={() => setDeleteTarget(task)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>

              {task.text && (
                <p className='text-muted-foreground mb-2 text-sm'>
                  {task.text}
                </p>
              )}

              {task.status === 'failed' && task.fail_reason && (
                <p className='text-destructive mb-2 text-xs'>
                  {task.fail_reason}
                </p>
              )}

              {task.status === 'success' && task.audio_url && (
                <AudioMessagePlayer
                  src={task.audio_url}
                  filename={audioFileName(task)}
                  size={task.audio_size}
                />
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
        desc={t('Delete this task? Its audio file will be freed.')}
        confirmText={t('Delete')}
        destructive
        isLoading={deleting}
        handleConfirm={confirmDelete}
      />
    </div>
  )
}

/** 字节数格式化 */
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

function audioFileName(task: ImageTask): string {
  const fromUrl = task.audio_url?.split('.').pop() || ''
  const ext = (task.format || fromUrl || 'mp3').toLowerCase()
  return `audio-${task.id}.${ext}`
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

/** 自定义音频播放器（不使用浏览器默认控件），带下载。 */
function AudioMessagePlayer(props: {
  src: string
  filename: string
  size?: number
}) {
  const { t } = useTranslation()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) {
      void a.play()
    } else {
      a.pause()
    }
  }

  const download = () => {
    const a = document.createElement('a')
    a.href = props.src
    a.download = props.filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  return (
    <div className='flex items-center gap-3 rounded-lg border p-2'>
      <Button
        type='button'
        size='icon'
        variant='secondary'
        onClick={toggle}
        aria-label={playing ? t('Pause') : t('Play')}
        className='shrink-0'
      >
        {playing ? <Pause className='size-4' /> : <Play className='size-4' />}
      </Button>
      <div className='min-w-0 flex-1'>
        <div className='bg-muted h-1.5 w-full overflow-hidden rounded-full'>
          <div
            className='bg-primary h-full transition-[width]'
            style={{
              width: `${duration > 0 ? Math.min(100, (current / duration) * 100) : 0}%`,
            }}
          />
        </div>
        <div className='text-muted-foreground mt-0.5 flex justify-between text-[10px] tabular-nums'>
          <span>
            {formatDuration(current)} / {formatDuration(duration)}
          </span>
          {props.size ? <span>{formatBytes(props.size)}</span> : null}
        </div>
      </div>
      <Button
        type='button'
        size='icon'
        variant='ghost'
        onClick={download}
        aria-label={t('Download')}
        title={t('Download')}
        className='shrink-0'
      >
        <Download className='size-4' />
      </Button>
      <audio
        ref={audioRef}
        src={props.src}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCurrent(0)
        }}
        className='hidden'
      />
    </div>
  )
}
