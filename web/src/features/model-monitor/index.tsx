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
*/
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { VChart } from '@visactor/react-vchart'
import {
  Activity,
  Gauge,
  HeartPulse,
  RefreshCw,
  Timer,
  ChevronDown,
  Search,
  Radio,
  Loader2,
  CheckCircle2,
  XCircle,
} from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent,
} from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTheme } from '@/context/theme-provider'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { useCacheHitRates } from '@/hooks/use-cache-hit-rates'
import { useIsRoot } from '@/hooks/use-is-root'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'

import {
  getModelMonitor,
  getModelSeries,
  getMonitorExcludedGroups,
  getPingStates,
  pingModel,
  sortRows,
  type ModelPingResult,
  type ModelPingState,
  type ModelSeries,
} from './api'
import {
  applyRankConditions,
  DEFAULT_CONFIG,
  fetchMonitorConfig,
  toneOf,
  type MonitorConfig,
  type MonitorToneKey,
} from './config'
import {
  groupRows,
  groupRowsScoped,
  sortGroups,
  UNGROUPED_KEY,
  type GroupSummary,
} from './group-rows'
import { buildProbeBars, probeBarHeight } from './probe'
import type {
  MonitorMetricKey,
  MonitorRankRow,
  MonitorTimeWindow,
} from './types'

const METRICS: Array<{ key: MonitorMetricKey; labelKey: string }> = [
  { key: 'overall', labelKey: 'Sort overall' },
  { key: 'success_rate', labelKey: 'Sort success' },
  { key: 'latency', labelKey: 'Sort latency' },
  { key: 'throughput', labelKey: 'Sort throughput' },
]

/** 从服务端状态取出窗口内的调用时间戳（兼容旧数据只有 last_at）。 */
function pingsOf(state?: ModelPingState): number[] {
  if (!state) return []
  if (state.pings && state.pings.length > 0) return state.pings
  return state.last_at ? [state.last_at] : []
}

/** 全站测活倒计时：返回距离 targetUnix（Unix 秒）的剩余秒数，0 表示可测活。 */
function usePingCountdown(targetUnix: number): number {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (!targetUnix || targetUnix <= Date.now() / 1000) return
    setNow(Date.now() / 1000)
    const id = setInterval(() => {
      const cur = Date.now() / 1000
      setNow(cur)
      if (cur >= targetUnix) clearInterval(id)
    }, 1000)
    return () => clearInterval(id)
  }, [targetUnix])
  if (!targetUnix) return 0
  return Math.max(0, Math.ceil(targetUnix - now))
}

/**
 * 模型监控：每个模型一张独立探针卡。
 *
 * 卡片默认收起，收起时只显示：模型名称 / 成功率 / 首字延迟 / 吞吐。
 * 点击展开后显示从左到右排列的成功率探针 + 首字延迟&吞吐曲线图（VChart）。
 * 颜色规则与全局筛选规则从系统配置读取，支持自定义。
 * 图像任务区块每 10 秒自动刷新一次。
 */
export function ModelMonitor() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [window, setWindow] = useState<MonitorTimeWindow>(24)
  const [metric, setMetric] = useState<MonitorMetricKey>('overall')
  const [search, setSearch] = useState('')
  // 类型筛选：全部 / 对话 / 生图 / 音频
  const [modelType, setModelType] = useState<
    'all' | 'chat' | 'image' | 'audio' | 'video' | 'other'
  >('all')

  // 全局配置（颜色阈值 + 筛选规则）。纳入 react-query，配置保存或手动刷新
  // 失效 ['model-monitor'] 后会重新取数，不再依赖重新进入页面。
  const configQuery = useQuery({
    queryKey: ['model-monitor', 'config'],
    queryFn: fetchMonitorConfig,
    staleTime: 30_000,
    retry: false,
  })
  const config = configQuery.data ?? DEFAULT_CONFIG

  const query = useQuery({
    queryKey: ['model-monitor', window],
    queryFn: () => getModelMonitor(window),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
    placeholderData: keepPreviousData,
  })

  // 全站测活状态：显示每模型倒计时与上次测活结果（非 root 会 403，静默忽略）
  const pingStatesQuery = useQuery({
    queryKey: ['model-monitor', 'ping-state'],
    queryFn: getPingStates,
    staleTime: 10_000,
    refetchInterval: 20_000,
    retry: false,
    meta: { errorToast: false },
  })
  const pingStates = pingStatesQuery.data ?? {}

  const data = query.data
  const cacheRates = useCacheHitRates()
  // 先按当前排行榜的基础条件过滤（只有满足条件才能上榜），再按规则排序，
  // 最后按类型/模型名搜索过滤。
  const sortedRows = useMemo(() => {
    const kw = search.trim().toLowerCase()
    let rows = data ? [...data.rows] : []
    if (modelType !== 'all') rows = rows.filter((r) => r.type === modelType)
    if (kw) rows = rows.filter((r) => r.model_name.toLowerCase().includes(kw))

    const board = config.rankConfigs[metric]
    rows = applyRankConditions(rows, board)
    return sortRows(rows, metric, board)
  }, [data, metric, config.rankConfigs, search, modelType])
  // spec 180：管理员排除的分组不展示（后端 summary 已过滤，这里再挡一层，
  // 保证「哪些分组不上榜」由配置唯一决定）。
  const excludedGroupsQuery = useQuery({
    queryKey: ['model-monitor', 'excluded-groups'],
    queryFn: getMonitorExcludedGroups,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const excludedGroups = useMemo(
    () => excludedGroupsQuery.data ?? [],
    [excludedGroupsQuery.data]
  )

  // spec 178/180/181：分组卡片以「分组口径」数据为准。
  // 后端 groups 里的请求量/成功率/延迟/吞吐只统计该分组真实发生的调用；
  // 只有后端未下发 groups 时才退回按模型级合计聚合（旧行为）。
  const sortDir = config.rankConfigs[metric]?.sortDir ?? 'desc'
  const groupSummaries = useMemo(() => {
    const decorate = (group: GroupSummary): GroupSummary => ({
      ...group,
      cacheHitRate: cacheRates.data?.groups[group.group],
      rows: group.rows.map((row) => ({
        ...row,
        cacheHitRate:
          cacheRates.data?.group_models[group.group]?.[row.model_name],
      })),
    })

    const scoped = data?.group_summaries ?? []
    if (scoped.length > 0) {
      const visible = new Set(sortedRows.map((row) => row.model_name))
      const typeByName = new Map(
        sortedRows.map((row) => [row.model_name, row.type] as const)
      )
      return sortGroups(
        groupRowsScoped(scoped, excludedGroups, {
          visibleModels: visible,
          typeOf: (name) => typeByName.get(name) ?? 'chat',
        }).map(decorate),
        metric,
        sortDir
      )
    }

    return sortGroups(
      groupRows(sortedRows, excludedGroups).map(decorate),
      metric,
      sortDir
    )
  }, [
    data?.group_summaries,
    sortedRows,
    excludedGroups,
    metric,
    sortDir,
    cacheRates.data,
  ])
  const loading = query.isLoading
  const hasData = !!data && data.rows.length > 0

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['model-monitor'] })
    void queryClient.invalidateQueries({ queryKey: ['cache-hit-rates'] })
    void queryClient.invalidateQueries({ queryKey: ['pricing'] })
  }
  const updatedAt = query.dataUpdatedAt
    ? new Date(query.dataUpdatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—'

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <div className='flex items-center gap-2'>
          <IconBadge tone='chart-1' size='sm'>
            <HeartPulse />
          </IconBadge>
          <span>{t('Model Status')}</span>
        </div>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <div className='flex items-center gap-2'>
          <Tabs
            value={String(window)}
            onValueChange={(v) => setWindow(Number(v) as MonitorTimeWindow)}
          >
            <TabsList>
              <TabsTrigger value='24'>{t('24h')}</TabsTrigger>
              <TabsTrigger value='168'>{t('7d')}</TabsTrigger>
            </TabsList>
          </Tabs>
          <button
            onClick={refresh}
            type='button'
            className='text-muted-foreground hover:text-foreground inline-flex h-8 w-8 items-center justify-center rounded-md transition'
            aria-label={t('Refresh')}
          >
            <RefreshCw className='h-4 w-4' />
          </button>
        </div>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {/* ---------- 顶部整体 KPI 概览 ---------- */}
        <div className='overflow-hidden rounded-lg border'>
          <div className='flex flex-wrap items-center gap-x-5 gap-y-2.5 px-4 py-2.5 sm:px-5 sm:py-3'>
            {loading ? (
              <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
                {['sr', 'lat', 'tps', 'probe'].map((k) => (
                  <div key={k} className='flex items-center gap-1.5'>
                    <Skeleton className='h-3 w-14' />
                    <Skeleton className='h-4 w-16' />
                  </div>
                ))}
              </div>
            ) : (
              <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
                <InlineMetric
                  icon={HeartPulse}
                  label={t('Avg success rate')}
                  value={formatUptimePct(
                    data?.summary.avg_success_rate ?? Number.NaN
                  )}
                  valueClassName={getSuccessRateTextClass(
                    data?.summary.avg_success_rate ?? Number.NaN
                  )}
                  tone='success'
                />
                <InlineMetric
                  icon={Timer}
                  label={t('Avg latency')}
                  value={formatLatency(data?.summary.avg_latency_ms ?? 0)}
                  tone='warning'
                />
                <InlineMetric
                  icon={Gauge}
                  label={t('Throughput')}
                  value={formatThroughput(data?.summary.avg_tps ?? 0)}
                  tone='info'
                />
                <InlineMetric
                  icon={Activity}
                  label={t('Probe status')}
                  value={
                    data
                      ? `${data.summary.ok_count} ${t('OK')} / ${data.summary.degraded_count} ${t('Degraded')} / ${data.summary.down_count} ${t('Down')} / ${data.summary.unknown_count} ${t('Unknown')}`
                      : '—'
                  }
                  tone='chart-3'
                />
                <InlineMetric
                  icon={Radio}
                  label={t('Requests')}
                  value={formatCount(data?.summary.total_requests ?? 0)}
                  tone='chart-2'
                />
              </div>
            )}
            {!loading && hasData && (
              <>
                <div className='bg-border hidden h-4 w-px lg:block' />
                <span className='text-muted-foreground text-xs'>
                  {data?.summary.total_models ?? 0} {t('models tracked')}
                  {config.rankConfigs[metric].conditions.some(
                    (r) => r.enabled
                  ) &&
                    ` · ${sortedRows.length}/${data?.summary.total_models ?? 0} ${t('after filter')}`}
                  {' · '}
                  {t('Updated at')} {updatedAt}
                  {data?.window_end
                    ? ` · ${t('Data window')} ${formatWindowRange(data.window_start, data.window_end)}`
                    : ''}
                </span>
              </>
            )}
          </div>
        </div>

        {/* ---------- 排序维度切换 ---------- */}
        <div className='mt-4 flex flex-wrap items-center justify-between gap-2'>
          <div className='flex min-w-0 items-center gap-3'>
            <div className='relative'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2' />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Search models...')}
                className='h-8 w-52 pl-8 text-xs'
              />
            </div>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Sort by')}
            </span>
          </div>
          <Tabs
            value={modelType}
            onValueChange={(v) =>
              setModelType(v as 'all' | 'chat' | 'image' | 'audio' | 'other')
            }
            className='mr-2'
          >
            <TabsList>
              <TabsTrigger value='all'>{t('All types')}</TabsTrigger>
              <TabsTrigger value='chat'>{t('Chat')}</TabsTrigger>
              <TabsTrigger value='image'>{t('Image')}</TabsTrigger>
              <TabsTrigger value='audio'>{t('Audio')}</TabsTrigger>
              <TabsTrigger value='video'>{t('Video')}</TabsTrigger>
              <TabsTrigger value='other'>{t('Other')}</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs
            value={metric}
            onValueChange={(v) => setMetric(v as MonitorMetricKey)}
          >
            <TabsList>
              {METRICS.map((m) => (
                <TabsTrigger key={m.key} value={m.key}>
                  {t(m.labelKey)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        {/* ---------- 模型列表：每个模型一张探针卡（默认收起） ---------- */}
        <div className='mt-3'>
          {loading && (
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'>
              {['first', 'second', 'third', 'fourth', 'fifth', 'sixth'].map(
                (placeholder) => (
                  <Skeleton
                    key={placeholder}
                    className='h-28 w-full rounded-lg border'
                  />
                )
              )}
            </div>
          )}
          {!loading && !hasData && (
            <div className='text-muted-foreground overflow-hidden rounded-lg border px-4 py-6 text-center text-xs'>
              {query.isError ? t('Failed to load monitor data') : t('No data')}
            </div>
          )}
          {!loading && hasData && (
            <div key={`${window}-${metric}`} className='space-y-3'>
              {groupSummaries.map((group) => (
                <GroupProbeSection
                  key={group.group}
                  summary={group}
                  config={config}
                  window={window}
                  pingStates={pingStates}
                />
              ))}
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

/** 顶部内联 KPI（与 performance-overview 同款） */
function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return value.toLocaleString()
}

function formatWindowRange(start: number, end: number): string {
  if (!start || !end) return '—'
  const startDate = new Date(start * 1000)
  const endDate = new Date(end * 1000)
  return `${startDate.toLocaleString([], {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })} – ${endDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`
}

function InlineMetric(props: {
  icon: ComponentType<{ className?: string }>
  label: string
  value: string
  tone: IconBadgeTone
  valueClassName?: string
}) {
  const Icon = props.icon
  return (
    <div className='flex items-center gap-1.5'>
      <IconBadge tone={props.tone} size='xs'>
        <Icon className='size-3' />
      </IconBadge>
      <span className='text-muted-foreground text-xs'>{props.label}</span>
      <span
        className={cn(
          'text-xs font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
    </div>
  )
}

/** 每个模型一张探针卡。默认收起，只显示 模型名/成功率/首字延迟/吞吐；点击展开探针+曲线。 */
function ModelProbeCard(props: {
  row: MonitorRankRow
  config: MonitorConfig
  window: MonitorTimeWindow
  state?: ModelPingState
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { row, config } = props
  const [open, setOpen] = useState(false)
  // 本地测活状态：idle / pinging / done
  const [pingState, setPingState] = useState<'idle' | 'pinging' | 'done'>(
    'idle'
  )
  const [pingResult, setPingResult] = useState<ModelPingResult | null>(null)
  const [localPings, setLocalPings] = useState<number[]>([])
  const [localLimit, setLocalLimit] = useState(1)
  const [localWindow, setLocalWindow] = useState(60)

  // 全站状态：窗口内的调用时间戳 + 频率，与本地结果取较新者
  const statePings = pingsOf(props.state)
  const stateLastAt = props.state?.last_at ?? 0
  const localLastAt = localPings.at(-1) ?? 0
  const useLocal = localLastAt >= stateLastAt
  const pings = useLocal ? localPings : statePings
  const limit = useLocal ? localLimit : (props.state?.limit ?? 1)
  const windowSec = useLocal ? localWindow : (props.state?.window ?? 60)
  // 窗口内次数达到上限后，需等最早一次调用滑出窗口
  const nextAt = limit > 0 && pings.length >= limit ? pings[0] + windowSec : 0
  const remaining = usePingCountdown(nextAt)
  // spec 177：测活是 root 专属接口（POST /api/model-monitor/ping 走 RootAuth）。
  // 页面本身所有登录用户可见，所以非 root 必须隐藏按钮，否则点击只会得到
  // 「无权进行此操作，权限不足」。历史测活状态仍然展示。
  const isRoot = useIsRoot()
  const pingEnabled = config.pingEnabled !== false && isRoot

  const stateResult: ModelPingResult | null =
    props.state &&
    (props.state.status === 'ok' || props.state.status === 'error')
      ? {
          success: props.state.success,
          status: props.state.status,
          message: props.state.message,
          ttft_ms: props.state.ttft_ms,
          total_ms: props.state.total_ms,
          throughput: props.state.throughput,
        }
      : null
  const shownResult = (useLocal && pingResult) || stateResult || pingResult
  let displayState: 'idle' | 'pinging' | 'done' = 'idle'
  if (pingState === 'pinging') displayState = 'pinging'
  else if (shownResult) displayState = 'done'

  let pingIcon = <Radio className='size-3' />
  if (pingState === 'pinging') {
    pingIcon = <Loader2 className='size-3 animate-spin' />
  } else if (remaining > 0) {
    pingIcon = <Timer className='size-3' />
  }

  // 测活：通过自己域名发真实请求，验证整条中转链
  const handlePing = async (e: MouseEvent) => {
    e.stopPropagation()
    if (!pingEnabled || pingState === 'pinging' || remaining > 0) return
    setOpen(true) // 点击测活自动展开卡片，便于查看结果
    setPingState('pinging')
    setPingResult(null)
    try {
      const res = await pingModel(row.model_name)
      setPingResult(res)
      if (res.pings) setLocalPings(res.pings)
      if (res.limit) setLocalLimit(res.limit)
      if (res.window) setLocalWindow(res.window)
      setPingState('done')
      void queryClient.invalidateQueries({
        queryKey: ['model-monitor', 'ping-state'],
      })
    } catch (err) {
      setPingResult({
        success: false,
        status: 'error',
        message: (err as Error)?.message || t('Ping failed'),
      })
      setPingState('done')
      // 可能因全站倒计时被拒绝，刷新状态以拿到剩余秒数
      void queryClient.invalidateQueries({
        queryKey: ['model-monitor', 'ping-state'],
      })
    }
  }

  // 展开后按需加载该模型的时序数据（首字延迟 + 吞吐曲线）
  const seriesQuery = useQuery({
    queryKey: [
      'model-monitor',
      'series',
      row.group ?? '',
      row.model_name,
      props.window,
      open,
    ],
    queryFn: () => getModelSeries(row.model_name, props.window, row.group),
    staleTime: 30_000,
    enabled: open,
    retry: false,
  })

  const toneKey =
    row.probe === 'unknown' ? 'gray' : toneOf(row.success_rate, config)
  const dotClass = toneDotClass(toneKey, config)
  const textClass = toneTextClass(toneKey, config)
  const sampleLabel =
    row.request_count > 0
      ? `${formatCount(row.request_count)} ${t('requests')}`
      : t('No traffic')
  const insufficient =
    row.request_count > 0 && row.probe === 'unknown'
      ? ` · ${t('Insufficient samples')}`
      : ''

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className='group/collapsible overflow-hidden rounded-lg border'
    >
      {/* 收起态头部：模型名 + 成功率 + 首字延迟 + 吞吐 */}
      <CollapsibleTrigger className='flex w-full flex-col gap-2 p-3 text-left'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex min-w-0 items-center gap-2'>
            <span
              className={cn(
                'mt-0.5 inline-block h-2 w-2 shrink-0 rounded-full',
                dotClass
              )}
            />
            <div className='min-w-0'>
              <div
                className='truncate text-xs font-semibold'
                title={row.model_name}
              >
                {row.model_name}
              </div>
              <div className='text-muted-foreground mt-0.5 truncate text-[10px]'>
                {sampleLabel}
                {insufficient}
              </div>
            </div>
          </div>
          <div className='flex shrink-0 items-center gap-2'>
            {pingEnabled && (
              <>
                <PingBadge state={displayState} result={shownResult} />
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={handlePing}
                  disabled={pingState === 'pinging' || remaining > 0}
                  className='h-6 gap-1 px-2 text-xs'
                  title={
                    remaining > 0
                      ? `${t('Ping cooldown')}: ${remaining}s`
                      : t('Ping model through relay')
                  }
                >
                  {pingIcon}
                  {remaining > 0 && pingState !== 'pinging'
                    ? `${remaining}s`
                    : t('Ping')}
                </Button>
              </>
            )}
            <ChevronDown
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
                open && 'rotate-180'
              )}
            />
          </div>
        </div>
        {/* 收起态四指标：成功率 / 首字延迟 / 吞吐 / 缓存命中率 */}
        <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
          <MetricItem
            label={t('Success')}
            value={formatUptimePct(row.success_rate)}
            valueClassName={textClass}
          />
          <MetricItem
            label={t('TTFT')}
            value={formatLatency(row.avg_ttft_ms ?? 0)}
          />
          <MetricItem
            label={t('Throughput')}
            value={formatThroughput(row.avg_tps)}
          />
          <CacheHitMetric value={row.cacheHitRate} />
        </div>
      </CollapsibleTrigger>

      {/* 展开态：测活结果 + 探针条 + 曲线图 */}
      <CollapsibleContent>
        <div className='flex flex-col gap-3 border-t px-3 py-3'>
          {/* 测活结果区（展开态也可触发测活） */}
          {pingEnabled && (
            <PingResultPanel
              state={displayState}
              result={shownResult}
              onPing={handlePing}
              remaining={remaining}
              operator={useLocal ? undefined : props.state?.by_username}
            />
          )}
          {/* 成功率探针（从左到右分段展示）+ 综合分 */}
          <SuccessProbeBar row={row} config={config} />
          {/* 首字延迟 + 吞吐 曲线图（VChart，风格对齐用户统计页） */}
          <ModelSeriesChart seriesQuery={seriesQuery} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** 分组级成功率探针条（spec 180）：与模型卡片同款，只把成功率换成分组加权值。 */
/**
 * 分组级成功率探针条（spec 182）。
 *
 * 数据来自后端按请求量加权合并的真实成功率时序（GroupSummary.spark），
 * 不再像早期版本那样用「当前值 + 固定 drift」伪造柱高——那样无论真实成功率
 * 多高，柱子都几乎拉满并被染成红色。
 */
function GroupSuccessProbeBar(props: {
  successRate: number
  spark: Array<{ ts: number; success_rate: number }>
  config: MonitorConfig
}) {
  const { config } = props
  // 分组探针有独立配置（spec 182），未配置时退回模型探针的尺寸。
  const source = config.groupProbe ?? config.probe
  const maxH = Math.max(12, Math.min(64, source?.height || 28))
  const w = Math.max(2, Math.min(16, source?.width || 4))

  // spec 186：与模型探针共用 buildProbeBars（内部按 0-100 归一）。
  // 此处原先把 0-100 的数据按 0-1 截断，导致 28% 的分组也画出满高绿柱。
  const bars = buildProbeBars(
    {
      success_rate: props.successRate,
      spark: props.spark.length > 0 ? props.spark : undefined,
    },
    { ...config, probe: source }
  )

  return (
    <div className='flex items-end gap-[3px]' style={{ height: `${maxH}px` }}>
      {bars.map((bar, i) => (
        <span
          // 探针条按顺序渲染，无业务标识 → index 是唯一正确 key
          // eslint-disable-next-line react/no-array-index-key
          key={`bar-${bars.length}-${i}`}
          title={`${bar.pct.toFixed(1)}%`}
          className={cn(
            'rounded-full transition-colors',
            toneBarClass(bar.tone, config)
          )}
          style={{
            width: `${w}px`,
            height: `${probeBarHeight(bar.pct, maxH)}px`,
          }}
        />
      ))}
    </div>
  )
}

/** 收起态/展开态共用的测活结果小徽章（头部）：ok/error/pinging */
function PingBadge(props: {
  state: 'idle' | 'pinging' | 'done'
  result: ModelPingResult | null
}) {
  const { t } = useTranslation()
  const { state, result } = props
  if (state === 'pinging') {
    return null
  }
  if (state === 'done' && result) {
    const ok = result.status === 'ok'
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
          ok
            ? 'bg-emerald-500/10 text-emerald-600'
            : 'bg-red-500/10 text-red-600'
        )}
        title={result.message}
      >
        {ok ? (
          <CheckCircle2 className='size-3' />
        ) : (
          <XCircle className='size-3' />
        )}
        {ok && result.ttft_ms
          ? `${formatLatency(result.ttft_ms)}`
          : t('Failed')}
      </span>
    )
  }
  return null
}

/** 展开态测活结果面板：状态 / 首字延迟 / 吞吐 */
function PingResultPanel(props: {
  state: 'idle' | 'pinging' | 'done'
  result: ModelPingResult | null
  onPing: (e: MouseEvent) => void
  remaining: number
  operator?: string
}) {
  const { t } = useTranslation()
  const { state, result, onPing } = props
  if (state === 'idle' && !result && props.remaining <= 0) return null
  const ok = result?.status === 'ok'
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-2.5 py-2 text-xs',
        probeResultClass(state, result, ok)
      )}
    >
      {state === 'pinging' && (
        <>
          <Loader2 className='size-3.5 animate-spin' />
          <span className='text-muted-foreground'>
            {t('Pinging through relay...')}
          </span>
        </>
      )}
      {state === 'done' && result && (
        <>
          <span
            className={cn(
              'inline-flex items-center gap-1 font-medium',
              ok ? 'text-emerald-600' : 'text-red-600'
            )}
          >
            {ok ? (
              <CheckCircle2 className='size-3.5' />
            ) : (
              <XCircle className='size-3.5' />
            )}
            {ok ? t('Relay OK') : t('Relay failed')}
          </span>
          <span className='text-muted-foreground'>
            {t('TTFT')}:{' '}
            <span className='text-foreground font-medium tabular-nums'>
              {formatLatency(result.ttft_ms ?? 0)}
            </span>
          </span>
          <span className='text-muted-foreground'>
            {t('Total')}:{' '}
            <span className='text-foreground font-medium tabular-nums'>
              {formatLatency(result.total_ms ?? 0)}
            </span>
          </span>
          <span className='text-muted-foreground'>
            {t('Throughput')}:{' '}
            <span className='text-foreground font-medium tabular-nums'>
              {formatThroughput(result.throughput ?? 0)}
            </span>
          </span>
          {!ok && result.message && (
            <span className='w-full text-red-500'>{result.message}</span>
          )}
        </>
      )}
      {props.operator && (
        <span className='text-muted-foreground'>
          {t('Last ping by')}:{' '}
          <span className='text-foreground font-medium'>{props.operator}</span>
        </span>
      )}
      {props.remaining > 0 && state !== 'pinging' && (
        <span className='text-muted-foreground'>
          {t('Ping cooldown')}:{' '}
          <span className='text-foreground font-medium tabular-nums'>
            {props.remaining}s
          </span>
        </span>
      )}
      {state === 'done' && (
        <Button
          size='sm'
          variant='ghost'
          onClick={onPing}
          disabled={props.remaining > 0}
          className='ml-auto h-6 gap-1 px-2 text-xs'
        >
          <RefreshCw className='size-3' />
          {props.remaining > 0
            ? `${t('Ping again')} (${props.remaining}s)`
            : t('Ping again')}
        </Button>
      )}
    </div>
  )
}

/** 成功率探针条：从左到右一排探针，颜色按配置阈值渲染 */
function SuccessProbeBar(props: {
  row: MonitorRankRow
  config: MonitorConfig
}) {
  const { t } = useTranslation()
  const { row, config } = props
  // 探针数量/高度/宽度从全局配置读取（系统设置可调，默认高 28px、宽 5px、12 根）
  const maxH = Math.max(8, Math.min(96, config.probe?.height || 28))
  const w = Math.max(2, Math.min(16, config.probe?.width || 5))

  // spec 184：探针用真实的近期成功率时序，计算逻辑见 ./probe.ts（可单测）
  // 直接使用每根柱子自带的档位（无流量是 gray），不再从 pct 二次推断，
  // 否则 0% 会被重新判成红色。
  const points = buildProbeBars(row, config)

  return (
    <div className='flex flex-col gap-1.5'>
      <div className='flex items-center justify-between'>
        <span className='text-muted-foreground text-[11px]'>
          {t('Success probes')}
        </span>
        <span
          className={cn(
            'inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
            toneBadgeClass(
              row.probe === 'unknown'
                ? 'gray'
                : toneOf(row.success_rate, config),
              config
            )
          )}
        >
          {formatUptimePct(row.success_rate)}
        </span>
      </div>
      {/* 从左到右一排细高竖条探针 */}
      <div className='flex items-end gap-[3px]' style={{ height: `${maxH}px` }}>
        {points.map((bar, i) => {
          // 高度随成功率变化：成功率越高竖条越高；低成功率保留 3px 可见
          const h = Math.max(3, Math.round((bar.pct / 100) * maxH))
          return (
            <div
              // 成功率条按顺序渲染，无业务标识 → index 是唯一正确 key
              // eslint-disable-next-line react/no-array-index-key
              key={`bar-item-${i}-${Math.round(bar.pct)}`}
              className={cn('rounded-sm', toneBarClass(bar.tone, config))}
              style={{ width: `${w}px`, height: `${h}px` }}
              title={`${t('Success')}: ${formatUptimePct(bar.pct)}`}
            />
          )
        })}
        {/* 末尾空白段（未采样） */}
        <div
          className='bg-border rounded-sm'
          style={{ width: `${w}px`, height: '6px' }}
          title={t('No data')}
        />
      </div>
      <div className='text-muted-foreground flex items-center justify-between text-[10px]'>
        <span>{t('Low')}</span>
        <span>{t('High')}</span>
      </div>
    </div>
  )
}

/** 首字延迟 + 吞吐曲线图（VChart，风格对齐用户统计页面积图） */
function ModelSeriesChart(props: {
  seriesQuery: {
    data?: ModelSeries
    isFetching: boolean
  }
}) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const [themeReady, setThemeReady] = useState(false)
  const themeManagerPromise = useRef<Promise<
    (typeof import('@visactor/vchart'))['ThemeManager']
  > | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setThemeReady(false)
      if (!themeManagerPromise.current) {
        themeManagerPromise.current = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise.current
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      if (!cancelled) setThemeReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme])

  const { data, isFetching } = props.seriesQuery
  // 稳定引用：每次渲染新建数组会让下面的 useMemo 依赖永远变化
  const points = useMemo(() => data?.points ?? [], [data?.points])

  const values = useMemo(() => {
    const ttftLabel = t('TTFT')
    const tpsLabel = t('Throughput')
    const out: Array<{ Time: string; Type: string; Value: number }> = []
    for (const p of points) {
      const time = new Date(p.ts * 1000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
      out.push({ Time: time, Type: ttftLabel, Value: p.avg_ttft_ms })
      out.push({ Time: time, Type: tpsLabel, Value: p.avg_tps })
    }
    return out
  }, [points, t])

  const spec = useMemo(
    () => ({
      type: 'line',
      data: [{ id: 'modelSeries', values }],
      xField: 'Time',
      yField: 'Value',
      seriesField: 'Type',
      legends: { visible: true, selectMode: 'single' },
      line: { style: { lineWidth: 2 } },
      point: { visible: false },
      background: { fill: 'transparent' },
      animation: true,
    }),
    [values]
  )

  const chartKey = [
    points.length,
    resolvedTheme,
    themeReady ? 'ready' : 'pending',
  ].join('-')

  return (
    <div className='overflow-hidden rounded-md border'>
      <div className='flex items-center gap-2 border-b px-3 py-1.5'>
        <IconBadge tone='chart-2' size='xs'>
          <Activity className='size-3' />
        </IconBadge>
        <div className='text-xs font-medium'>
          {t('TTFT & throughput trend')}
        </div>
        {isFetching && <Skeleton className='ml-auto h-3 w-14' />}
      </div>
      <div className='h-40 p-1 sm:h-48 sm:p-1.5'>
        {points.length === 0 ? (
          <div className='text-muted-foreground flex h-full items-center justify-center text-[11px]'>
            {t('No data')}
          </div>
        ) : (
          themeReady && (
            <VChart
              key={chartKey}
              spec={{
                ...spec,
                theme: resolvedTheme === 'dark' ? 'dark' : 'light',
                background: 'transparent',
              }}
              option={VCHART_OPTION}
            />
          )
        )}
      </div>
    </div>
  )
}

function MetricItem(props: {
  label: string
  value: string
  valueClassName?: string
}) {
  return (
    <div className='flex min-w-0 flex-col gap-0.5'>
      <span className='text-muted-foreground text-[11px]'>{props.label}</span>
      <span
        className={cn(
          'truncate text-xs font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
    </div>
  )
}

/**
 * 缓存命中率指标。
 *
 * 与「成功 / TTFT / 吞吐」同构（标签在上、值在下、不配色），复用同一套百分比
 * 格式，避免原先单行 nowrap 文案在窄列里被裁断。标签用短文案 `Cache`（7 个
 * 语言里都已存在），不再占两行宽度。
 */
function CacheHitMetric(props: { value?: number | null }) {
  const { t } = useTranslation()
  const value = props.value
  const text =
    value != null && Number.isFinite(value) ? formatUptimePct(value) : '—'
  return <MetricItem label={t('Cache')} value={text} />
}

// ---------------------------------------------------------------------------
// 颜色映射：按配置的 tone 名称生成 Tailwind 语义类（圆点/文字/底色条）
// 注意：Tailwind JIT 只打包源码中出现的完整类名，必须用静态映射表，
//       不能运行时拼接（bg-${c}-500 不会被打包）。
// ---------------------------------------------------------------------------
const DOT_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-500',
  green: 'bg-green-500',
  amber: 'bg-amber-500',
  yellow: 'bg-yellow-500',
  red: 'bg-red-500',
  slate: 'bg-slate-400',
  gray: 'bg-gray-400',
}
const TEXT_CLASSES: Record<string, string> = {
  emerald: 'text-emerald-600 dark:text-emerald-400',
  green: 'text-green-600 dark:text-green-400',
  amber: 'text-amber-600 dark:text-amber-400',
  yellow: 'text-yellow-600 dark:text-yellow-400',
  red: 'text-red-600 dark:text-red-400',
  slate: 'text-slate-500 dark:text-slate-400',
  gray: 'text-gray-500 dark:text-gray-400',
}
const BAR_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-500/70',
  green: 'bg-green-500/70',
  amber: 'bg-amber-500/70',
  yellow: 'bg-yellow-500/70',
  red: 'bg-red-500/70',
  slate: 'bg-slate-400/50',
  gray: 'bg-gray-400/50',
}
const BADGE_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  green: 'bg-green-500/10 text-green-600 dark:text-green-400',
  amber: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  yellow: 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400',
  red: 'bg-red-500/10 text-red-600 dark:text-red-400',
  slate: 'bg-slate-500/10 text-slate-500 dark:text-slate-400',
  gray: 'bg-gray-500/10 text-gray-500 dark:text-gray-400',
}

function toneDotClass(key: MonitorToneKey, cfg: MonitorConfig): string {
  return DOT_CLASSES[cfg.tones[key]] ?? DOT_CLASSES.emerald
}

function toneTextClass(key: MonitorToneKey, cfg: MonitorConfig): string {
  return TEXT_CLASSES[cfg.tones[key]] ?? TEXT_CLASSES.emerald
}

function toneBarClass(key: MonitorToneKey, cfg: MonitorConfig): string {
  return BAR_CLASSES[cfg.tones[key]] ?? BAR_CLASSES.emerald
}

function toneBadgeClass(key: MonitorToneKey, cfg: MonitorConfig): string {
  return BADGE_CLASSES[cfg.tones[key]] ?? BADGE_CLASSES.emerald
}

/** 探针结果卡片的边框配色：完成且成功→绿，完成但失败→红，其它→默认。 */
function probeResultClass(state: string, result: unknown, ok: boolean): string {
  if (state === 'done' && result) {
    return ok
      ? 'border-emerald-500/40 bg-emerald-50'
      : 'border-red-500/40 bg-red-50'
  }
  return 'border-border'
}

export default ModelMonitor

/**
 * 外层分组区块（spec 178）。
 *
 * 初始收起，只显示分组名 + 分组级探针与聚合指标；展开后列出该分组下
 * 真实存在的模型，每个模型卡片仍是独立折叠（见 ModelProbeCard）。
 */
function GroupProbeSection(props: {
  summary: GroupSummary
  config: MonitorConfig
  window: MonitorTimeWindow
  pingStates: Record<string, ModelPingState>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { summary, config } = props

  const toneKey =
    summary.probe === 'unknown'
      ? 'gray'
      : toneOf(summary.avgSuccessRate, config)
  const dotClass = toneDotClass(toneKey, config)
  const textClass =
    summary.probe === 'unknown'
      ? 'text-muted-foreground'
      : getSuccessRateTextClass(summary.avgSuccessRate)
  const displayName =
    summary.group === UNGROUPED_KEY ? t('Ungrouped') : summary.group

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className='group/collapsible overflow-hidden rounded-lg border'
    >
      <CollapsibleTrigger className='flex w-full flex-col gap-2 p-3 text-left'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <span
              className={cn(
                'mt-0.5 inline-block h-2 w-2 shrink-0 rounded-full',
                dotClass
              )}
            />
            <span
              className='truncate text-sm font-semibold'
              title={displayName}
            >
              {displayName}
            </span>
            <Badge variant='secondary' className='shrink-0 text-[10px]'>
              {t('{{count}} models', { count: summary.modelCount })}
            </Badge>
            <Badge variant='outline' className='shrink-0 text-[10px]'>
              {formatCount(summary.requestCount)} {t('requests')}
            </Badge>
            {summary.probe === 'unknown' && summary.requestCount > 0 ? (
              <Badge variant='outline' className='shrink-0 text-[10px]'>
                {t('Insufficient samples')}
              </Badge>
            ) : null}
            {summary.probe === 'degraded' ? (
              <Badge
                variant='outline'
                className='shrink-0 border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-400'
              >
                {t('Degraded')}
              </Badge>
            ) : null}
            {summary.probe === 'down' ? (
              <Badge variant='destructive' className='shrink-0 text-[10px]'>
                {t('Down')}
              </Badge>
            ) : null}
          </div>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
              open && 'rotate-180'
            )}
          />
        </div>
        <div className='flex items-end gap-3'>
          <div className='grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4'>
            <MetricItem
              label={t('Success')}
              value={formatUptimePct(summary.avgSuccessRate)}
              valueClassName={textClass}
            />
            <MetricItem
              label={t('TTFT')}
              value={formatLatency(summary.avgTtftMs)}
            />
            <MetricItem
              label={t('Throughput')}
              value={formatThroughput(summary.avgTps)}
            />
            <CacheHitMetric value={summary.cacheHitRate} />
          </div>
          {/* 分组级探针条（spec 180） */}
          <GroupSuccessProbeBar
            successRate={summary.avgSuccessRate}
            spark={summary.spark}
            config={config}
          />
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className='grid grid-cols-1 gap-3 border-t p-3 sm:grid-cols-2 xl:grid-cols-3'>
          {summary.rows.map((row) => (
            <div key={row.model_name} className='animate-monitor-card-in'>
              <ModelProbeCard
                row={row}
                config={config}
                window={props.window}
                state={props.pingStates[row.model_name]}
              />
            </div>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
