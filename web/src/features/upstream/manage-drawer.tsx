/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import {
  Activity,
  AlertCircle,
  Bell,
  ArrowLeft,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import {
  changeUpstreamPassword,
  checkUpstreamModelChanges,
  deleteUpstreamKey,
  getUpstreamGroups,
  getUpstreamLogs,
  getUpstreamModelChanges,
  getUpstreamModels,
  getUpstreamProfile,
  getUpstreamUsage,
  listUpstreamKeys,
  updateUpstreamKey,
  type UpstreamAccount,
  type UpstreamAccountProfile,
  type UpstreamGroup,
  type UpstreamKey,
  type UpstreamLogEntry,
  type UpstreamLogParams,
  type UpstreamModelChangeCounts,
  type UpstreamModelEntry,
  type UpstreamModelEvent,
  type UpstreamPricing,
} from './api'
import {
  formatCompactNumber,
  formatDuration,
  formatNumber,
  formatPricePerMillion,
  formatQuota,
  formatTimestamp,
  formatTimestampShort,
  formatUsd,
  logTypeKey,
  roleLabelKey,
  scalarText,
  toNumber,
  typeLabelKey,
} from './format'
import { UpstreamKeyDialog } from './key-dialog'
import type { UpstreamPeriod, UpstreamTabKey } from './search'

const route = getRouteApi('/_authenticated/upstream-accounts/')

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  account: UpstreamAccount | null
  tab?: UpstreamTabKey
  onTabChange?: (tab: UpstreamTabKey) => void
  onMutated?: () => void
}

type TabKey = UpstreamTabKey
type Period = UpstreamPeriod

type Envelope<T> = { success: boolean; message?: string; data?: T }

async function unwrap<T>(promise: Promise<Envelope<T>>): Promise<T> {
  const res = await promise
  if (!res?.success) throw new Error(res?.message || 'Request failed')
  return res.data as T
}

function errorMessage(error: unknown): string {
  if (!error) return ''
  const e = error as {
    response?: { data?: { message?: string } }
    message?: string
  }
  return e.response?.data?.message || e.message || 'Request failed'
}

function AccountTypeIcon({ type, className }: { type: string; className?: string }) {
  if (type === 'aggregator') return <Globe className={className} />
  if (type === 'sub2api') return <Boxes className={className} />
  return <Server className={className} />
}

function StatusDot({ tone }: { tone: 'ok' | 'error' | 'idle' }) {
  return (
    <span
      className={cn(
        'inline-block size-2 rounded-full',
        tone === 'ok' && 'bg-emerald-500',
        tone === 'error' && 'bg-destructive',
        tone === 'idle' && 'bg-muted-foreground/40'
      )}
    />
  )
}

function Skeleton({ className }: { className?: string }) {
  return <div className={cn('bg-muted animate-pulse rounded-md', className)} />
}

function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className='flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center'>
      <div className='bg-muted text-muted-foreground flex size-10 items-center justify-center rounded-full'>
        {icon}
      </div>
      <div className='text-sm font-medium'>{title}</div>
      {description && (
        <div className='text-muted-foreground max-w-sm text-xs leading-relaxed'>
          {description}
        </div>
      )}
      {action && <div className='mt-1'>{action}</div>}
    </div>
  )
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className='border-destructive/30 bg-destructive/5 flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between'>
      <div className='flex min-w-0 items-start gap-2'>
        <AlertCircle className='text-destructive mt-0.5 size-4 shrink-0' />
        <div className='min-w-0'>
          <div className='text-destructive text-xs font-medium'>
            {t('Failed to load upstream data')}
          </div>
          <div className='text-muted-foreground mt-0.5 text-xs break-words'>
            {message}
          </div>
        </div>
      </div>
      <Button
        type='button'
        size='sm'
        variant='outline'
        className='h-8 shrink-0 gap-1.5'
        onClick={onRetry}
      >
        <RefreshCw className='size-3.5' />
        {t('Retry')}
      </Button>
    </div>
  )
}

function StatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <div className='bg-card rounded-xl border p-3 transition-colors sm:p-4'>
      <div className='text-muted-foreground flex items-center gap-1.5 text-xs'>
        {icon}
        <span className='truncate'>{label}</span>
      </div>
      <div className='mt-1.5 truncate text-lg font-semibold tracking-tight sm:text-xl'>
        {value}
      </div>
      {hint && <div className='text-muted-foreground mt-0.5 text-[11px]'>{hint}</div>}
    </div>
  )
}

function TypeBadge({ type }: { type: string }) {
  const { t } = useTranslation()
  return (
    <span className='bg-muted text-muted-foreground inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap'>
      {t(typeLabelKey(type))}
    </span>
  )
}

function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      toast.success(t('Copied'))
      setTimeout(() => setCopied(false), 1400)
    } catch {
      toast.error(t('Copy failed'))
    }
  }
  return (
    <Button
      type='button'
      variant='ghost'
      size='icon-sm'
      onClick={copy}
      disabled={!value}
      className='size-7 shrink-0'
      aria-label={label ?? t('Copy')}
    >
      {copied ? <Check className='size-3.5' /> : <Copy className='size-3.5' />}
    </Button>
  )
}

function formatKeyQuota(value: unknown, unit: number): string {
  const num = toNumber(value)
  if (num === null) return '—'
  if (num === -1) return '∞'
  return formatQuota(num, unit)
}

export function UpstreamManageDrawer({ open, onOpenChange, account, tab, onTabChange, onMutated }: Props) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const accountId = account?.id ?? 0
  const [internalTab, setInternalTab] = useState<TabKey>('overview')
  const [refreshTick, setRefreshTick] = useState(0)
  const activeTab: TabKey = tab ?? internalTab
  const changeTab = (value: TabKey) => {
    if (onTabChange) onTabChange(value)
    else setInternalTab(value)
  }

  useEffect(() => {
    if (open) setRefreshTick(0)
  }, [open, accountId])

  const changesSummaryQuery = useQuery({
    queryKey: ['upstream', accountId, 'model-changes-summary', refreshTick],
    queryFn: () =>
      unwrap(
        getUpstreamModelChanges(accountId, {
          page: 1,
          page_size: 5,
          days: 30,
        })
      ),
    enabled: open && Boolean(accountId),
    staleTime: 30_000,
    retry: false,
  })

  const profileQuery = useQuery({
    queryKey: ['upstream', accountId, 'profile', refreshTick],
    queryFn: () => unwrap(getUpstreamProfile(accountId)),
    enabled: open && Boolean(accountId) && activeTab === 'overview',
    staleTime: 15_000,
    retry: false,
  })

  const groupsQuery = useQuery({
    queryKey: ['upstream', accountId, 'groups', refreshTick],
    queryFn: () => unwrap(getUpstreamGroups(accountId)),
    enabled: open && Boolean(accountId) && (activeTab === 'groups' || activeTab === 'keys'),
    staleTime: 60_000,
    retry: false,
  })

  const keysQuery = useQuery({
    queryKey: ['upstream', accountId, 'keys', refreshTick],
    queryFn: () => unwrap(listUpstreamKeys(accountId)),
    enabled: open && Boolean(accountId) && activeTab === 'keys',
    staleTime: 10_000,
    retry: false,
  })

  const pricingQuery = useQuery({
    queryKey: ['upstream', accountId, 'models', refreshTick],
    queryFn: () => unwrap(getUpstreamModels(accountId)),
    enabled: open && Boolean(accountId) && activeTab === 'models',
    staleTime: 60_000,
    retry: false,
  })

  const quotaUnit = useMemo(() => {
    if (activeTab === 'overview') {
      const fromProfile = profileQuery.data?.quota_unit
      if (typeof fromProfile === 'number' && fromProfile > 0) return fromProfile
    }
    if (account?.upstream_type === 'aggregator') return 1
    return 500000
  }, [account?.upstream_type, profileQuery.data?.quota_unit, tab])

  if (!account) return null

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        className='w-full gap-0 border-l p-0 sm:w-[min(94vw,1080px)] sm:max-w-none'
        showCloseButton
      >
        <div className='flex items-start gap-3 border-b px-4 py-3.5 pr-12 sm:px-6'>
          <button
            type='button'
            onClick={() => onOpenChange(false)}
            className='text-muted-foreground hover:text-foreground hover:bg-muted -ml-1 mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors sm:hidden'
            aria-label={t('Back')}
          >
            <ArrowLeft className='size-4' />
          </button>
          <span className='bg-primary/10 text-primary mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl'>
            <AccountTypeIcon type={account.upstream_type} className='size-4.5' />
          </span>
          <div className='min-w-0 flex-1'>
            <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
              <SheetTitle className='truncate text-base font-semibold'>
                {account.name}
              </SheetTitle>
              <TypeBadge type={account.upstream_type} />
              {account.last_error ? (
                <span className='text-destructive inline-flex items-center gap-1 text-[11px] font-medium'>
                  <StatusDot tone='error' />
                  {t('Connection issue')}
                </span>
              ) : account.last_checked_at ? (
                <span className='inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400'>
                  <StatusDot tone='ok' />
                  {t('Connected')}
                </span>
              ) : null}
            </div>
            <SheetDescription className='mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] sm:text-xs'>
              <span className='truncate'>{account.base_url}</span>
            </SheetDescription>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='mt-0.5 h-8 shrink-0 gap-1.5'
            onClick={() => {
              setRefreshTick((v) => v + 1)
              queryClient.invalidateQueries({ queryKey: ['upstream', accountId] })
              queryClient.invalidateQueries({ queryKey: ['upstream-accounts'] })
              queryClient.invalidateQueries({ queryKey: ['upstream-dashboard'] })
            }}
          >
            <RefreshCw className='size-3.5' />
            <span className='hidden sm:inline'>{t('Refresh')}</span>
          </Button>
        </div>

        {(changesSummaryQuery.data?.total ?? 0) > 0 && activeTab !== 'changes' && (
          <button
            type='button'
            onClick={() => changeTab('changes')}
            className='bg-primary/5 hover:bg-primary/10 flex w-full items-center gap-2 border-b px-4 py-2 text-left text-xs transition-colors sm:px-6'
          >
            <Bell className='text-primary size-3.5 shrink-0' />
            <span className='font-medium'>{t('Recent model changes')}</span>
            <span className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5'>
              <span>+{changesSummaryQuery.data?.counts?.added ?? 0} {t('added')}</span>
              <span>-{changesSummaryQuery.data?.counts?.removed ?? 0} {t('removed')}</span>
              <span className='text-rose-600 dark:text-rose-400'>↑{changesSummaryQuery.data?.counts?.price_up ?? 0} {t('price up')}</span>
              <span className='text-emerald-600 dark:text-emerald-400'>↓{changesSummaryQuery.data?.counts?.price_down ?? 0} {t('price down')}</span>
            </span>
            <span className='text-primary ml-auto shrink-0'>{t('View details')} →</span>
          </button>
        )}

        <Tabs
          value={activeTab}
          onValueChange={(value) => changeTab(value as TabKey)}
          className='flex min-h-0 flex-1 flex-col gap-0'
        >
          <div className='overflow-x-auto border-b px-3 sm:px-5'>
            <TabsList variant='line' className='h-10 w-max min-w-full justify-start gap-1 rounded-none'>
              <TabsTrigger value='overview' className='h-9 flex-none gap-1.5 px-3'>
                <LayoutDashboard className='size-3.5' />
                {t('Overview')}
              </TabsTrigger>
              <TabsTrigger value='keys' className='h-9 flex-none gap-1.5 px-3'>
                <KeyRound className='size-3.5' />
                {t('Keys')}
              </TabsTrigger>
              <TabsTrigger value='models' className='h-9 flex-none gap-1.5 px-3'>
                <Layers className='size-3.5' />
                {t('Models & Pricing')}
              </TabsTrigger>
              <TabsTrigger value='groups' className='h-9 flex-none gap-1.5 px-3'>
                <Boxes className='size-3.5' />
                {t('Groups')}
              </TabsTrigger>
              <TabsTrigger value='usage' className='h-9 flex-none gap-1.5 px-3'>
                <Activity className='size-3.5' />
                {t('Usage Logs')}
              </TabsTrigger>
              <TabsTrigger value='changes' className='h-9 flex-none gap-1.5 px-3'>
                <Bell className='size-3.5' />
                {t('Model Changes')}
                {(changesSummaryQuery.data?.total ?? 0) > 0 && (
                  <span className='bg-primary/10 text-primary rounded-md px-1.5 py-0.5 text-[10px]'>
                    {changesSummaryQuery.data?.total}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value='overview' className='min-h-0 flex-1 overflow-y-auto p-4 sm:p-6'>
            <OverviewTab
              account={account}
              query={profileQuery}
              quotaUnit={quotaUnit}
            />
          </TabsContent>

          <TabsContent value='keys' className='min-h-0 flex-1 overflow-y-auto p-4 sm:p-6'>
            <KeysTab
              account={account}
              keysQuery={keysQuery}
              groups={groupsQuery.data ?? []}
              quotaUnit={quotaUnit}
              onChanged={() => {
                queryClient.invalidateQueries({ queryKey: ['upstream', accountId, 'keys'] })
                queryClient.invalidateQueries({ queryKey: ['upstream', accountId, 'profile'] })
              }}
            />
          </TabsContent>

          <TabsContent value='models' className='min-h-0 flex-1 overflow-y-auto p-4 sm:p-6'>
            <ModelsTab query={pricingQuery} onChanged={onMutated} />
          </TabsContent>

          <TabsContent value='groups' className='min-h-0 flex-1 overflow-y-auto p-4 sm:p-6'>
            <GroupsTab query={groupsQuery} />
          </TabsContent>

          <TabsContent value='usage' className='min-h-0 flex-1 overflow-y-auto p-4 sm:p-6'>
            <UsageTab account={account} quotaUnit={quotaUnit} refreshTick={refreshTick} />
          </TabsContent>
          <TabsContent value='changes' className='min-h-0 flex-1 overflow-y-auto p-4 sm:p-6'>
            <ChangesTab account={account} refreshTick={refreshTick} />
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  )
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

function OverviewTab({
  account,
  query,
  quotaUnit,
}: {
  account: UpstreamAccount
  query: ReturnType<typeof useQuery<UpstreamAccountProfile>>
  quotaUnit: number
}) {
  const { t } = useTranslation()
  const profile = query.data
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [changing, setChanging] = useState(false)

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!oldPassword || !newPassword) {
      toast.error(t('Please fill in the password fields'))
      return
    }
    if (newPassword.length < 8) {
      toast.error(t('New password must be at least 8 characters'))
      return
    }
    if (newPassword !== confirmPassword) {
      toast.error(t('The two new passwords are different'))
      return
    }
    setChanging(true)
    try {
      const res = await changeUpstreamPassword(account.id, {
        old_password: oldPassword,
        new_password: newPassword,
      })
      if (!res?.success) throw new Error(res?.message || t('Failed to change password'))
      toast.success(t('Password changed'))
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setShowPasswordForm(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setChanging(false)
    }
  }

  return (
    <div className='grid gap-4'>
      {query.isLoading ? (
        <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className='h-24' />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorBox message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : profile ? (
        <>
          <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
            <StatCard
              label={t('Remaining quota')}
              icon={<TrendingUp className='size-3.5' />}
              value={formatQuota(
                profile.quota ?? profile.balance,
                profile.quota_unit ?? quotaUnit
              )}
              hint={
                profile.quota_unit && profile.quota_unit > 1
                  ? t('Raw quota: {{quota}}', {
                      quota: formatNumber(profile.quota ?? profile.balance),
                    })
                  : undefined
              }
            />
            <StatCard
              label={t('Used quota')}
              icon={<Activity className='size-3.5' />}
              value={formatQuota(profile.used_quota, profile.quota_unit ?? quotaUnit)}
            />
            <StatCard
              label={t('Total requests')}
              icon={<Server className='size-3.5' />}
              value={formatNumber(profile.request_count)}
            />
            <StatCard
              label={t('Group')}
              icon={<Layers className='size-3.5' />}
              value={profile.group || '—'}
              hint={roleLabelKey(profile.role) ? t(roleLabelKey(profile.role)) : undefined}
            />
          </div>

          <div className='grid gap-4 lg:grid-cols-2'>
            <div className='bg-card rounded-xl border'>
              <div className='border-b px-4 py-3 text-sm font-medium'>
                {t('Account information')}
              </div>
              <div className='grid grid-cols-1 gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2'>
                <InfoRow label={t('Username')} value={profile.username || '—'} />
                <InfoRow label={t('Display name')} value={profile.display_name || '—'} />
                <InfoRow label={t('Email')} value={profile.email || '—'} />
                <InfoRow
                  label={t('Role')}
                  value={roleLabelKey(profile.role) ? t(roleLabelKey(profile.role)) : '—'}
                />
                <InfoRow label={t('Site URL')} value={account.base_url} mono />
                <InfoRow
                  label={t('Last checked')}
                  value={account.last_checked_at ? formatTimestamp(account.last_checked_at) : '—'}
                />
                {profile.aff_code && (
                  <InfoRow label={t('Affiliate code')} value={profile.aff_code} mono />
                )}
                {toNumber(profile.aff_quota) !== null && (
                  <InfoRow
                    label={t('Affiliate quota')}
                    value={formatQuota(profile.aff_quota, profile.quota_unit ?? quotaUnit)}
                  />
                )}
              </div>
            </div>

            <div className='bg-card rounded-xl border'>
              <div className='flex items-center justify-between gap-2 border-b px-4 py-3'>
                <div className='flex items-center gap-1.5 text-sm font-medium'>
                  <Shield className='size-4' />
                  {t('Security')}
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-8 gap-1.5'
                  onClick={() => setShowPasswordForm((v) => !v)}
                >
                  <Lock className='size-3.5' />
                  {t('Change password')}
                </Button>
              </div>
              <div className='p-4'>
                {!showPasswordForm ? (
                  <p className='text-muted-foreground text-xs leading-relaxed'>
                    {t(
                      'Changing the password updates the login password on the upstream site. The stored credential is used for future sessions; update it here if the upstream password changes.'
                    )}
                  </p>
                ) : (
                  <form onSubmit={handleChangePassword} className='grid gap-3'>
                    <div className='grid gap-3 sm:grid-cols-3'>
                      <PasswordField
                        id='old-password'
                        label={t('Current password')}
                        value={oldPassword}
                        onChange={setOldPassword}
                        visible={showPasswords}
                      />
                      <PasswordField
                        id='new-password'
                        label={t('New password')}
                        value={newPassword}
                        onChange={setNewPassword}
                        visible={showPasswords}
                      />
                      <PasswordField
                        id='confirm-password'
                        label={t('Confirm password')}
                        value={confirmPassword}
                        onChange={setConfirmPassword}
                        visible={showPasswords}
                      />
                    </div>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <button
                        type='button'
                        onClick={() => setShowPasswords((v) => !v)}
                        className='text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs transition-colors'
                      >
                        {showPasswords ? <EyeOff className='size-3.5' /> : <Eye className='size-3.5' />}
                        {showPasswords ? t('Hide passwords') : t('Show passwords')}
                      </button>
                      <div className='flex items-center gap-2'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='h-8'
                          onClick={() => setShowPasswordForm(false)}
                          disabled={changing}
                        >
                          {t('Cancel')}
                        </Button>
                        <Button type='submit' size='sm' className='h-8 min-w-20' disabled={changing}>
                          {changing && <Loader2 className='size-3.5 animate-spin' />}
                          {t('Save changes')}
                        </Button>
                      </div>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

function InfoRow({
  label,
  value,
  mono,
}: {
  label: string
  value: React.ReactNode
  mono?: boolean
}) {
  return (
    <div className='grid gap-0.5'>
      <span className='text-muted-foreground text-[11px]'>{label}</span>
      <span className={cn('truncate text-sm', mono && 'font-mono text-xs')} title={String(value)}>
        {value}
      </span>
    </div>
  )
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  visible,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  visible: boolean
}) {
  return (
    <div className='grid gap-1.5'>
      <Label htmlFor={id} className='text-xs'>
        {label}
      </Label>
      <Input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className='h-9'
        autoComplete='new-password'
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

function KeysTab({
  account,
  keysQuery,
  groups,
  quotaUnit,
  onChanged,
}: {
  account: UpstreamAccount
  keysQuery: ReturnType<typeof useQuery<UpstreamKey[]>>
  groups: UpstreamGroup[]
  quotaUnit: number
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editKey, setEditKey] = useState<UpstreamKey | null>(null)
  const [deleteKey, setDeleteKey] = useState<UpstreamKey | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null)

  const keys = keysQuery.data ?? []
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return keys.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (!q) return true
      return (
        (item.name || '').toLowerCase().includes(q) ||
        (item.group_name || scalarText(item.group_id) || '').toLowerCase().includes(q) ||
        (item.key || '').toLowerCase().includes(q)
      )
    })
  }, [keys, search, statusFilter])

  const toggleStatus = async (key: UpstreamKey) => {
    const next = key.status === 'active' ? 'inactive' : 'active'
    setBusyKeyId(key.id)
    try {
      const res = await updateUpstreamKey(account.id, key.id, { status: next })
      if (!res?.success) throw new Error(res?.message || t('Failed to update key status'))
      toast.success(next === 'active' ? t('Key enabled') : t('Key disabled'))
      onChanged()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyKeyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleteKey) return
    setDeleting(true)
    try {
      const res = await deleteUpstreamKey(account.id, deleteKey.id)
      if (!res?.success) throw new Error(res?.message || t('Failed to delete the key'))
      toast.success(t('Key deleted'))
      setDeleteKey(null)
      onChanged()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className='grid gap-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div>
          <div className='text-sm font-semibold'>{t('API Keys')}</div>
          <div className='text-muted-foreground text-xs'>
            {t('Manage keys on the upstream platform.')}
          </div>
        </div>
        <Button
          type='button'
          size='sm'
          className='h-9 w-full gap-1.5 sm:w-auto'
          onClick={() => {
            setEditKey(null)
            setDialogOpen(true)
          }}
        >
          <Plus className='size-4' />
          {t('Create Key')}
        </Button>
      </div>

      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <div className='relative flex-1'>
          <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search keys')}
            className='h-9 pl-8'
          />
        </div>
        <Select
          value={statusFilter}
          onValueChange={(value) =>
            setStatusFilter(value as 'all' | 'active' | 'inactive')
          }
        >
          <SelectTrigger className='h-9 w-full sm:w-36'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>{t('All statuses')}</SelectItem>
            <SelectItem value='active'>{t('Enabled')}</SelectItem>
            <SelectItem value='inactive'>{t('Disabled')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {keysQuery.isLoading ? (
        <div className='grid gap-2'>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className='h-16' />
          ))}
        </div>
      ) : keysQuery.isError ? (
        <ErrorBox message={errorMessage(keysQuery.error)} onRetry={() => keysQuery.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<KeyRound className='size-4.5' />}
          title={keys.length === 0 ? t('No keys yet') : t('No matching keys')}
          description={
            keys.length === 0
              ? t('Create a key on the upstream platform to start routing traffic.')
              : t('Try adjusting the search or status filter.')
          }
          action={
            keys.length === 0 ? (
              <Button
                type='button'
                size='sm'
                className='h-8 gap-1.5'
                onClick={() => {
                  setEditKey(null)
                  setDialogOpen(true)
                }}
              >
                <Plus className='size-3.5' />
                {t('Create Key')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className='hidden overflow-hidden rounded-xl border md:block'>
            <div className='overflow-x-auto'>
              <table className='w-full text-sm'>
                <thead className='bg-muted/40 text-muted-foreground text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Key name')}</th>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Group')}</th>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Status')}</th>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Quota')}</th>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Expiry time')}</th>
                    <th className='px-3 py-2.5 text-right font-medium'>{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((key) => (
                    <tr
                      key={key.id}
                      className='hover:bg-muted/30 border-t transition-colors'
                    >
                      <td className='max-w-64 px-3 py-2.5'>
                        <div className='truncate font-medium'>{key.name || '—'}</div>
                        <div className='text-muted-foreground mt-0.5 flex items-center gap-1'>
                          <code className='truncate font-mono text-[11px]'>
                            {key.key || '—'}
                          </code>
                          <CopyButton value={key.key || ''} />
                        </div>
                      </td>
                      <td className='px-3 py-2.5'>
                        <span className='bg-muted inline-flex rounded-md px-1.5 py-0.5 text-xs'>
                          {key.group_name || scalarText(key.group_id) || 'default'}
                        </span>
                      </td>
                      <td className='px-3 py-2.5'>
                        <div className='flex items-center gap-2'>
                          <Switch
                            checked={key.status === 'active'}
                            disabled={busyKeyId === key.id}
                            onCheckedChange={() => toggleStatus(key)}
                          />
                          <span className='text-xs'>
                            {key.status === 'active' ? t('Enabled') : t('Disabled')}
                          </span>
                        </div>
                      </td>
                      <td className='px-3 py-2.5'>
                        <KeyQuotaCell keyData={key} quotaUnit={quotaUnit} />
                      </td>
                      <td className='text-muted-foreground px-3 py-2.5 text-xs whitespace-nowrap'>
                        {formatExpiry(key.expires_at, t('Never'))}
                      </td>
                      <td className='px-3 py-2.5'>
                        <div className='flex items-center justify-end gap-0.5'>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            className='size-8'
                            onClick={() => {
                              setEditKey(key)
                              setDialogOpen(true)
                            }}
                            aria-label={t('Edit')}
                          >
                            <Pencil className='size-3.5' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            className='text-destructive hover:text-destructive size-8'
                            onClick={() => setDeleteKey(key)}
                            aria-label={t('Delete')}
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className='grid gap-2 md:hidden'>
            {filtered.map((key) => (
              <div key={key.id} className='bg-card rounded-xl border p-3'>
                <div className='flex items-start justify-between gap-2'>
                  <div className='min-w-0'>
                    <div className='truncate text-sm font-medium'>{key.name || '—'}</div>
                    <div className='text-muted-foreground mt-0.5 flex items-center gap-1'>
                      <code className='truncate font-mono text-[11px]'>
                        {key.key || '—'}
                      </code>
                      <CopyButton value={key.key || ''} />
                    </div>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium',
                      key.status === 'active'
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {key.status === 'active' ? t('Enabled') : t('Disabled')}
                  </span>
                </div>
                <div className='mt-3 grid grid-cols-2 gap-2 text-xs'>
                  <div>
                    <div className='text-muted-foreground text-[11px]'>{t('Group')}</div>
                    <div className='mt-0.5'>
                      {key.group_name || scalarText(key.group_id) || 'default'}
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground text-[11px]'>{t('Expiry time')}</div>
                    <div className='mt-0.5'>{formatExpiry(key.expires_at, t('Never'))}</div>
                  </div>
                  <div className='col-span-2'>
                    <div className='text-muted-foreground text-[11px]'>{t('Quota')}</div>
                    <div className='mt-0.5'>
                      <KeyQuotaCell keyData={key} quotaUnit={quotaUnit} />
                    </div>
                  </div>
                </div>
                <div className='mt-3 flex items-center justify-between gap-2 border-t pt-2.5'>
                  <label className='flex items-center gap-2 text-xs'>
                    <Switch
                      checked={key.status === 'active'}
                      disabled={busyKeyId === key.id}
                      onCheckedChange={() => toggleStatus(key)}
                    />
                    {key.status === 'active' ? t('Enabled') : t('Disabled')}
                  </label>
                  <div className='flex items-center gap-1'>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='h-8 gap-1'
                      onClick={() => {
                        setEditKey(key)
                        setDialogOpen(true)
                      }}
                    >
                      <Pencil className='size-3.5' />
                      {t('Edit')}
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='text-destructive hover:text-destructive h-8 gap-1 px-2'
                      onClick={() => setDeleteKey(key)}
                    >
                      <Trash2 className='size-3.5' />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <UpstreamKeyDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        accountId={account.id}
        accountType={account.upstream_type}
        quotaUnit={quotaUnit}
        groups={groups}
        keyData={editKey}
        onSaved={() => onChanged()}
      />

      <ConfirmDialog
        open={Boolean(deleteKey)}
        onOpenChange={(next) => {
          if (!next) setDeleteKey(null)
        }}
        title={t('Delete key')}
        desc={
          <span>
            {t('Delete the key "{{name}}" on the upstream platform? This action is permanent.', {
              name: deleteKey?.name || '—',
            })}
          </span>
        }
        confirmText={t('Delete')}
        destructive
        isLoading={deleting}
        handleConfirm={confirmDelete}
      />
    </div>
  )
}

function formatExpiry(value: unknown, neverLabel: string): string {
  const num = toNumber(value)
  if (num === null || num <= 0) return neverLabel
  if (num === -1) return neverLabel
  return formatTimestampShort(num)
}

function KeyQuotaCell({ keyData, quotaUnit }: { keyData: UpstreamKey; quotaUnit: number }) {
  const { t } = useTranslation()
  if (keyData.unlimited_quota || toNumber(keyData.quota) === -1) {
    return (
      <span className='inline-flex items-center rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400'>
        {t('Unlimited')}
      </span>
    )
  }
  const quota = toNumber(keyData.quota)
  const used = toNumber(keyData.used_quota)
  const total = quota !== null && used !== null ? quota + Math.max(used, 0) : null
  const pct =
    total && total > 0 && used !== null
      ? Math.min(100, Math.max(0, (used / total) * 100))
      : null
  return (
    <div className='min-w-28'>
      <div className='text-xs'>
        {formatKeyQuota(keyData.quota, quotaUnit)}
        {used !== null && (
          <span className='text-muted-foreground'>
            {' '}
            / {t('used')} {formatQuota(used, quotaUnit)}
          </span>
        )}
      </div>
      {pct !== null && (
        <div className='bg-muted mt-1.5 h-1.5 w-full overflow-hidden rounded-full'>
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              pct > 85 ? 'bg-destructive' : pct > 60 ? 'bg-amber-500' : 'bg-emerald-500'
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Models & Pricing                                                    */
/* ------------------------------------------------------------------ */

function modelPricing(model: UpstreamModelEntry) {
  const modelRatio = toNumber(model.model_ratio)
  const completionRatio = toNumber(model.completion_ratio)
  const cacheRatio = toNumber(model.cache_ratio)
  const modelPrice = toNumber(model.model_price)
  const quotaType = toNumber(model.quota_type)
  if (quotaType === 1 || (modelPrice !== null && modelPrice > 0 && modelRatio === null)) {
    return {
      fixed: true,
      input: null,
      output: null,
      cache: null,
      fixedPrice: modelPrice,
    }
  }
  if (modelRatio === null) {
    return { fixed: false, input: null, output: null, cache: null, fixedPrice: null }
  }
  const inputPerM = modelRatio * 2
  const outputPerM =
    completionRatio !== null ? inputPerM * completionRatio : null
  const cachePerM = cacheRatio !== null ? inputPerM * cacheRatio : null
  return {
    fixed: false,
    input: inputPerM,
    output: outputPerM,
    cache: cachePerM,
    fixedPrice: null,
  }
}

function ModelsTab({
  query,
  onChanged,
}: {
  query: ReturnType<typeof useQuery<UpstreamPricing>>
  onChanged?: () => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [groupFilter, setGroupFilter] = useState('__all__')
  const pricing = query.data
  const models = pricing?.models ?? []

  const groups = useMemo(() => {
    const set = new Set<string>()
    models.forEach((m) => (m.enable_groups ?? []).forEach((g) => set.add(g)))
    Object.keys(pricing?.group_ratio ?? {}).forEach((g) => set.add(g))
    return Array.from(set).sort()
  }, [models, pricing?.group_ratio])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return models.filter((m) => {
      if (groupFilter !== '__all__' && !(m.enable_groups ?? []).includes(groupFilter)) {
        return false
      }
      if (!q) return true
      return (
        (m.name || '').toLowerCase().includes(q) ||
        (m.id || '').toLowerCase().includes(q) ||
        (m.vendor || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q) ||
        (m.tags || '').toLowerCase().includes(q)
      )
    })
  }, [models, search, groupFilter])

  const groupRatios = Object.entries(pricing?.group_ratio ?? {})

  return (
    <div className='grid gap-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div>
          <div className='flex items-center gap-2 text-sm font-semibold'>
            {t('Models & Pricing')}
            {!query.isLoading && !query.isError && (
              <span className='bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 text-[11px] font-medium'>
                {t('{{count}} models', { count: models.length })}
              </span>
            )}
          </div>
          <div className='text-muted-foreground text-xs'>
            {t('Pricing is shown in USD per million tokens unless marked per call.')}
          </div>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-8 w-full gap-1.5 sm:w-auto'
          onClick={() => {
            query.refetch()
            onChanged?.()
          }}
        >
          <RefreshCw className={cn('size-3.5', query.isFetching && 'animate-spin')} />
          {t('Refresh')}
        </Button>
      </div>

      {groupRatios.length > 0 && (
        <div className='flex flex-wrap items-center gap-1.5 rounded-xl border bg-muted/20 px-3 py-2.5'>
          <span className='text-muted-foreground mr-1 text-xs'>{t('Group multipliers')}</span>
          {groupRatios.map(([name, ratio]) => (
            <span
              key={name}
              className='bg-background inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]'
            >
              <span>{name}</span>
              <span className='text-muted-foreground font-mono'>
                ×{scalarText(ratio) || '1'}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <div className='relative flex-1'>
          <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search models')}
            className='h-9 pl-8'
          />
        </div>
        {groups.length > 0 && (
          <Select value={groupFilter} onValueChange={(value) => setGroupFilter(value ?? '__all__')}>
            <SelectTrigger className='h-9 w-full sm:w-44'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='__all__'>{t('All groups')}</SelectItem>
              {groups.map((group) => (
                <SelectItem key={group} value={group}>
                  {group}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {query.isLoading ? (
        <div className='grid gap-2'>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className='h-14' />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorBox message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Layers className='size-4.5' />}
          title={models.length === 0 ? t('No models returned') : t('No matching models')}
          description={
            models.length === 0
              ? t('The upstream platform returned an empty model list. Refresh to try again.')
              : t('Try adjusting the search or group filter.')
          }
          action={
            models.length === 0 ? (
              <Button type='button' size='sm' variant='outline' className='h-8 gap-1.5' onClick={() => query.refetch()}>
                <RefreshCw className='size-3.5' />
                {t('Refresh')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className='hidden overflow-hidden rounded-xl border lg:block'>
            <div className='overflow-x-auto'>
              <table className='w-full text-sm'>
                <thead className='bg-muted/40 text-muted-foreground text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Model')}</th>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Billing')}</th>
                    <th className='px-3 py-2.5 text-right font-medium'>{t('Input / 1M')}</th>
                    <th className='px-3 py-2.5 text-right font-medium'>{t('Output / 1M')}</th>
                    <th className='px-3 py-2.5 text-right font-medium'>{t('Cache read / 1M')}</th>
                    <th className='px-3 py-2.5 text-left font-medium'>{t('Groups')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((model) => {
                    const p = modelPricing(model)
                    return (
                      <tr key={model.id || model.name} className='hover:bg-muted/30 border-t transition-colors'>
                        <td className='max-w-sm px-3 py-2.5'>
                          <div className='flex flex-wrap items-center gap-1.5'>
                            <span className='font-medium'>{model.name}</span>
                            {model.vendor && (
                              <span className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px]'>
                                {model.vendor}
                              </span>
                            )}
                            {model.tags &&
                              model.tags
                                .split(',')
                                .filter(Boolean)
                                .slice(0, 3)
                                .map((tag) => (
                                  <span
                                    key={tag}
                                    className='bg-primary/8 text-primary rounded px-1.5 py-0.5 text-[10px]'
                                  >
                                    {tag}
                                  </span>
                                ))}
                          </div>
                          {model.description && (
                            <div className='text-muted-foreground mt-0.5 line-clamp-1 text-[11px]'>
                              {model.description}
                            </div>
                          )}
                        </td>
                        <td className='px-3 py-2.5'>
                          <span
                            className={cn(
                              'inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
                              p.fixed
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                            )}
                          >
                            {p.fixed ? t('Per call') : t('Per token')}
                          </span>
                        </td>
                        {p.fixed ? (
                          <>
                            <td colSpan={3} className='px-3 py-2.5 text-right font-mono text-xs'>
                              {p.fixedPrice !== null ? `${formatUsd(p.fixedPrice)} / ${t('call')}` : '—'}
                            </td>
                            <td className='px-3 py-2.5' />
                          </>
                        ) : (
                          <>
                            <td className='px-3 py-2.5 text-right font-mono text-xs'>
                              {formatPricePerMillion(p.input)}
                            </td>
                            <td className='px-3 py-2.5 text-right font-mono text-xs'>
                              {formatPricePerMillion(p.output)}
                            </td>
                            <td className='px-3 py-2.5 text-right font-mono text-xs'>
                              {formatPricePerMillion(p.cache)}
                            </td>
                            <td className='px-3 py-2.5'>
                              <GroupChips groups={model.enable_groups ?? []} />
                            </td>
                          </>
                        )}
                        {p.fixed && (
                          <td className='px-3 py-2.5'>
                            <GroupChips groups={model.enable_groups ?? []} />
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className='grid gap-2 lg:hidden'>
            {filtered.map((model) => {
              const p = modelPricing(model)
              return (
                <div key={model.id || model.name} className='bg-card rounded-xl border p-3'>
                  <div className='flex items-start justify-between gap-2'>
                    <div className='min-w-0'>
                      <div className='truncate text-sm font-medium'>{model.name}</div>
                      {model.vendor && (
                        <div className='text-muted-foreground mt-0.5 text-[11px]'>{model.vendor}</div>
                      )}
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium',
                        p.fixed
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                      )}
                    >
                      {p.fixed ? t('Per call') : t('Per token')}
                    </span>
                  </div>
                  {model.description && (
                    <div className='text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-relaxed'>
                      {model.description}
                    </div>
                  )}
                  {p.fixed ? (
                    <div className='mt-2 text-sm font-semibold'>
                      {p.fixedPrice !== null ? `${formatUsd(p.fixedPrice)} / ${t('call')}` : '—'}
                    </div>
                  ) : (
                    <div className='mt-2 grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-2 text-center'>
                      <div>
                        <div className='text-muted-foreground text-[10px]'>{t('Input / 1M')}</div>
                        <div className='mt-0.5 font-mono text-xs'>{formatPricePerMillion(p.input)}</div>
                      </div>
                      <div>
                        <div className='text-muted-foreground text-[10px]'>{t('Output / 1M')}</div>
                        <div className='mt-0.5 font-mono text-xs'>{formatPricePerMillion(p.output)}</div>
                      </div>
                      <div>
                        <div className='text-muted-foreground text-[10px]'>{t('Cache read / 1M')}</div>
                        <div className='mt-0.5 font-mono text-xs'>{formatPricePerMillion(p.cache)}</div>
                      </div>
                    </div>
                  )}
                  <div className='mt-2 flex flex-wrap items-center gap-1'>
                    <GroupChips groups={model.enable_groups ?? []} />
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

function GroupChips({ groups }: { groups: string[] }) {
  if (!groups || groups.length === 0) return <span className='text-muted-foreground text-xs'>—</span>
  return (
    <div className='flex flex-wrap gap-1'>
      {groups.slice(0, 4).map((group) => (
        <span
          key={group}
          className='bg-muted text-muted-foreground inline-flex rounded px-1.5 py-0.5 text-[11px]'
        >
          {group}
        </span>
      ))}
      {groups.length > 4 && (
        <span className='text-muted-foreground text-[11px]'>+{groups.length - 4}</span>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Groups                                                              */
/* ------------------------------------------------------------------ */

function GroupsTab({ query }: { query: ReturnType<typeof useQuery<UpstreamGroup[]>> }) {
  const { t } = useTranslation()
  const groups = query.data ?? []

  return (
    <div className='grid gap-4'>
      <div>
        <div className='text-sm font-semibold'>{t('Groups')}</div>
        <div className='text-muted-foreground text-xs'>
          {t('Group multipliers applied to upstream model pricing.')}
        </div>
      </div>
      {query.isLoading ? (
        <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className='h-28' />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorBox message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={<Boxes className='size-4.5' />}
          title={t('No groups available')}
          description={t(
            'This upstream platform routes traffic per key and has no group settings.'
          )}
        />
      ) : (
        <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
          {groups.map((group) => (
            <div
              key={String(group.id)}
              className='bg-card hover:border-primary/30 rounded-xl border p-4 transition-colors'
            >
              <div className='flex items-center justify-between gap-2'>
                <div className='flex min-w-0 items-center gap-2'>
                  <span className='bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg'>
                    <Layers className='size-4' />
                  </span>
                  <span className='truncate font-medium'>{group.name}</span>
                </div>
                <span className='bg-muted shrink-0 rounded-md px-1.5 py-0.5 font-mono text-xs font-medium'>
                  ×{scalarText(group.rate_multiplier) || '1'}
                </span>
              </div>
              {group.description && (
                <p className='text-muted-foreground mt-2.5 text-xs leading-relaxed'>
                  {group.description}
                </p>
              )}
              {group.custom_multiplier != null && (
                <div className='text-muted-foreground mt-2 text-[11px]'>
                  {t('Custom multiplier')}: <span className='font-mono'>{scalarText(group.custom_multiplier)}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Usage & logs                                                        */
/* ------------------------------------------------------------------ */

function UsageTab({
  account,
  quotaUnit,
  refreshTick,
}: {
  account: UpstreamAccount
  quotaUnit: number
  refreshTick: number
}) {
  const { t } = useTranslation()
  const searchParams = route.useSearch()
  const navigate = route.useNavigate()
  const period: Period = searchParams.period ?? 'today'
  const page = searchParams.page ?? 1
  const [draftModel, setDraftModel] = useState(searchParams.model ?? '')
  const [draftToken, setDraftToken] = useState(searchParams.token ?? '')
  const [draftGroup, setDraftGroup] = useState(searchParams.group ?? '')
  const [draftType, setDraftType] = useState(searchParams.type || '__all__')
  const applied = useMemo<UpstreamLogParams>(
    () => ({
      page: 1,
      page_size: 20,
      model_name: searchParams.model || undefined,
      token_name: searchParams.token || undefined,
      group: searchParams.group || undefined,
      type: searchParams.type || undefined,
    }),
    [searchParams.model, searchParams.token, searchParams.group, searchParams.type]
  )

  const updateSearch = (
    patch: Partial<{ period: Period; page: number | undefined; model: string | undefined; token: string | undefined; group: string | undefined; type: string | undefined }>
  ) => {
    navigate({
      to: '/upstream-accounts',
      search: { ...searchParams, ...patch },
      replace: true,
    })
  }

  useEffect(() => {
    setDraftModel(searchParams.model ?? '')
    setDraftToken(searchParams.token ?? '')
    setDraftGroup(searchParams.group ?? '')
    setDraftType(searchParams.type || '__all__')
  }, [account.id, searchParams.model, searchParams.token, searchParams.group, searchParams.type])

  const usageQuery = useQuery({
    queryKey: ['upstream', account.id, 'usage', period, refreshTick],
    queryFn: () => unwrap(getUpstreamUsage(account.id, period)),
    staleTime: 15_000,
    retry: false,
  })

  const logsQuery = useQuery({
    queryKey: ['upstream', account.id, 'logs', applied, page, period, refreshTick],
    queryFn: () => {
      const end = Math.floor(Date.now() / 1000)
      let start = end
      if (period === 'today') {
        const midnight = new Date()
        midnight.setHours(0, 0, 0, 0)
        start = Math.floor(midnight.getTime() / 1000)
      } else {
        start = end - (period === '7d' ? 7 : 30) * 86400
      }
      return unwrap(
        getUpstreamLogs(account.id, {
          ...applied,
          page,
          page_size: 20,
          start_timestamp: start,
          end_timestamp: end,
        })
      )
    },
    staleTime: 10_000,
    retry: false,
  })

  const stats = usageQuery.data
  const unit = stats?.quota_unit && stats.quota_unit > 0 ? stats.quota_unit : quotaUnit
  const logs = logsQuery.data?.items ?? []
  const total = logsQuery.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / 20))

  const applyFilters = () => {
    updateSearch({
      page: 1,
      model: draftModel.trim() || undefined,
      token: draftToken.trim() || undefined,
      group: draftGroup.trim() || undefined,
      type: draftType === '__all__' ? undefined : draftType,
    })
  }

  const resetFilters = () => {
    setDraftModel('')
    setDraftToken('')
    setDraftGroup('')
    setDraftType('__all__')
    updateSearch({
      page: 1,
      model: undefined,
      token: undefined,
      group: undefined,
      type: undefined,
    })
  }

  return (
    <div className='grid gap-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div>
          <div className='text-sm font-semibold'>{t('Usage')}</div>
          <div className='text-muted-foreground text-xs'>
            {t('Upstream usage summary and request logs.')}
          </div>
        </div>
        <div className='bg-muted inline-flex w-fit items-center rounded-lg p-0.5'>
          {(['today', '7d', '30d'] as const).map((item) => (
            <button
              key={item}
              type='button'
              onClick={() => updateSearch({ period: item, page: 1 })}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-all',
                period === item
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {item === 'today' ? t('Today') : item === '7d' ? t('7 days') : t('30 days')}
            </button>
          ))}
        </div>
      </div>

      {usageQuery.isLoading ? (
        <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className='h-24' />
          ))}
        </div>
      ) : usageQuery.isError ? (
        <ErrorBox message={errorMessage(usageQuery.error)} onRetry={() => usageQuery.refetch()} />
      ) : (
        <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
          <StatCard
            label={t('Consumed')}
            icon={<TrendingUp className='size-3.5' />}
            value={formatQuota(stats?.quota ?? stats?.cost, unit)}
          />
          <StatCard
            label={t('Requests')}
            icon={<Activity className='size-3.5' />}
            value={formatNumber(stats?.request_count)}
          />
          <StatCard
            label={t('RPM / TPM')}
            icon={<LayoutDashboard className='size-3.5' />}
            value={
              <span className='text-base'>
                {formatNumber(stats?.rpm, 1)} <span className='text-muted-foreground text-xs'>/</span>{' '}
                {formatCompactNumber(stats?.tpm)}
              </span>
            }
          />
          <StatCard
            label={t('Tokens')}
            icon={<Server className='size-3.5' />}
            value={
              stats?.total_tokens != null || stats?.prompt_tokens != null || stats?.completion_tokens != null ? (
                <span className='text-base'>
                  {formatCompactNumber(stats?.total_tokens ?? (toNumber(stats?.prompt_tokens) ?? 0) + (toNumber(stats?.completion_tokens) ?? 0))}
                </span>
              ) : (
                '—'
              )
            }
            hint={
              stats?.prompt_tokens != null || stats?.completion_tokens != null
                ? `${formatCompactNumber(stats?.prompt_tokens)} + ${formatCompactNumber(stats?.completion_tokens)}`
                : undefined
            }
          />
        </div>
      )}

      <div className='grid gap-3'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <span className='text-sm font-semibold'>{t('Usage Logs')}</span>
            <span className='bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 text-[11px]'>
              {formatNumber(total)}
            </span>
          </div>
        </div>

        <div className='grid gap-2 rounded-xl border p-3'>
          <div className='grid gap-2 sm:grid-cols-2 lg:grid-cols-4'>
            <div className='relative'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
              <Input
                value={draftModel}
                onChange={(e) => setDraftModel(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
                placeholder={t('Model name')}
                className='h-9 pl-8'
              />
            </div>
            <Select value={draftType} onValueChange={(value) => setDraftType(value ?? '__all__')}>
              <SelectTrigger className='h-9 w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='__all__'>{t('All types')}</SelectItem>
                <SelectItem value='1'>{t('Top-up')}</SelectItem>
                <SelectItem value='2'>{t('Consume')}</SelectItem>
                <SelectItem value='3'>{t('Manage')}</SelectItem>
                <SelectItem value='4'>{t('System')}</SelectItem>
                <SelectItem value='5'>{t('Error')}</SelectItem>
                <SelectItem value='6'>{t('Refund')}</SelectItem>
                <SelectItem value='7'>{t('Login')}</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={draftToken}
              onChange={(e) => setDraftToken(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
              placeholder={t('Token name')}
              className='h-9'
            />
            <Input
              value={draftGroup}
              onChange={(e) => setDraftGroup(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
              placeholder={t('Group')}
              className='h-9'
            />
          </div>
          <div className='flex items-center gap-2'>
            <Button type='button' size='sm' className='h-8 flex-1 gap-1.5 sm:flex-none' onClick={applyFilters}>
              <Search className='size-3.5' />
              {t('Search')}
            </Button>
            <Button type='button' size='sm' variant='outline' className='h-8 flex-1 sm:flex-none' onClick={resetFilters}>
              {t('Reset')}
            </Button>
          </div>
        </div>

        {logsQuery.isLoading ? (
          <div className='grid gap-2'>
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className='h-14' />
            ))}
          </div>
        ) : logsQuery.isError ? (
          <ErrorBox message={errorMessage(logsQuery.error)} onRetry={() => logsQuery.refetch()} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={<Activity className='size-4.5' />}
            title={t('No usage logs')}
            description={t('No records match the current period and filters.')}
          />
        ) : (
          <>
            <div className='hidden overflow-hidden rounded-xl border md:block'>
              <div className='overflow-x-auto'>
                <table className='w-full text-sm'>
                  <thead className='bg-muted/40 text-muted-foreground text-xs'>
                    <tr>
                      <th className='px-3 py-2.5 text-left font-medium'>{t('Time')}</th>
                      <th className='px-3 py-2.5 text-left font-medium'>{t('Type')}</th>
                      <th className='px-3 py-2.5 text-left font-medium'>{t('Model')}</th>
                      <th className='px-3 py-2.5 text-right font-medium'>{t('Tokens')}</th>
                      <th className='px-3 py-2.5 text-right font-medium'>{t('Cost')}</th>
                      <th className='px-3 py-2.5 text-left font-medium'>{t('Key / Group')}</th>
                      <th className='px-3 py-2.5 text-right font-medium'>{t('Duration')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log, index) => (
                      <tr key={`${scalarText(log.id) || index}`} className='hover:bg-muted/30 border-t transition-colors'>
                        <td className='text-muted-foreground px-3 py-2.5 text-xs whitespace-nowrap'>
                          {formatTimestampShort(log.created_at)}
                        </td>
                        <td className='px-3 py-2.5'>
                          <LogTypeBadge value={log.type} />
                        </td>
                        <td className='max-w-56 px-3 py-2.5'>
                          <div className='truncate font-medium'>{log.model_name || '—'}</div>
                          {log.content && (
                            <div className='text-muted-foreground mt-0.5 truncate text-[11px]' title={log.content}>
                              {log.content}
                            </div>
                          )}
                        </td>
                        <td className='px-3 py-2.5 text-right font-mono text-xs whitespace-nowrap'>
                          {log.prompt_tokens || 0} / {log.completion_tokens || 0}
                        </td>
                        <td className='px-3 py-2.5 text-right font-mono text-xs whitespace-nowrap'>
                          {log.quota != null
                            ? formatQuota(log.quota, unit)
                            : log.cost != null
                              ? formatQuota(log.cost, unit)
                              : '—'}
                        </td>
                        <td className='text-muted-foreground max-w-44 px-3 py-2.5 text-xs'>
                          <div className='truncate'>{log.token_name || log.key_name || '—'}</div>
                          <div className='truncate text-[11px]'>{log.group || ''}</div>
                        </td>
                        <td className='text-muted-foreground px-3 py-2.5 text-right font-mono text-xs whitespace-nowrap'>
                          {log.duration_ms != null ? formatDuration(log.duration_ms) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className='grid gap-2 md:hidden'>
              {logs.map((log, index) => (
                <div key={`${scalarText(log.id) || index}`} className='bg-card rounded-xl border p-3'>
                  <div className='flex items-start justify-between gap-2'>
                    <div className='min-w-0'>
                      <div className='truncate text-sm font-medium'>{log.model_name || '—'}</div>
                      <div className='text-muted-foreground mt-0.5 text-[11px]'>
                        {formatTimestampShort(log.created_at)}
                      </div>
                    </div>
                    <LogTypeBadge value={log.type} />
                  </div>
                  <div className='mt-2 grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-2 text-center text-xs'>
                    <div>
                      <div className='text-muted-foreground text-[10px]'>{t('Tokens')}</div>
                      <div className='mt-0.5 font-mono'>
                        {log.prompt_tokens || 0} / {log.completion_tokens || 0}
                      </div>
                    </div>
                    <div>
                      <div className='text-muted-foreground text-[10px]'>{t('Cost')}</div>
                      <div className='mt-0.5 font-mono'>
                        {log.quota != null
                          ? formatQuota(log.quota, unit)
                          : log.cost != null
                            ? formatQuota(log.cost, unit)
                            : '—'}
                      </div>
                    </div>
                    <div>
                      <div className='text-muted-foreground text-[10px]'>{t('Duration')}</div>
                      <div className='mt-0.5 font-mono'>
                        {log.duration_ms != null ? formatDuration(log.duration_ms) : '—'}
                      </div>
                    </div>
                  </div>
                  {(log.token_name || log.key_name || log.group) && (
                    <div className='text-muted-foreground mt-2 flex flex-wrap items-center gap-1 text-[11px]'>
                      {(log.token_name || log.key_name) && (
                        <span className='bg-muted rounded px-1.5 py-0.5'>
                          {log.token_name || log.key_name}
                        </span>
                      )}
                      {log.group && (
                        <span className='bg-muted rounded px-1.5 py-0.5'>{log.group}</span>
                      )}
                    </div>
                  )}
                  {log.content && (
                    <div className='text-muted-foreground mt-2 line-clamp-2 text-[11px] leading-relaxed'>
                      {log.content}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}

        <div className='flex items-center justify-between gap-2'>
          <div className='text-muted-foreground text-xs'>
            {t('Page {{page}} of {{total}}', { page, total: totalPages })}
          </div>
          <div className='flex items-center gap-1.5'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1'
              disabled={page <= 1 || logsQuery.isFetching}
              onClick={() => updateSearch({ page: Math.max(1, page - 1) })}
            >
              <ChevronLeft className='size-3.5' />
              {t('Previous')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1'
              disabled={page >= totalPages || logsQuery.isFetching || total === 0}
              onClick={() => updateSearch({ page: Math.min(totalPages, page + 1) })}
            >
              {t('Next')}
              <ChevronRight className='size-3.5' />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function eventTypeLabel(event: UpstreamModelEvent, t: (key: string) => string): string {
  switch (event.event_type) {
    case 'model_added':
      return t('Model added')
    case 'model_removed':
      return t('Model removed')
    case 'price_increased':
      return t('Price increased')
    case 'price_decreased':
      return t('Price decreased')
    default:
      return event.event_type
  }
}

function eventFieldLabel(field: string, t: (key: string) => string): string {
  switch (field) {
    case 'input':
      return t('Input')
    case 'output':
      return t('Output')
    case 'cache':
      return t('Cache read')
    case 'fixed':
      return t('Per call')
    default:
      return field || '—'
  }
}

function parseEventGroups(details?: string): string[] {
  if (!details) return []
  try {
    const parsed = JSON.parse(details) as { groups?: unknown }
    return Array.isArray(parsed.groups)
      ? parsed.groups.map((item) => String(item)).filter(Boolean)
      : []
  } catch {
    return []
  }
}

function ModelPriceValue({ field, value }: { field: string; value: number }) {
  const { t } = useTranslation()
  if (field === 'fixed') return <span>{formatUsd(value)} / {t('call')}</span>
  return <span>{formatPricePerMillion(value)}</span>
}

function ChangesTab({
  account,
  refreshTick,
}: {
  account: UpstreamAccount
  refreshTick: number
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [days, setDays] = useState(30)
  const [eventType, setEventType] = useState('__all__')
  const [page, setPage] = useState(1)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    setPage(1)
  }, [account.id, days, eventType])

  const changesQuery = useQuery({
    queryKey: ['upstream', account.id, 'model-changes', days, eventType, page, refreshTick],
    queryFn: () =>
      unwrap(
        getUpstreamModelChanges(account.id, {
          days,
          page,
          page_size: 20,
          event_type: eventType === '__all__' ? undefined : eventType,
        })
      ),
    staleTime: 15_000,
    retry: false,
  })

  const data = changesQuery.data
  const counts: UpstreamModelChangeCounts = data?.counts ?? {
    added: 0,
    removed: 0,
    price_up: 0,
    price_down: 0,
  }
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / 20))

  const handleCheck = async () => {
    setChecking(true)
    try {
      const res = await checkUpstreamModelChanges(account.id)
      if (!res?.success) throw new Error(res?.message || t('Failed to check model changes'))
      const result = res.data
      if (!result) {
        toast.success(t('No model changes detected'))
      } else if (result.baseline) {
        toast.success(t('Model baseline saved'))
      } else if ((result?.events?.length ?? 0) > 0) {
        toast.success(
          t('Detected {{count}} model changes', { count: result.events.length })
        )
      } else {
        toast.success(t('No model changes detected'))
      }
      queryClient.invalidateQueries({ queryKey: ['upstream', account.id, 'model-changes'] })
      queryClient.invalidateQueries({ queryKey: ['upstream', account.id, 'model-changes-summary'] })
      queryClient.invalidateQueries({ queryKey: ['upstream', account.id, 'models'] })
      queryClient.invalidateQueries({ queryKey: ['upstream-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['upstream-dashboard'] })
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className='grid gap-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div>
          <div className='text-sm font-semibold'>{t('Model Changes')}</div>
          <div className='text-muted-foreground text-xs'>
            {t('Track model additions, removals and per-group price changes.')}
          </div>
        </div>
        <Button
          type='button'
          size='sm'
          variant='outline'
          className='h-8 w-full gap-1.5 sm:w-auto'
          onClick={handleCheck}
          disabled={checking}
        >
          <RefreshCw className={cn('size-3.5', checking && 'animate-spin')} />
          {t('Check now')}
        </Button>
      </div>

      <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
        <StatCard
          label={t('Models added')}
          value={formatNumber(counts.added)}
          icon={<TrendingUp className='size-3.5 text-emerald-600' />}
        />
        <StatCard
          label={t('Models removed')}
          value={formatNumber(counts.removed)}
          icon={<TrendingDown className='size-3.5 text-destructive' />}
        />
        <StatCard
          label={t('Price increases')}
          value={formatNumber(counts.price_up)}
          icon={<TrendingUp className='size-3.5 text-rose-600' />}
        />
        <StatCard
          label={t('Price decreases')}
          value={formatNumber(counts.price_down)}
          icon={<TrendingDown className='size-3.5 text-emerald-600' />}
        />
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <div className='bg-muted inline-flex items-center rounded-lg p-0.5'>
          {[
            { value: 7, label: t('7 days') },
            { value: 30, label: t('30 days') },
            { value: 90, label: t('90 days') },
            { value: 0, label: t('All time') },
          ].map((item) => (
            <button
              key={item.value}
              type='button'
              onClick={() => setDays(item.value)}
              className={cn(
                'rounded-md px-2.5 py-1.5 text-xs font-medium transition-all',
                days === item.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <Select value={eventType} onValueChange={(value) => setEventType(value ?? '__all__')}>
          <SelectTrigger className='h-8 w-40'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='__all__'>{t('All changes')}</SelectItem>
            <SelectItem value='model_added'>{t('Model added')}</SelectItem>
            <SelectItem value='model_removed'>{t('Model removed')}</SelectItem>
            <SelectItem value='price_increased'>{t('Price increased')}</SelectItem>
            <SelectItem value='price_decreased'>{t('Price decreased')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {changesQuery.isLoading ? (
        <div className='grid gap-2'>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className='h-16' />
          ))}
        </div>
      ) : changesQuery.isError ? (
        <ErrorBox message={errorMessage(changesQuery.error)} onRetry={() => changesQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className='size-4.5' />}
          title={t('No model changes recorded')}
          description={t(
            'The first check saves a baseline. New model additions, removals and per-group price changes will appear here.'
          )}
        />
      ) : (
        <div className='grid gap-2'>
          {items.map((event) => {
            const isPrice = event.event_type === 'price_increased' || event.event_type === 'price_decreased'
            const groups = parseEventGroups(event.details)
            return (
              <div key={event.id} className='bg-card rounded-xl border p-3'>
                <div className='flex flex-wrap items-center gap-1.5'>
                  <span
                    className={cn(
                      'inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-medium',
                      event.event_type === 'model_added'
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : event.event_type === 'model_removed'
                          ? 'bg-destructive/10 text-destructive'
                          : event.event_type === 'price_increased'
                            ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    )}
                  >
                    {eventTypeLabel(event, t)}
                  </span>
                  <span className='font-mono text-sm font-medium'>{event.model_name}</span>
                  {event.group_name && (
                    <span className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]'>
                      {t('Group')}: {event.group_name}
                    </span>
                  )}
                  {isPrice && (
                    <span className='inline-flex items-center gap-1.5 text-xs'>
                      <span className='text-muted-foreground'>{eventFieldLabel(event.field, t)}</span>
                      <span className='font-mono line-through opacity-60'>
                        <ModelPriceValue field={event.field} value={event.old_value} />
                      </span>
                      <span className='text-muted-foreground'>→</span>
                      <span className='font-mono font-medium'>
                        <ModelPriceValue field={event.field} value={event.new_value} />
                      </span>
                    </span>
                  )}
                </div>
                {!isPrice && groups.length > 0 && (
                  <div className='mt-1.5 flex flex-wrap gap-1'>
                    {groups.map((group) => (
                      <span
                        key={group}
                        className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]'
                      >
                        {group || t('Default')}
                      </span>
                    ))}
                  </div>
                )}
                <div className='text-muted-foreground mt-1.5 text-[11px]'>
                  {formatTimestamp(event.detected_at)}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className='flex items-center justify-between gap-2'>
        <div className='text-muted-foreground text-xs'>
          {t('Page {{page}} of {{total}}', { page, total: totalPages })}
        </div>
        <div className='flex items-center gap-1.5'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 gap-1'
            disabled={page <= 1 || changesQuery.isFetching}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className='size-3.5' />
            {t('Previous')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 gap-1'
            disabled={page >= totalPages || changesQuery.isFetching || total === 0}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            {t('Next')}
            <ChevronRight className='size-3.5' />
          </Button>
        </div>
      </div>
    </div>
  )
}

function LogTypeBadge({ value }: { value: unknown }) {
  const { t } = useTranslation()
  const num = toNumber(value)
  const tone =
    num === 2
      ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
      : num === 1 || num === 6
        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
        : num === 5 || num === 8
          ? 'bg-destructive/10 text-destructive'
          : 'bg-muted text-muted-foreground'
  return (
    <span className={cn('inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap', tone)}>
      {t(logTypeKey(value))}
    </span>
  )
}

export type { UpstreamLogEntry, UpstreamAccount }
