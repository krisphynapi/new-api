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
import { AlertTriangle, Check, Minus, X, type LucideIcon } from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { useTranslation } from 'react-i18next'

import {
  formatLatency,
  formatUptimePct,
} from '@/features/performance-metrics/lib/format'
import { cn } from '@/lib/utils'

import type { MonitorConfig, MonitorToneKey } from './config'
import {
  buildSampleProbeBars,
  countAppendedProbes,
  shouldPlaceProbeCardAbove,
  type ProbeBar,
} from './probe'
import type { MonitorSparkPoint } from './types'

const TONE_RGB: Record<string, string> = {
  emerald: '16,185,129',
  green: '34,197,94',
  amber: '245,158,11',
  yellow: '234,179,8',
  red: '239,68,68',
  slate: '148,163,184',
  gray: '156,163,175',
}

const STATUS_DOT_CLASS: Record<string, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
  gray: 'bg-muted-foreground/40',
}

function barRgb(tone: MonitorToneKey, config: MonitorConfig): string {
  return TONE_RGB[config.tones[tone]] ?? TONE_RGB.emerald
}

function clampPct(pct: number): number {
  return Math.max(0, Math.min(100, pct))
}

/**
 * 分组探针条：Canvas 渲染 + 从左到右的波浪入场动画 + 点击探针查看明细。
 *
 * 档位切到 360 / 1200 时探针会真实变多，Canvas 在 1200 根时仍能保持流畅；
 * 每根柱子都用同一宽度，由容器宽度自动收缩，移动端也不会横向溢出。
 */
export function ProbeStrip({
  spark,
  count,
  config,
  height,
  width,
  animationKey,
}: {
  spark: MonitorSparkPoint[]
  count: number
  config: MonitorConfig
  height: number
  width: number
  animationKey: string | number
}) {
  const { t } = useTranslation()
  const bars = useMemo(
    () => buildSampleProbeBars(spark, count, config),
    [spark, count, config]
  )
  const [selected, setSelected] = useState<number | null>(null)
  const [placement, setPlacement] = useState<'top' | 'bottom'>('bottom')
  const [canvasWidth, setCanvasWidth] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const selectedRef = useRef<number | null>(null)
  const paintFinalRef = useRef<(() => void) | null>(null)
  const previousFrameRef = useRef<{
    count: number
    animationKey: string | number
    ids: Array<number | undefined>
    bars: ProbeBar[]
  } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const update = () => {
      setCanvasWidth(
        Math.max(1, Math.round(canvas.getBoundingClientRect().width))
      )
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (selected != null && selected >= bars.length) setSelected(null)
  }, [bars.length, selected])

  useEffect(() => {
    if (selected == null) return
    const updatePlacement = () => updateCardPlacement()
    updatePlacement()
    window.addEventListener('resize', updatePlacement)
    window.addEventListener('scroll', updatePlacement, true)
    window.visualViewport?.addEventListener('resize', updatePlacement)
    const viewport = window.visualViewport
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setSelected(null)
      }
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', updatePlacement)
      window.removeEventListener('scroll', updatePlacement, true)
      viewport?.removeEventListener('resize', updatePlacement)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [selected])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || canvasWidth <= 0) return
    const context = canvas.getContext('2d')
    if (!context) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(canvasWidth * dpr)
    canvas.height = Math.round(height * dpr)
    context.setTransform(dpr, 0, 0, dpr, 0, 0)

    const n = bars.length
    const step = canvasWidth / n
    const barWidth = Math.max(0.45, Math.min(width, step * 0.68))
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const foreground = getComputedStyle(canvas).color || '#000'

    const previousFrame = previousFrameRef.current
    const ids = spark.map((point) => point.id)
    let motion: 'wave' | 'slide' | 'static' = 'wave'
    let delta = 0
    let previousBars: ProbeBar[] = []
    if (
      previousFrame &&
      previousFrame.count === count &&
      previousFrame.animationKey === animationKey
    ) {
      delta = Math.min(
        n,
        countAppendedProbes(
          previousFrame.ids.map((id) => ({ id })),
          spark
        )
      )
      if (delta > 0 && previousFrame.bars.length === n) {
        motion = 'slide'
        previousBars = previousFrame.bars
      } else {
        motion = 'static'
      }
    }
    previousFrameRef.current = { count, animationKey, ids, bars }

    const drawBar = (
      bar: ProbeBar,
      index: number,
      x: number,
      rise: number,
      alphaScale: number,
      selectedIndex: number | null
    ) => {
      const drawHeight = height * (0.32 + 0.68 * rise)
      const y = (height - drawHeight) / 2
      const isGray = bar.tone === 'gray'
      context.globalAlpha = (isGray ? 0.42 : 0.78) * rise * alphaScale
      context.fillStyle = `rgb(${barRgb(bar.tone, config)})`
      context.fillRect(x, y, barWidth, drawHeight)

      if (index === selectedIndex && rise > 0) {
        context.globalAlpha = 0.95 * alphaScale
        context.strokeStyle = foreground
        context.lineWidth = 1
        context.strokeRect(
          x - 0.5,
          0.5,
          Math.max(barWidth + 1, 1.5),
          height - 1
        )
      }
    }

    const barX = (index: number) => index * step + (step - barWidth) / 2

    const paint = (
      elapsed: number,
      selectedIndex: number | null,
      slideProgress?: number
    ) => {
      context.clearRect(0, 0, canvasWidth, height)

      // 实时新增探针：旧的最左 delta 根向左滑出淡出，其余与新探针一起整体左移。
      if (slideProgress !== undefined) {
        const shift = slideProgress * delta * step
        for (let i = 0; i < delta && i < previousBars.length; i += 1) {
          drawBar(
            previousBars[i],
            -1,
            barX(i) - shift,
            1,
            1 - slideProgress,
            null
          )
        }
        const enterOffset = delta * step - shift
        for (let i = 0; i < n; i += 1) {
          drawBar(bars[i], i, barX(i) + enterOffset, 1, 1, selectedIndex)
        }
        context.globalAlpha = 1
        return
      }

      const duration = reduceMotion ? 0 : 640
      for (let i = 0; i < n; i += 1) {
        const delay =
          duration > 0 ? (i / Math.max(1, n - 1)) * duration * 0.55 : 0
        const local =
          duration > 0
            ? Math.max(
                0,
                Math.min(1, (elapsed - delay) / Math.max(1, duration * 0.45))
              )
            : 1
        const ease = 1 - Math.pow(1 - local, 3)
        drawBar(bars[i], i, barX(i), ease, 1, selectedIndex)
      }
      context.globalAlpha = 1
    }

    let raf = 0
    if (motion === 'static' || (motion === 'slide' && reduceMotion)) {
      const slide = motion === 'slide' ? 1 : undefined
      paint(0, selectedRef.current, slide)
      paintFinalRef.current = () => paint(0, selectedRef.current, slide)
      return () => {
        paintFinalRef.current = null
      }
    }

    if (reduceMotion) {
      paint(0, selectedRef.current)
      paintFinalRef.current = () => paint(0, selectedRef.current)
      return () => {
        paintFinalRef.current = null
      }
    }

    const start = performance.now()
    if (motion === 'slide') {
      const slideDuration = Math.min(560, 340 + delta * 36)
      const tickSlide = (now: number) => {
        const progress = Math.min(1, (now - start) / slideDuration)
        const eased = 1 - Math.pow(1 - progress, 3)
        paint(0, selectedRef.current, eased)
        if (progress < 1) {
          raf = requestAnimationFrame(tickSlide)
        } else {
          paintFinalRef.current = () => paint(0, selectedRef.current, 1)
        }
      }
      paintFinalRef.current = () => paint(0, selectedRef.current, 1)
      raf = requestAnimationFrame(tickSlide)
      return () => {
        cancelAnimationFrame(raf)
        paintFinalRef.current = null
      }
    }

    const duration = 640
    const tick = (now: number) => {
      const elapsed = now - start
      paint(elapsed, selectedRef.current)
      if (elapsed < duration) {
        raf = requestAnimationFrame(tick)
      } else {
        paintFinalRef.current = () => paint(duration, selectedRef.current)
      }
    }
    paintFinalRef.current = () => paint(duration, selectedRef.current)
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      paintFinalRef.current = null
    }
  }, [animationKey, bars, canvasWidth, config, height, spark, width])

  useEffect(() => {
    selectedRef.current = selected
    paintFinalRef.current?.()
  }, [selected])

  const barCount = bars.length
  const updateCardPlacement = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight
    setPlacement(
      shouldPlaceProbeCardAbove(rect.bottom, viewportHeight) ? 'top' : 'bottom'
    )
  }
  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    if (barCount <= 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    updateCardPlacement()
    const ratio = (event.clientX - rect.left) / rect.width
    const index = Math.max(
      0,
      Math.min(barCount - 1, Math.floor(ratio * barCount))
    )
    setSelected((previous) => (previous === index ? null : index))
  }

  const handleCanvasKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (barCount <= 0) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      updateCardPlacement()
      setSelected((previous) => {
        const base = previous ?? (event.key === 'ArrowRight' ? -1 : barCount)
        const delta = event.key === 'ArrowRight' ? 1 : -1
        return Math.max(0, Math.min(barCount - 1, base + delta))
      })
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      updateCardPlacement()
      setSelected((previous) => (previous == null ? barCount - 1 : null))
    }
  }

  const selectedBar = selected != null ? bars[selected] : undefined
  const selectedPct =
    selected != null && barCount > 0
      ? clampPct(((selected + 0.5) / barCount) * 100)
      : 50

  return (
    <div ref={wrapRef} className='relative'>
      <canvas
        ref={canvasRef}
        role='img'
        tabIndex={0}
        aria-label={t('Group probe')}
        onClick={handleCanvasClick}
        onKeyDown={handleCanvasKeyDown}
        className='text-foreground focus-visible:ring-ring/50 block w-full cursor-pointer touch-pan-y rounded-[1px] outline-none focus-visible:ring-2'
        style={{ height: `${height}px` }}
      />
      {selectedBar && selected != null ? (
        <ProbeDetailCard
          bar={selectedBar}
          index={selected}
          total={barCount}
          placement={placement}
          style={{
            left: `clamp(7rem, ${selectedPct}%, calc(100% - 7rem))`,
          }}
        />
      ) : null}
    </div>
  )
}

function ProbeDetailCard({
  bar,
  index,
  total,
  placement,
  style,
}: {
  bar: ProbeBar
  index: number
  total: number
  placement: 'top' | 'bottom'
  style?: CSSProperties
}) {
  const { t } = useTranslation()
  const isGray = bar.tone === 'gray'
  const requestCount = Math.max(1, bar.requestCount ?? 1)
  const successCount =
    bar.successCount ?? Math.round((clampPct(bar.pct) / 100) * requestCount)
  let statusLabel = t('Success')
  let statusKey: MonitorToneKey = 'green'
  let StatusIcon: LucideIcon = Check
  if (isGray) {
    statusLabel = t('No data')
    statusKey = 'gray'
    StatusIcon = Minus
  } else if (successCount >= requestCount) {
    statusLabel = t('Success')
    statusKey = 'green'
    StatusIcon = Check
  } else if (successCount <= 0) {
    statusLabel = t('Failure')
    statusKey = 'red'
    StatusIcon = X
  } else {
    statusLabel = t('Partial failure')
    statusKey = 'yellow'
    StatusIcon = AlertTriangle
  }

  return (
    <div
      role='dialog'
      aria-label={t('Probe details')}
      style={style}
      className={cn(
        'bg-popover text-popover-foreground absolute z-30 w-56 max-h-[calc(100dvh-1rem)] -translate-x-1/2 overflow-y-auto rounded-md border p-3 text-xs shadow-md',
        placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
      )}
    >
      <div className='flex items-start justify-between gap-2'>
        <div className='flex items-center gap-1.5 font-semibold'>
          <span
            className={cn(
              'grid size-4 shrink-0 place-items-center rounded-full text-white',
              STATUS_DOT_CLASS[statusKey]
            )}
            aria-hidden='true'
          >
            <StatusIcon className='size-2.5' strokeWidth={3} />
          </span>
          {statusLabel}
        </div>
        <span className='text-muted-foreground shrink-0 text-[11px] tabular-nums'>
          {index + 1}/{total}
        </span>
      </div>

      <div className='text-muted-foreground mt-1 text-[11px]'>
        {bar.ts ? new Date(bar.ts * 1000).toLocaleString() : t('No data')}
      </div>

      {isGray ? (
        <p className='text-muted-foreground mt-2 border-t pt-2 text-[11px]'>
          {t('No requests in this slot')}
        </p>
      ) : (
        <dl className='mt-2 space-y-1 border-t pt-2 text-[11px]'>
          <div className='flex items-center justify-between gap-2'>
            <dt className='text-muted-foreground'>{t('Success rate')}</dt>
            <dd className='font-medium tabular-nums'>
              {formatUptimePct(bar.pct)}
            </dd>
          </div>
          {requestCount > 1 ? (
            <div className='flex items-center justify-between gap-2'>
              <dt className='text-muted-foreground'>{t('Succeeded')}</dt>
              <dd className='font-medium tabular-nums'>
                {successCount}/{requestCount}
              </dd>
            </div>
          ) : null}
          {bar.avgLatencyMs && bar.avgLatencyMs > 0 ? (
            <div className='flex items-center justify-between gap-2'>
              <dt className='text-muted-foreground'>{t('Avg latency')}</dt>
              <dd className='font-medium tabular-nums'>
                {formatLatency(bar.avgLatencyMs)}
              </dd>
            </div>
          ) : null}
        </dl>
      )}

      <p className='text-muted-foreground/80 mt-2 border-t pt-2 text-[10px] leading-relaxed'>
        {t(
          'Counted by request outcome: normal completion counts as success; upstream errors, rate limits, timeouts and broken streams count as failure; business rejections, cancellations and invalid requests are excluded.'
        )}
      </p>
    </div>
  )
}

/** 加载占位：120 根细柱从左到右依次起伏，形成探针波浪。 */
export function ProbeStripLoading({
  height,
  bars = 120,
}: {
  height: number
  bars?: number
}) {
  return (
    <div
      className='flex w-full items-stretch justify-between gap-px'
      style={{ height: `${height}px` }}
      aria-hidden='true'
    >
      {Array.from({ length: bars }, (_, index) => (
        <span
          // 加载占位条无业务标识，index 是唯一稳定 key
          // eslint-disable-next-line react/no-array-index-key
          key={index}
          className='probe-loading-bar bg-muted-foreground/20 block h-full min-w-0 flex-1 basis-0 rounded-[1px]'
          style={{ '--probe-i': index } as CSSProperties}
        />
      ))}
    </div>
  )
}
