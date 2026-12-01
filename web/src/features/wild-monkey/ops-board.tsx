/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleSlash,
  Coins,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { hasPermission } from '@/lib/admin-permissions'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { getWildMonkeyOps } from './api'
import { BlockUpstreamButton } from './components/block-upstream-button'
import { WildMonkeyPresetManager } from './components/wild-monkey-preset-manager'
import { formatBytes } from './lib/format-bytes'

/**
 * failRateBarClass 失败率进度条的颜色。
 *
 * 绿 = 一切正常；琥珀 = 偶有失败；红 = 失败率偏高（上游可能有问题）。
 */
function failRateBarClass(failRate: number): string {
  if (failRate >= 20) return 'bg-destructive'
  if (failRate > 0) return 'bg-amber-500'
  return 'bg-emerald-500'
}

/** WINDOW_LABELS 时间窗档位 → i18n key。 */
const WINDOW_LABELS: Record<string, string> = {
  '1': 'Last hour',
  '24': 'Last 24 hours',
  '168': 'Last 7 days',
  '720': 'Last 30 days',
  '0': 'All time',
}

/**
 * WildMonkeyOpsBoard 野生猴子运营看板（root / 管理员）。
 *
 * 回答四个问题：这个业务线整体跑了多少、谁在用、钱从哪来、
 * 上游有多少在报错。
 */
export function WildMonkeyOpsBoard() {
  const { t } = useTranslation()
  const [windowHours, setWindowHours] = useState('24')
  const windowLabel = t(WINDOW_LABELS[windowHours] ?? 'Last 24 hours')

  // 后端接口本来就有 AdminAuth + injection.read 双重校验，这里再挡一层：
  // 普通用户不该看到「野生猴子运营看板」这个页面，更不该看到任何上游信息。
  const currentUser = useAuthStore((state) => state.auth.user)
  const canRead = hasPermission(currentUser, 'injection', 'read')

  const opsQuery = useQuery({
    queryKey: ['wild-monkey-ops', windowHours],
    queryFn: () =>
      getWildMonkeyOps({ window_hours: Number(windowHours), limit: 50 }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    // 没权限就不发请求 —— 避免把（会被拒的）管理请求打到后端。
    enabled: canRead,
  })

  if (!canRead) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Injection Center Operations')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <EmptyState
            title={t('No permission')}
            description={t(
              'Ask the root account to grant you Injection Center operations access.'
            )}
            bordered
            className='min-h-0 py-8'
          />
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  const overview = opsQuery.data?.overview
  const users = opsQuery.data?.users ?? []
  const channels = opsQuery.data?.channels ?? []
  const failures = opsQuery.data?.failures ?? []
  const upstreams = opsQuery.data?.upstreams ?? []

  const failureRateText =
    overview && overview.requests > 0
      ? ((overview.failed_requests / overview.requests) * 100).toFixed(1)
      : '0.0'

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Injection Center Operations')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Select
          value={windowHours}
          onValueChange={(value) => {
            if (value) setWindowHours(value)
          }}
        >
          <SelectTrigger className='h-8 w-36'>
            {/* SelectValue 要显式给 children，否则只显示原始 value（如 "24"）。 */}
            <SelectValue>{windowLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='1'>{t(WINDOW_LABELS['1'])}</SelectItem>
            <SelectItem value='24'>{t(WINDOW_LABELS['24'])}</SelectItem>
            <SelectItem value='168'>{t(WINDOW_LABELS['168'])}</SelectItem>
            <SelectItem value='720'>{t(WINDOW_LABELS['720'])}</SelectItem>
            <SelectItem value='0'>{t(WINDOW_LABELS['0'])}</SelectItem>
          </SelectContent>
        </Select>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='space-y-4'>
          {/* ── 总览 ─────────────────────────────────────────── */}
          <div className='grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6'>
            <MetricTile
              icon={Activity}
              label={t('Channels')}
              value={formatNumber(overview?.channels ?? 0)}
              hint={`${formatNumber(overview?.enabled_channels ?? 0)} ${t('enabled')}`}
            />
            <MetricTile
              icon={Users}
              label={t('Active users')}
              value={formatNumber(overview?.active_users ?? 0)}
              hint={`${formatNumber(overview?.spaces ?? 0)} ${t('registered')}`}
            />
            <MetricTile
              icon={Activity}
              label={t('Requests')}
              value={formatNumber(overview?.requests ?? 0)}
              hint={`${failureRateText}% ${t('failed')}`}
            />
            <MetricTile
              icon={ArrowDownToLine}
              label={t('Upload')}
              value={formatBytes(overview?.bytes_in ?? 0)}
            />
            <MetricTile
              icon={ArrowUpFromLine}
              label={t('Download')}
              value={formatBytes(overview?.bytes_out ?? 0)}
            />
            <MetricTile
              icon={Coins}
              label={t('Revenue')}
              value={formatQuotaWithCurrency(overview?.quota ?? 0)}
              hint={`${formatQuotaWithCurrency(overview?.total_quota ?? 0)} ${t('all time')}`}
            />
          </div>

          {/* ── 用户排行 ─────────────────────────────────────── */}
          <Card size='sm'>
            <CardHeader>
              <CardTitle className='text-base'>{t('Top users')}</CardTitle>
              <CardDescription>
                {t('Injection Center usage ranked by revenue.')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {users.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title={t('No Injection Center usage yet')}
                  bordered
                  className='min-h-0 py-8'
                />
              ) : (
                <div className='space-y-1.5'>
                  {users.map((user) => (
                    <div
                      key={user.user_id}
                      className='bg-muted/40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2.5 py-1.5 text-xs'
                    >
                      <span className='font-medium'>
                        {user.username || `#${user.user_id}`}
                      </span>
                      <span className='text-muted-foreground'>
                        {t('User ID')}: {user.user_id}
                      </span>
                      <span className='text-muted-foreground'>
                        {formatNumber(user.channels)} {t('channels')}
                      </span>
                      <span className='text-muted-foreground'>
                        {formatNumber(user.requests)} {t('requests')}
                      </span>
                      <span className='text-muted-foreground'>
                        {formatBytes(user.bytes_in + user.bytes_out)}
                      </span>
                      {user.failed_requests > 0 && (
                        <Badge variant='warning' className='text-[10px]'>
                          {formatNumber(user.failed_requests)} {t('failed')}
                        </Badge>
                      )}
                      <span className='ml-auto font-medium tabular-nums'>
                        {formatQuotaWithCurrency(user.quota)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── 失败原因 ─────────────────────────────────────── */}
          {failures.length > 0 && (
            <Card size='sm'>
              <CardHeader>
                <CardTitle className='text-base'>
                  {t('Failure reasons')}
                </CardTitle>
                <CardDescription>
                  {t(
                    'What upstream errors came back in this window. 503/522 usually means the upstream is overloaded, 404 means the path is wrong.'
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className='space-y-1.5'>
                  {failures.map((failure) => (
                    <div
                      key={`${failure.status}-${failure.error}`}
                      className='bg-muted/40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2.5 py-1.5 text-xs'
                    >
                      <Badge variant='warning' className='shrink-0 text-[10px]'>
                        {failure.status}
                      </Badge>
                      <code className='text-muted-foreground min-w-0 flex-1 break-all'>
                        {failure.error}
                      </code>
                      <span className='ml-auto shrink-0 font-medium tabular-nums'>
                        {formatNumber(failure.count)} {t('times')}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* ── 上游健康度 ───────────────────────────────────── */}
          {upstreams.length > 0 && (
            <Card size='sm'>
              <CardHeader>
                <CardTitle className='text-base'>
                  {t('Upstream health')}
                </CardTitle>
                <CardDescription>
                  {t(
                    'Aggregated by upstream. A high failure rate here usually means that upstream is the problem, not the users.'
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className='space-y-1.5'>
                  {upstreams.map((upstream) => {
                    const failRate =
                      upstream.total_requests > 0
                        ? (upstream.failed_requests / upstream.total_requests) *
                          100
                        : 0
                    return (
                      <div
                        key={upstream.upstream}
                        className='bg-muted/40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2.5 py-1.5 text-xs'
                      >
                        <code className='min-w-0 flex-1 truncate'>
                          {upstream.upstream}
                        </code>
                        <span className='text-muted-foreground shrink-0'>
                          {formatNumber(upstream.channels)} {t('channels')}
                        </span>
                        <span className='text-muted-foreground shrink-0'>
                          {formatNumber(upstream.users)} {t('users')}
                        </span>
                        <span className='text-muted-foreground shrink-0'>
                          {formatBytes(upstream.bytes)}
                        </span>
                        {upstream.total_requests > 0 && (
                          <span className='flex w-24 shrink-0 items-center gap-1.5'>
                            <span className='bg-muted h-1.5 flex-1 overflow-hidden rounded-full'>
                              <span
                                className={`block h-full rounded-full ${failRateBarClass(failRate)}`}
                                style={{ width: `${Math.min(100, failRate)}%` }}
                              />
                            </span>
                            <span className='text-muted-foreground w-9 text-right tabular-nums'>
                              {failRate.toFixed(0)}%
                            </span>
                          </span>
                        )}
                        <span className='shrink-0 font-medium tabular-nums'>
                          {formatQuotaWithCurrency(upstream.quota)}
                        </span>
                        <BlockUpstreamButton
                          upstream={upstream.upstream}
                          channels={upstream.channels}
                          users={upstream.users}
                        />
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {/* ── 渠道明细 ─────────────────────────────────────── */}
          <Card size='sm'>
            <CardHeader>
              <CardTitle className='text-base'>{t('All channels')}</CardTitle>
              <CardDescription>
                {t('Every Injection Center channel on this site, ranked by revenue.')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {channels.length === 0 ? (
                <EmptyState
                  icon={CircleSlash}
                  title={t('No channels yet')}
                  bordered
                  className='min-h-0 py-8'
                />
              ) : (
                <div className='overflow-x-auto'>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('Channel')}</TableHead>
                        <TableHead>{t('Owner')}</TableHead>
                        <TableHead>{t('Upstream')}</TableHead>
                        <TableHead className='text-right'>
                          {t('Requests')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Traffic')}
                        </TableHead>
                        <TableHead className='text-right'>
                          {t('Revenue')}
                        </TableHead>
                        <TableHead>{t('Status')}</TableHead>
                        <TableHead>{t('Last used')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {channels.map((channel) => (
                        <TableRow key={channel.id}>
                          <TableCell className='font-medium'>
                            {channel.name}
                          </TableCell>
                          <TableCell className='text-muted-foreground text-xs'>
                            {channel.username || `#${channel.user_id}`}
                          </TableCell>
                          <TableCell className='text-muted-foreground max-w-[220px] truncate font-mono text-xs'>
                            {channel.upstream}
                          </TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {formatNumber(channel.requests)}
                          </TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {formatBytes(channel.bytes_in + channel.bytes_out)}
                          </TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {formatQuotaWithCurrency(channel.quota)}
                          </TableCell>
                          <TableCell>
                            <div className='flex items-center gap-1'>
                              <Badge
                                variant={
                                  channel.enabled ? 'default' : 'secondary'
                                }
                                className='text-[10px]'
                              >
                                {channel.enabled ? t('Enabled') : t('Disabled')}
                              </Badge>
                              {channel.failed_requests > 0 && (
                                <Badge
                                  variant='warning'
                                  className='text-[10px]'
                                >
                                  {formatNumber(channel.failed_requests)}{' '}
                                  {t('failed')}
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className='text-muted-foreground text-xs'>
                            {channel.last_used_at
                              ? formatTimestampToDate(channel.last_used_at)
                              : '-'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── 内置提示词 ─────────────────────────────────────
              运营在这里配好的提示词，所有用户都能在渠道上单选使用。 */}
          <WildMonkeyPresetManager />
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

/** MetricTile 总览指标块。 */
function MetricTile(props: {
  icon: typeof Activity
  label: string
  value: string
  hint?: string
}) {
  const Icon = props.icon
  return (
    <Card size='sm'>
      <CardContent className='px-3 py-2.5'>
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <Icon className='size-3' aria-hidden='true' />
          {props.label}
        </div>
        <div className='mt-0.5 text-lg font-semibold tracking-tight tabular-nums'>
          {props.value}
        </div>
        {props.hint ? (
          <div className='text-muted-foreground text-[10px]'>{props.hint}</div>
        ) : null}
      </CardContent>
    </Card>
  )
}
