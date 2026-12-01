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
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { KeyRound, Plus, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import { getWildMonkeyInfo, getWildMonkeyPresets, getWildMonkeyUsage } from './api'
import { WildMonkeyChannelForm } from './components/wild-monkey-channel-form'
import { WildMonkeyConnectionCard } from './components/wild-monkey-connection-card'
import { WildMonkeyLiveBadge } from './components/wild-monkey-live-badge'
import { WildMonkeyChannelRow } from './components/wild-monkey-channel-row'
import {
  WildMonkeyUsageTable,
  type WildMonkeyUsageStatusFilter,
} from './components/wild-monkey-usage-table'
import { formatBytes } from './lib/format-bytes'
import { wildMonkeyLiveOptions } from './lib/poll-options'

/**
 * 野生猴子（Injection Center，spec 340）
 *
 * 与主站其它业务完全隔离的一条业务线：用户自配上游与上游 Key，本站只做
 * 透明转发并按上下行字节计费。请求体与响应体默认不落库；只有用户在该渠道
 * 上显式打开「调试模式」时，才会存进抓包表（7 天过期）供自己排查。
 */
export function WildMonkey() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)

  // 数值与用量明细每 5 秒自动刷新，不用手动刷新页面。
  const infoQuery = useQuery({
    queryKey: ['wild-monkey-info'],
    queryFn: getWildMonkeyInfo,
    // 刷新时保留上一批数据，避免数字在刷新瞬间清零再跳回。
    placeholderData: keepPreviousData,
    ...wildMonkeyLiveOptions,
  })

  // 运营配置的内置提示词：只取启用中的，供渠道单选。
  const presetsQuery = useQuery({
    queryKey: ['wild-monkey-presets'],
    queryFn: getWildMonkeyPresets,
  })

  // 用量明细分页 + 状态筛选：默认不过滤（成功与失败都列），
  // 用户主动点「仅失败」时才筛。
  const [usagePage, setUsagePage] = useState(1)
  const [usageStatus, setUsageStatus] =
    useState<WildMonkeyUsageStatusFilter>('')

  const usageQuery = useQuery({
    queryKey: ['wild-monkey-usage', usagePage, usageStatus],
    queryFn: () =>
      getWildMonkeyUsage({
        page: usagePage,
        pageSize: 20,
        status: usageStatus || undefined,
      }),
    placeholderData: keepPreviousData,
    ...wildMonkeyLiveOptions,
  })

  const info = infoQuery.data
  const channelCount = info?.channels.length ?? 0
  const maxChannels = info?.pricing.max_channels ?? 5
  const atCap = channelCount >= maxChannels

  if (infoQuery.isLoading) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Injection Center')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <Skeleton className='h-64 w-full' />
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Injection Center')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <WildMonkeyLiveBadge
          isFetching={infoQuery.isFetching || usageQuery.isFetching}
        />
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='space-y-4'>
          <p className='text-muted-foreground text-sm'>
            {t(
              'See it, rewrite it, inject it — before your request reaches the upstream.'
            )}
          </p>
          <WildMonkeyPrivacyCard />

          <Card size='sm'>
            <CardHeader>
              <CardTitle className='text-base'>{t('Pricing')}</CardTitle>
              <CardDescription>
                {info?.pricing.description}
              </CardDescription>
            </CardHeader>
            <CardContent className='flex flex-wrap items-center gap-3 text-sm'>
              <span className='text-lg font-semibold'>
                {info?.pricing.price_text}
              </span>
              <span className='text-muted-foreground'>
                {t('billed on total bytes sent and received')}
              </span>
              <Badge variant='secondary'>
                {t('Up to {{count}} channels', { count: maxChannels })}
              </Badge>
            </CardContent>
          </Card>

          {info ? (
            <>
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
                <SummaryTile
                  label={t('Requests')}
                  value={formatNumber(info?.summary.requests ?? 0)}
                />
                <SummaryTile
                  label={t('Upload')}
                  value={formatBytes(info?.summary.bytes_in ?? 0)}
                />
                <SummaryTile
                  label={t('Download')}
                  value={formatBytes(info?.summary.bytes_out ?? 0)}
                />
                <SummaryTile
                  label={t('Charged')}
                  value={formatQuotaWithCurrency(info?.summary.quota ?? 0)}
                />
              </div>

              <WildMonkeyConnectionCard />

              <Card size='sm'>
                <CardHeader className='flex-row items-start justify-between gap-3'>
                  <div className='min-w-0'>
                    <CardTitle className='text-base'>
                      {t('Your channels')}
                    </CardTitle>
                    <CardDescription>
                      {t(
                        'Each channel points at one upstream. Give the access key to your client.'
                      )}
                    </CardDescription>
                  </div>
                  <Button
                    size='sm'
                    onClick={() => setShowCreate((v) => !v)}
                    disabled={atCap}
                  >
                    <Plus className='size-3.5' aria-hidden='true' />
                    {t('Add channel')}
                  </Button>
                </CardHeader>
                <CardContent className='space-y-3'>
                  {atCap && (
                    <p className='text-muted-foreground text-xs'>
                      {t(
                        'You have reached the maximum of {{count}} channels. Delete one to add another.',
                        { count: maxChannels }
                      )}
                    </p>
                  )}
                  {showCreate && !atCap && (
                    <WildMonkeyChannelForm
                      stripModes={info?.strip_modes ?? []}
                      presets={presetsQuery.data ?? []}
                      onCreated={() => {
                        setShowCreate(false)
                        void queryClient.invalidateQueries({
                          queryKey: ['wild-monkey-info'],
                        })
                      }}
                    />
                  )}
                  {channelCount === 0 ? (
                    <EmptyState
                      icon={KeyRound}
                      title={t('No channels yet')}
                      description={t(
                        'Add a channel to start forwarding requests to your own upstream.'
                      )}
                      bordered
                      className='min-h-0 py-8'
                    />
                  ) : (
                    <div className='space-y-2'>
                      {info?.channels.map((ch) => (
                        <WildMonkeyChannelRow
                          key={ch.id}
                          channel={ch}
                          stripModes={info?.strip_modes ?? []}
                          presets={presetsQuery.data ?? []}
                          onChanged={() =>
                            void queryClient.invalidateQueries({
                              queryKey: ['wild-monkey-info'],
                            })
                          }
                        />
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card size='sm'>
                <CardHeader>
                  <CardTitle className='text-base'>{t('Recent usage')}</CardTitle>
                  <CardDescription>
                    {t('Byte-level accounting for every request you made.')}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <WildMonkeyUsageTable
                    items={usageQuery.data?.items ?? []}
                    loading={usageQuery.isLoading}
                    total={usageQuery.data?.total ?? 0}
                    page={usageQuery.data?.page ?? usagePage}
                    pageSize={usageQuery.data?.page_size ?? 20}
                    status={usageStatus}
                    onPageChange={setUsagePage}
                    onStatusChange={(next) => {
                      setUsageStatus(next)
                      setUsagePage(1)
                    }}
                  />
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

/** WildMonkeyPrivacyCard 隐私承诺说明。 */
function WildMonkeyPrivacyCard() {
  const { t } = useTranslation()
  return (
    <Card size='sm'>
      <CardHeader>
        <div className='flex items-center gap-2'>
          <ShieldCheck
            className='size-4 text-emerald-600'
            aria-hidden='true'
          />
          <CardTitle className='text-base'>
            {t('Your data stays yours')}
          </CardTitle>
        </div>
        <CardDescription>
          {t(
            'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className='text-muted-foreground space-y-1.5 text-sm'>
          <li>
            • {t('No prompt, no answer, no code is ever written to our database or logs.')}
          </li>
          <li>
            • {t('Your upstream keys are encrypted at rest and never shown to staff.')}
          </li>
          <li>
            • {t('Injection Center is isolated from every other part of this platform.')}
          </li>
          <li>• {t('We only ever see byte counters — never content.')}</li>
        </ul>
      </CardContent>
    </Card>
  )
}

function SummaryTile(props: { label: string; value: string }) {
  return (
    <Card size='sm'>
      <CardContent className='px-3 py-2.5'>
        <div className='text-muted-foreground truncate text-[11px]'>
          {props.label}
        </div>
        <div className='text-lg font-semibold tracking-tight tabular-nums'>
          {props.value}
        </div>
      </CardContent>
    </Card>
  )
}
