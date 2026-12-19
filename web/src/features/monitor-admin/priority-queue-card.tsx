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
// 并发与优先级（spec 191）：付费分组高优先。
//
// 分组在途并发上限 + 排队优先级 + 排队超时。额度满时高优先级分组优先
// 拿到空出的槽位；低优先级分组排队等待或直接被拒（429 + Retry-After）。
// 关闭时完全放行，与升级前行为一致。
// ----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'
import { Plus, X as XIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CollapsibleCard } from '@/components/collapsible-card'
import { Switch } from '@/components/ui/switch'
import {
  DEFAULT_PRIORITY_CONFIG,
  fetchPricingGroups,
  fetchPriorityQueueConfig,
  fetchPriorityQueueStatus,
  savePriorityQueueConfig,
  type PriorityQueueConfig,
  type PriorityQueueStatus,
} from './api'

const inputCls =
  'h-8 w-16 rounded-md border border-input bg-background px-2 text-center text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50'
const selectCls =
  'h-8 rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50'

export function PriorityQueueCard() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canConfigure = hasPermission(
    currentUser,
    'priority_queue',
    'configure'
  )
  const [config, setConfig] = useState<PriorityQueueConfig>(
    DEFAULT_PRIORITY_CONFIG
  )
  const [groups, setGroups] = useState<string[]>([])
  const [status, setStatus] = useState<PriorityQueueStatus | null>(null)
  const [saving, setSaving] = useState(false)
  const [newGroup, setNewGroup] = useState('')

  useEffect(() => {
    let cancelled = false
    void fetchPriorityQueueConfig().then((cfg) => {
      if (!cancelled) setConfig(cfg)
    })
    void fetchPricingGroups().then((list) => {
      if (!cancelled) setGroups(list)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const loadStatus = useCallback(async () => {
    const res = await fetchPriorityQueueStatus()
    if (res) setStatus(res.status)
  }, [])

  useEffect(() => {
    void loadStatus()
    const timer = setInterval(() => void loadStatus(), 5000)
    return () => clearInterval(timer)
  }, [loadStatus])

  const configuredGroups = useMemo(
    () => Object.keys(config.groups).sort(),
    [config.groups]
  )
  const availableGroups = useMemo(
    () => groups.filter((group) => !configuredGroups.includes(group)),
    [groups, configuredGroups]
  )

  const updateRule = (
    group: string,
    patch: Partial<PriorityQueueConfig['groups'][string]>
  ) => {
    const rule = config.groups[group] ?? {
      concurrency: 0,
      priority: 0,
      queue_timeout_ms: 0,
    }
    setConfig({
      ...config,
      groups: { ...config.groups, [group]: { ...rule, ...patch } },
    })
  }

  const removeGroup = (group: string) => {
    const next = { ...config.groups }
    delete next[group]
    setConfig({ ...config, groups: next })
  }

  const addGroup = () => {
    const name = newGroup.trim()
    if (!name || config.groups[name]) return
    setConfig({
      ...config,
      groups: {
        ...config.groups,
        [name]: {
          concurrency: 0,
          priority: 0,
          queue_timeout_ms: 0,
        },
      },
    })
    setNewGroup('')
  }

  const save = async () => {
    if (!canConfigure) return
    setSaving(true)
    const saved = await savePriorityQueueConfig(config)
    setSaving(false)
    if (saved) {
      setConfig(saved)
      toast.success(t('Saved'))
      void loadStatus()
    } else {
      toast.error(t('Operation failed'))
    }
  }

  const statItems = [
    {
      label: t('In flight'),
      value: status?.in_flight ?? 0,
    },
    {
      label: t('Waiting in queue'),
      value: status?.waiting ?? 0,
    },
    {
      label: t('Rejected'),
      value: status?.rejected_total ?? 0,
    },
    {
      label: t('Queue timeout'),
      value: status?.timed_out_total ?? 0,
    },
  ]

  return (
    <div className='mt-3'>
      <CollapsibleCard
        title={t('Concurrency & priority')}
        description={t(
          'Paid groups get larger concurrency and win the released slots first. Disabled by default: requests pass through untouched.'
        )}
        defaultOpen
      >
        <div className='flex flex-col gap-3'>
          {!canConfigure && (
            <div>
              <Badge variant='outline'>{t('Read only')}</Badge>
            </div>
          )}
          <label className='flex items-center gap-2 text-xs'>
            <Switch
              checked={config.enabled}
              disabled={!canConfigure}
              onCheckedChange={(checked) =>
                setConfig({ ...config, enabled: checked === true })
              }
            />
            <span>{t('Enable concurrency control')}</span>
          </label>

          <div className='grid gap-2 sm:grid-cols-3'>
            <label className='flex flex-col gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('Global concurrency (0 = unlimited)')}
              </span>
              <input
                type='number'
                min={0}
                className={inputCls}
                disabled={!canConfigure}
                value={config.global_concurrency}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    global_concurrency: Number(e.target.value) || 0,
                  })
                }
              />
            </label>
            <label className='flex flex-col gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('Default group concurrency')}
              </span>
              <input
                type='number'
                min={0}
                className={inputCls}
                disabled={!canConfigure}
                value={config.default_concurrency}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    default_concurrency: Number(e.target.value) || 0,
                  })
                }
              />
            </label>
            <label className='flex flex-col gap-1 text-xs'>
              <span className='text-muted-foreground'>
                {t('Default queue timeout (ms)')}
              </span>
              <input
                type='number'
                min={0}
                className={inputCls}
                disabled={!canConfigure}
                value={config.default_queue_timeout_ms}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    default_queue_timeout_ms: Number(e.target.value) || 0,
                  })
                }
              />
            </label>
          </div>

          <div className='flex flex-col gap-1.5'>
            <div className='text-muted-foreground grid grid-cols-[1fr_5rem_5rem_6rem_2rem] items-center gap-2 text-xs'>
              <span>{t('Group')}</span>
              <span>{t('Concurrency')}</span>
              <span>{t('Priority')}</span>
              <span>{t('Queue ms')}</span>
              <span />
            </div>
            {configuredGroups.length === 0 ? (
              <p className='text-muted-foreground text-xs'>
                {t('No group configured')}
              </p>
            ) : (
              configuredGroups.map((group) => {
                const rule = config.groups[group]
                const inFlight = status?.per_group?.[group] ?? 0
                return (
                  <div
                    key={group}
                    className='grid grid-cols-[1fr_5rem_5rem_6rem_2rem] items-center gap-2 text-xs'
                  >
                    <span className='flex min-w-0 items-center gap-1.5'>
                      <span className='truncate'>{group}</span>
                      <span className='text-muted-foreground shrink-0 text-[11px]'>
                        {inFlight}
                      </span>
                    </span>
                    <input
                      type='number'
                      min={0}
                      className={inputCls}
                      disabled={!canConfigure}
                      value={rule.concurrency}
                      onChange={(e) =>
                        updateRule(group, {
                          concurrency: Number(e.target.value) || 0,
                        })
                      }
                    />
                    <input
                      type='number'
                      className={inputCls}
                      disabled={!canConfigure}
                      value={rule.priority}
                      onChange={(e) =>
                        updateRule(group, {
                          priority: Number(e.target.value) || 0,
                        })
                      }
                    />
                    <input
                      type='number'
                      min={0}
                      className={inputCls}
                      disabled={!canConfigure}
                      value={rule.queue_timeout_ms}
                      onChange={(e) =>
                        updateRule(group, {
                          queue_timeout_ms: Number(e.target.value) || 0,
                        })
                      }
                    />
                    <Button
                      variant='ghost'
                      size='icon'
                      className='size-7'
                      disabled={!canConfigure}
                      onClick={() => removeGroup(group)}
                    >
                      <XIcon className='size-3.5' />
                    </Button>
                  </div>
                )
              })
            )}
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <select
              className={selectCls}
              disabled={!canConfigure}
              value={newGroup}
              onChange={(e) => setNewGroup(e.target.value)}
            >
              <option value=''>{t('Select group')}</option>
              {availableGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
            <Button
              variant='outline'
              size='sm'
              onClick={addGroup}
              disabled={!canConfigure || !newGroup}
            >
              <Plus className='mr-1 size-3.5' />
              {t('Add group')}
            </Button>
            <Button size='sm' onClick={save} disabled={saving || !canConfigure}>
              {saving ? t('Saving...') : t('Save')}
            </Button>
          </div>

          <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
            {statItems.map((item) => (
              <div
                key={item.label}
                className='bg-muted/40 rounded-md px-2 py-1.5'
              >
                <div className='text-muted-foreground text-[11px]'>
                  {item.label}
                </div>
                <div className='text-sm font-medium tabular-nums'>
                  {item.value}
                </div>
              </div>
            ))}
          </div>
          <p className='text-muted-foreground text-[11px]'>
            {t(
              'Group concurrency counts in-flight requests only. When full, requests queue up to the timeout, then receive 429 with Retry-After.'
            )}
          </p>
        </div>
      </CollapsibleCard>
    </div>
  )
}
