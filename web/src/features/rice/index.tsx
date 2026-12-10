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
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Coins, Gift, Globe, Info, Loader2, MoonStar, RefreshCw, Settings2, ShieldCheck, ShoppingBag, Sparkles, Store, Trophy, User, Users, Wheat } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useIsAdmin } from '@/hooks/use-admin'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

import {
  claimRiceTask,
  getRiceGlobalStats,
  getRiceModelUsage,
  getRiceMyStats,
  getRiceTasks,
  type RiceTask,
} from './api'

export function fmt(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0M'
  if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T'
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  // M 是最小展示单位：小额也不退回 K 或裸 token 数，避免单位跳变。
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

export function Rice() {
  const { t, i18n } = useTranslation()
  const isAdmin = useIsAdmin()
  const navigate = useNavigate()
  const { status } = useStatus()
  const [manualRefreshing, setManualRefreshing] = useState(false)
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
      toast.success(`${t('Task reward claimed')} · +${fmtRule(data.reward_tokens)}`)
      void qc.invalidateQueries({ queryKey: ['rice'] })
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    },
  })

  const my = myQuery.data
  const global = globalQuery.data
  const settings = my?.settings
  const models = modelQuery.data ?? []
  const [rankingMetric, setRankingMetric] = useState<'tokens' | 'requests'>(
    'tokens'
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
        tasksQuery.refetch(),
      ])
    } finally {
      setManualRefreshing(false)
    }
  }

  // 进度条按“已用/总量”展示长度，颜色按“剩余比例”决定。
  const todayUsedPct =
    my && my.today.limit_tokens > 0
      ? Math.min(100, (my.today.used_tokens / my.today.limit_tokens) * 100)
      : 0
  const todayRemainPct = 100 - todayUsedPct
  const globalUsedPct =
    global && global.total_tokens > 0
      ? Math.min(100, (global.used_tokens / global.total_tokens) * 100)
      : 0
  const globalRemainPct = 100 - globalUsedPct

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
        <div className='mx-auto flex w-full max-w-6xl flex-col gap-5 p-4'>
          {/* Hero：今日额度 + 关键余额 */}
          <section className='relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/12 via-primary/8 to-transparent p-4 sm:p-6'>
            <div className='pointer-events-none absolute -top-28 -right-20 size-72 rounded-full bg-emerald-500/10 blur-3xl' />
            <div className='pointer-events-none absolute -bottom-32 -left-16 size-64 rounded-full bg-primary/10 blur-3xl' />
            <div className='relative grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]'>
              <div className='min-w-0 space-y-4'>
                <div className='flex flex-wrap items-center gap-2.5'>
                  <span className='flex size-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'>
                    <Wheat className='size-5' />
                  </span>
                  <div className='min-w-0'>
                    <div className='text-muted-foreground text-[11px] font-medium tracking-wide uppercase'>
                      {t('Your daily rice')}
                    </div>
                    <div className='text-sm font-semibold'>
                      {t('Free quota for the Rice group')}
                    </div>
                  </div>
                  <Badge
                    variant='secondary'
                    className='ms-auto gap-1 font-normal'
                  >
                    <CalendarClock className='size-3.5' />
                    {t('Daily reset')}
                  </Badge>
                </div>

                <div className='flex flex-wrap items-end gap-x-2 gap-y-1'>
                  <AnimatedNumber
                    value={my?.today.remaining_tokens ?? 0}
                    className='text-3xl font-bold tracking-tight break-all text-emerald-600 sm:text-5xl dark:text-emerald-400'
                  />
                  <span className='text-muted-foreground pb-1 text-sm'>
                    tokens
                  </span>
                  <span className='text-muted-foreground pb-1.5 text-xs'>
                    {t('Today Remaining')}
                  </span>
                </div>

                <div className='space-y-2'>
                  <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                    <span className='text-muted-foreground'>
                      {t('Used')} {fmt(my?.today.used_tokens ?? 0)} /{' '}
                      {fmt(my?.today.limit_tokens ?? 0)}
                    </span>
                    <span className='text-muted-foreground tabular-nums'>
                      {todayUsedPct.toFixed(1)}%
                    </span>
                  </div>
                  <RiceBar value={todayUsedPct} remainingPct={todayRemainPct} />
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]'>
                    <span className='inline-flex items-center gap-1'>
                      <Clock className='size-3' />
                      {t('Resets daily at 0:00 Shanghai time')}
                    </span>
                    <span className='inline-flex items-center gap-1'>
                      <ShieldCheck className='size-3' />
                      {t('Of daily limit')} {fmt(my?.today.limit_tokens ?? 0)}
                    </span>
                  </div>
                </div>

                {settings?.require_checkin && (
                  <div
                    className={cn(
                      'flex flex-col gap-1.5 rounded-xl border px-3 py-2 text-xs',
                      my?.checked_in_today
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                    )}
                  >
                    <div className='flex items-center gap-2'>
                      <AlertTriangle className='size-4 shrink-0' />
                      {my?.checked_in_today
                        ? t('Check-in requirement satisfied for today.')
                        : checkinQQOnly
                          ? t(
                              'Rice requires a check-in today. Bind QQ, then send /签到 in the QQ group.'
                            )
                          : t(
                              'Rice requires a check-in today. Complete it in Profile → Daily Check-in.'
                            )}
                    </div>
                    {!my?.checked_in_today && (
                      <div className='ps-6 text-[11px] opacity-80'>
                        {t(
                          'Night grace: between 00:00 and 10:00 Shanghai time, tasks keep running with yesterday\'s check-in as long as quota remains. Just finish today\'s check-in before 10:00.',
                        )}
                      </div>
                    )}
                    {!my?.checked_in_today && (
                      <div className='flex flex-wrap items-center gap-x-3 gap-y-1 ps-6'>
                        {checkinQQOnly ? (
                          <>
                            <Link
                              to='/security'
                              className='text-primary font-medium underline-offset-4 hover:underline'
                            >
                              {t('Go to bind QQ')}
                            </Link>
                            {checkinQQGroupUrl ? (
                              <a
                                href={checkinQQGroupUrl}
                                target='_blank'
                                rel='noopener noreferrer'
                                className='text-primary font-medium underline-offset-4 hover:underline'
                              >
                                {t('Go to QQ group')}
                              </a>
                            ) : null}
                            <code className='bg-background/60 rounded px-1.5 py-0.5 font-mono'>
                              /签到
                            </code>
                          </>
                        ) : (
                          <Link
                            to='/profile'
                            className='text-primary font-medium underline-offset-4 hover:underline'
                          >
                            {t('Go to check in')}
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className='grid min-w-0 grid-cols-2 gap-2.5 self-start sm:gap-3'>
                <HeroStat
                  icon={<Coins className='size-4' />}
                  label={t('Permanent Quota')}
                  value={<AnimatedNumber value={my?.permanent.remaining_tokens ?? 0} />}
                  hint={t('Never resets')}
                  tone='bg-amber-500/10 text-amber-600'
                />
                <HeroStat
                  icon={<Gift className='size-4' />}
                  label={t('Rewards granted')}
                  value={<AnimatedNumber value={my?.invite.total_reward_tokens ?? 0} />}
                  hint={t('From invites, never expires')}
                  tone='bg-violet-500/10 text-violet-600'
                />
                <HeroStat
                  icon={<Globe className='size-4' />}
                  label={t('Global rice')}
                  value={<AnimatedNumber value={global?.remaining_tokens ?? 0} />}
                  hint={t('Remaining')}
                  tone='bg-sky-500/10 text-sky-600'
                />
                <HeroStat
                  icon={<Users className='size-4' />}
                  label={t('My Invites')}
                  value={
                    <AnimatedNumber
                      value={my?.invite.count ?? 0}
                      format={(n) => String(Math.round(n))}
                    />
                  }
                  hint={t('Per invite')}
                  tone='bg-emerald-500/10 text-emerald-600'
                />
              </div>
            </div>
          </section>

          {/* 任务中心 */}
          <section className='space-y-3'>
            <div className='flex flex-wrap items-center gap-2.5'>
              <span className='flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500/20 to-primary/10 text-emerald-600 dark:text-emerald-400'>
                <Gift className='size-4' />
              </span>
              <div className='min-w-0'>
                <div className='text-sm font-semibold'>{t('Rice tasks')}</div>
                <div className='text-muted-foreground text-[11px]'>
                  {t('Complete tasks to earn permanent rice quota')}
                </div>
              </div>
              <Badge variant='outline' className='ms-auto font-normal'>
                {t('Rewards are one-time per account')}
              </Badge>
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              {tasksQuery.isLoading ? (
                <div className='text-muted-foreground col-span-full flex items-center gap-2 rounded-xl border border-dashed p-6 text-xs'>
                  <Loader2 className='size-3.5 animate-spin' />
                  {t('Loading...')}
                </div>
              ) : (
                (tasksQuery.data ?? []).map((task) => (
                  <TaskCard
                    key={task.key}
                    task={task}
                    rewardLabel={fmtRule(task.reward_tokens)}
                    pending={
                      claimTask.isPending && claimTask.variables === task.key
                    }
                    disabled={claimTask.isPending}
                    onClaim={() => claimTask.mutate(task.key)}
                  />
                ))
              )}
            </div>
          </section>

          {/* 排行 + 侧栏 */}
          <div className='grid gap-5 lg:grid-cols-3'>
            <div className='flex min-w-0 flex-col gap-5 lg:col-span-2'>
            <Card className='gap-0 overflow-hidden py-0'>
              <CardHeader className='border-b bg-muted/20 py-3'>
                <CardTitle className='flex flex-wrap items-center gap-2 text-sm'>
                  <Trophy className='size-4 shrink-0 text-amber-500' />
                  <span>{t('Model usage ranking')}</span>
                  <Badge variant='secondary' className='ms-auto font-normal'>
                    {t('Today')}
                  </Badge>
                  <div
                    className='flex w-full gap-1 sm:ms-2 sm:w-auto'
                    role='group'
                    aria-label={t('Ranking metric')}
                  >
                    {(['tokens', 'requests'] as const).map((metric) => (
                      <Button
                        key={metric}
                        type='button'
                        size='sm'
                        variant={rankingMetric === metric ? 'secondary' : 'ghost'}
                        aria-pressed={rankingMetric === metric}
                        onClick={() => setRankingMetric(metric)}
                        className='h-7 px-2.5 text-xs'
                      >
                        {t(metric === 'tokens' ? 'Token usage' : 'Request count')}
                      </Button>
                    ))}
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent className='space-y-3 p-4'>
                {models.length === 0 ? (
                  <div className='text-muted-foreground flex flex-col items-center justify-center gap-2 py-10 text-sm'>
                    <Sparkles className='size-6 opacity-40' />
                    {t('No usage yet')}
                  </div>
                ) : (
                  [...models]
                    .sort((a, b) =>
                      rankingMetric === 'tokens'
                        ? b.tokens - a.tokens
                        : b.requests - a.requests
                    )
                    .map((model, index) => (
                      <div key={model.model_name} className='space-y-1.5'>
                        <div className='flex items-center justify-between gap-3 text-sm'>
                          <span className='flex min-w-0 items-center gap-2'>
                            <span className='text-muted-foreground w-5 shrink-0 text-right tabular-nums'>
                              {index + 1}.
                            </span>
                            <span className='truncate font-medium'>
                              {model.model_name}
                            </span>
                            {model.user_limit_tokens > 0 ||
                            model.global_limit_tokens > 0 ? (
                              <Badge
                                variant='outline'
                                className='h-5 shrink-0 px-1.5 text-[10px] font-normal'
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
                        <div className='bg-muted h-2 overflow-hidden rounded-full'>
                          <div
                            className='h-full rounded-full bg-gradient-to-r from-sky-500 via-blue-500 to-indigo-500 shadow-[0_0_8px_rgb(59_130_246/0.35)] transition-[width] duration-700 ease-out'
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
                    ))
                )}
              </CardContent>
            </Card>

          {/* 规则说明 */}
          <Card className='gap-0 overflow-hidden py-0'>
            <CardHeader className='border-b bg-muted/20 py-3'>
              <CardTitle className='flex flex-wrap items-center gap-2 text-sm'>
                <Info className='size-4 text-primary' />
                {t('How Rice works')}
                <Badge variant='outline' className='ms-auto font-normal'>
                  {t('Auto refresh every 5 seconds')}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className='space-y-4 p-4'>
              <div className='grid gap-2 sm:grid-cols-3'>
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
              <p className='text-muted-foreground text-xs leading-relaxed'>
                {t('rice_intro')}
              </p>
              <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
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
              <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-[11px]'>
                <span>
                  {t('Rice usable groups')}:{' '}
                  {settings?.groups?.join(', ') || '-'}
                </span>
                {settings?.require_checkin && (
                  <Badge variant='outline' className='font-normal'>
                    {t('Check-in required')}
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>
            </div>

            <div className='flex flex-col gap-5'>
              <Card className='gap-0 overflow-hidden py-0'>
                <CardHeader className='border-b bg-muted/20 py-3'>
                  <CardTitle className='flex items-center gap-2 text-sm'>
                    <Globe className='size-4 text-sky-500' />
                    {t('Global rice')}
                    <Badge
                      variant='secondary'
                      className='ms-auto font-normal'
                    >
                      {t('Today')}
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className='space-y-3 p-4'>
                  <div className='flex items-center justify-between text-xs'>
                    <span className='text-muted-foreground'>
                      {t('Used percentage')}
                    </span>
                    <AnimatedNumber
                      value={globalUsedPct}
                      format={(n) => n.toFixed(1) + '%'}
                      className='font-semibold tabular-nums'
                    />
                  </div>
                  <RiceBar value={globalUsedPct} remainingPct={globalRemainPct} />
                  <div className='grid min-w-0 grid-cols-3 gap-2'>
                    <StatBox
                      label={t('Used')}
                      value={global?.used_tokens ?? 0}
                    />
                    <StatBox
                      label={t('Remaining')}
                      value={global?.remaining_tokens ?? 0}
                      green
                    />
                    <StatBox
                      label={t('Total')}
                      value={global?.total_tokens ?? 0}
                    />
                  </div>
                </CardContent>
              </Card>

              <Card className='gap-0 overflow-hidden py-0'>
                <CardHeader className='border-b bg-muted/20 py-3'>
                  <CardTitle className='flex items-center gap-2 text-sm'>
                    <User className='size-4 text-emerald-500' />
                    {t('My Invites')}
                  </CardTitle>
                </CardHeader>
                <CardContent className='space-y-3 p-4'>
                  <div className='flex items-end justify-between gap-2'>
                    <div>
                      <div className='text-muted-foreground text-[11px]'>
                        {t('Invited users')}
                      </div>
                      <AnimatedNumber
                        value={my?.invite.count ?? 0}
                        format={(n) => String(Math.round(n))}
                        className='text-2xl font-bold tabular-nums'
                      />
                    </div>
                    <div className='text-right'>
                      <div className='text-muted-foreground text-[11px]'>
                        {t('Per invite')}
                      </div>
                      <div className='text-sm font-semibold text-emerald-500'>
                        +{fmtRule(my?.invite.reward_per_user_tokens ?? 0)}
                      </div>
                    </div>
                  </div>
                  <div className='grid grid-cols-2 gap-2'>
                    <MiniMetric
                      label={t('Joined today')}
                      value={Math.round(my?.invite.today_joined ?? 0)}
                    />
                    <MiniMetric
                      label={t('Joined in last 7 days')}
                      value={Math.round(my?.invite.recent_joined ?? 0)}
                    />
                  </div>
                  <div className='bg-muted/40 flex items-center justify-between rounded-lg border px-3 py-2 text-xs'>
                    <span className='text-muted-foreground'>
                      {t('Rewards granted')}
                    </span>
                    <span className='font-semibold text-emerald-500'>
                      {fmtRule(my?.invite.total_reward_tokens ?? 0)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function TaskCard({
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
        'relative overflow-hidden rounded-xl border p-4 transition-colors',
        task.claimed
          ? 'bg-muted/30'
          : 'bg-card hover:border-emerald-500/40'
      )}
    >
      <div className='flex items-start justify-between gap-3'>
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-xl',
            isSell
              ? 'bg-emerald-500/10 text-emerald-600'
              : 'bg-sky-500/10 text-sky-600'
          )}
        >
          {isSell ? (
            <Store className='size-4' />
          ) : (
            <ShoppingBag className='size-4' />
          )}
        </span>
        <Badge className='bg-emerald-500/15 text-[10px] font-medium text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400'>
          +{rewardLabel} token
        </Badge>
      </div>
      <div className='mt-3 text-sm font-semibold'>{title}</div>
      <p className='text-muted-foreground mt-1 text-xs leading-relaxed'>
        {desc}
      </p>
      <div className='mt-4 flex items-center justify-between gap-2'>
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
        {task.claimed ? (
          <Badge variant='secondary' className='gap-1 font-normal'>
            <CheckCircle2 className='size-3.5' />
            {t('Claimed')}
          </Badge>
        ) : task.completed ? (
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

function HeroStat({
  icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: ReactNode
  label: string
  value: ReactNode
  hint?: string
  tone: string
}) {
  return (
    <div className='bg-background/70 min-w-0 rounded-xl border p-3 backdrop-blur'>
      <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-md',
            tone
          )}
        >
          {icon}
        </span>
        <span className='truncate'>{label}</span>
      </div>
      <div className='mt-2 truncate text-base font-bold tabular-nums sm:text-lg'>
        {value}
      </div>
      {hint ? (
        <div className='text-muted-foreground mt-0.5 truncate text-[10px]'>
          {hint}
        </div>
      ) : null}
    </div>
  )
}

function MiniMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className='bg-muted/40 min-w-0 rounded-lg border px-2.5 py-2'>
      <div className='text-muted-foreground truncate text-[10px]'>{label}</div>
      <div className='mt-0.5 text-sm font-semibold tabular-nums'>{value}</div>
    </div>
  )
}

function RulePoint({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className='bg-muted/30 flex items-start gap-2 rounded-lg border px-3 py-2.5'>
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
}: {
  value: number
  remainingPct: number
}) {
  return (
    <div className='bg-muted relative flex h-2 w-full items-center overflow-hidden rounded-full'>
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-700 ease-out',
          remainingColor(remainingPct)
        )}
        style={{ width: `${value}%` }}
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
    <div className='bg-background/60 min-w-0 rounded-lg border p-3'>
      <div className='text-muted-foreground truncate text-xs'>{label}</div>
      <div
        className={cn(
          'mt-1 truncate text-sm font-semibold tabular-nums',
          highlight && 'text-emerald-500'
        )}
      >
        {value}
      </div>
    </div>
  )
}

function StatBox({
  label,
  value,
  green,
  format,
}: {
  label: string
  value: number
  green?: boolean
  format?: (n: number) => string
}) {
  return (
    <div className='bg-muted/40 min-w-0 overflow-hidden rounded-lg border p-2.5 sm:p-3'>
      <div className='text-muted-foreground truncate text-[10px]'>{label}</div>
      <AnimatedNumber
        value={value}
        format={format}
        className={cn(
          'mt-1 block break-all text-base font-bold tabular-nums sm:text-lg',
          green && 'text-emerald-500'
        )}
      />
    </div>
  )
}
