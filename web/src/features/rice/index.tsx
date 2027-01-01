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
  getRiceModelUsage,
  getRiceMyStats,
  getRiceTasks,
  type RiceTask,
} from './api'

type RiceTab = 'overview' | 'invite' | 'rules'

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
  const [activeTab, setActiveTab] = useState<RiceTab>('overview')
  const [rankingMetric, setRankingMetric] = useState<'tokens' | 'requests'>(
    'tokens'
  )
  const isZh = i18n.language.startsWith('zh')
  const fmtRule = isZh ? fmtE : fmt

  const checkinQQOnly = status?.checkin_qq_only === true
  const checkinWebEnabled = status?.checkin_web_enabled !== false
  const checkinBotOnly = checkinQQOnly || !checkinWebEnabled
  const checkinQQGroupUrl =
    typeof status?.checkin_qq_group_url === 'string'
      ? status.checkin_qq_group_url
      : ''
  const telegramBotName =
    typeof status?.telegram_bot_name === 'string'
      ? status.telegram_bot_name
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

  let checkinRequirementText = t(
    'Rice requires a check-in today. Complete it in Profile → Daily Check-in.'
  )
  if (my?.checked_in_today) {
    checkinRequirementText = t('Check-in requirement satisfied for today.')
  } else if (checkinQQOnly) {
    checkinRequirementText = t(
      'Rice requires a check-in today. Bind QQ, then send /签到 in the QQ group.'
    )
  } else if (checkinBotOnly) {
    checkinRequirementText = t(
      'Rice requires a check-in today. Bind QQ or Telegram, then send the check-in command in the bot.'
    )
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

  const permanentRemaining = my?.permanent.remaining_tokens ?? 0
  const permanentUsed = my?.permanent.used_tokens ?? 0
  const permanentTotal = permanentRemaining + permanentUsed
  const globalRemaining = global?.remaining_tokens ?? 0
  const globalTotal =
    global?.total_tokens ?? globalRemaining + (global?.used_tokens ?? 0)
  const globalUsed =
    global?.used_tokens ?? Math.max(0, globalTotal - globalRemaining)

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
          {/* 今日额度：主余额 + 两个长期余额，整块单层排版 */}
          <section className='bg-card overflow-hidden rounded-lg border'>
            <div className='grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]'>
              <div className='min-w-0 p-4 sm:p-5'>
                <div className='flex flex-wrap items-start justify-between gap-3'>
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <span className='flex size-9 shrink-0 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'>
                      <Wheat className='size-4' />
                    </span>
                    <div className='min-w-0'>
                      <div className='text-sm font-semibold'>
                        {t('Free quota for the Rice group')}
                      </div>
                      <div className='text-muted-foreground mt-0.5 text-[11px] font-medium tracking-wider uppercase'>
                        {t('Your daily rice')}
                      </div>
                    </div>
                  </div>
                  <Badge
                    variant='outline'
                    className='gap-1 rounded-md font-normal'
                  >
                    <CalendarClock className='size-3' />
                    {t('Daily reset')}
                  </Badge>
                </div>

                <div className='mt-5 flex flex-wrap items-end gap-x-2 gap-y-1'>
                  <AnimatedNumber
                    value={my?.today.remaining_tokens ?? 0}
                    className='text-4xl font-bold tracking-tight break-all text-emerald-600 sm:text-5xl dark:text-emerald-400'
                  />
                  <span className='text-muted-foreground pb-1 text-sm'>
                    tokens
                  </span>
                  <span className='text-muted-foreground pb-1.5 text-xs'>
                    {t('Today Remaining')}
                  </span>
                </div>

                <div className='mt-4 space-y-2'>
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
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]'>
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
                      'mt-4 flex flex-col gap-1.5 rounded-md border px-3 py-2.5 text-xs',
                      my?.checked_in_today
                        ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400'
                        : 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400'
                    )}
                  >
                    <div className='flex items-start gap-2'>
                      <AlertTriangle className='mt-0.5 size-3.5 shrink-0' />
                      <span>{checkinRequirementText}</span>
                    </div>
                    {!my?.checked_in_today && (
                      <div className='ps-5.5 text-[11px] leading-relaxed opacity-85'>
                        {t(
                          "Night grace: between 00:00 and 10:00 Shanghai time, tasks keep running with yesterday's check-in as long as quota remains. Just finish today's check-in before 10:00."
                        )}
                      </div>
                    )}
                    {!my?.checked_in_today && (
                      <div className='flex flex-wrap items-center gap-x-3 gap-y-1 ps-5.5'>
                        {checkinBotOnly ? (
                          <>
                            <Link
                              to='/security'
                              className='font-medium underline-offset-4 hover:underline'
                            >
                              {checkinQQOnly
                                ? t('Go to bind QQ')
                                : t('Go to bind QQ or Telegram')}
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
                            {!checkinQQOnly && telegramBotName ? (
                              <a
                                href={`https://t.me/${telegramBotName}`}
                                target='_blank'
                                rel='noopener noreferrer'
                                className='font-medium underline-offset-4 hover:underline'
                              >
                                {t('Open Telegram bot')}
                              </a>
                            ) : null}
                            <code className='bg-background/70 rounded px-1.5 py-0.5 font-mono'>
                              {checkinQQOnly ? '/签到' : '/checkin'}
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

              <div className='grid grid-cols-2 divide-x border-t lg:border-s lg:border-t-0'>
                <HeroStat
                  icon={<Coins className='size-3.5' />}
                  label={t('Permanent Quota')}
                  value={<AnimatedNumber value={permanentRemaining} />}
                  hint={t('Never resets')}
                  tone='bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  ring={
                    <QuotaRing
                      remaining={permanentRemaining}
                      used={permanentUsed}
                      total={permanentTotal}
                      ringClass='stroke-amber-500 dark:stroke-amber-400'
                      dotClass='bg-amber-500'
                    />
                  }
                />
                <HeroStat
                  icon={<Globe className='size-3.5' />}
                  label={t('Global rice')}
                  value={<AnimatedNumber value={globalRemaining} />}
                  hint={`${t('Used')} ${globalUsedPct.toFixed(1)}% · ${fmt(globalTotal)}`}
                  tone='bg-sky-500/10 text-sky-600 dark:text-sky-400'
                  ring={
                    <QuotaRing
                      remaining={globalRemaining}
                      used={globalUsed}
                      total={globalTotal}
                      ringClass='stroke-sky-500 dark:stroke-sky-400'
                      dotClass='bg-sky-500'
                    />
                  }
                />
              </div>
            </div>
          </section>

          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as RiceTab)}
            className='gap-4'
          >
            <TabsList className='w-full justify-start rounded-md sm:w-fit'>
              <TabsTrigger value='overview'>{t('Overview')}</TabsTrigger>
              <TabsTrigger value='invite'>{t('Invite Info')}</TabsTrigger>
              <TabsTrigger value='rules'>{t('How Rice works')}</TabsTrigger>
            </TabsList>

            <TabsContent value='overview' className='space-y-4'>
              {/* 任务中心 */}
              <section className='bg-card overflow-hidden rounded-lg border'>
                <PanelHeader
                  icon={<Gift className='size-4' />}
                  title={t('Rice tasks')}
                  description={t('Complete tasks to earn permanent rice quota')}
                  action={
                    <Badge variant='outline' className='rounded-md font-normal'>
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
                          claimTask.isPending &&
                          claimTask.variables === task.key
                        }
                        disabled={claimTask.isPending}
                        onClaim={() => claimTask.mutate(task.key)}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* 模型用量排行 */}
              <section className='bg-card overflow-hidden rounded-lg border'>
                <PanelHeader
                  icon={<Trophy className='size-4 text-amber-500' />}
                  title={t('Model usage ranking')}
                  action={
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <Badge
                        variant='secondary'
                        className='rounded-md font-normal'
                      >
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
                            className='h-7 px-2 text-xs'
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
                  <div className='text-muted-foreground flex flex-col items-center justify-center gap-2 py-10 text-sm'>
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
                                className='h-5 shrink-0 rounded-md px-1.5 text-[10px] font-normal'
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
                        <div className='bg-muted h-1.5 overflow-hidden rounded-sm'>
                          <div
                            className='bg-foreground/60 h-full rounded-sm transition-[width] duration-500 ease-out'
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
              <section className='bg-card overflow-hidden rounded-lg border'>
                <PanelHeader
                  icon={<Users className='size-4' />}
                  title={t('My Invites')}
                  description={t('From invites, never expires')}
                  action={
                    <Badge variant='outline' className='rounded-md font-normal'>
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
              <section className='bg-card overflow-hidden rounded-lg border'>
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
                        "Overnight tasks are safe: from 00:00 to 10:00 Shanghai time yesterday's check-in still works, just check in before 10:00; tasks stop once the daily quota runs out"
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

                  <div className='grid grid-cols-2 divide-x divide-y overflow-hidden rounded-md border sm:grid-cols-4 sm:divide-y-0'>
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
                      <Badge
                        variant='outline'
                        className='rounded-md font-normal'
                      >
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
      <span className='text-muted-foreground bg-muted flex size-8 shrink-0 items-center justify-center rounded-md'>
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
          'flex size-9 shrink-0 items-center justify-center rounded-md',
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
            className='h-5 rounded-md border-emerald-500/30 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400'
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

function HeroStat({
  icon,
  label,
  value,
  hint,
  tone,
  ring,
}: {
  icon: ReactNode
  label: string
  value: ReactNode
  hint?: string
  tone: string
  ring?: ReactNode
}) {
  return (
    <div className='flex min-w-0 flex-col p-4 sm:p-5'>
      <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium tracking-wider uppercase'>
        <span
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded',
            tone
          )}
        >
          {icon}
        </span>
        <span className='truncate'>{label}</span>
      </div>
      <div className='mt-2 text-xl font-bold tracking-tight break-all tabular-nums sm:text-2xl'>
        {value}
      </div>
      {hint ? (
        <div className='text-muted-foreground mt-1 truncate text-[11px]'>
          {hint}
        </div>
      ) : null}
      {ring}
    </div>
  )
}

function QuotaRing({
  remaining,
  used,
  total,
  ringClass,
  dotClass,
}: {
  remaining: number
  used: number
  total: number
  ringClass: string
  dotClass: string
}) {
  const { t } = useTranslation()
  const safeTotal = total > 0 ? total : remaining + used
  const remainingPct =
    safeTotal > 0
      ? Math.min(100, Math.max(0, (remaining / safeTotal) * 100))
      : 0
  const usedPct = Math.max(0, 100 - remainingPct)
  const radius = 27
  const circumference = 2 * Math.PI * radius
  const dashLength = (remainingPct / 100) * circumference

  return (
    <div className='mt-3.5 flex min-w-0 items-center gap-3'>
      <div className='relative size-[76px] shrink-0'>
        <svg
          viewBox='0 0 76 76'
          className='size-full -rotate-90'
          role='img'
          aria-label={`${t('Remaining')} ${remainingPct.toFixed(1)}%`}
        >
          <circle
            cx='38'
            cy='38'
            r={radius}
            fill='none'
            strokeWidth='7'
            className='stroke-muted'
          />
          <circle
            cx='38'
            cy='38'
            r={radius}
            fill='none'
            strokeWidth='7'
            strokeDasharray={`${dashLength} ${circumference - dashLength}`}
            className={ringClass}
          />
        </svg>
        <div className='absolute inset-0 flex flex-col items-center justify-center'>
          <span className='text-sm font-bold tracking-tight tabular-nums'>
            {remainingPct.toFixed(1)}%
          </span>
          <span className='text-muted-foreground text-[8px] leading-tight'>
            {t('Remaining')}
          </span>
        </div>
      </div>
      <div className='min-w-0 flex-1 space-y-2 text-[11px]'>
        <div className='min-w-0'>
          <div className='text-muted-foreground flex items-center gap-1.5'>
            <span className={cn('size-2 shrink-0 rounded-[2px]', dotClass)} />
            <span className='truncate'>{t('Remaining')}</span>
          </div>
          <div className='mt-0.5 truncate text-xs leading-tight font-semibold tabular-nums'>
            {fmt(remaining)}
          </div>
          <div className='text-muted-foreground text-[10px] leading-tight tabular-nums'>
            {remainingPct.toFixed(1)}%
          </div>
        </div>
        <div className='min-w-0'>
          <div className='text-muted-foreground flex items-center gap-1.5'>
            <span className='bg-muted-foreground/25 size-2 shrink-0 rounded-[2px]' />
            <span className='truncate'>{t('Used')}</span>
          </div>
          <div className='mt-0.5 truncate text-xs leading-tight font-semibold tabular-nums'>
            {fmt(used)}
          </div>
          <div className='text-muted-foreground text-[10px] leading-tight tabular-nums'>
            {usedPct.toFixed(1)}%
          </div>
        </div>
      </div>
    </div>
  )
}

function InviteMetric({ label, value }: { label: string; value: ReactNode }) {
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
}: {
  value: number
  remainingPct: number
}) {
  return (
    <div className='bg-muted relative flex h-1.5 w-full items-center overflow-hidden rounded-full'>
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
