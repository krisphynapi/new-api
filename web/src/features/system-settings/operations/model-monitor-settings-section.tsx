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
// 状态管理页配置：只保留模型状态页实际使用的三组设置。
// 分组显示 / 状态阈值 / 分组探针外观。
// 页面采用无圆角扁平布局，不展示颜色选择等装饰性配置。
// ----------------------------------------------------------------------------
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
      className='h-8 rounded-none text-xs'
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
      <div className='max-w-3xl border-y'>
        <div className='space-y-3 py-4'>
          {['a', 'b', 'c'].map((key) => (
            <div key={key} className='bg-muted/40 h-24 animate-pulse border' />
          ))}
        </div>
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
    <div className='flex max-w-3xl flex-col divide-y border-y'>
      <section className='py-4 first:pt-2'>
        <h3 className='mb-2.5 text-sm font-medium'>
          {t('Groups shown in model status')}
        </h3>
        {allGroups.length === 0 ? (
          <p className='text-muted-foreground text-xs'>
            {t('No group available')}
          </p>
        ) : (
          <div className='grid gap-2 sm:grid-cols-2 lg:grid-cols-3'>
            {allGroups.map((group) => {
              const visible = !hiddenGroups.includes(group)
              return (
                <label key={group} className='flex items-center gap-2 text-xs'>
                  <Checkbox
                    className='rounded-none'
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
      </section>

      <section className='py-4'>
        <h3 className='mb-2.5 text-sm font-medium'>{t('Thresholds')}</h3>
        <div className='grid max-w-sm grid-cols-2 gap-3'>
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
      </section>

      <section className='py-4'>
        <h3 className='mb-2.5 text-sm font-medium'>{t('Group probe')}</h3>
        <div className='grid max-w-md grid-cols-3 gap-3'>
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
      </section>

      <SettingsPageFormActions
        onSave={save}
        isSaving={saving}
        isSaveDisabled={readOnly}
        saveLabel='Save'
        buttonClassName='rounded-none'
      />
    </div>
  )
}
