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
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowLeft,
  Gauge,
  Globe,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Users,
  Wheat,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { getGroups } from '@/features/users/api'
import { useIsAdmin } from '@/hooks/use-admin'
import { hasPermission } from '@/lib/admin-permissions'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  adjustRiceAdminUser,
  getRiceAdminConfig,
  getRiceAdminOverview,
  listRiceAdminUsers,
  listRiceModelLimits,
  saveRiceAdminConfig,
  saveRiceModelLimit,
  type RiceAdminConfig,
  type RiceAdminUser,
  type RiceModelUsageRow,
} from './api'

type AdminTab = 'users' | 'models' | 'config'

export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0M'
  if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T'
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  const decimals = n >= 100_000 ? 2 : n >= 1_000 ? 3 : 6
  return (n / 1e6).toFixed(decimals) + 'M'
}

function fmtE(n: number): string {
  return n >= 1e8 ? (n / 1e8).toFixed(2) + '亿' : fmtTokens(n)
}

function MetricCell({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className='min-w-0 px-3 py-3 sm:px-4'>
      <div className='text-muted-foreground text-[11px]'>{label}</div>
      <div className='mt-1 truncate text-lg font-semibold tabular-nums'>
        {value}
      </div>
      {hint ? (
        <div className='text-muted-foreground mt-0.5 truncate text-[11px] tabular-nums'>
          {hint}
        </div>
      ) : null}
    </div>
  )
}

function PoolBar({ pct, remainingPct }: { pct: number; remainingPct: number }) {
  const safe = Math.max(0, Math.min(100, pct))
  const tone =
    remainingPct > 50
      ? 'bg-emerald-500'
      : remainingPct > 20
        ? 'bg-amber-500'
        : 'bg-red-500'
  return (
    <div className='bg-muted flex h-2 w-full overflow-hidden rounded-[2px]'>
      <div
        className={`h-full rounded-[2px] transition-[width] duration-500 ${tone}`}
        style={{ width: `${safe}%` }}
      />
    </div>
  )
}

function SettingSection({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section className='overflow-hidden rounded-md border bg-card'>
      <div className='border-b px-4 py-3 sm:px-5'>
        <div className='text-sm font-semibold'>{title}</div>
        {description ? (
          <p className='text-muted-foreground mt-0.5 text-xs'>{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  )
}

export function RiceAdminPage() {
  const { t } = useTranslation()
  const isAdmin = useIsAdmin()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canConfigure = hasPermission(currentUser, 'rice', 'configure')

  const [tab, setTab] = useState<AdminTab>('users')
  const [cfg, setCfg] = useState<RiceAdminConfig | null>(null)
  const [groupInput, setGroupInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<RiceAdminUser | null>(null)
  const [adjust, setAdjust] = useState({
    daily_limit_delta: '',
    permanent_delta: '',
    daily_used_delta: '',
  })
  const [modelEdits, setModelEdits] = useState<
    Record<string, { user: string; global: string }>
  >({})
  const [newModelName, setNewModelName] = useState('')

  const adminQuery = useQuery({
    queryKey: ['rice', 'admin'],
    queryFn: getRiceAdminConfig,
    enabled: isAdmin,
    retry: false,
  })
  const { data } = adminQuery
  const { data: allGroups } = useQuery({
    queryKey: ['rice', 'groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: isAdmin,
  })
  const overviewQuery = useQuery({
    queryKey: ['rice', 'admin', 'overview'],
    queryFn: getRiceAdminOverview,
    enabled: isAdmin,
    refetchInterval: 5000,
  })
  const usersQuery = useQuery({
    queryKey: ['rice', 'admin', 'users', keyword, page],
    queryFn: () => listRiceAdminUsers({ keyword, p: page, page_size: 20 }),
    enabled: isAdmin,
    refetchInterval: 5000,
  })
  const modelsQuery = useQuery({
    queryKey: ['rice', 'admin', 'models'],
    queryFn: listRiceModelLimits,
    enabled: isAdmin,
    refetchInterval: 30000,
  })

  useEffect(() => {
    if (data && !cfg) setCfg(data)
  }, [data, cfg])

  useEffect(() => {
    const rows = modelsQuery.data
    if (!rows) return
    setModelEdits((prev) => {
      const next = { ...prev }
      for (const row of rows) {
        if (next[row.model_name]) continue
        next[row.model_name] = {
          user: row.user_limit_tokens
            ? String(row.user_limit_tokens / 1e8)
            : '',
          global: row.global_limit_tokens
            ? String(row.global_limit_tokens / 1e8)
            : '',
        }
      }
      return next
    })
  }, [modelsQuery.data])

  const groupOptions = useMemo(() => {
    const groups = (allGroups?.data ?? []).filter((g) => g !== 'auto')
    return groups.map((g) => ({ label: g, value: g }))
  }, [allGroups])

  const save = useMutation({
    mutationFn: saveRiceAdminConfig,
    onSuccess: (saved) => {
      setCfg(saved)
      qc.invalidateQueries({ queryKey: ['rice'] })
      toast.success(t('Saved successfully'))
    },
    onError: (e: Error) => toast.error(e?.message || t('Save failed')),
  })

  const adjustMutation = useMutation({
    mutationFn: async () => {
      if (!editing) throw new Error(t('No target user'))
      return adjustRiceAdminUser(editing.user_id, {
        daily_limit_delta: Math.round((Number(adjust.daily_limit_delta) || 0) * 1e8),
        permanent_delta: Math.round((Number(adjust.permanent_delta) || 0) * 1e8),
        daily_used_delta: Math.round((Number(adjust.daily_used_delta) || 0) * 1e8),
      })
    },
    onSuccess: () => {
      toast.success(t('Saved successfully'))
      setEditing(null)
      qc.invalidateQueries({ queryKey: ['rice'] })
    },
    onError: (e: Error) => toast.error(e?.message || t('Save failed')),
  })

  const saveModelLimit = useMutation({
    mutationFn: async (row: RiceModelUsageRow) => {
      const edit = modelEdits[row.model_name] ?? { user: '', global: '' }
      return saveRiceModelLimit({
        model_name: row.model_name,
        user_limit_tokens: Math.round((Number(edit.user) || 0) * 1e8),
        global_limit_tokens: Math.round((Number(edit.global) || 0) * 1e8),
      })
    },
    onSuccess: () => {
      toast.success(t('Saved successfully'))
      qc.invalidateQueries({ queryKey: ['rice'] })
    },
    onError: (e: Error) => toast.error(e?.message || t('Save failed')),
  })

  if (!isAdmin) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <span>{t('Rice Settings')}</span>
        </SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='text-muted-foreground p-8 text-center'>
            {t('Admin only')}
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  if (!cfg) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <span>{t('Rice Settings')}</span>
        </SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='mx-auto max-w-3xl p-8'>
            {adminQuery.isError ? (
              <div className='space-y-3 rounded-md border bg-card p-5 text-sm'>
                <p className='text-destructive'>{t('Load failed')}</p>
                <p className='text-muted-foreground'>
                  {t('Please check admin permission and retry')}
                </p>
                <Button
                  variant='outline'
                  onClick={() => adminQuery.refetch()}
                >
                  {t('Retry')}
                </Button>
              </div>
            ) : (
              <div className='text-muted-foreground'>{t('Loading')}…</div>
            )}
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  const set = (k: keyof RiceAdminConfig, v: unknown) =>
    setCfg({ ...cfg, [k]: v } as RiceAdminConfig)
  const addGroup = (g?: string) => {
    const val = (g ?? groupInput).trim()
    if (val && !cfg.groups.includes(val)) set('groups', [...cfg.groups, val])
    setGroupInput('')
  }
  const removeGroup = (g: string) =>
    set(
      'groups',
      cfg.groups.filter((x) => x !== g)
    )

  const overview = overviewQuery.data
  const siteCapTokens = overview?.site_cap_tokens ?? 0
  const siteUsedTokens = overview?.daily_total_used_tokens ?? 0
  const siteCapPct =
    siteCapTokens > 0
      ? Math.max(0, Math.min(100, (siteUsedTokens / siteCapTokens) * 100))
      : 0
  const siteCapRemaining = Math.max(0, siteCapTokens - siteUsedTokens)
  const users = usersQuery.data?.items ?? []
  const total = usersQuery.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / 20))
  const serverModels = modelsQuery.data ?? []
  const localModelNames = Object.keys(modelEdits).filter(
    (name) => !serverModels.some((row) => row.model_name === name)
  )
  const models: RiceModelUsageRow[] = [
    ...serverModels,
    ...localModelNames.map((name) => ({
      model_name: name,
      tokens: 0,
      requests: 0,
      user_limit_tokens: 0,
      global_limit_tokens: 0,
    })),
  ]
  const adjustEmpty =
    !Number(adjust.daily_limit_delta) &&
    !Number(adjust.permanent_delta) &&
    !Number(adjust.daily_used_delta)

  const openAdjust = (u: RiceAdminUser) => {
    setEditing(u)
    setAdjust({
      daily_limit_delta: '',
      permanent_delta: '',
      daily_used_delta: '',
    })
    // 调整卡片在概览下方，列表里的按钮通常不在视口内；主动滚过去，避免看起来“点了没反应”。
    window.setTimeout(() => {
      document
        .getElementById('rice-adjust-card')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 80)
  }

  const tabs: Array<{ key: AdminTab; label: string; icon: ReactNode }> = [
    {
      key: 'users',
      label: t('Users quota'),
      icon: <Users className='size-4' />,
    },
    {
      key: 'models',
      label: t('Model limits'),
      icon: <Gauge className='size-4' />,
    },
    {
      key: 'config',
      label: t('Rice Settings'),
      icon: <SlidersHorizontal className='size-4' />,
    },
  ]

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span>{t('Rice Settings')}</span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          onClick={() =>
            Promise.all([
              overviewQuery.refetch(),
              usersQuery.refetch(),
              modelsQuery.refetch(),
            ])
          }
        >
          <RefreshCw className='me-1.5 size-4' /> {t('Refresh')}
        </Button>
        <Button
          variant='outline'
          size='sm'
          onClick={() => navigate({ to: '/rice' })}
        >
          <ArrowLeft className='me-1.5 size-4' /> {t('Back')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='mx-auto max-w-6xl space-y-4 p-4'>
          {/* 总览：平面化头部 + 全站池进度 + 今日指标，无渐变/大圆角 */}
          <section className='overflow-hidden rounded-md border bg-card'>
            <div className='flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5'>
              <div className='flex min-w-0 items-start gap-2.5'>
                <span className='flex size-9 shrink-0 items-center justify-center rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'>
                  <Wheat className='size-4' />
                </span>
                <div className='min-w-0'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='text-base font-semibold'>
                      {t('Rice console')}
                    </span>
                    <Badge
                      variant={cfg.enabled ? 'default' : 'secondary'}
                      className='rounded'
                    >
                      {cfg.enabled ? t('Enabled') : t('Disabled')}
                    </Badge>
                    {cfg.require_checkin && (
                      <Badge variant='outline' className='rounded font-normal'>
                        {t('Check-in required')}
                      </Badge>
                    )}
                  </div>
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {t(
                      'Manage user quotas, per-model limits and Rice rules in one place.'
                    )}
                  </p>
                </div>
              </div>
              <div className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums sm:text-right'>
                <span>
                  {t('Daily base')}: {fmtE(cfg.daily_base_e * 1e8)}
                </span>
                <span>
                  {t('Site daily cap')}: {fmtE(cfg.site_total_cap_e * 1e8)}
                </span>
              </div>
            </div>

            {/* 全站米池进度：管理员一进来就看到今天总池用掉多少 */}
            <div className='border-t px-4 py-4 sm:px-5'>
              <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-2'>
                <div className='min-w-0'>
                  <div className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                    <Globe className='size-3.5' />
                    {t('Site rice pool')}
                  </div>
                  <div className='mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5'>
                    <span className='text-2xl font-bold tracking-tight tabular-nums'>
                      {siteCapTokens > 0
                        ? fmtTokens(siteCapRemaining)
                        : t('Unlimited')}
                    </span>
                    <span className='text-muted-foreground text-xs'>
                      {t('Remaining')} · {t('Used')} {fmtTokens(siteUsedTokens)}{' '}
                      /{' '}
                      {siteCapTokens > 0
                        ? fmtTokens(siteCapTokens)
                        : t('Unlimited')}
                    </span>
                  </div>
                </div>
                <div className='text-sm font-semibold tabular-nums'>
                  {siteCapTokens > 0 ? `${siteCapPct.toFixed(1)}%` : '—'}
                </div>
              </div>
              <div className='mt-2.5'>
                <PoolBar
                  pct={siteCapPct}
                  remainingPct={100 - siteCapPct}
                />
              </div>
            </div>

            <div className='grid grid-cols-2 divide-x divide-y border-t sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0'>
              <MetricCell
                label={t('Rice users')}
                value={String(overview?.users ?? 0)}
                hint={`${t('Active today')}: ${overview?.active_today ?? 0}`}
              />
              <MetricCell
                label={t('Today total used')}
                value={fmtTokens(overview?.daily_total_used_tokens ?? 0)}
                hint={`${t('Site daily cap')}: ${fmtTokens(overview?.site_cap_tokens ?? 0)}`}
              />
              <MetricCell
                label={t('Today quota used')}
                value={fmtTokens(overview?.daily_used_tokens ?? 0)}
                hint={`${t('Daily granted')}: ${fmtTokens(overview?.daily_limit_tokens ?? 0)}`}
              />
              <MetricCell
                label={t('Permanent remaining')}
                value={fmtTokens(overview?.permanent_tokens ?? 0)}
              />
              <MetricCell
                label={t('Invite rewards granted')}
                value={fmtTokens(overview?.invite_reward_tokens ?? 0)}
              />
              <MetricCell
                label={t('Site daily cap')}
                value={fmtTokens(overview?.site_cap_tokens ?? 0)}
                hint={`${t('Daily granted')}: ${fmtTokens(overview?.daily_limit_tokens ?? 0)}`}
              />
            </div>
          </section>

          {/* 扁平下划线页签 */}
          <div className='flex w-full max-w-full gap-5 overflow-x-auto border-b'>
            {tabs.map((item) => (
              <button
                key={item.key}
                type='button'
                onClick={() => setTab(item.key)}
                className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-1 py-2.5 text-sm whitespace-nowrap transition-colors ${
                  tab === item.key
                    ? 'border-foreground text-foreground font-semibold'
                    : 'text-muted-foreground hover:text-foreground border-transparent'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'users' && (
            <>
              {editing ? (
                <section id='rice-adjust-card' className='overflow-hidden rounded-md border bg-card scroll-mt-24'>
                  <div className='bg-primary/5 flex flex-wrap items-center gap-2 border-b px-3 py-2.5'>
                    <Pencil className='text-primary size-4' />
                    <div className='text-sm font-semibold'>
                      {t('Adjust quota')} ·{' '}
                      {editing.username || `#${editing.user_id}`}
                    </div>
                    <Button
                      variant='ghost'
                      size='sm'
                      className='ms-auto'
                      onClick={() => setEditing(null)}
                    >
                      <X className='size-4' />
                    </Button>
                  </div>
                  <div className='grid gap-3 p-3 sm:grid-cols-3'>
                    <label className='space-y-1 text-xs'>
                      <span className='font-medium'>{t('Daily limit delta')}</span>
                      <Input
                        type='number'
                        step='0.1'
                        placeholder='0'
                        value={adjust.daily_limit_delta}
                        onChange={(e) =>
                          setAdjust((v) => ({
                            ...v,
                            daily_limit_delta: e.target.value,
                          }))
                        }
                      />
                      <span className='text-muted-foreground block text-[10px]'>
                        {t('Unit: 100M tokens (亿), positive adds / negative subtracts')}
                      </span>
                    </label>
                    <label className='space-y-1 text-xs'>
                      <span className='font-medium'>
                        {t('Permanent quota delta')}
                      </span>
                      <Input
                        type='number'
                        step='0.1'
                        placeholder='0'
                        value={adjust.permanent_delta}
                        onChange={(e) =>
                          setAdjust((v) => ({
                            ...v,
                            permanent_delta: e.target.value,
                          }))
                        }
                      />
                      <span className='text-muted-foreground block text-[10px]'>
                        {t('Unit: 100M tokens (亿), positive adds / negative subtracts')}
                      </span>
                    </label>
                    <label className='space-y-1 text-xs'>
                      <span className='font-medium'>{t('Daily used delta')}</span>
                      <Input
                        type='number'
                        step='0.1'
                        placeholder='0'
                        value={adjust.daily_used_delta}
                        onChange={(e) =>
                          setAdjust((v) => ({
                            ...v,
                            daily_used_delta: e.target.value,
                          }))
                        }
                      />
                      <span className='text-muted-foreground block text-[10px]'>
                        {t('Unit: 100M tokens (亿), positive adds / negative subtracts')}
                      </span>
                    </label>
                  </div>
                  <div className='bg-muted/30 flex flex-wrap items-center gap-2 border-t px-3 py-2.5'>
                    <div className='text-muted-foreground text-[11px]'>
                      {t('Current daily limit')}:{' '}
                      {fmtTokens(editing.daily_limit_tokens)} ·{' '}
                      {t('Today quota used')}:{' '}
                      {fmtTokens(editing.daily_used_tokens)} ·{' '}
                      {t('Permanent remaining')}:{' '}
                      {fmtTokens(editing.permanent_tokens)}
                    </div>
                    <div className='ms-auto flex gap-2'>
                      <Button
                        variant='outline'
                        size='sm'
                        onClick={() => setEditing(null)}
                      >
                        {t('Cancel')}
                      </Button>
                      <Button
                        size='sm'
                        disabled={adjustMutation.isPending || adjustEmpty}
                        onClick={() => adjustMutation.mutate()}
                      >
                        {adjustMutation.isPending ? (
                          <Loader2 className='me-1 size-4 animate-spin' />
                        ) : null}
                        {t('Apply adjustment')}
                      </Button>
                    </div>
                  </div>
                </section>
              ) : null}

              <section className='overflow-hidden rounded-md border bg-card'>
                <div className='flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center'>
                  <div className='text-sm font-semibold'>
                    {t('Users quota')}
                  </div>
                  <div className='flex flex-1 gap-2 sm:justify-end'>
                    <Input
                      className='min-w-0 flex-1 sm:max-w-xs'
                      value={keyword}
                      placeholder={t('Search user')}
                      onChange={(e) => {
                        setKeyword(e.target.value)
                        setPage(1)
                      }}
                    />
                    <Button
                      variant='outline'
                      onClick={() => usersQuery.refetch()}
                    >
                      <Search className='me-1 size-4' /> {t('Search')}
                    </Button>
                  </div>
                </div>
                {/* 手机端：卡片列表，避免表格横向滚动与拥挤换行 */}
                <div className='divide-y sm:hidden'>
                  {users.map((u) => (
                    <div key={u.user_id} className='space-y-2 p-3'>
                      <div className='flex items-start justify-between gap-2'>
                        <div className='min-w-0'>
                          <div className='flex items-center gap-1.5'>
                            <span className='truncate text-sm font-medium'>
                              {u.username || '-'}
                            </span>
                            <span className='text-muted-foreground shrink-0 text-[11px] tabular-nums'>
                              #{u.user_id}
                            </span>
                            {u.status !== 1 && (
                              <Badge variant='secondary' className='shrink-0'>
                                {t('Disabled')}
                              </Badge>
                            )}
                          </div>
                          <div className='text-muted-foreground mt-0.5 truncate text-[11px]'>
                            {u.email || '-'}
                          </div>
                        </div>
                        <Button
                          variant='outline'
                          size='sm'
                          className='shrink-0'
                          disabled={!canConfigure}
                          onClick={() => openAdjust(u)}
                        >
                          <Pencil className='me-1 size-3.5' />
                          {t('Adjust')}
                        </Button>
                      </div>
                      <div className='text-muted-foreground grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums'>
                        <span>
                          {t('Daily limit')}: {fmtTokens(u.daily_limit_tokens)}
                        </span>
                        <span>
                          {t('Today quota used')}:{' '}
                          {fmtTokens(u.daily_used_tokens)}
                        </span>
                        <span>
                          {t('Permanent remaining')}:{' '}
                          {fmtTokens(u.permanent_tokens)}
                        </span>
                        <span>
                          {t('Invite rewards granted')}:{' '}
                          {fmtTokens(u.invite_reward_tokens)}
                        </span>
                      </div>
                    </div>
                  ))}
                  {users.length === 0 && (
                    <div className='text-muted-foreground px-3 py-10 text-center text-sm'>
                      {usersQuery.isFetching ? t('Loading') : t('No users')}
                    </div>
                  )}
                </div>
                <div className='hidden w-full overflow-x-auto overscroll-x-contain sm:block'>
                  <table className='w-full min-w-[980px] text-sm'>
                    <thead className='bg-muted/50 text-muted-foreground'>
                      <tr className='text-left'>
                        <th className='px-3 py-2.5 font-medium'>ID</th>
                        <th className='px-3 py-2.5 font-medium'>
                          {t('Username')}
                        </th>
                        <th className='px-3 py-2.5 font-medium'>
                          {t('Email')}
                        </th>
                        <th className='px-3 py-2.5 text-right font-medium'>
                          {t('Daily limit')}
                        </th>
                        <th className='px-3 py-2.5 text-right font-medium'>
                          {t('Today quota used')}
                        </th>
                        <th className='px-3 py-2.5 text-right font-medium'>
                          {t('Permanent remaining')}
                        </th>
                        <th className='px-3 py-2.5 text-right font-medium'>
                          {t('Invite rewards granted')}
                        </th>
                        <th className='px-3 py-2.5 text-right font-medium'>
                          {t('Actions')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.user_id} className='border-t'>
                          <td className='px-3 py-2.5 tabular-nums'>
                            {u.user_id}
                          </td>
                          <td className='px-3 py-2.5'>
                            {u.username || '-'}
                            {u.status !== 1 && (
                              <Badge variant='secondary' className='ms-2'>
                                {t('Disabled')}
                              </Badge>
                            )}
                          </td>
                          <td className='text-muted-foreground px-3 py-2.5'>
                            {u.email || '-'}
                          </td>
                          <td className='px-3 py-2.5 text-right tabular-nums'>
                            {fmtTokens(u.daily_limit_tokens)}
                          </td>
                          <td className='px-3 py-2.5 text-right tabular-nums'>
                            {fmtTokens(u.daily_used_tokens)}
                          </td>
                          <td className='px-3 py-2.5 text-right tabular-nums'>
                            {fmtTokens(u.permanent_tokens)}
                          </td>
                          <td className='px-3 py-2.5 text-right tabular-nums'>
                            {fmtTokens(u.invite_reward_tokens)}
                          </td>
                          <td className='px-3 py-2.5 text-right'>
                            <Button
                              variant='outline'
                              size='sm'
                              disabled={!canConfigure}
                              onClick={() => openAdjust(u)}
                            >
                              <Pencil className='me-1 size-3.5' />
                              {t('Adjust')}
                            </Button>
                          </td>
                        </tr>
                      ))}
                      {users.length === 0 && (
                        <tr>
                          <td
                            colSpan={8}
                            className='text-muted-foreground px-3 py-10 text-center'
                          >
                            {usersQuery.isFetching
                              ? t('Loading')
                              : t('No Rice users')}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className='flex items-center justify-between border-t p-3 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('Page')} {page} / {totalPages} · {total}
                  </span>
                  <div className='flex gap-2'>
                    <Button
                      variant='outline'
                      size='sm'
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      {t('Previous')}
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      {t('Next')}
                    </Button>
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === 'models' && (
            <section className='overflow-hidden rounded-md border bg-card'>
              <div className='flex items-center justify-between border-b p-3'>
                <div>
                  <div className='text-sm font-semibold'>
                    {t('Model limits')}
                  </div>
                  <p className='text-muted-foreground mt-0.5 text-xs'>
                    {t(
                      'Per-user and global daily token caps for Rice models. 0 means unlimited.'
                    )}
                  </p>
                </div>
                <div className='flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap'>
                  <Input
                    className='min-w-0 flex-1 sm:w-48 sm:flex-none'
                    value={newModelName}
                    placeholder={t('Model name')}
                    onChange={(e) => setNewModelName(e.target.value)}
                  />
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={!canConfigure || !newModelName.trim()}
                    onClick={() => {
                      const name = newModelName.trim()
                      setModelEdits((prev) => ({
                        ...prev,
                        [name]: { user: '', global: '' },
                      }))
                      setNewModelName('')
                      toast.success(t('Added'))
                    }}
                  >
                    <Plus className='me-1 size-3.5' /> {t('Add')}
                  </Button>
                  <Badge variant='secondary'>{models.length}</Badge>
                </div>
              </div>
              <div className='divide-y md:hidden'>
                {models.map((row) => {
                  const edit = modelEdits[row.model_name] ?? {
                    user: '',
                    global: '',
                  }
                  const hasUserLimit = Number(edit.user) > 0
                  const hasGlobalLimit = Number(edit.global) > 0
                  const isLimited = hasUserLimit || hasGlobalLimit
                  return (
                    <div key={row.model_name} className='space-y-3 p-3'>
                      <div className='flex min-w-0 items-start justify-between gap-2'>
                        <div className='min-w-0'>
                          <div className='text-sm font-medium break-all'>
                            {row.model_name}
                          </div>
                          <div className='text-muted-foreground mt-1 flex flex-wrap items-center gap-1.5 text-xs'>
                            <span>
                              {t('Today usage')}: {fmtTokens(row.tokens)}
                            </span>
                            {isLimited ? (
                              <Badge
                                variant='outline'
                                className='h-5 px-1.5 text-[10px] font-normal'
                              >
                                {t('Limited')}
                              </Badge>
                            ) : (
                              <Badge
                                variant='secondary'
                                className='h-5 px-1.5 text-[10px] font-normal'
                              >
                                {row.model_name === newModelName.trim()
                                  ? t('Pending save')
                                  : t('Unlimited')}
                              </Badge>
                            )}
                          </div>
                        </div>
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={!canConfigure || saveModelLimit.isPending}
                          onClick={() => saveModelLimit.mutate(row)}
                        >
                          {t('Save')}
                        </Button>
                      </div>
                      <div className='grid grid-cols-2 gap-2'>
                        <div className='min-w-0 space-y-1'>
                          <Label className='text-xs'>
                            {t('Per-user daily limit')}
                          </Label>
                          <Input
                            className='w-full text-end tabular-nums'
                            type='number'
                            step='0.1'
                            min='0'
                            placeholder='0'
                            value={edit.user}
                            disabled={!canConfigure}
                            onChange={(e) =>
                              setModelEdits((prev) => ({
                                ...prev,
                                [row.model_name]: {
                                  ...edit,
                                  user: e.target.value,
                                },
                              }))
                            }
                          />
                          <div className='text-muted-foreground text-[10px]'>
                            {t('Unit: 100M tokens')}
                          </div>
                        </div>
                        <div className='min-w-0 space-y-1'>
                          <Label className='text-xs'>
                            {t('Global daily limit')}
                          </Label>
                          <Input
                            className='w-full text-end tabular-nums'
                            type='number'
                            step='0.1'
                            min='0'
                            placeholder='0'
                            value={edit.global}
                            disabled={!canConfigure}
                            onChange={(e) =>
                              setModelEdits((prev) => ({
                                ...prev,
                                [row.model_name]: {
                                  ...edit,
                                  global: e.target.value,
                                },
                              }))
                            }
                          />
                          <div className='text-muted-foreground text-[10px]'>
                            {t('Unit: 100M tokens')}
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
                {models.length === 0 && (
                  <div className='text-muted-foreground px-3 py-10 text-center text-sm'>
                    {modelsQuery.isFetching ? t('Loading') : t('No models')}
                  </div>
                )}
              </div>
              <div className='hidden w-full overflow-x-auto overscroll-x-contain md:block'>
                <table className='w-full min-w-[900px] text-sm'>
                  <thead className='bg-muted/50 text-muted-foreground'>
                    <tr className='text-left'>
                      <th className='px-3 py-2.5 font-medium'>{t('Model')}</th>
                      <th className='px-3 py-2.5 text-right font-medium'>
                        {t('Today usage')}
                      </th>
                      <th className='px-3 py-2.5 text-right font-medium'>
                        {t('Per-user daily limit')}
                      </th>
                      <th className='px-3 py-2.5 text-right font-medium'>
                        {t('Global daily limit')}
                      </th>
                      <th className='px-3 py-2.5 text-right font-medium'>
                        {t('Actions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((row) => {
                      const edit = modelEdits[row.model_name] ?? {
                        user: '',
                        global: '',
                      }
                      return (
                        <tr key={row.model_name} className='border-t'>
                          <td className='max-w-[280px] px-3 py-2.5 font-medium'>
                            <div className='flex min-w-0 items-center gap-2'>
                              <span className='truncate'>{row.model_name}</span>
                              {Number(edit.user) > 0 ||
                              Number(edit.global) > 0 ? (
                                <Badge
                                  variant='outline'
                                  className='h-5 shrink-0 px-1.5 text-[10px] font-normal'
                                >
                                  {t('Limited')}
                                </Badge>
                              ) : (
                                <Badge
                                  variant='secondary'
                                  className='h-5 shrink-0 px-1.5 text-[10px] font-normal'
                                >
                                  {t('Unlimited')}
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className='px-3 py-2.5 text-right tabular-nums'>
                            {fmtTokens(row.tokens)}
                            <span className='text-muted-foreground ms-1 text-xs'>
                              / {row.requests}
                            </span>
                          </td>
                          <td className='px-3 py-2.5 text-right'>
                            <Input
                              className='ms-auto w-28 text-right'
                              type='number'
                              step='0.1'
                              min='0'
                              placeholder='0'
                              value={edit.user}
                              disabled={!canConfigure}
                              onChange={(e) =>
                                setModelEdits((prev) => ({
                                  ...prev,
                                  [row.model_name]: {
                                    ...edit,
                                    user: e.target.value,
                                  },
                                }))
                              }
                            />
                            <div className='text-muted-foreground mt-0.5 text-[10px]'>
                              {t('Unit: 100M tokens')}
                            </div>
                          </td>
                          <td className='px-3 py-2.5 text-right'>
                            <Input
                              className='ms-auto w-28 text-right'
                              type='number'
                              step='0.1'
                              min='0'
                              placeholder='0'
                              value={edit.global}
                              disabled={!canConfigure}
                              onChange={(e) =>
                                setModelEdits((prev) => ({
                                  ...prev,
                                  [row.model_name]: {
                                    ...edit,
                                    global: e.target.value,
                                  },
                                }))
                              }
                            />
                            <div className='text-muted-foreground mt-0.5 text-[10px]'>
                              {t('Unit: 100M tokens')}
                            </div>
                          </td>
                          <td className='px-3 py-2.5 text-right'>
                            <Button
                              size='sm'
                              variant='outline'
                              disabled={
                                !canConfigure || saveModelLimit.isPending
                              }
                              onClick={() => saveModelLimit.mutate(row)}
                            >
                              {t('Save')}
                            </Button>
                          </td>
                        </tr>
                      )
                    })}
                    {models.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className='text-muted-foreground px-3 py-10 text-center'
                        >
                          {modelsQuery.isFetching
                            ? t('Loading')
                            : t('No models')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'config' && (
            <div className='grid gap-4 lg:grid-cols-2'>
              <SettingSection
                title={t('Basic switches')}
                description={t('Core Rice availability switches.')}
              >
                <div className='divide-y'>
                  <div className='flex items-start justify-between gap-4 px-4 py-4 sm:px-5'>
                    <div className='min-w-0'>
                      <div className='text-sm font-medium'>
                        {t('Enable Rice free quota')}
                      </div>
                      <p className='text-muted-foreground mt-1 text-xs'>
                        {t('All users lose access when disabled')}
                      </p>
                    </div>
                    <label className='inline-flex shrink-0 items-center gap-2 text-sm'>
                      <Switch
                        checked={cfg.enabled}
                        disabled={!canConfigure}
                        onCheckedChange={(v) => set('enabled', v === true)}
                      />
                      <span className='w-14 text-xs'>
                        {cfg.enabled ? t('Enabled') : t('Disabled')}
                      </span>
                    </label>
                  </div>
                  <div className='flex items-start justify-between gap-4 px-4 py-4 sm:px-5'>
                    <div className='min-w-0'>
                      <div className='text-sm font-medium'>
                        {t('Require check-in to use Rice')}
                      </div>
                      <p className='text-muted-foreground mt-1 text-xs'>
                        {t(
                          'Users must complete today’s check-in before using Rice.'
                        )}
                      </p>
                    </div>
                    <label className='inline-flex shrink-0 items-center gap-2 text-sm'>
                      <Switch
                        checked={cfg.require_checkin}
                        disabled={!canConfigure}
                        onCheckedChange={(v) =>
                          set('require_checkin', v === true)
                        }
                      />
                      <span className='w-14 text-xs'>
                        {cfg.require_checkin ? t('Enabled') : t('Disabled')}
                      </span>
                    </label>
                  </div>
                </div>
              </SettingSection>

              <SettingSection
                title={t('Quota rules')}
                description={t('Unit: 100M tokens (亿)')}
              >
                <div className='grid gap-px bg-border sm:grid-cols-2'>
                  <label className='bg-card space-y-1.5 p-4'>
                    <span className='text-sm font-medium'>
                      {t('Daily base quota')}
                    </span>
                    <div className='flex items-center gap-2'>
                      <Input
                        type='number'
                        className='text-end tabular-nums'
                        value={cfg.daily_base_e}
                        disabled={!canConfigure}
                        onChange={(e) =>
                          set('daily_base_e', Number(e.target.value))
                        }
                      />
                      <span className='text-muted-foreground text-xs'>亿</span>
                    </div>
                    <span className='text-muted-foreground block text-[11px]'>
                      {t('Unit: 100M tokens (e), resets daily')}
                    </span>
                  </label>
                  <label className='bg-card space-y-1.5 p-4'>
                    <span className='text-sm font-medium'>
                      {t('Daily max quota')}
                    </span>
                    <div className='flex items-center gap-2'>
                      <Input
                        type='number'
                        className='text-end tabular-nums'
                        value={cfg.daily_max_e}
                        disabled={!canConfigure}
                        onChange={(e) =>
                          set('daily_max_e', Number(e.target.value))
                        }
                      />
                      <span className='text-muted-foreground text-xs'>亿</span>
                    </div>
                    <span className='text-muted-foreground block text-[11px]'>
                      {t('Max usable per user per day (e)')}
                    </span>
                  </label>
                  <label className='bg-card space-y-1.5 p-4'>
                    <span className='text-sm font-medium'>
                      {t('Invite reward per user')}
                    </span>
                    <div className='flex items-center gap-2'>
                      <Input
                        type='number'
                        className='text-end tabular-nums'
                        value={cfg.invite_reward_e}
                        disabled={!canConfigure}
                        onChange={(e) =>
                          set('invite_reward_e', Number(e.target.value))
                        }
                      />
                      <span className='text-muted-foreground text-xs'>亿</span>
                    </div>
                    <span className='text-muted-foreground block text-[11px]'>
                      {t('Unit: 100M tokens (e), permanent, never reset')}
                    </span>
                  </label>
                  <label className='bg-card space-y-1.5 p-4'>
                    <span className='text-sm font-medium'>
                      {t('Site total grant cap')}
                    </span>
                    <div className='flex items-center gap-2'>
                      <Input
                        type='number'
                        className='text-end tabular-nums'
                        value={cfg.site_total_cap_e}
                        disabled={!canConfigure}
                        onChange={(e) =>
                          set('site_total_cap_e', Number(e.target.value))
                        }
                      />
                      <span className='text-muted-foreground text-xs'>亿</span>
                    </div>
                    <span className='text-muted-foreground block text-[11px]'>
                      {t('Total quota grantable across all users (e)')}
                    </span>
                  </label>
                </div>
              </SettingSection>

              <div className='lg:col-span-2'>
                <SettingSection
                  title={t('Rice usable groups')}
                  description={t('These groups are free for Rice quota')}
                >
                  <div className='space-y-3 p-4 sm:p-5'>
                    <div className='flex max-w-xl flex-col gap-2 sm:flex-row'>
                      <div className='min-w-0 flex-1'>
                        <Combobox
                          options={groupOptions}
                          allowCustomValue
                          placeholder={t('Search group…')}
                          emptyText={t('No group found')}
                          value={groupInput}
                          onValueChange={(v) => {
                            if (v) addGroup(v)
                          }}
                        />
                      </div>
                      <Button variant='outline' onClick={() => addGroup()}>
                        <Plus className='size-4' /> {t('Add')}
                      </Button>
                    </div>
                    <div className='flex flex-wrap gap-1.5'>
                      {cfg.groups.map((g) => (
                        <Badge
                          key={g}
                          variant='secondary'
                          className='gap-1 rounded px-2 py-1 font-normal'
                        >
                          {g}
                          <button
                            type='button'
                            onClick={() => removeGroup(g)}
                            aria-label='remove'
                            className='hover:text-destructive'
                          >
                            <X className='size-3' />
                          </button>
                        </Badge>
                      ))}
                      {cfg.groups.length === 0 && (
                        <span className='text-muted-foreground text-xs'>
                          {t('No groups selected')}
                        </span>
                      )}
                    </div>
                  </div>
                </SettingSection>
              </div>

              <div className='flex flex-wrap items-center gap-3 lg:col-span-2'>
                <Button
                  onClick={() => save.mutate(cfg)}
                  disabled={save.isPending || !canConfigure}
                >
                  {save.isPending ? (
                    <Loader2 className='me-1.5 size-4 animate-spin' />
                  ) : null}
                  {t('Save')}
                </Button>
                {!canConfigure && (
                  <span className='text-muted-foreground text-xs'>
                    {t(
                      'Read-only: rice.configure is required to save changes.'
                    )}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </SectionPageLayout.Content>

    </SectionPageLayout>
  )
}
