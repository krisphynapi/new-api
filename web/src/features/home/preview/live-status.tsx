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
/**
 * 首页「实时运营 + 双轨并行」区块。
 *
 * 数据全部来自公开接口，不写死、不编造：
 *   /api/perf-metrics/summary  → 成功率 / 平均延迟 / 平均 TPS
 *   /api/pricing               → 在售模型数
 *   /api/rankings              → 热门模型 Top 5
 *   /api/status                → 版本 / 启动时间（算运行时长）
 * 任一接口失败只让对应卡片显示 '-'，不拖垮整页。
 */
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Gauge,
  HeartHandshake,
  Layers3,
  TrendingUp,
  Zap,
} from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { api } from '@/lib/api'
import { useStatus } from '@/hooks/use-status'
import { getModuleAccessFromStatus } from '@/lib/nav-modules'
import { formatNumber } from '@/lib/format'
import { toIntlLocale } from '@/i18n/languages'

type PerfSummary = {
  success_rate?: number
  avg_latency_ms?: number
  avg_tps?: number
}
type RankingModel = { rank: number; model_name: string; vendor?: string; share?: number }

/** 公开接口有两种返回：裸数组（pricing）与 {success,data}（其余）。 */
function usePublicJson<T>(key: string, url: string, enabled = true) {
  return useQuery<T>({
    queryKey: ['home-live', key],
    queryFn: async () => {
      const res = await api.get(url)
      return res.data as T
    },
    enabled,
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function LiveStatusSection() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // 排行榜模块可在站点设置里关闭，关闭后 /api/rankings 返回 403：不要再打这个接口。
  const { status, loading: statusLoading } = useStatus()
  const rankingsEnabled =
    !statusLoading &&
    getModuleAccessFromStatus(
      status as Record<string, unknown> | null,
      'rankings'
    ).enabled

  const perfQ = usePublicJson<{ data?: { summary?: PerfSummary } }>('perf', '/api/perf-metrics/summary')
  const pricingQ = usePublicJson<unknown[]>('pricing', '/api/pricing')
  const rankingQ = usePublicJson<{ data?: { models?: RankingModel[] } }>('rankings', '/api/rankings', rankingsEnabled)
  const statusQ = usePublicJson<{ data?: { version?: string; start_time?: number } }>('status', '/api/status')

  const summary = perfQ.data?.data?.summary
  const modelCount = Array.isArray(pricingQ.data) ? pricingQ.data.length : null
  const topModels = rankingQ.data?.data?.models?.slice(0, 5) ?? []
  const startedAt = statusQ.data?.data?.start_time ?? 0
  const version = statusQ.data?.data?.version ?? ''

  let uptimeLabel = '-'
  if (startedAt > 0) {
    const days = Math.max(0, Math.floor((Date.now() / 1000 - startedAt) / 86400))
    uptimeLabel = t('{{count}} days', { count: days })
  }

  const metrics = [
    {
      icon: CheckCircle2,
      label: t('Success rate'),
      value: summary?.success_rate != null ? `${formatNumber(summary.success_rate, locale)}%` : '-',
      hint: t('Recent requests'),
    },
    {
      icon: Gauge,
      label: t('Avg latency'),
      value: summary?.avg_latency_ms != null
        ? t('{{count}} ms', { count: formatNumber(summary.avg_latency_ms, locale) })
        : '-',
      hint: t('End-to-end'),
    },
    {
      icon: Layers3,
      label: t('Models available'),
      value: modelCount != null ? formatNumber(modelCount, locale) : '-',
      hint: t('Priced models'),
    },
    {
      icon: Clock3,
      label: t('Service uptime'),
      value: uptimeLabel,
      hint: version ? `v${version}` : t('Since last restart'),
    },
  ]

  return (
    <section className='mx-auto w-full max-w-6xl px-6 py-14 md:py-20'>
      <div className='mb-8 text-center'>
        <div className='text-primary mb-2 text-[11px] font-semibold tracking-widest uppercase'>
          {t('Live operations')}
        </div>
        <h2 className='text-xl font-bold tracking-tight md:text-2xl'>
          {t('Real numbers, not marketing')}
        </h2>
        <p className='text-muted-foreground mt-2 text-[13px]'>
          {t('Service health and model availability, refreshed from public endpoints.')}
        </p>
      </div>

      {/* 真实运营指标：原生 Card，2 列手机端 / 4 列桌面 */}
      <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
        {metrics.map((m) => (
          <Card key={m.label} className='gap-1 py-3'>
            <CardContent className='flex items-start gap-2.5 px-3.5'>
              <div className='bg-primary/10 text-primary rounded-lg p-2'>
                <m.icon className='size-4' />
              </div>
              <div className='min-w-0'>
                <div className='text-muted-foreground truncate text-[11px]'>{m.label}</div>
                <div className='truncate text-lg font-semibold tabular-nums'>{m.value}</div>
                <div className='text-muted-foreground truncate text-[10px]'>{m.hint}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 热门模型 + 双轨并行定位：两列卡片 */}
      <div className='mt-4 grid gap-3 lg:grid-cols-2'>
        <Card className='gap-0 py-0'>
          <CardHeader className='px-4 py-3'>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <TrendingUp className='size-4' />
              {t('Most used models')}
            </CardTitle>
            <CardDescription className='text-xs'>{t('By token share, recent window')}</CardDescription>
          </CardHeader>
          <CardContent className='px-4 pb-4'>
            {topModels.length === 0 ? (
              <div className='text-muted-foreground py-4 text-center text-xs'>
                {t('No data yet')}
              </div>
            ) : (
              <ol className='space-y-1.5'>
                {topModels.map((m) => (
                  <li key={m.model_name} className='flex items-center gap-2 text-xs'>
                    <span className='text-muted-foreground w-4 shrink-0 tabular-nums'>{m.rank}</span>
                    <span className='min-w-0 flex-1 truncate font-mono'>{m.model_name}</span>
                    <Badge variant='outline' className='shrink-0 text-[10px]'>
                      {m.share != null ? `${formatNumber(m.share * 100, locale)}%` : '-'}
                    </Badge>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <Card className='gap-0 py-0'>
          <CardHeader className='px-4 py-3'>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <HeartHandshake className='size-4' />
              {t('Two tracks, one platform')}
            </CardTitle>
            <CardDescription className='text-xs'>
              {t('Half community, half commercial — kept clearly separate.')}
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-3 px-4 pb-4'>
            <div className='bg-muted/30 rounded-lg border px-3 py-2.5'>
              <div className='flex items-center gap-2 text-xs font-semibold'>
                <Activity className='size-3.5' />
                {t('Community track')}
              </div>
              <p className='text-muted-foreground mt-1 text-[11px] leading-relaxed'>
                {t('Free or low-cost access for individuals, learners and open-source builders, funded and maintained by the project itself.')}
              </p>
            </div>
            <div className='bg-muted/30 rounded-lg border px-3 py-2.5'>
              <div className='flex items-center gap-2 text-xs font-semibold'>
                <Zap className='size-3.5' />
                {t('Commercial track')}
              </div>
              <p className='text-muted-foreground mt-1 text-[11px] leading-relaxed'>
                {t('Paid plans with clear pricing, quotas and support for teams and production workloads. Independent from the community track.')}
              </p>
            </div>
            <div className='flex flex-wrap gap-2 pt-0.5'>
              <Button variant='outline' size='sm' className='h-8 text-xs' render={<Link to='/pricing' />}>
                {t('View pricing')}
                <ArrowUpRight className='ml-1 size-3' />
              </Button>
              <Button variant='ghost' size='sm' className='h-8 text-xs' render={<Link to='/about' />}>
                {t('About us')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  )
}
