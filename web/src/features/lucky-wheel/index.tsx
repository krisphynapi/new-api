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
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { SectionPageLayout } from '@/components/layout'
import { toast } from 'sonner'

import {
  drawLuckyWheel,
  getLuckyWheelConfig,
  getMyLuckyWheel,
  type LuckyWheelDrawResult,
  type LuckyWheelPrize,
} from './api'

const SECTOR_COLORS = [
  '#f59e0b',
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#ef4444',
  '#06b6d4',
  '#f97316',
  '#84cc16',
]

function sortedPrizes(prizes: LuckyWheelPrize[]): LuckyWheelPrize[] {
  return [...prizes].sort((a, b) => a.order - b.order)
}

function Wheel({
  prizes,
  rotation,
  spinning,
  onSpin,
  canSpin,
}: {
  prizes: LuckyWheelPrize[]
  rotation: number
  spinning: boolean
  onSpin: () => void
  canSpin: boolean
}) {
  const ordered = sortedPrizes(prizes)
  const total = ordered.reduce((s, p) => s + p.probability, 0) || 100
  let acc = 0
  const stops: string[] = []
  const labels: { p: LuckyWheelPrize; mid: number }[] = []
  ordered.forEach((p, i) => {
    const start = (acc / total) * 100
    acc += p.probability
    const end = (acc / total) * 100
    const color = SECTOR_COLORS[i % SECTOR_COLORS.length]
    stops.push(`${color} ${start}% ${end}%`)
    labels.push({ p, mid: (start + end) / 2 })
  })
  const gradient = `conic-gradient(from 0deg, ${stops.join(', ')})`

  return (
    <div className='relative mx-auto aspect-square w-full max-w-md'>
      <div
        className='absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-1/3 text-2xl'
        style={{ transform: 'translateX(-50%) rotate(0deg)' }}
      >
        ▼
      </div>
      <div
        className='h-full w-full rounded-full border-4 border-background shadow-2xl'
        style={{
          background: gradient,
          transform: `rotate(${rotation}deg)`,
          transition: spinning
            ? 'transform 4s cubic-bezier(0.12, 0.72, 0.12, 1)'
            : 'none',
        }}
      >
        <div className='relative h-full w-full'>
          {labels.map(({ p, mid }) => {
            const angle = (mid / 100) * 360 - 90
            const rad = (angle * Math.PI) / 180
            const r = 36
            const x = 50 + r * Math.cos(rad)
            const y = 50 + r * Math.sin(rad)
            return (
              <span
                key={p.id}
                className='absolute -translate-x-1/2 -translate-y-1/2 text-center text-[10px] font-semibold text-white drop-shadow'
                style={{ left: `${x}%`, top: `${y}%` }}
              >
                {p.name}
              </span>
            )
          })}
        </div>
      </div>
      <button
        type='button'
        onClick={onSpin}
        disabled={!canSpin || spinning}
        className='absolute left-1/2 top-1/2 z-20 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-4 border-background bg-foreground text-background shadow-lg disabled:opacity-60'
      >
        <span className='text-sm font-bold'>{spinning ? '...' : 'GO'}</span>
      </button>
    </div>
  )
}

export function LuckyWheel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [rotation, setRotation] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const [result, setResult] = useState<LuckyWheelDrawResult | null>(null)

  const configQuery = useQuery({
    queryKey: ['lucky-wheel', 'config'],
    queryFn: getLuckyWheelConfig,
  })
  const myQuery = useQuery({
    queryKey: ['lucky-wheel', 'me'],
    queryFn: getMyLuckyWheel,
  })

  const drawMutation = useMutation({
    mutationFn: drawLuckyWheel,
    onSuccess: (data) => {
      const fullTurns = 5
      const target = fullTurns * 360 + (360 - data.angle)
      setRotation((prev) => {
        const base = Math.floor(prev / 360) * 360
        return base + target
      })
      setSpinning(true)
      window.setTimeout(() => {
        setSpinning(false)
        setResult(data)
        queryClient.invalidateQueries({ queryKey: ['lucky-wheel', 'me'] })
      }, 4100)
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      toast.error(msg || t('Draw failed'))
    },
  })

  const config = configQuery.data
  const my = myQuery.data
  const prizes = config?.prizes ?? []
  const canSpin = !!config?.enabled && !!my && my.available > 0 && (my.daily_limit <= 0 || my.drawn_today < my.daily_limit)

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span>{t('Lucky Wheel')}</span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto grid max-w-4xl gap-6 p-4 md:grid-cols-2'>
          <Card>
            <CardHeader>
              <CardTitle>{t('Lucky Wheel')}</CardTitle>
              <CardDescription>
                {t('Lucky tickets')}: {my?.available ?? 0} ·{' '}
                {t('Drawn today')}: {my?.drawn_today ?? 0}
                {my && my.daily_limit > 0 ? ` / ${my.daily_limit}` : ''}
              </CardDescription>
            </CardHeader>
            <CardContent className='flex flex-col items-center gap-4'>
              {config && config.enabled ? (
                <Wheel
                  prizes={prizes}
                  rotation={rotation}
                  spinning={spinning}
                  onSpin={() => drawMutation.mutate()}
                  canSpin={canSpin}
                />
              ) : (
                <p className='text-muted-foreground'>{t('The event is not active')}</p>
              )}
            </CardContent>
          </Card>

          <div className='flex flex-col gap-6'>
            <Card>
              <CardHeader>
                <CardTitle>{t('Prizes')}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className='space-y-2'>
                  {sortedPrizes(prizes).map((p) => (
                    <li key={p.id} className='flex justify-between text-sm'>
                      <span>{p.name}</span>
                      <span className='text-muted-foreground'>
                        {p.type === 'content' && p.content
                          ? t('Content prize')
                          : p.quota > 0
                            ? `${(p.quota / 500000).toFixed(2)} CNY`
                            : t('No prize')}{' '}
                        · {p.probability}% · {t('Stock')}: {p.stock}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t('My Records')}</CardTitle>
              </CardHeader>
              <CardContent>
                {my?.records?.length ? (
                  <ul className='space-y-2'>
                    {my.records.map((r) => (
                      <li key={r.id} className='flex justify-between text-sm'>
                        <span>
                          {r.prize_name}
                          {r.prize_type === 'content' && r.content && (
                            <span className='text-muted-foreground ml-1 block break-all text-xs'>
                              {r.content}
                            </span>
                          )}
                        </span>
                        <span className='text-muted-foreground'>
                          {new Date(r.drawn_at * 1000).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className='text-muted-foreground'>{t('No records yet')}</p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        <Dialog open={!!result} onOpenChange={(v) => !v && setResult(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('Draw result')}</DialogTitle>
              <DialogDescription>
                {result?.prize_type === 'content'
                  ? `${t('Congratulations')} ${result.prize_name}`
                  : result && result.quota > 0
                    ? `${t('Congratulations')} ${result.prize_name} (${(result.quota / 500000).toFixed(2)} CNY)`
                    : result?.prize_name || t('No prize')}
                {result?.prize_type === 'content' && result.content && (
                  <pre className='bg-muted mt-3 whitespace-pre-wrap break-all rounded p-3 text-left text-sm'>
                    {result.content}
                  </pre>
                )}
              </DialogDescription>
            </DialogHeader>
            <Button onClick={() => setResult(null)}>{t('OK')}</Button>
          </DialogContent>
        </Dialog>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
