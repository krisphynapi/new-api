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
// ----------------------------------------------------------------------------
// 监控管理配置（管理员 / 监控管理页）：卡片式分区，默认收起、点击展开。
// 探针 / 数字颜色 / 测活（请求体、默认频率、按类型、按模型）/ 各排行榜规则。
// ----------------------------------------------------------------------------
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus, X as XIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useVirtualizer } from '@tanstack/react-virtual'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { CollapsibleCard } from '@/components/collapsible-card'
import { cn } from '@/lib/utils'
import { MOTION_TRANSITION } from '@/lib/motion'
import {
  fetchMonitorConfig,
  fetchMonitorGroupVisibility,
  fetchMonitorModels,
  saveMonitorGroupVisibility,
  getCachedMonitorConfig,
  saveMonitorConfig,
  type MonitorConfig,
  type MonitorModelType,
  type MonitorPingLimit,
  type MonitorRankConfig,
  type MonitorRule,
} from '@/features/model-monitor/config'
import type { MonitorMetricKey } from '@/features/model-monitor/types'
import { SettingsPageFormActions } from '@/features/system-settings/components/settings-page-context'

const TONE_CHOICES = ['emerald', 'green', 'amber', 'yellow', 'red'] as const
const TONE_LABEL: Record<string, string> = {
  emerald: 'Emerald',
  green: 'Green',
  amber: 'Amber',
  yellow: 'Yellow',
  red: 'Red',
}
const TONE_TEXT_KEY: Record<'green' | 'yellow' | 'red', string> = {
  green: 'Healthy',
  yellow: 'Degraded',
  red: 'Down',
}
/** 分组可用率条默认值：120 根 3px 细柱、42px 高，与模型状态页一致。 */
const DEFAULT_GROUP_PROBE = { height: 42, width: 3, count: 120 }

const TYPE_LABEL: Record<MonitorModelType, string> = {
  chat: 'Chat',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
  other: 'Other',
}
const METRIC_LABEL: Record<'success_rate' | 'latency' | 'throughput', string> = {
  success_rate: 'Success rate',
  latency: 'Latency',
  throughput: 'Throughput',
}
const BOARDS: Array<{ key: MonitorMetricKey; label: string }> = [
  { key: 'overall', label: 'Overall ranking' },
  { key: 'success_rate', label: 'Success rate ranking' },
  { key: 'latency', label: 'Latency ranking' },
  { key: 'throughput', label: 'Throughput ranking' },
]

export function ModelMonitorSettingsSection(props: { readOnly?: boolean }) {
  const readOnly = props.readOnly ?? false
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [config, setConfig] = useState<MonitorConfig | null>(() =>
    getCachedMonitorConfig()
  )
  const [saving, setSaving] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [modelSearch, setModelSearch] = useState('')
  // spec 190：模型状态页展示哪些分组（存 monitor_excluded_groups，勾选=展示）
  const [allGroups, setAllGroups] = useState<string[]>([])
  const [hiddenGroups, setHiddenGroups] = useState<string[]>([])
  const [savingGroups, setSavingGroups] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetchMonitorConfig().then((cfg) => {
      if (!cancelled) setConfig(cfg)
    })
    void fetchMonitorModels().then((list) => {
      if (!cancelled) setModels(list)
    })
    void fetchMonitorGroupVisibility().then(({ groups, excluded }) => {
      if (cancelled) return
      setAllGroups(groups)
      setHiddenGroups(excluded)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (!config) {
    return (
      <div className='grid gap-3 lg:grid-cols-2'>
        {['a', 'b', 'c', 'd', 'e', 'f'].map((k) => (
          <div
            key={k}
            className='bg-muted/40 h-24 animate-pulse rounded-xl border'
          />
        ))}
      </div>
    )
  }

  const kw = modelSearch.trim().toLowerCase()
  const filteredModels = kw
    ? models.filter((m) => m.toLowerCase().includes(kw))
    : models

  const setThreshold = (key: 'green' | 'yellow', raw: string) => {
    const n = Number(raw)
    if (!Number.isFinite(n)) return
    setConfig((d) =>
      d ? { ...d, thresholds: { ...d.thresholds, [key]: n } } : d
    )
  }
  const setTone = (key: 'green' | 'yellow' | 'red', tone: string) => {
    setConfig((d) => (d ? { ...d, tones: { ...d.tones, [key]: tone } } : d))
  }
  const setProbe = (key: 'height' | 'width' | 'count', raw: string) => {
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) return
    setConfig((d) => (d ? { ...d, probe: { ...d.probe, [key]: n } } : d))
  }
  const setGroupProbe = (key: 'height' | 'width' | 'count', raw: string) => {
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) return
    setConfig((d) =>
      d
        ? {
            ...d,
            groupProbe: { ...(d.groupProbe ?? DEFAULT_GROUP_PROBE), [key]: n },
          }
        : d
    )
  }
  const setPingRequest = (patch: Partial<MonitorConfig['pingRequest']>) => {
    setConfig((d) =>
      d ? { ...d, pingRequest: { ...d.pingRequest, ...patch } } : d
    )
  }
  const setPingEnabled = (enabled: boolean) => {
    setConfig((d) => (d ? { ...d, pingEnabled: enabled } : d))
  }
  const setPingLimit = (patch: Partial<MonitorConfig['pingLimit']>) => {
    setConfig((d) =>
      d ? { ...d, pingLimit: { ...d.pingLimit, ...patch } } : d
    )
  }
  const setTypeLimit = (
    type: MonitorModelType,
    key: 'count' | 'window',
    raw: string
  ) => {
    setConfig((d) => {
      if (!d) return d
      const cur = d.pingTypeLimits[type]
      const n = Number(raw)
      return {
        ...d,
        pingTypeLimits: {
          ...d.pingTypeLimits,
          [type]: {
            ...cur,
            [key]: Number.isFinite(n) && n > 0 ? Math.floor(n) : cur[key],
          },
        },
      }
    })
  }
  const setModelPingLimit = (
    model: string,
    key: 'count' | 'window',
    raw: string
  ) => {
    setConfig((d) => {
      if (!d) return d
      const limits = { ...d.pingLimits }
      const cur = limits[model] ?? { ...d.pingLimit }
      const n = Number(raw)
      limits[model] = {
        ...cur,
        [key]: Number.isFinite(n) && n > 0 ? Math.floor(n) : cur[key],
      }
      return { ...d, pingLimits: limits }
    })
  }
  const clearModelPingLimit = (model: string) => {
    setConfig((d) => {
      if (!d) return d
      const limits = { ...d.pingLimits }
      delete limits[model]
      return { ...d, pingLimits: limits }
    })
  }
  const updateBoard = (
    key: MonitorMetricKey,
    patch: Partial<MonitorRankConfig>
  ) => {
    setConfig((d) =>
      d
        ? {
            ...d,
            rankConfigs: {
              ...d.rankConfigs,
              [key]: { ...d.rankConfigs[key], ...patch },
            },
          }
        : d
    )
  }
  const addCondition = (key: MonitorMetricKey) => {
    const id = `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const board = config.rankConfigs[key]
    updateBoard(key, {
      conditions: [
        ...board.conditions,
        { id, metric: 'success_rate', op: 'gte', value: 70, enabled: true },
      ],
    })
  }
  const updateCondition = (
    key: MonitorMetricKey,
    id: string,
    patch: Partial<MonitorRule>
  ) => {
    const board = config.rankConfigs[key]
    updateBoard(key, {
      conditions: board.conditions.map((c) =>
        c.id === id ? { ...c, ...patch } : c
      ),
    })
  }
  const removeCondition = (key: MonitorMetricKey, id: string) => {
    const board = config.rankConfigs[key]
    updateBoard(key, {
      conditions: board.conditions.filter((c) => c.id !== id),
    })
  }

  const save = async () => {
    if (readOnly) return
    setSaving(true)
    const ok = await saveMonitorConfig(config)
    setSaving(false)
    if (ok) {
      void queryClient.invalidateQueries({ queryKey: ['model-monitor'] })
      toast.success(t('Saved'))
    } else {
      toast.error(t('Operation failed'))
    }
  }

  const inputCls =
    'h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50'
  const narrowCls =
    'h-8 w-16 rounded-md border border-input bg-background px-2 text-center text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50'
  const selectCls = inputCls + ' appearance-none pr-6'

  return (
    <div className='grid gap-3 lg:grid-cols-2 lg:items-start'>
      {/* spec 190：模型状态页的分组显示开关 */}
      <CollapsibleCard
        title={t('Groups shown in model status')}
        className='lg:col-span-2'
      >
        <p className='text-muted-foreground mb-2 text-xs'>
          {t(
            'Uncheck a group to hide it, together with its models, from the model status page.'
          )}
        </p>
        {allGroups.length === 0 ? (
          <p className='text-muted-foreground text-xs'>
            {t('No group available')}
          </p>
        ) : (
          <div className='grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3'>
            {allGroups.map((group) => {
              const visible = !hiddenGroups.includes(group)
              return (
                <label key={group} className='flex items-center gap-2 text-xs'>
                  <Checkbox
                    checked={visible}
                    disabled={readOnly || savingGroups}
                    onCheckedChange={(checked) => {
                      if (readOnly) return
                      const nextHidden = (checked === true
                        ? hiddenGroups.filter((g) => g !== group)
                        : [...hiddenGroups, group]
                      ).filter((g) => allGroups.includes(g))
                      const prev = hiddenGroups
                      setHiddenGroups(nextHidden)
                      setSavingGroups(true)
                      void saveMonitorGroupVisibility(nextHidden).then((ok) => {
                        setSavingGroups(false)
                        if (ok) {
                          toast.success(t('Saved'))
                        } else {
                          setHiddenGroups(prev)
                          toast.error(t('Operation failed'))
                        }
                      })
                    }}
                  />
                  <span className='truncate'>{group}</span>
                </label>
              )
            })}
          </div>
        )}
      </CollapsibleCard>

      {/* 成功率阈值 */}
      <CollapsibleCard title={t('Thresholds')}>
        <div className='grid grid-cols-3 gap-2'>
          <label className='flex min-w-0 flex-col gap-1.5'>
            <span className='text-muted-foreground text-xs'>
              {t('Green threshold')} ≥
            </span>
            <input
              type='number'
              className={inputCls}
              disabled={readOnly}
              value={config.thresholds.green}
              onChange={(e) => setThreshold('green', e.target.value)}
            />
          </label>
          <label className='flex min-w-0 flex-col gap-1.5'>
            <span className='text-muted-foreground text-xs'>
              {t('Yellow threshold')} ≥
            </span>
            <input
              type='number'
              className={inputCls}
              disabled={readOnly}
              value={config.thresholds.yellow}
              onChange={(e) => setThreshold('yellow', e.target.value)}
            />
          </label>
        </div>
      </CollapsibleCard>

      {/* 探针 */}
      <CollapsibleCard title={t('Probe')}>
        <div className='grid grid-cols-3 gap-2'>
          {(
            [
              ['height', 'Probe height (px)', config.probe?.height ?? 28],
              ['width', 'Probe width (px)', config.probe?.width ?? 5],
              ['count', 'Probe count', config.probe?.count ?? 12],
            ] as const
          ).map(([key, label, value]) => (
            <label key={key} className='flex min-w-0 flex-col gap-1.5'>
              <span className='text-muted-foreground text-xs'>
                {t(label)}
              </span>
              <input
                type='number'
                className={inputCls}
                disabled={readOnly}
                value={value}
                onChange={(e) => setProbe(key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </CollapsibleCard>

      {/* 分组探针（spec 182） */}
      <CollapsibleCard title={t('Group probe')}>
        <div className='grid grid-cols-3 gap-2'>
          {(
            [
              [
                'height',
                'Group probe height (px)',
                config.groupProbe?.height ?? DEFAULT_GROUP_PROBE.height,
              ],
              [
                'width',
                'Group probe width (px)',
                config.groupProbe?.width ?? DEFAULT_GROUP_PROBE.width,
              ],
              [
                'count',
                'Group probe count',
                config.groupProbe?.count ?? DEFAULT_GROUP_PROBE.count,
              ],
            ] as const
          ).map(([key, label, value]) => (
            <label key={key} className='flex min-w-0 flex-col gap-1.5'>
              <span className='text-muted-foreground text-xs'>
                {t(label)}
              </span>
              <input
                type='number'
                className={inputCls}
                disabled={readOnly}
                value={value}
                onChange={(e) => setGroupProbe(key, e.target.value)}
              />
            </label>
          ))}
        </div>
        <p className='text-muted-foreground mt-2 text-xs'>
          {t(
            'Group probes render the request-weighted success rate history of every model in the group.'
          )}
        </p>
      </CollapsibleCard>

      {/* 数字颜色 */}
      <CollapsibleCard
        title={t('Number colors')}
        className='lg:col-span-2'
      >
        <div className='grid gap-2 sm:grid-cols-3'>
          {(['green', 'yellow', 'red'] as const).map((key) => (
            <div
              key={key}
              className='flex flex-col gap-1.5 rounded-lg border p-2.5'
            >
              <div className='flex items-center gap-2'>
                <span
                  className={cn(
                    'ring-background inline-block size-4 shrink-0 rounded-full ring-2',
                    toneSwatchClass(config.tones[key])
                  )}
                />
                <span className='text-xs font-medium whitespace-nowrap'>
                  {t(TONE_TEXT_KEY[key])}
                </span>
              </div>
              <div className='flex flex-wrap gap-1.5'>
                {TONE_CHOICES.map((tone) => (
                  <button
                    key={tone}
                    type='button'
                    disabled={readOnly}
                    onClick={() => setTone(key, tone)}
                    aria-label={TONE_LABEL[tone]}
                    title={TONE_LABEL[tone]}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] transition disabled:cursor-not-allowed disabled:opacity-50',
                      config.tones[key] === tone
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-muted'
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block size-3 shrink-0 rounded-full',
                        toneSwatchClass(tone)
                      )}
                    />
                    {TONE_LABEL[tone]}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </CollapsibleCard>

      {/* 测活开关与请求体 */}
      <CollapsibleCard title={t('Ping')} className='lg:col-span-2'>
        <div className='space-y-3'>
          <label className='flex items-center gap-2'>
            <input
              type='checkbox'
              disabled={readOnly}
              checked={config.pingEnabled !== false}
              onChange={(e) => setPingEnabled(e.target.checked)}
            />
            <span className='text-xs font-medium'>{t('Enable ping')}</span>
          </label>
          <p className='text-muted-foreground text-xs'>
            {t(
              'When disabled, the ping button is hidden and all ping requests are rejected.'
            )}
          </p>
          <div className='space-y-1.5'>
            <span className='text-xs font-medium'>{t('Ping request')}</span>
            <p className='text-muted-foreground text-[11px]'>
              {t(
                'Each ping randomizes the prompt content; the length below is the target character count.'
              )}
            </p>
          </div>
          <div className='grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-4'>
            <label className='flex items-center gap-2 pb-2'>
              <input
                type='checkbox'
                disabled={readOnly}
                checked={config.pingRequest?.stream !== false}
                onChange={(e) => setPingRequest({ stream: e.target.checked })}
              />
              <span className='text-muted-foreground text-xs'>
                {t('Streaming')}
              </span>
            </label>
            <label className='flex items-center gap-2 pb-2'>
              <input
                type='checkbox'
                disabled={readOnly}
                checked={config.pingRequest?.toolCall === true}
                onChange={(e) => setPingRequest({ toolCall: e.target.checked })}
              />
              <span className='text-muted-foreground text-xs'>
                {t('Tool call')}
              </span>
            </label>
            <label className='flex flex-col gap-1.5'>
              <span className='text-muted-foreground text-xs'>
                {t('Random length (chars)')}
              </span>
              <input
                type='number'
                min={1}
                className={inputCls + ' w-24'}
                disabled={readOnly}
                value={config.pingRequest?.randomLength ?? 20}
                onChange={(e) =>
                  setPingRequest({ randomLength: Number(e.target.value) || 0 })
                }
              />
            </label>
          </div>
        </div>
      </CollapsibleCard>

      {/* 默认频率 */}
      <CollapsibleCard title={t('Default frequency')}>
        <div className='space-y-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <input
              type='number'
              min={1}
              className={narrowCls}
              disabled={readOnly}
              value={config.pingLimit.count}
              onChange={(e) =>
                setPingLimit({ count: Number(e.target.value) || 1 })
              }
            />
            <span className='text-muted-foreground text-xs'>{t('Times')}</span>
            <span className='text-muted-foreground text-xs'>/</span>
            <input
              type='number'
              min={1}
              className={narrowCls}
              disabled={readOnly}
              value={config.pingLimit.window}
              onChange={(e) =>
                setPingLimit({ window: Number(e.target.value) || 1 })
              }
            />
            <span className='text-muted-foreground text-xs'>
              {t('seconds')}
            </span>
          </div>
          <div className='border-t pt-2.5'>
            <div className='text-muted-foreground mb-1.5 text-xs font-medium'>
              {t('Default frequency by type')}
            </div>
            <div className='space-y-1.5'>
              {(['chat', 'image', 'audio', 'other'] as MonitorModelType[]).map(
                (type) => (
                  <div key={type} className='flex items-center gap-2'>
                    <span className='text-muted-foreground w-12 text-xs'>
                      {t(TYPE_LABEL[type])}
                    </span>
                    <input
                      type='number'
                      min={1}
                      className={narrowCls}
                      disabled={readOnly}
                      value={config.pingTypeLimits[type].count}
                      onChange={(e) =>
                        setTypeLimit(type, 'count', e.target.value)
                      }
                    />
                    <span className='text-muted-foreground text-xs'>
                      {t('Times')}
                    </span>
                    <span className='text-muted-foreground text-xs'>/</span>
                    <input
                      type='number'
                      min={1}
                      className={narrowCls}
                      disabled={readOnly}
                      value={config.pingTypeLimits[type].window}
                      onChange={(e) =>
                        setTypeLimit(type, 'window', e.target.value)
                      }
                    />
                    <span className='text-muted-foreground text-xs'>
                      {t('seconds')}
                    </span>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </CollapsibleCard>

      {/* 按模型频率 */}
      <CollapsibleCard title={t('Per-model frequency')}>
        <div className='space-y-2'>
          <input
            type='search'
            className={inputCls}
            placeholder={t('Search models')}
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
          />
          <ModelLimitList
            models={filteredModels}
            limits={config.pingLimits}
            fallback={config.pingLimit}
            readOnly={readOnly}
            onChange={setModelPingLimit}
            onClear={clearModelPingLimit}
          />
        </div>
      </CollapsibleCard>

      {/* 排行榜规则 */}
      <div className='text-muted-foreground mt-1 px-1 text-xs font-semibold lg:col-span-2'>
        {t('Leaderboard rules')}
      </div>
      {BOARDS.map(({ key, label }) => {
        const board = config.rankConfigs[key]
        const count = board.conditions.filter((c) => c.enabled).length
        return (
          <CollapsibleCard
            key={key}
            title={t(label)}
            description={`${t('Base conditions')}: ${count} · ${
              key === 'overall'
                ? t('Scoring weights')
                : t(board.sortDir === 'asc' ? 'Ascending' : 'Descending')
            }`}
            className={key === 'overall' ? 'lg:col-span-2' : undefined}
          >
            <div className='space-y-3'>
              {key === 'overall' ? (
                <div className='space-y-1.5'>
                  <span className='text-xs font-medium'>
                    {t('Scoring weights')}
                  </span>
                  <div className='flex flex-wrap items-center gap-3'>
                    {(
                      ['success_rate', 'latency', 'throughput'] as const
                    ).map((metric) => (
                      <label
                        key={metric}
                        className='flex items-center gap-1.5'
                      >
                        <span className='text-muted-foreground text-xs'>
                          {t(METRIC_LABEL[metric])}
                        </span>
                        <input
                          type='number'
                          min={0}
                          className={narrowCls}
                          disabled={readOnly}
                          value={board.weights[metric]}
                          onChange={(e) =>
                            updateBoard(key, {
                              weights: {
                                ...board.weights,
                                [metric]: Math.max(
                                  0,
                                  Number(e.target.value) || 0
                                ),
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <p className='text-muted-foreground text-[11px]'>
                    {t(
                      'Higher success rate, lower latency and higher throughput score better.'
                    )}
                  </p>
                </div>
              ) : (
                <label className='flex flex-col gap-1.5 sm:w-56'>
                  <span className='text-xs font-medium'>
                    {t('Sort direction')}
                  </span>
                  <select
                    className={selectCls}
                    disabled={readOnly}
                    value={board.sortDir}
                    onChange={(e) =>
                      updateBoard(key, {
                        sortDir: e.target.value as 'asc' | 'desc',
                      })
                    }
                  >
                    <option value='desc'>{t('Descending')}</option>
                    <option value='asc'>{t('Ascending')}</option>
                  </select>
                </label>
              )}

              <div className='space-y-2'>
                <div className='flex items-center justify-between'>
                  <span className='text-xs font-medium'>
                    {t('Base conditions')}
                  </span>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={readOnly}
                    onClick={() => addCondition(key)}
                    className='h-7 gap-1 rounded-full px-2.5 text-xs'
                  >
                    <Plus className='h-3.5 w-3.5' />
                    {t('Add condition')}
                  </Button>
                </div>
                {board.conditions.length === 0 ? (
                  <p className='text-muted-foreground text-xs'>
                    {t('No conditions')}
                  </p>
                ) : (
                  <AnimatePresence initial={false}>
                    {board.conditions.map((condition) => (
                      <motion.div
                        key={condition.id}
                        layout
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={MOTION_TRANSITION.fast}
                        className='overflow-hidden'
                      >
                        <div className='grid grid-cols-2 gap-2 pt-2 sm:flex sm:flex-wrap sm:items-center'>
                          <input
                            type='checkbox'
                            disabled={readOnly}
                            checked={condition.enabled}
                            onChange={() =>
                              updateCondition(key, condition.id, {
                                enabled: !condition.enabled,
                              })
                            }
                            className='h-4 w-4'
                          />
                          <select
                            className={selectCls + ' sm:w-36'}
                            disabled={readOnly}
                            value={condition.metric}
                            onChange={(e) =>
                              updateCondition(key, condition.id, {
                                metric: e.target.value as MonitorRule['metric'],
                              })
                            }
                          >
                            <option value='success_rate'>
                              {t('Success rate')}
                            </option>
                            <option value='throughput'>
                              {t('Throughput')}
                            </option>
                            <option value='latency'>{t('Latency')}</option>
                          </select>
                          <select
                            className={selectCls + ' sm:w-20'}
                            disabled={readOnly}
                            value={condition.op}
                            onChange={(e) =>
                              updateCondition(key, condition.id, {
                                op: e.target.value as MonitorRule['op'],
                              })
                            }
                          >
                            <option value='gte'>≥</option>
                            <option value='lte'>≤</option>
                          </select>
                          <input
                            type='number'
                            className={inputCls + ' sm:w-24'}
                            disabled={readOnly}
                            value={condition.value}
                            onChange={(e) =>
                              updateCondition(key, condition.id, {
                                value: Number(e.target.value),
                              })
                            }
                          />
                          <Button
                            type='button'
                            size='icon'
                            variant='ghost'
                            disabled={readOnly}
                            onClick={() => removeCondition(key, condition.id)}
                            className='text-muted-foreground hover:text-red-500 size-7 justify-self-end rounded-full'
                            aria-label={t('Delete')}
                          >
                            <XIcon className='h-4 w-4' />
                          </Button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                )}
              </div>
            </div>
          </CollapsibleCard>
        )
      })}

      {/* 保存按钮（portal 到页面右上角） */}
      {!readOnly && (
        <SettingsPageFormActions
          onSave={save}
          isSaving={saving}
          saveLabel='Save'
          savingLabel='Saving…'
        />
      )}
    </div>
  )
}

/** 模型数量很多，虚拟滚动避免一次性渲染 600+ 行导致卡顿。 */
function ModelLimitList(props: {
  models: string[]
  limits: Record<string, MonitorPingLimit>
  fallback: MonitorPingLimit
  readOnly: boolean
  onChange: (model: string, key: 'count' | 'window', raw: string) => void
  onClear: (model: string) => void
}) {
  const { t } = useTranslation()
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: props.models.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 64,
    overscan: 6,
  })
  const narrowCls =
    'h-8 w-16 rounded-md border border-input bg-background px-2 text-center text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50'

  if (props.models.length === 0) {
    return (
      <p className='text-muted-foreground rounded-lg border px-3 py-6 text-center text-xs'>
        {t('No models')}
      </p>
    )
  }

  return (
    <div ref={scrollRef} className='h-72 overflow-y-auto rounded-lg border'>
      <div
        className='relative w-full'
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const modelName = props.models[item.index]
          if (!modelName) return null
          const override = props.limits[modelName]
          const limit = override ?? props.fallback
          return (
            <div
              key={modelName}
              data-index={item.index}
              ref={virtualizer.measureElement}
              className='absolute top-0 left-0 w-full border-b last:border-b-0'
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <div className='flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between'>
                <span className='min-w-0 truncate text-xs' title={modelName}>
                  {modelName}
                </span>
                <div className='flex items-center gap-2'>
                  <input
                    type='number'
                    min={1}
                    className={narrowCls}
                    disabled={props.readOnly}
                    value={limit.count}
                    onChange={(e) =>
                      props.onChange(modelName, 'count', e.target.value)
                    }
                  />
                  <span className='text-muted-foreground text-xs'>
                    {t('Times')}
                  </span>
                  <span className='text-muted-foreground text-xs'>/</span>
                  <input
                    type='number'
                    min={1}
                    className={narrowCls}
                    disabled={props.readOnly}
                    value={limit.window}
                    onChange={(e) =>
                      props.onChange(modelName, 'window', e.target.value)
                    }
                  />
                  <span className='text-muted-foreground text-xs'>
                    {t('seconds')}
                  </span>
                  {override && (
                    <Button
                      type='button'
                      size='icon'
                      variant='ghost'
                      disabled={props.readOnly}
                      onClick={() => props.onClear(modelName)}
                      className='text-muted-foreground hover:text-red-500 size-7 rounded-full'
                      aria-label={t('Remove override')}
                    >
                      <XIcon className='h-4 w-4' />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** 颜色选项的色块（静态类名，避免 Tailwind JIT 漏编译）。 */
function toneSwatchClass(tone: string): string {
  switch (tone) {
    case 'green':
      return 'bg-green-500'
    case 'amber':
      return 'bg-amber-500'
    case 'yellow':
      return 'bg-yellow-500'
    case 'red':
      return 'bg-red-500'
    default:
      return 'bg-emerald-500'
  }
}
