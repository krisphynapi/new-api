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
// ----------------------------------------------------------------------------
// 状态管理页配置：只保留模型状态页当前实际使用的设置。
// 分组显示 / 状态阈值与颜色 / 分组探针外观。
// 旧排行榜规则、单模型探针、测活频率等已无前端消费者，不再展示。
// ----------------------------------------------------------------------------
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CollapsibleCard } from '@/components/collapsible-card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  fetchMonitorConfig,
  fetchMonitorGroupVisibility,
  getCachedMonitorConfig,
  saveMonitorConfig,
  saveMonitorGroupVisibility,
  type MonitorConfig,
} from '@/features/model-monitor/config'
import { SettingsPageFormActions } from '@/features/system-settings/components/settings-page-context'
import { cn } from '@/lib/utils'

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

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

function ClampedNumberInput(props: {
  value: number
  min: number
  max: number
  disabled?: boolean
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(props.value))

  useEffect(() => {
    setDraft(String(props.value))
  }, [props.value])

  return (
    <Input
      type='number'
      min={props.min}
      max={props.max}
      className='h-8 text-xs'
      disabled={props.disabled}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={() => {
        if (draft.trim() === '') {
          setDraft(String(props.value))
          return
        }
        const parsed = Number(draft)
        if (!Number.isFinite(parsed)) {
          setDraft(String(props.value))
          return
        }
        const nextValue = clampInt(parsed, props.min, props.max)
        setDraft(String(nextValue))
        if (nextValue !== props.value) props.onChange(nextValue)
      }}
    />
  )
}

export function ModelMonitorSettingsSection(props: { readOnly?: boolean }) {
  const readOnly = props.readOnly ?? false
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [config, setConfig] = useState<MonitorConfig | null>(() =>
    getCachedMonitorConfig()
  )
  const [saving, setSaving] = useState(false)
  // spec 190：模型状态页展示哪些分组（存 monitor_excluded_groups，勾选=展示）
  const [allGroups, setAllGroups] = useState<string[]>([])
  const [hiddenGroups, setHiddenGroups] = useState<string[]>([])
  const [savingGroups, setSavingGroups] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetchMonitorConfig().then((cfg) => {
      if (!cancelled) setConfig(cfg)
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
        {['a', 'b', 'c'].map((k) => (
          <div
            key={k}
            className='bg-muted/40 h-24 animate-pulse rounded-xl border'
          />
        ))}
      </div>
    )
  }

  const setThreshold = (key: 'green' | 'yellow', value: number) => {
    setConfig((current) =>
      current
        ? {
            ...current,
            thresholds: { ...current.thresholds, [key]: value },
          }
        : current
    )
  }
  const setTone = (key: 'green' | 'yellow' | 'red', tone: string) => {
    setConfig((current) =>
      current
        ? { ...current, tones: { ...current.tones, [key]: tone } }
        : current
    )
  }
  const setGroupProbe = (key: 'height' | 'width' | 'count', value: number) => {
    setConfig((current) =>
      current
        ? {
            ...current,
            groupProbe: {
              ...(current.groupProbe ?? DEFAULT_GROUP_PROBE),
              [key]: value,
            },
          }
        : current
    )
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

  return (
    <div className='grid gap-3 lg:grid-cols-2 lg:items-start'>
      {/* 模型状态页的分组显示开关 */}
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
                      const nextHidden = (
                        checked === true
                          ? hiddenGroups.filter((g) => g !== group)
                          : [...hiddenGroups, group]
                      ).filter((g) => allGroups.includes(g))
                      const previous = hiddenGroups
                      setHiddenGroups(nextHidden)
                      setSavingGroups(true)
                      void saveMonitorGroupVisibility(nextHidden).then((ok) => {
                        setSavingGroups(false)
                        if (ok) {
                          toast.success(t('Saved'))
                        } else {
                          setHiddenGroups(previous)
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
        <div className='grid grid-cols-2 gap-2'>
          <label className='flex min-w-0 flex-col gap-1.5'>
            <span className='text-muted-foreground text-xs'>
              {t('Green threshold')} ≥
            </span>
            <ClampedNumberInput
              min={0}
              max={100}
              disabled={readOnly}
              value={config.thresholds.green}
              onChange={(value) => setThreshold('green', value)}
            />
          </label>
          <label className='flex min-w-0 flex-col gap-1.5'>
            <span className='text-muted-foreground text-xs'>
              {t('Yellow threshold')} ≥
            </span>
            <ClampedNumberInput
              min={0}
              max={100}
              disabled={readOnly}
              value={config.thresholds.yellow}
              onChange={(value) => setThreshold('yellow', value)}
            />
          </label>
        </div>
        <p className='text-muted-foreground mt-2 text-xs'>
          {t(
            'Success rate above the green threshold is healthy; below the yellow threshold is down.'
          )}
        </p>
      </CollapsibleCard>

      {/* 分组探针外观 */}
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
              <span className='text-muted-foreground text-xs'>{t(label)}</span>
              <ClampedNumberInput
                min={key === 'count' ? 12 : key === 'width' ? 1 : 12}
                max={key === 'count' ? 500 : key === 'width' ? 10 : 96}
                disabled={readOnly}
                value={value}
                onChange={(nextValue) => setGroupProbe(key, nextValue)}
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

      {/* 状态颜色 */}
      <CollapsibleCard title={t('Number colors')} className='lg:col-span-2'>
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

      <SettingsPageFormActions
        onSave={save}
        isSaving={saving}
        isSaveDisabled={readOnly}
        saveLabel='Save'
      />
    </div>
  )
}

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
