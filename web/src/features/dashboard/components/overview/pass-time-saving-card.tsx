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
import {
  ChevronDown,
  ChevronUp,
  CrownIcon,
  InfoIcon,
  TimerResetIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { getPassTimeSaving } from '@/features/dashboard/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

interface PassTimeSavingEvent {
  user_id: number
  saved_seconds: number
  total_saved_seconds: number
  period_saved_seconds: number
  compared_request_count: number
  at: number
}

/** 秒级精度：1h 02m 03s / 12m 34s / 45s */
function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
  }
  if (minutes > 0) {
    return `${minutes}m ${String(secs).padStart(2, '0')}s`
  }
  return `${secs}s`
}

/**
 * 数据看板「优先通行证省时」卡片（spec 239 / 240 / 241）。
 *
 * - 只有当前持有生效通行证的账号才渲染（无通行证 → 不渲染）
 * - 收起/展开有过渡动画，不是生硬地跳出来
 * - 时间精确到秒，并通过 SSE 实时更新：请求结算后后端立即推送，数字自己跳
 */
export function PassTimeSavingCard() {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [livePeriod, setLivePeriod] = useState<number | null>(null)
  const [liveCompared, setLiveCompared] = useState<number | null>(null)
  const [liveTotal, setLiveTotal] = useState<number | null>(null)
  const sourceRef = useRef<EventSource | null>(null)
  // 响应式订阅访问令牌：令牌轮换后需要重建 SSE，否则连接会一直 401。
  const accessToken = useAuthStore((state) => state.auth.accessToken)

  const { data, refetch } = useQuery({
    queryKey: ['user', 'pass-time-saving'],
    queryFn: async () => {
      const result = requireServerSuccess(await getPassTimeSaving())
      return result.data ?? null
    },
    // 通行证可能在页面打开期间生效/到期，这里保持较短的新鲜期，
    // 避免「刚买完通行证要刷新页面才看到卡片」。
    staleTime: 60 * 1000,
    refetchOnMount: 'always',
    retry: false,
  })

  const hasPass = Boolean(data?.has_active_pass)

  // 实时通道：只在持证用户身上建立 SSE 连接（spec 241）。
  //
  // 容错要点（spec 255）：
  //   1. 令牌作为依赖，轮换后重建连接 —— 否则旧连接一直 401，数字再也不动；
  //   2. 连接异常时按退避重连，避免浏览器原生重连在 401 上无限空转；
  //   3. 若长时间收不到任何事件，用普通接口兜底刷新一次。
  useEffect(() => {
    if (!hasPass) return
    let closed = false
    let retryTimer: number | null = null
    let lastEventAt = Date.now()
    let retries = 0

    const connect = () => {
      if (closed) return
      // EventSource 不能自定义请求头，访问令牌通过查询参数传递。
      const url = accessToken
        ? `/api/user/self/pass-time-saving/stream?access_token=${encodeURIComponent(accessToken)}`
        : '/api/user/self/pass-time-saving/stream'
      const source = new EventSource(url)
      sourceRef.current = source

      const handle = (raw: MessageEvent) => {
        retries = 0
        lastEventAt = Date.now()
        try {
          const event = JSON.parse(raw.data) as PassTimeSavingEvent
          // 服务端直接给出当前区间的累计值，避免前后端各自累加导致不一致。
          if (typeof event.period_saved_seconds === 'number') {
            setLivePeriod(event.period_saved_seconds)
          }
          setLiveCompared(event.compared_request_count ?? null)
          setLiveTotal(event.total_saved_seconds ?? null)
        } catch {
          // 忽略无法解析的事件
        }
      }
      source.addEventListener('pass-time-saving', handle as EventListener)

      source.addEventListener('error', () => {
        source.removeEventListener('pass-time-saving', handle as EventListener)
        source.close()
        if (closed) return
        // 退避重连：2s → 4s → 8s，上限 30s。
        retries += 1
        const delay = Math.min(30_000, 2_000 * 2 ** Math.min(retries, 4))
        retryTimer = window.setTimeout(connect, delay)
      })
    }

    connect()

    // 兜底：60 秒没有任何事件（含心跳）就主动刷新一次普通接口。
    const watchdog = window.setInterval(() => {
      if (Date.now() - lastEventAt > 60_000) {
        void refetch()
      }
    }, 30_000)

    return () => {
      closed = true
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      window.clearInterval(watchdog)
      sourceRef.current?.close()
      sourceRef.current = null
    }
  }, [hasPass, accessToken, refetch])

  // 数字平滑过渡：目标值变化时用 requestAnimationFrame 缓动过去，避免数字硬跳。
  const basePeriodForAnim = Math.max(0, Number(data?.period_saved_seconds || 0))
  const target = livePeriod !== null ? livePeriod : basePeriodForAnim
  const [displayed, setDisplayed] = useState(target)
  const displayRef = useRef(target)
  useEffect(() => {
    if (!hasPass) return
    const start = displayRef.current
    const end = target
    // 首次拿到基线数据时直接显示，不做动画。
    if (start === 0 && end > 0) {
      displayRef.current = end
      setDisplayed(end)
      return
    }
    if (Math.abs(end - start) < 0.01) {
      displayRef.current = end
      setDisplayed(end)
      return
    }
    let raf = 0
    const startedAt = performance.now()
    const duration = 600
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const value = start + (end - start) * eased
      displayRef.current = value
      setDisplayed(value)
      if (progress < 1) {
        raf = requestAnimationFrame(tick)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, hasPass])

  if (!hasPass) return null

  const basePeriod = Math.max(0, Number(data?.period_saved_seconds || 0))
  const periodSaved = livePeriod !== null ? livePeriod : basePeriod
  const comparedCount =
    liveCompared !== null
      ? liveCompared
      : Number(data?.compared_request_count || 0)
  const totalSaved =
    liveTotal !== null
      ? liveTotal
      : Math.max(0, Number(data?.total_saved_seconds || 0))
  const showHistory = totalSaved > periodSaved + 0.5

  return (
    <div
      data-slot='pass-time-saving-card'
      className='to-card dark:to-card relative overflow-hidden rounded-xl border border-amber-300/60 bg-gradient-to-br from-amber-100/70 via-yellow-50/40 p-3 dark:border-amber-500/30 dark:from-amber-500/15 dark:via-yellow-500/5'
    >
      <div className='pointer-events-none absolute -top-8 -right-6 size-24 rounded-full bg-amber-400/15 blur-2xl' />
      <div className='relative flex items-center gap-2.5'>
        <IconBadge tone='warning' size='sm'>
          <CrownIcon />
        </IconBadge>
        <div className='min-w-0 flex-1'>
          <p className='text-muted-foreground truncate text-[11px] leading-tight'>
            {t('Priority pass saved you time')}
          </p>
          <p
            data-slot='pass-time-saving-value'
            className='text-lg leading-tight font-bold tracking-tight tabular-nums'
          >
            {formatDuration(displayed)}
          </p>
        </div>
        <button
          type='button'
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={
            expanded
              ? t('Hide calculation details')
              : t('Show calculation details')
          }
          className='text-muted-foreground hover:text-foreground hover:bg-muted/60 flex size-6 shrink-0 items-center justify-center rounded-md transition-colors'
        >
          {expanded ? (
            <ChevronUp className='size-3.5' />
          ) : (
            <ChevronDown className='size-3.5' />
          )}
        </button>
      </div>

      {/* 展开区域：高度 + 透明度过渡动画（grid-rows 技巧，展开/收起都顺滑） */}
      <div
        data-state={expanded ? 'open' : 'closed'}
        data-slot='pass-time-saving-details'
        aria-hidden={!expanded}
        className='grid transition-[grid-template-rows,opacity] duration-300 ease-out data-[state=closed]:grid-rows-[0fr] data-[state=closed]:opacity-0 data-[state=open]:grid-rows-[1fr] data-[state=open]:opacity-100'
      >
        <div className='overflow-hidden'>
          <div className='relative mt-2 space-y-1 border-t border-amber-300/40 pt-2 dark:border-amber-500/25'>
            <p className='text-muted-foreground flex items-start gap-1.5 text-[11px] leading-relaxed'>
              <InfoIcon className='mt-0.5 size-3 shrink-0' />
              <span>
                {t(
                  'How it is calculated: for each request we compare the output speed (tokens per second, excluding first-token latency) with the closest request from a regular user in the same group and model. Requests slower than 3 minutes are excluded.'
                )}
              </span>
            </p>
            <p className='text-muted-foreground text-[11px]'>
              {t('Compared with requests from regular users at the same time', {
                count: comparedCount,
              })}
            </p>
            {showHistory ? (
              <p className='text-muted-foreground text-[11px]'>
                {t('History total: {{total}}', {
                  total: formatDuration(totalSaved),
                })}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className='pointer-events-none absolute -right-1 -bottom-1 opacity-10'>
        <TimerResetIcon className='size-16' />
      </div>
    </div>
  )
}
