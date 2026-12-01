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
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertTriangle,
  Clock,
  RefreshCw,
  Settings2,
  Trophy,
  User,
  Users,
  Wheat,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useIsAdmin } from '@/hooks/use-admin'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

import { getRiceGlobalStats, getRiceModelUsage, getRiceMyStats } from './api'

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
        <div className='mx-auto flex max-w-5xl flex-col gap-6 p-4'>
          {/* 说明卡 + 当前规则 */}
          <Card className='border-primary/20 bg-primary/5'>
            <CardContent className='space-y-4 pt-6'>
              <div className='flex gap-4'>
                <div className='text-primary'>
                  <Wheat className='size-6 shrink-0' />
                </div>
                <div className='text-muted-foreground space-y-2 text-sm'>
                  <div className='text-foreground font-semibold'>
                    {t('How to eat rice')}
                  </div>
                  <p>{t('rice_intro')}</p>
                  <p>{t('rice_rules')}</p>
                </div>
              </div>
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
              {settings?.require_checkin && (
                <div
                  className={cn(
                    'flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-sm',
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
                    <div className='flex flex-wrap items-center gap-x-3 gap-y-1 ps-6 text-xs'>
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
              <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
                <Badge variant='secondary' className='font-normal'>
                  <RefreshCw className='me-1 size-3.5' />
                  {t('Auto refresh every 5 seconds')}
                </Badge>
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

          {/* 全域 */}
          <Card>
            <CardHeader>
              <CardTitle className='flex min-w-0 flex-wrap items-center gap-2'>
                <Users className='size-5 shrink-0' />{' '}
                <span className='min-w-0'>{t('Global rice')}</span>
                <Badge
                  variant='secondary'
                  className='ms-0 max-w-full text-center font-normal whitespace-normal sm:ms-auto'
                >
                  <Clock className='me-1 size-3.5' />{' '}
                  {t('Resets daily at 0:00 Shanghai time')}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className='space-y-3'>
              <div className='flex items-center justify-between text-sm'>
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
              <div className='grid min-w-0 grid-cols-3 gap-2 sm:gap-4'>
                <StatBox label={t('Used')} value={global?.used_tokens ?? 0} />
                <StatBox
                  label={t('Remaining')}
                  value={global?.remaining_tokens ?? 0}
                  green
                />
                <StatBox label={t('Total')} value={global?.total_tokens ?? 0} />
              </div>
            </CardContent>
          </Card>

          {/* 模型用量排行 */}
          <Card>
            <CardHeader>
              <CardTitle className='flex flex-wrap items-center gap-2'>
                <Trophy className='size-5 shrink-0 text-amber-500' />
                <span>{t('Model usage ranking')}</span>
                <Badge variant='secondary' className='ms-auto font-normal'>
                  {t('Today')}
                </Badge>
                <div
                  className='flex w-full gap-1 sm:ms-auto sm:w-auto'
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
            <CardContent className='space-y-3'>
              {models.length === 0 ? (
                <div className='text-muted-foreground py-6 text-center text-sm'>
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

          {/* 个人：今日 + 永久 */}
          <div className='grid gap-6 md:grid-cols-2'>
            <Card>
              <CardHeader>
                <CardTitle className='flex items-center gap-2'>
                  {t('Today Remaining')}
                  <Badge variant='secondary' className='ms-auto font-normal'>
                    <Clock className='me-1 size-3.5' /> {t('Daily reset')}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className='space-y-3'>
                <AnimatedNumber
                  value={my?.today.remaining_tokens ?? 0}
                  className='block text-3xl font-bold break-all text-emerald-500 sm:text-4xl'
                />
                <div className='text-muted-foreground text-sm'>
                  {t('Of daily limit')}{' '}
                  <AnimatedNumber
                    value={my?.today.limit_tokens ?? 0}
                    className='tabular-nums'
                  />
                </div>
                <div className='flex items-center justify-between text-sm'>
                  <span className='text-muted-foreground'>
                    {t('Used percentage')}
                  </span>
                  <AnimatedNumber
                    value={todayUsedPct}
                    format={(n) => n.toFixed(1) + '%'}
                    className='font-semibold tabular-nums'
                  />
                </div>
                <RiceBar value={todayUsedPct} remainingPct={todayRemainPct} />
                <div className='text-muted-foreground flex justify-between gap-3 text-xs'>
                  <span className='inline-flex gap-1'>
                    {t('Used')}:{' '}
                    <AnimatedNumber
                      value={my?.today.used_tokens ?? 0}
                      className='tabular-nums'
                    />
                  </span>
                  <span className='inline-flex gap-1'>
                    {t('Remaining')}:{' '}
                    <AnimatedNumber
                      value={my?.today.remaining_tokens ?? 0}
                      className='tabular-nums'
                    />
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className='flex items-center gap-2'>
                  {t('Permanent Quota')}
                  <Badge variant='secondary' className='ms-auto font-normal'>
                    {t('Never resets')}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className='space-y-3'>
                <AnimatedNumber
                  value={my?.permanent.remaining_tokens ?? 0}
                  className='block text-3xl font-bold break-all text-emerald-500 sm:text-4xl'
                />
                <div className='text-muted-foreground text-sm'>
                  {t('From invites, never expires')}
                </div>
                <div className='bg-muted/40 rounded-lg border p-3 text-sm'>
                  <span className='text-muted-foreground'>
                    {t('Per invite')}
                  </span>
                  <span className='ms-1 font-semibold text-emerald-500'>
                    +{fmtRule(my?.invite.reward_per_user_tokens ?? 0)} tokens
                  </span>
                  <span className='text-muted-foreground'>
                    {' '}
                    · {t('Never resets')}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* 邀请概览 */}
          <Card>
            <CardHeader>
              <CardTitle className='flex items-center gap-2'>
                <User className='size-5' /> {t('My Invites')}
              </CardTitle>
            </CardHeader>
            <CardContent className='space-y-3'>
              <div className='bg-muted/40 rounded-lg border p-3 text-sm'>
                <span className='text-muted-foreground'>{t('Per invite')}</span>
                <span className='ms-1 font-semibold text-emerald-500'>
                  +{fmtRule(my?.invite.reward_per_user_tokens ?? 0)} tokens
                </span>
                <span className='text-muted-foreground'>
                  {' '}
                  · {t('Never resets')}
                </span>
              </div>
              <div className='grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4'>
                <StatBox
                  label={t('Invited users')}
                  value={my?.invite.count ?? 0}
                  format={(n) => String(Math.round(n))}
                />
                <StatBox
                  label={t('Joined today')}
                  value={my?.invite.today_joined ?? 0}
                  format={(n) => String(Math.round(n))}
                />
                <StatBox
                  label={t('Joined in last 7 days')}
                  value={my?.invite.recent_joined ?? 0}
                  format={(n) => String(Math.round(n))}
                />
                <StatBox
                  label={t('Rewards granted')}
                  value={my?.invite.total_reward_tokens ?? 0}
                  green
                />
              </div>
            </CardContent>
          </Card>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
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
    <div className='bg-muted/40 min-w-0 overflow-hidden rounded-lg border p-3 sm:p-4'>
      <div className='text-muted-foreground truncate text-xs'>{label}</div>
      <AnimatedNumber
        value={value}
        format={format}
        className={cn(
          'mt-1 block break-all text-lg font-bold tabular-nums sm:text-2xl',
          green && 'text-emerald-500'
        )}
      />
    </div>
  )
}
