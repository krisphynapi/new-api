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
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coins,
  Gift,
  Globe,
  Info,
  Loader2,
  MoonStar,
  RefreshCw,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Trophy,
  Users,
  Wheat,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIsAdmin } from '@/hooks/use-admin'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

import {
  claimRiceTask,
  getRiceGlobalStats,
  getRiceLeaderboard,
  getRiceModelUsage,
  getRiceMyStats,
  getRiceTasks,
  type RiceLeaderboardItem,
  type RiceTask,
} from './api'

type RiceTab = 'overview' | 'invite' | 'rules'

export function fmt(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0M'
  if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T'
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  const decimals = n >= 100_000 ? 2 : n >= 1_000 ? 3 : 6
  return (n / 1e6).toFixed(decimals) + 'M'
}

/** 规则展示用「亿」单位，更符合中文习惯。 */
export function fmtE(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 1e8) return (n / 1e8).toFixed(2) + '亿'
  return fmt(n)
}

/** 按剩余比例返回进度条颜色：充足绿、偏低黄、临界红。 */
export function remainingColor(pctRemaining: number): string {
  if (pctRemaining > 50) return 'bg-emerald-500'
  if (pctRemaining > 20) return 'bg-amber-500'
  return 'bg-red-500'
}

function toPct(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0
  return Math.max(0, Math.min(100, (part / total) * 100))
}

export function Rice() {
  const { t, i18n } = useTranslation()
  const isAdmin = useIsAdmin()
  const navigate = useNavigate()
  const { status } = useStatus()
  const [manualRefreshing, setManualRefreshing] = useState(false)
  const [activeTab, setActiveTab] = useState<RiceTab>('overview')
  const [rankingMetric, setRankingMetric] = useState<'tokens' | 'requests'>(
    'tokens'
  )
  const isZh = i18n.language.startsWith('zh')
  const fmtRule = isZh ? fmtE : fmt

  const checkinQQOnly = status?.checkin_qq_only === true
  const checkinQQGroupUrl =
    typeof status?.checkin_qq_group_url === 'string'
      ? status.checkin_qq_group_url
      : ''

  const myQuery = useQuery({
    queryKey: ['rice', 'me'],
    queryFn: getRiceMyStats,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  })
  const globalQuery = useQuery({
    queryKey: ['rice', 'global'],
    queryFn: getRiceGlobalStats,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  })
  const modelQuery = useQuery({
    queryKey: ['rice', 'models'],
    queryFn: getRiceModelUsage,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  })
  const leaderboardQuery = useQuery({
    queryKey: ['rice', 'leaderboard'],
    queryFn: () => getRiceLeaderboard(12),
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
  })

  const qc = useQueryClient()
  const tasksQuery = useQuery({
    queryKey: ['rice', 'tasks'],
    queryFn: getRiceTasks,
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
  })
  const claimTask = useMutation({
    mutationFn: (key: string) => claimRiceTask(key),
    onSuccess: (data) => {
      toast.success(
        `${t('Task reward claimed')} · +${fmtRule(data.reward_tokens)}`
      )
      void qc.invalidateQueries({ queryKey: ['rice'] })
    },
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    },
  })

  const my = myQuery.data
  const global = globalQuery.data
  const settings = my?.settings
  const models = modelQuery.data ?? []
  const leaderboard = leaderboardQuery.data?.items ?? []
  const leaderboardMe = leaderboardQuery.data?.me ?? null
  const leaderboardMax = Math.max(
    1,
    ...leaderboard.map((item) => item.used_tokens)
  )
  const maxModelRankingValue = Math.max(
    1,
    ...models.map((model) =>
      rankingMetric === 'tokens' ? model.tokens : model.requests
    )
  )

  const refreshAll = async () => {
    setManualRefreshing(true)
    try {
      await Promise.all([
        myQuery.refetch(),
        globalQuery.refetch(),
        modelQuery.refetch(),
        leaderboardQuery.refetch(),
        tasksQuery.refetch(),
      ])
    } finally {
      setManualRefreshing(false)
    }
  }

  // 进度条按“已用/总量”展示长度，颜色按“剩余比例”决定。
  const todayUsedPct = toPct(my?.today.used_tokens ?? 0, my?.today.limit_tokens ?? 0)
  const todayRemainPct = 100 - todayUsedPct
  const globalUsedPct = toPct(global?.used_tokens ?? 0, global?.total_tokens ?? 0)
  const globalRemainPct = 100 - globalUsedPct
  const permanentRemaining = my?.permanent.remaining_tokens ?? 0
  const permanentUsed = my?.permanent.used_tokens ?? 0
  const permanentTotal = permanentRemaining + permanentUsed
  const permanentUsedPct = toPct(permanentUsed, permanentTotal)
  const permanentRemainPct = 100 - permanentUsedPct
  const siteCapConfigured = (settings?.site_total_cap_tokens ?? 0) > 0

  const sortedModels = [...models].sort((a, b) =>
    rankingMetric === 'tokens' ? b.tokens - a.tokens : b.requests - a.requests
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span>{t('Rice')}</span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          onClick={refreshAll}
          disabled={manualRefreshing}
        >
          <RefreshCw
            className={cn('me-1.5 size-4', manualRefreshing && 'animate-spin')}
          />
          {t('Refresh')}
        </Button>
        {isAdmin && (
          <Button
            variant='outline'
            size='sm'
            onClick={() => navigate({ to: '/rice/admin' })}
          >
            <Settings2 className='me-1.5 size-4' />
            {t('Rice Settings')}
          </Button>
        )}
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-5xl flex-col gap-4 pb-4'>
          {/* 额度总览：全站总池在上，个人每日 + 永久额度在下，同属一块平面面板 */}
          <section className='overflow-hidden rounded-md border bg-card'>
            <div className='flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-3 sm:px-5'>
              <div className='flex min-w-0 items-center gap-2.5'>
                <span className='flex size-8 shrink-0 items-center justify-center rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'>
                  <Wheat className='size-4' />
                </span>
                <div className='min-w-0'>
                  <div className='text-sm font-semibold'>
                    {t('Free quota for the Rice group')}
                  </div>
                  <div className='text-muted-foreground mt-0.5 text-[11px]'>
                    {t('Your daily rice')} · {t('Daily reset')}
                  </div>
                </div>
              </div>
              <Badge variant='outline' className='gap-1 rounded font-normal'>
                <CalendarClock className='size-3' />
                {t('Resets daily at 0:00 Shanghai time')}
              </Badge>
            </div>

            {/* 全站总池：限制与进度条放最上面，一眼看到池子还剩多少 */}
            <div className='border-b px-4 py-4 sm:px-5 sm:py-5'>
              <div className='flex flex-wrap items-end justify-between gap-x-6 gap-y-2'>
                <div className='min-w-0'>
                  <div className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                    <Globe className='size-3.5' />
                    {t('Site rice pool')}
                  </div>
                  <div className='mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5'>
                    <AnimatedNumber
                      value={global?.remaining_tokens ?? 0}
                      className='text-2xl font-bold tracking-tight tabular-nums sm:text-3xl'
                    />
                    <span className='text-muted-foreground text-xs'>
                      {t('Remaining')}
                    </span>
                    <span className='text-muted-foreground ms-1 text-xs tabular-nums'>
                      / {fmt(global?.total_tokens ?? 0)}
                    </span>
                  </div>
                </div>
                <div className='flex shrink-0 items-center gap-4 text-xs sm:gap-6'>
                  <div>
                    <div className='text-muted-foreground'>{t('Used')}</div>
                    <div className='mt-0.5 font-semibold tabular-nums'>
                      {fmt(global?.used_tokens ?? 0)}
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground'>
                      {t('Pool limit')}
                    </div>
                    <div className='mt-0.5 font-semibold tabular-nums'>
                      {fmt(global?.total_tokens ?? 0)}
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground'>
                      {t('Used rate')}
                    </div>
                    <div className='mt-0.5 font-semibold tabular-nums'>
                      {globalUsedPct.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </div>
              <RiceBar
                className='mt-3 h-2'
                value={globalUsedPct}
                remainingPct={globalRemainPct}
              />
              <div className='text-muted-foreground mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]'>
                <span>
                  {siteCapConfigured
                    ? `${t('Site total grant cap')} ${fmt(global?.total_tokens ?? 0)}`
                    : `${t('Sum of today’s daily quotas')} ${fmt(global?.total_tokens ?? 0)}`}
                </span>
                <span>{t('Shared by all Rice users today')}</span>
              </div>
            </div>

            {/* 个人额度：每日额度 + 永久额度 */}
            <div className='grid md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]'>
              <div className='min-w-0 px-4 py-4 sm:px-5 sm:py-5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='text-sm font-semibold'>
                    {t('Your daily rice')}
                  </div>
                  <span className='text-muted-foreground text-[11px] tabular-nums'>
                    {t('Of daily limit')} {fmt(my?.today.limit_tokens ?? 0)}
                  </span>
                </div>
                <div className='mt-3 flex flex-wrap items-end gap-x-2 gap-y-1'>
                  <AnimatedNumber
                    value={my?.today.remaining_tokens ?? 0}
                    className='text-3xl font-bold tracking-tight break-all text-emerald-600 tabular-nums sm:text-4xl dark:text-emerald-400'
                  />
                  <span className='text-muted-foreground pb-1 text-xs'>
                    tokens · {t('Today Remaining')}
                  </span>
                </div>
                <div className='mt-3 space-y-1.5'>
                  <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                    <span className='text-muted-foreground tabular-nums'>
                      {t('Used')} {fmt(my?.today.used_tokens ?? 0)} /{' '}
                      {fmt(my?.today.limit_tokens ?? 0)}
                    </span>
                    <span className='text-muted-foreground tabular-nums'>
                      {todayUsedPct.toFixed(1)}%
                    </span>
                  </div>
                  <RiceBar value={todayUsedPct} remainingPct={todayRemainPct} />
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px]'>
                    <span className='inline-flex items-center gap-1'>
                      <Clock className='size-3' />
                      {t('Resets daily at 0:00 Shanghai time')}
                    </span>
                  </div>
                </div>

                {settings?.require_checkin && (
                  <div
                    className={cn(
                      'mt-3 flex flex-col gap-1.5 rounded border px-3 py-2.5 text-xs',
                      my?.checked_in_today
                        ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400'
                        : 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400'
                    )}
                  >
                    <div className='flex items-start gap-2'>
                      <AlertTriangle className='mt-0.5 size-3.5 shrink-0' />
                      <span>
                        {my?.checked_in_today
                          ? t('Check-in requirement satisfied for today.')
                          : checkinQQOnly
                            ? t(
                                'Rice requires a check-in today. Bind QQ, then send /签到 in the QQ group.'
                              )
                            : t(
                                'Rice requires a check-in today. Complete it in Profile → Daily Check-in.'
                              )}
                      </span>
                    </div>
                    {!my?.checked_in_today && (
                      <div className='ps-5.5 text-[11px] leading-relaxed opacity-85'>
                        {t(
                          'Night grace: between 00:00 and 10:00 Shanghai time, tasks keep running with yesterday\'s check-in as long as quota remains. Just finish today\'s check-in before 10:00.',
                        )}
                      </div>
                    )}
                    {!my?.checked_in_today && (
                      <div className='flex flex-wrap items-center gap-x-3 gap-y-1 ps-5.5'>
                        {checkinQQOnly ? (
                          <>
                            <Link
                              to='/security'
                              className='font-medium underline-offset-4 hover:underline'
                            >
                              {t('Go to bind QQ')}
                            </Link>
                            {checkinQQGroupUrl ? (
                              <a
                                href={checkinQQGroupUrl}
                                target='_blank'
                                rel='noopener noreferrer'
                                className='font-medium underline-offset-4 hover:underline'
                              >
                                {t('Go to QQ group')}
                              </a>
                            ) : null}
                            <code className='bg-background/70 rounded-sm px-1.5 py-0.5 font-mono'>
                              /签到
                            </code>
                          </>
                        ) : (
                          <Link
                            to='/profile'
                            className='font-medium underline-offset-4 hover:underline'
                          >
                            {t('Go to check in')}
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className='min-w-0 border-t px-4 py-4 sm:px-5 sm:py-5 md:border-s md:border-t-0'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5 text-sm font-semibold'>
                    <Coins className='size-4 text-amber-600 dark:text-amber-400' />
                    {t('Permanent Quota')}
                  </div>
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Never resets')}
                  </span>
                </div>
                <div className='mt-3 flex flex-wrap items-end gap-x-2 gap-y-1'>
                  <AnimatedNumber
                    value={permanentRemaining}
                    className='text-2xl font-bold tracking-tight break-all tabular-nums sm:text-3xl'
                  />
                  <span className='text-muted-foreground pb-1 text-xs'>
                    tokens
                  </span>
                </div>
                <div className='mt-3 space-y-1.5'>
                  <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                    <span className='text-muted-foreground tabular-nums'>
                      {t('Used')} {fmt(permanentUsed)} / {fmt(permanentTotal)}
                    </span>
                    <span className='text-muted-foreground tabular-nums'>
                      {permanentUsedPct.toFixed(1)}%
                    </span>
                  </div>
                  <RiceBar
                    value={permanentUsedPct}
                    remainingPct={permanentRemainPct}
                  />
                  <div className='text-muted-foreground pt-1 text-[11px]'>
                    {t('Invite and task rewards never expire')}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as RiceTab)}
            className='gap-4'
          >
            <TabsList className='w-full justify-start rounded-md border bg-muted/30 p-1 sm:w-fit'>
              <TabsTrigger value='overview'>{t('Overview')}</TabsTrigger>
              <TabsTrigger value='invite'>{t('Invite Info')}</TabsTrigger>
              <TabsTrigger value='rules'>{t('How Rice works')}</TabsTrigger>
            </TabsList>

            <TabsContent value='overview' className='space-y-4'>
              {/* 蹬神榜：每日 Rice 消耗最多的用户 */}
              <section className='overflow-hidden rounded-md border bg-card'>
                <PanelHeader
                  icon={<Trophy className='size-4 text-amber-500' />}
                  title={t('Rice leaderboard')}
                  description={t(
                    'Top users by today’s Rice usage · resets daily at 0:00'
                  )}
                  action={
                    <Badge
                      variant='secondary'
                      className='rounded font-normal'
                    >
                      {t('Today')}
                    </Badge>
                  }
                />
                {leaderboardQuery.isLoading ? (
                  <div className='text-muted-foreground flex items-center gap-2 px-4 py-6 text-xs sm:px-5'>
                    <Loader2 className='size-3.5 animate-spin' />
                    {t('Loading...')}
                  </div>
                ) : leaderboard.length === 0 ? (
                  <div className='text-muted-foreground flex flex-col items-center justify-center gap-2 py-8 text-sm'>
                    <Trophy className='size-5 opacity-40' />
                    {t('No one has eaten rice today yet')}
                  </div>
                ) : (
                  <div className='divide-y px-4 sm:px-5'>
                    {leaderboard.map((item) => (
                      <LeaderboardRow
                        key={`${item.rank}-${item.name}`}
                        item={item}
                        maxTokens={leaderboardMax}
                      />
                    ))}
                  </div>
                )}
                {leaderboardMe && !leaderboard.some((item) => item.is_me) && (
                  <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-2.5 text-xs sm:px-5'>
                    <span>
                      {t('Your rank')} · #{leaderboardMe.rank}
                    </span>
                    <span className='font-semibold text-foreground tabular-nums'>
                      {fmt(leaderboardMe.used_tokens)}
                    </span>
                  </div>
                )}
              </section>

              {/* 任务中心 */}
              <section className='overflow-hidden rounded-md border bg-card'>
                <PanelHeader
                  icon={<Gift className='size-4' />}
                  title={t('Rice tasks')}
                  description={t('Complete tasks to earn permanent rice quota')}
                  action={
                    <Badge variant='outline' className='rounded font-normal'>
                      {t('Rewards are one-time per account')}
                    </Badge>
                  }
                />
                {tasksQuery.isLoading ? (
                  <div className='text-muted-foreground flex items-center gap-2 px-4 py-6 text-xs sm:px-5'>
                    <Loader2 className='size-3.5 animate-spin' />
                    {t('Loading...')}
                  </div>
                ) : (
                  <div className='grid divide-y sm:grid-cols-2 sm:divide-x sm:divide-y-0'>
                    {(tasksQuery.data ?? []).map((task) => (
                      <TaskRow
                        key={task.key}
                        task={task}
                        rewardLabel={fmtRule(task.reward_tokens)}
                        pending={
                          claimTask.isPending && claimTask.variables === task.key
                        }
                        disabled={claimTask.isPending}
                        onClaim={() => claimTask.mutate(task.key)}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* 模型用量排行 */}
              <section className='overflow-hidden rounded-md border bg-card'>
                <PanelHeader
                  icon={<Sparkles className='size-4 text-sky-500' />}
                  title={t('Model usage ranking')}
                  action={
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <Badge variant='secondary' className='rounded font-normal'>
                        {t('Today')}
                      </Badge>
                      <div
                        className='flex gap-1'
                        role='group'
                        aria-label={t('Ranking metric')}
                      >
                        {(['tokens', 'requests'] as const).map((metric) => (
                          <Button
                            key={metric}
                            type='button'
                            size='sm'
                            variant={
                              rankingMetric === metric ? 'secondary' : 'ghost'
                            }
                            aria-pressed={rankingMetric === metric}
                            onClick={() => setRankingMetric(metric)}
                            className='h-7 rounded px-2 text-xs'
                          >
                            {t(
                              metric === 'tokens'
                                ? 'Token usage'
                                : 'Request count'
                            )}
                          </Button>
                        ))}
                      </div>
                    </div>
                  }
                />
                {sortedModels.length === 0 ? (
                  <div className='text-muted-foreground flex flex-col items-center justify-center gap-2 py-8 text-sm'>
                    <Sparkles className='size-5 opacity-40' />
                    {t('No usage yet')}
                  </div>
                ) : (
                  <div className='divide-y px-4 sm:px-5'>
                    {sortedModels.map((model, index) => (
                      <div key={model.model_name} className='space-y-1.5 py-3'>
                        <div className='flex items-center justify-between gap-3 text-sm'>
                          <span className='flex min-w-0 items-center gap-2'>
                            <span className='text-muted-foreground/60 w-5 shrink-0 text-right text-xs tabular-nums'>
                              {index + 1}
                            </span>
                            <span className='truncate font-medium'>
                              {model.model_name}
                            </span>
                            {model.user_limit_tokens > 0 ||
                            model.global_limit_tokens > 0 ? (
                              <Badge
                                variant='outline'
                                className='h-5 shrink-0 rounded-sm px-1.5 text-[10px] font-normal'
                              >
                                {t('Limited')}
                              </Badge>
                            ) : null}
                          </span>
                          <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                            {rankingMetric === 'tokens'
                              ? fmt(model.tokens)
                              : t('{{count}} requests', {
                                  count: model.requests,
                                })}
                          </span>
                        </div>
                        <div className='bg-muted h-1.5 overflow-hidden rounded-[2px]'>
                          <div
                            className='bg-foreground/60 h-full rounded-[2px] transition-[width] duration-500 ease-out'
                            style={{
                              width: `${Math.max(
                                2,
                                ((rankingMetric === 'tokens'
                                  ? model.tokens
                                  : model.requests) /
                                  maxModelRankingValue) *
                                  100
                              )}%`,
                            }}
                          />
                        </div>
                        {model.user_limit_tokens > 0 ||
                        model.global_limit_tokens > 0 ? (
                          <div className='text-muted-foreground grid grid-cols-1 gap-x-4 gap-y-0.5 pt-0.5 text-[11px] sm:grid-cols-2'>
                            {model.global_limit_tokens > 0 ? (
                              <span className='tabular-nums'>
                                <span className='text-foreground/70'>
                                  {t('Global')}
                                </span>{' '}
                                {fmtRule(model.tokens)} /{' '}
                                {fmtRule(model.global_limit_tokens)}
                                <span
                                  className={cn(
                                    'ms-1 font-medium',
                                    model.global_remaining_tokens > 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-red-500'
                                  )}
                                >
                                  {t('Remaining')}{' '}
                                  {fmtRule(model.global_remaining_tokens)}
                                </span>
                              </span>
                            ) : null}
                            {model.user_limit_tokens > 0 ? (
                              <span className='tabular-nums'>
                                <span className='text-foreground/70'>
                                  {t('Per user')}
                                </span>{' '}
                                {fmtRule(model.my_tokens)} /{' '}
                                {fmtRule(model.user_limit_tokens)}
                                <span
                                  className={cn(
                                    'ms-1 font-medium',
                                    model.user_remaining_tokens > 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-red-500'
                                  )}
                                >
                                  {t('Remaining')}{' '}
                                  {fmtRule(model.user_remaining_tokens)}
                                </span>
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </TabsContent>

            <TabsContent value='invite'>
              <section className='overflow-hidden rounded-md border bg-card'>
                <PanelHeader
                  icon={<Users className='size-4' />}
                  title={t('My Invites')}
                  description={t('From invites, never expires')}
                  action={
                    <Badge variant='outline' className='rounded font-normal'>
                      {t('Per invite')}{' '}
                      <span className='font-semibold text-emerald-600 dark:text-emerald-400'>
                        +{fmtRule(my?.invite.reward_per_user_tokens ?? 0)}
                      </span>
                    </Badge>
                  }
                />
                <div className='grid grid-cols-2 divide-x divide-y sm:grid-cols-4 sm:divide-y-0'>
                  <InviteMetric
                    label={t('Invited users')}
                    value={
                      <AnimatedNumber
                        value={my?.invite.count ?? 0}
                        format={(n) => String(Math.round(n))}
                      />
                    }
                  />
                  <InviteMetric
                    label={t('Rewards granted')}
                    value={
                      <span className='text-emerald-600 dark:text-emerald-400'>
                        <AnimatedNumber
                          value={my?.invite.total_reward_tokens ?? 0}
                          format={(n) => fmtRule(n)}
                        />
                      </span>
                    }
                  />
                  <InviteMetric
                    label={t('Joined today')}
                    value={
                      <AnimatedNumber
                        value={Math.round(my?.invite.today_joined ?? 0)}
                        format={(n) => String(Math.round(n))}
                      />
                    }
                  />
                  <InviteMetric
                    label={t('Joined in last 7 days')}
                    value={
                      <AnimatedNumber
                        value={Math.round(my?.invite.recent_joined ?? 0)}
                        format={(n) => String(Math.round(n))}
                      />
                    }
                  />
                </div>
              </section>
            </TabsContent>

            <TabsContent value='rules'>
              <section className='overflow-hidden rounded-md border bg-card'>
                <PanelHeader
                  icon={<Info className='size-4' />}
                  title={t('How Rice works')}
                />
                <div className='space-y-5 p-4 sm:p-5'>
                  <div className='grid gap-x-6 gap-y-3 sm:grid-cols-2'>
                    <RulePoint
                      icon={<CalendarClock className='size-4' />}
                      text={t('Daily quota resets at 00:00 Shanghai time')}
                    />
                    <RulePoint
                      icon={<MoonStar className='size-4' />}
                      text={t(
                        'Overnight tasks are safe: from 00:00 to 10:00 Shanghai time yesterday\'s check-in still works, just check in before 10:00; tasks stop once the daily quota runs out',
                      )}
                    />
                    <RulePoint
                      icon={<Coins className='size-4' />}
                      text={t('Invite and task rewards never expire')}
                    />
                    <RulePoint
                      icon={<ShieldCheck className='size-4' />}
                      text={t('Requests stop when your quota runs out')}
                    />
                  </div>

                  <p className='text-muted-foreground border-t pt-4 text-xs leading-relaxed'>
                    {t('rice_intro')}
                  </p>

                  <div className='grid grid-cols-2 divide-x divide-y overflow-hidden rounded border sm:grid-cols-4 sm:divide-y-0'>
                    <RuleItem
                      label={t('Daily base quota')}
                      value={`${fmtRule(settings?.daily_base_tokens ?? 0)} tokens`}
                    />
                    <RuleItem
                      label={t('Daily max quota')}
                      value={`${fmtRule(settings?.daily_max_tokens ?? 0)} tokens`}
                    />
                    <RuleItem
                      label={t('Invite reward per user')}
                      value={`+${fmtRule(settings?.invite_reward_tokens ?? 0)} tokens`}
                      highlight
                    />
                    <RuleItem
                      label={t('Site total grant cap')}
                      value={`${fmtRule(settings?.site_total_cap_tokens ?? 0)} tokens`}
                    />
                  </div>

                  <p className='text-muted-foreground text-xs leading-relaxed'>
                    {t('rice_rules')}
                  </p>

                  <div className='text-muted-foreground flex flex-wrap items-center gap-2 border-t pt-4 text-[11px]'>
                    <span>
                      {t('Rice usable groups')}:{' '}
                      {settings?.groups?.join(', ') || '-'}
                    </span>
                    {settings?.require_checkin && (
                      <Badge variant='outline' className='rounded font-normal'>
                        {t('Check-in required')}
                      </Badge>
                    )}
                  </div>
                </div>
              </section>
            </TabsContent>
          </Tabs>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function LeaderboardRow({
  item,
  maxTokens,
}: {
  item: RiceLeaderboardItem
  maxTokens: number
}) {
  const { t } = useTranslation()
  const rankTone =
    item.rank === 1
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
      : item.rank === 2
        ? 'bg-slate-400/20 text-slate-700 dark:text-slate-300'
        : item.rank === 3
          ? 'bg-orange-600/15 text-orange-700 dark:text-orange-400'
          : 'bg-muted text-muted-foreground'
  const width = Math.max(3, Math.min(100, (item.used_tokens / maxTokens) * 100))

  return (
    <div
      className={cn(
        'flex items-center gap-3 py-2.5',
        item.is_me && '-mx-4 bg-emerald-500/[0.06] px-4 sm:-mx-5 sm:px-5'
      )}
    >
      <span
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded text-xs font-semibold tabular-nums',
          rankTone
        )}
      >
        {item.rank}
      </span>
      <div className='min-w-0 flex-1'>
        <div className='flex items-center justify-between gap-3 text-sm'>
          <span className='flex min-w-0 items-center gap-2'>
            <span className='truncate font-medium'>{item.name}</span>
            {item.is_me && (
              <Badge variant='outline' className='h-5 shrink-0 rounded-sm px-1.5 text-[10px] font-normal'>
                {t('Me')}
              </Badge>
            )}
          </span>
          <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
            {fmt(item.used_tokens)}
          </span>
        </div>
        <div className='bg-muted mt-1.5 h-1 overflow-hidden rounded-[2px]'>
          <div
            className={cn(
              'h-full rounded-[2px] transition-[width] duration-500 ease-out',
              item.rank === 1 ? 'bg-amber-500' : 'bg-emerald-500/70'
            )}
            style={{ width: `${width}%` }}
          />
        </div>
      </div>
    </div>
  )
}

function PanelHeader({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className='flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 sm:px-5'>
      <span className='text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded bg-muted'>
        {icon}
      </span>
      <div className='min-w-0 flex-1'>
        <div className='text-sm font-semibold'>{title}</div>
        {description ? (
          <div className='text-muted-foreground mt-0.5 text-[11px]'>
            {description}
          </div>
        ) : null}
      </div>
      {action ? <div className='shrink-0'>{action}</div> : null}
    </div>
  )
}

function TaskRow({
  task,
  rewardLabel,
  pending,
  disabled,
  onClaim,
}: {
  task: RiceTask
  rewardLabel: string
  pending: boolean
  disabled: boolean
  onClaim: () => void
}) {
  const { t } = useTranslation()
  const isSell = task.key === 'market_sell'
  const title = isSell
    ? t('Publish a product and sell it')
    : t('Buy any product')
  const desc = isSell
    ? t('List any product in the market and complete at least one paid order.')
    : t('Place at least one paid order in the market.')

  return (
    <div
      className={cn(
        'flex flex-col gap-3 p-4 sm:flex-row sm:items-center',
        task.claimed && 'bg-muted/20'
      )}
    >
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded',
          isSell
            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
        )}
      >
        {isSell ? (
          <Store className='size-4' />
        ) : (
          <ShoppingBag className='size-4' />
        )}
      </span>
      <div className='min-w-0 flex-1'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-sm font-semibold'>{title}</span>
          <Badge
            variant='outline'
            className='h-5 rounded-sm border-emerald-500/30 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400'
          >
            +{rewardLabel} token
          </Badge>
        </div>
        <p className='text-muted-foreground mt-1 text-xs leading-relaxed'>
          {desc}
        </p>
      </div>
      <div className='flex shrink-0 items-center gap-2 sm:ps-2'>
        <span className='text-muted-foreground inline-flex items-center gap-1 text-[11px]'>
          {task.claimed ? (
            <>
              <CheckCircle2 className='size-3.5 text-emerald-500' />
              {t('Claimed')}
            </>
          ) : task.completed ? (
            <>
              <Sparkles className='size-3.5 text-emerald-500' />
              {t('Ready to claim')}
            </>
          ) : (
            <>
              <Clock className='size-3.5' />
              {t('Not completed')}
            </>
          )}
        </span>
        {task.completed && !task.claimed ? (
          <Button
            size='sm'
            className='gap-1.5'
            disabled={disabled}
            onClick={onClaim}
          >
            {pending ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Gift className='size-3.5' />
            )}
            {t('Claim reward')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function InviteMetric({
  label,
  value,
}: {
  label: string
  value: ReactNode
}) {
  return (
    <div className='min-w-0 p-4 sm:p-5'>
      <div className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
        {label}
      </div>
      <div className='mt-2 text-2xl font-bold tracking-tight break-all tabular-nums'>
        {value}
      </div>
    </div>
  )
}

function RulePoint({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className='flex items-start gap-2.5'>
      <span className='text-primary mt-0.5 shrink-0'>{icon}</span>
      <span className='text-muted-foreground text-xs leading-relaxed'>
        {text}
      </span>
    </div>
  )
}

/** 数字变化时做 550ms 缓动，避免每 5 秒刷新时生硬跳变。 */
function AnimatedNumber({
  value,
  format = fmt,
  className,
}: {
  value: number
  format?: (n: number) => string
  className?: string
}) {
  const target = Number.isFinite(value) ? value : 0
  const [display, setDisplay] = useState(target)
  const displayRef = useRef(target)

  useEffect(() => {
    const from = displayRef.current
    if (from === target) return
    const startedAt = performance.now()
    const duration = 550
    let raf = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = from + (target - from) * eased
      displayRef.current = next
      setDisplay(next)
      if (progress < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target])

  return <span className={className}>{format(display)}</span>
}

function RiceBar({
  value,
  remainingPct,
  className,
}: {
  value: number
  remainingPct: number
  className?: string
}) {
  return (
    <div
      className={cn(
        'bg-muted relative flex h-1.5 w-full items-center overflow-hidden rounded-[2px]',
        className
      )}
    >
      <div
        className={cn(
          'h-full rounded-[2px] transition-[width] duration-700 ease-out',
          remainingColor(remainingPct)
        )}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

function RuleItem({
  label,
  value,
  highlight,
}: {
  label: string
  value: string
  highlight?: boolean
}) {
  return (
    <div className='min-w-0 p-3 sm:p-4'>
      <div className='text-muted-foreground truncate text-[11px]'>{label}</div>
      <div
        className={cn(
          'mt-1 truncate text-sm font-semibold tabular-nums',
          highlight && 'text-emerald-600 dark:text-emerald-400'
        )}
      >
        {value}
      </div>
    </div>
  )
}
