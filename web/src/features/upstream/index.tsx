/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  AlertCircle,
  Bell,
  Boxes,
  CheckCircle2,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import { getRouteApi } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import {
  deleteUpstreamAccount,
  getUpstreamAccount,
  getUpstreamDashboard,
  listUpstreamAccounts,
  syncAllUpstreamAccounts,
  type UpstreamAccount,
  type UpstreamAccountDetail,
  type UpstreamDashboard,
  type UpstreamModelEvent,
} from './api'
import { UpstreamAccountDialog } from './account-dialog'
import {
  extractUrlHost,
  formatNumber,
  formatTimestamp,
  formatUsd,
  typeLabelKey,
} from './format'
import { UpstreamManageDrawer } from './manage-drawer'
import type { UpstreamAccountsSearch, UpstreamTabKey } from './search'
import {
  decodeTokenCapture,
  type UpstreamTokenCapture,
} from './token-capture'

const route = getRouteApi('/_authenticated/upstream-accounts/')

function AccountIcon({ type, className }: { type: string; className?: string }) {
  if (type === 'aggregator') return <Globe className={className} />
  if (type === 'sub2api') return <Boxes className={className} />
  return <Server className={className} />
}

function AccountCardSkeleton() {
  return (
    <div className='bg-card rounded-xl border p-4'>
      <div className='flex items-center gap-3'>
        <div className='bg-muted size-10 animate-pulse rounded-xl' />
        <div className='flex-1 space-y-2'>
          <div className='bg-muted h-3.5 w-32 animate-pulse rounded' />
          <div className='bg-muted h-3 w-24 animate-pulse rounded' />
        </div>
      </div>
      <div className='bg-muted mt-4 h-8 w-full animate-pulse rounded-lg' />
      <div className='mt-4 flex gap-2'>
        <div className='bg-muted h-8 flex-1 animate-pulse rounded-lg' />
        <div className='bg-muted h-8 w-16 animate-pulse rounded-lg' />
      </div>
    </div>
  )
}

function DashboardCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  icon: React.ReactNode
}) {
  return (
    <div className='bg-card rounded-xl border p-3.5'>
      <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
        {icon}
        {label}
      </div>
      <div className='mt-1.5 text-xl font-semibold tracking-tight'>{value}</div>
      {hint && <div className='text-muted-foreground mt-1 text-[11px]'>{hint}</div>}
    </div>
  )
}

function eventSummary(event: UpstreamModelEvent, t: (key: string) => string): string {
  if (event.event_type === 'model_added') return t('Model added')
  if (event.event_type === 'model_removed') return t('Model removed')
  return event.event_type === 'price_increased' ? t('Price increased') : t('Price decreased')
}

export function UpstreamAccounts() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const searchParams = route.useSearch()
  const navigate = route.useNavigate()
  const [search, setSearch] = useState(searchParams.q ?? '')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<UpstreamAccountDetail | null>(null)
  const [capturedToken, setCapturedToken] =
    useState<UpstreamTokenCapture | null>(null)
  const [editLoadingId, setEditLoadingId] = useState<number | null>(null)
  const [deletingAccount, setDeletingAccount] = useState<UpstreamAccount | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)

  useEffect(() => {
    setSearch(searchParams.q ?? '')
  }, [searchParams.q])

  useEffect(() => {
    const hash = window.location.hash
    if (!hash.startsWith('#uc=')) return
    const encoded = hash.slice('#uc='.length)
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}`
    )
    const decoded = decodeTokenCapture(encoded)
    if (!decoded) {
      toast.error(t('Failed to read captured upstream token'))
      return
    }
    setEditing(null)
    setCapturedToken(decoded)
    setDialogOpen(true)
  }, [t])

  const updateSearch = (
    patch: Partial<UpstreamAccountsSearch>,
    replace = true
  ) => {
    navigate({
      to: '/upstream-accounts',
      search: { ...searchParams, ...patch },
      replace,
    })
  }

  const openAccount = (account: UpstreamAccount, tab: UpstreamTabKey = 'overview') => {
    navigate({
      to: '/upstream-accounts',
      search: {
        q: searchParams.q,
        account: account.id,
        tab: tab === 'overview' ? undefined : tab,
        period: undefined,
        model: undefined,
        token: undefined,
        group: undefined,
        type: undefined,
        page: undefined,
      },
    })
  }

  const closeAccount = () => {
    updateSearch({
      account: undefined,
      tab: undefined,
      period: undefined,
      model: undefined,
      token: undefined,
      group: undefined,
      type: undefined,
      page: undefined,
    })
  }

  const accountsQuery = useQuery({
    queryKey: ['upstream-accounts'],
    queryFn: async () => {
      const res = await listUpstreamAccounts()
      if (!res?.success) throw new Error(res?.message || t('Failed to load accounts'))
      return res.data ?? []
    },
    staleTime: 15_000,
    retry: false,
  })

  const dashboardQuery = useQuery({
    queryKey: ['upstream-dashboard'],
    queryFn: async () => {
      const res = await getUpstreamDashboard()
      if (!res?.success) throw new Error(res?.message || t('Failed to load accounts'))
      return res.data as UpstreamDashboard
    },
    staleTime: 15_000,
    retry: false,
  })

  const accounts = accountsQuery.data ?? []
  const manageAccount = useMemo(
    () =>
      searchParams.account
        ? accounts.find((item) => item.id === searchParams.account) ?? null
        : null,
    [accounts, searchParams.account]
  )
  const dashboard = dashboardQuery.data

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return accounts
    return accounts.filter(
      (item) =>
        (item.name || '').toLowerCase().includes(q) ||
        (item.base_url || '').toLowerCase().includes(q) ||
        (item.upstream_type || '').toLowerCase().includes(q)
    )
  }, [accounts, search])

  const connectedCount = accounts.filter((a) => !a.last_error && a.last_checked_at).length
  const issueCount = accounts.filter((a) => Boolean(a.last_error)).length

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['upstream-accounts'] })
    queryClient.invalidateQueries({ queryKey: ['upstream-dashboard'] })
  }

  const handleSyncAll = async () => {
    setIsSyncing(true)
    try {
      const res = await syncAllUpstreamAccounts()
      if (!res?.success) throw new Error(res?.message || t('Failed to sync'))
      const results = res.data ?? []
      const failed = results.filter((item) => !item.ok)
      if (failed.length > 0) {
        toast.error(t('{{count}} upstream accounts failed to sync', { count: failed.length }))
      } else {
        toast.success(t('Upstream data synced'))
      }
      refresh()
      if (manageAccount) {
        queryClient.invalidateQueries({ queryKey: ['upstream', manageAccount.id] })
      }
    } catch (error) {
      toast.error((error as Error)?.message || t('Failed to sync'))
    } finally {
      setIsSyncing(false)
    }
  }

  const openEdit = async (account: UpstreamAccount) => {
    setEditLoadingId(account.id)
    try {
      const res = await getUpstreamAccount(account.id)
      if (!res?.success || !res.data) {
        throw new Error(res?.message || t('Failed to load account'))
      }
      setEditing(res.data)
      setCapturedToken(null)
      setDialogOpen(true)
    } catch (error) {
      toast.error((error as Error)?.message || t('Failed to load account'))
    } finally {
      setEditLoadingId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deletingAccount) return
    setIsDeleting(true)
    try {
      const res = await deleteUpstreamAccount(deletingAccount.id)
      if (!res?.success) throw new Error(res?.message || t('Failed to delete account'))
      toast.success(t('Account deleted'))
      if (searchParams.account === deletingAccount.id) closeAccount()
      setDeletingAccount(null)
      refresh()
    } catch (error) {
      toast.error((error as Error)?.message || t('Failed to delete account'))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>
          <Globe className='size-5' />
          {t('Upstream Accounts')}
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-9 gap-1.5'
            onClick={refresh}
            disabled={accountsQuery.isFetching}
          >
            <RefreshCw
              className={cn('size-3.5', accountsQuery.isFetching && 'animate-spin')}
            />
            <span className='hidden sm:inline'>{t('Refresh')}</span>
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-9 gap-1.5'
            onClick={handleSyncAll}
            disabled={isSyncing || accounts.length === 0}
          >
            <Bell className={cn('size-3.5', isSyncing && 'animate-pulse')} />
            <span className='hidden sm:inline'>{t('Sync all')}</span>
          </Button>
          <Button
            type='button'
            size='sm'
            className='h-9 gap-1.5'
            onClick={() => {
              setEditing(null)
              setCapturedToken(null)
              setDialogOpen(true)
            }}
          >
            <Plus className='size-4' />
            {t('Add Account')}
          </Button>
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <div className='space-y-4'>
          {dashboard && (
            <>
              <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
                <DashboardCard
                  label={t('Upstream accounts')}
                  value={`${dashboard.connected_count}/${dashboard.accounts_total}`}
                  hint={
                    dashboard.issue_count > 0
                      ? t('{{count}} need attention', { count: dashboard.issue_count })
                      : t('All connected')
                  }
                  icon={<Server className='size-3.5' />}
                />
                <DashboardCard
                  label={t('Total remaining quota')}
                  value={formatUsd(dashboard.quota_usd_total ?? 0)}
                  hint={t('Cached from upstream profiles')}
                  icon={<TrendingUp className='size-3.5' />}
                />
                <DashboardCard
                  label={t('Today usage')}
                  value={formatUsd(dashboard.usage_quota_usd_total ?? 0)}
                  hint={t('{{count}} requests', { count: formatNumber(dashboard.usage_request_total) })}
                  icon={<Activity className='size-3.5' />}
                />
                <DashboardCard
                  label={t('Model changes (7 days)')}
                  value={
                    <span className='flex flex-wrap items-baseline gap-2'>
                      <span className='text-emerald-600 dark:text-emerald-400'>
                        +{dashboard.changes_7d?.added ?? 0}
                      </span>
                      <span className='text-destructive'>
                        -{dashboard.changes_7d?.removed ?? 0}
                      </span>
                      <span className='text-xs font-normal text-muted-foreground'>
                        {t('{{count}} models tracked', { count: dashboard.models_tracked ?? 0 })}
                      </span>
                    </span>
                  }
                  hint={
                    <span className='inline-flex items-center gap-2'>
                      <span>{t('Price up')}: {dashboard.changes_7d?.price_up ?? 0}</span>
                      <span>{t('Price down')}: {dashboard.changes_7d?.price_down ?? 0}</span>
                    </span>
                  }
                  icon={<Bell className='size-3.5' />}
                />
              </div>
              {(dashboard.recent_events?.length ?? 0) > 0 && (
                <div className='bg-card rounded-xl border p-3'>
                  <div className='flex items-center gap-1.5 text-xs font-semibold'>
                    <Bell className='text-primary size-3.5' />
                    {t('Recent model changes')}
                  </div>
                  <div className='mt-2 grid gap-1'>
                    {dashboard.recent_events.slice(0, 3).map((event) => {
                      const account = accounts.find((item) => item.id === event.account_id)
                      return (
                        <button
                          key={event.id}
                          type='button'
                          onClick={() => account && openAccount(account, 'changes')}
                          className='hover:bg-muted/50 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors'
                        >
                          <span className='font-medium'>{eventSummary(event, t)}</span>
                          <span className='font-mono'>{event.model_name}</span>
                          {event.group_name && (
                            <span className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px]'>
                              {event.group_name}
                            </span>
                          )}
                          <span className='text-muted-foreground ml-auto text-[11px]'>
                            {event.account_name} · {formatTimestamp(event.detected_at)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <div className='flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs'>
              <span className='text-muted-foreground'>
                {t('{{count}} accounts', { count: accounts.length })}
              </span>
              {accounts.length > 0 && (
                <>
                  <span className='inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400'>
                    <CheckCircle2 className='size-3.5' />
                    {t('{{count}} connected', { count: connectedCount })}
                  </span>
                  {issueCount > 0 && (
                    <span className='text-destructive inline-flex items-center gap-1.5'>
                      <AlertCircle className='size-3.5' />
                      {t('{{count}} need attention', { count: issueCount })}
                    </span>
                  )}
                </>
              )}
            </div>
            {accounts.length > 0 && (
              <div className='relative w-full sm:w-60'>
                <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                <Input
                  value={search}
                  onChange={(e) => {
                    const value = e.target.value
                    setSearch(value)
                    updateSearch({ q: value.trim() || undefined }, true)
                  }}
                  placeholder={t('Search accounts')}
                  className='h-9 pl-8'
                />
              </div>
            )}
          </div>

          {accountsQuery.isLoading ? (
            <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
              {Array.from({ length: 3 }).map((_, i) => (
                <AccountCardSkeleton key={i} />
              ))}
            </div>
          ) : accountsQuery.isError ? (
            <div className='border-destructive/30 bg-destructive/5 flex flex-col items-center gap-2 rounded-xl border px-4 py-10 text-center'>
              <AlertCircle className='text-destructive size-6' />
              <div className='text-sm font-medium'>{t('Failed to load accounts')}</div>
              <div className='text-muted-foreground max-w-md text-xs break-words'>
                {(accountsQuery.error as Error)?.message || ''}
              </div>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='mt-1 h-8 gap-1.5'
                onClick={() => accountsQuery.refetch()}
              >
                <RefreshCw className='size-3.5' />
                {t('Retry')}
              </Button>
            </div>
          ) : accounts.length === 0 ? (
            <div className='flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-14 text-center'>
              <span className='bg-primary/10 text-primary flex size-12 items-center justify-center rounded-2xl'>
                <Globe className='size-6' />
              </span>
              <div className='mt-3 text-base font-semibold'>{t('No upstream accounts yet')}</div>
              <p className='text-muted-foreground mt-1 max-w-sm text-xs leading-relaxed'>
                {t(
                  'Add an upstream New API, Sub2API or aggregator account to manage its profile, keys, models and usage from one place.'
                )}
              </p>
              <Button
                type='button'
                size='sm'
                className='mt-4 h-9 gap-1.5'
                onClick={() => {
                  setEditing(null)
                  setCapturedToken(null)
                  setDialogOpen(true)
                }}
              >
                <Plus className='size-4' />
                {t('Add Account')}
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className='text-muted-foreground flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-12 text-center text-xs'>
              <Search className='mb-2 size-5 opacity-60' />
              {t('No matching accounts')}
            </div>
          ) : (
            <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
              {filtered.map((account) => {
                const hasError = Boolean(account.last_error)
                const isConnected = !hasError && Boolean(account.last_checked_at)
                return (
                  <div
                    key={account.id}
                    className='bg-card group hover:border-primary/30 relative flex flex-col rounded-xl border p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md'
                  >
                    <div className='flex items-start gap-3'>
                      <span className='bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105'>
                        <AccountIcon type={account.upstream_type} className='size-5' />
                      </span>
                      <div className='min-w-0 flex-1'>
                        <div className='flex items-center gap-2'>
                          <div className='truncate text-sm font-semibold'>{account.name}</div>
                        </div>
                        <div className='mt-1 flex flex-wrap items-center gap-1.5'>
                          <span className='bg-muted text-muted-foreground inline-flex rounded-md px-1.5 py-0.5 text-[10px] font-medium'>
                            {t(typeLabelKey(account.upstream_type))}
                          </span>
                          {hasError ? (
                            <span className='text-destructive inline-flex items-center gap-1 text-[11px] font-medium'>
                              <span className='bg-destructive inline-block size-1.5 rounded-full' />
                              {t('Connection issue')}
                            </span>
                          ) : isConnected ? (
                            <span className='inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400'>
                              <span className='inline-block size-1.5 rounded-full bg-emerald-500' />
                              {t('Connected')}
                            </span>
                          ) : (
                            <span className='text-muted-foreground inline-flex items-center gap-1 text-[11px]'>
                              <span className='bg-muted-foreground/40 inline-block size-1.5 rounded-full' />
                              {t('Not checked')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className='flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          className='size-8'
                          onClick={() => openEdit(account)}
                          disabled={editLoadingId === account.id}
                          aria-label={t('Edit')}
                        >
                          {editLoadingId === account.id ? (
                            <Loader2 className='size-3.5 animate-spin' />
                          ) : (
                            <Pencil className='size-3.5' />
                          )}
                        </Button>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          className='text-muted-foreground hover:text-destructive size-8'
                          onClick={() => setDeletingAccount(account)}
                          aria-label={t('Delete')}
                        >
                          <Trash2 className='size-3.5' />
                        </Button>
                      </div>
                    </div>

                    <div className='mt-3 grid gap-1.5 rounded-lg bg-muted/40 px-3 py-2.5 text-xs'>
                      <div className='flex items-center gap-1.5'>
                        <Globe className='text-muted-foreground size-3.5 shrink-0' />
                        <span className='truncate font-medium'>{extractUrlHost(account.base_url)}</span>
                      </div>
                      <div className='text-muted-foreground truncate font-mono text-[11px]' title={account.base_url}>
                        {account.base_url}
                      </div>
                    </div>
                    {dashboard?.accounts?.find((item) => item.account_id === account.id) && (() => {
                      const stat = dashboard.accounts.find((item) => item.account_id === account.id)
                      return (
                        <div className='mt-2 grid grid-cols-3 gap-2 rounded-lg border bg-muted/20 p-2 text-center text-[10px]'>
                          <div>
                            <div className='text-muted-foreground'>{t('Models')}</div>
                            <div className='mt-0.5 font-mono text-xs'>{formatNumber(stat?.models_count ?? 0)}</div>
                          </div>
                          <div>
                            <div className='text-muted-foreground'>{t('Today usage')}</div>
                            <div className='mt-0.5 font-mono text-xs'>{formatUsd(stat?.usage_quota_usd ?? 0)}</div>
                          </div>
                          <div>
                            <div className='text-muted-foreground'>{t('Requests')}</div>
                            <div className='mt-0.5 font-mono text-xs'>{formatNumber(stat?.usage_requests ?? 0)}</div>
                          </div>
                        </div>
                      )
                    })()}

                    {hasError && (
                      <div className='text-destructive mt-2 line-clamp-2 text-[11px] leading-relaxed'>
                        {account.last_error}
                      </div>
                    )}

                    <div className='mt-3 flex items-center justify-between gap-2 border-t pt-3'>
                      <span className='text-muted-foreground truncate text-[11px]'>
                        {account.last_checked_at
                          ? t('Checked {{time}}', {
                              time: formatTimestamp(account.last_checked_at),
                            })
                          : t('Not checked yet')}
                      </span>
                      <div className='flex shrink-0 items-center gap-1'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-8 gap-1 px-2 text-xs'
                          onClick={() => openAccount(account, 'keys')}
                        >
                          <KeyRound className='size-3.5' />
                          {t('Keys')}
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          className='h-8 gap-1 text-xs'
                          onClick={() => openAccount(account, 'overview')}
                        >
                          <Layers className='size-3.5' />
                          {t('Open console')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <UpstreamAccountDialog
          open={dialogOpen}
          onOpenChange={(open) => {
            setDialogOpen(open)
            if (!open) setCapturedToken(null)
          }}
          account={editing}
          capture={capturedToken}
          onSaved={refresh}
        />

        <UpstreamManageDrawer
          open={Boolean(manageAccount)}
          onOpenChange={(open) => {
            if (!open) closeAccount()
          }}
          account={manageAccount}
          tab={searchParams.tab}
          onTabChange={(next) => updateSearch({ tab: next === 'overview' ? undefined : next })}
          onMutated={refresh}
        />

        <ConfirmDialog
          open={Boolean(deletingAccount)}
          onOpenChange={(open) => {
            if (!open) setDeletingAccount(null)
          }}
          title={t('Delete upstream account')}
          desc={
            <span>
              {t(
                'Delete "{{name}}" from the account list? The upstream account itself is not affected.',
                { name: deletingAccount?.name || '—' }
              )}
            </span>
          }
          confirmText={t('Delete')}
          destructive
          isLoading={isDeleting}
          handleConfirm={confirmDelete}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
