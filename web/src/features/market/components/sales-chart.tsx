/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { grass } from '../format'

type Day = { date: string; orders: number; quota: number }

/** 近 7 天销售额折线：纯 SVG 自绘，避免为一张小图引入图表库。 */
export function SalesTrendChart(props: { data: Day[] }) {
  const { t } = useTranslation()
  const [hover, setHover] = useState<number | null>(null)
  const data =
    props.data.length > 0
      ? props.data
      : Array.from({ length: 7 }, () => ({
          date: '',
          orders: 0,
          quota: 0,
        }))
  const width = 640
  const height = 180
  const padX = 28
  const padY = 24
  const max = Math.max(1, ...data.map((d) => d.quota))
  const stepX = (width - padX * 2) / Math.max(1, data.length - 1)
  const points = data.map((d, i) => {
    const x = padX + stepX * i
    const y = height - padY - (d.quota / max) * (height - padY * 2)
    return { x, y, d }
  })
  const path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ')
  const area = `${path} L${points[points.length - 1].x.toFixed(1)},${height - padY} L${padX},${height - padY} Z`

  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-center justify-between'>
        <span className='text-muted-foreground text-[10px]'>
          {t('Last 7 days revenue')}
        </span>
        <span className='text-muted-foreground font-mono text-[10px]'>
          {hover !== null
            ? `${data[hover].date} · ${grass(data[hover].quota)}`
            : `max ${grass(max)}`}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className='h-[180px] w-full'
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id='marketArea' x1='0' y1='0' x2='0' y2='1'>
            <stop offset='0%' stopColor='var(--primary)' stopOpacity='0.28' />
            <stop offset='100%' stopColor='var(--primary)' stopOpacity='0' />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1={padX}
            x2={width - padX}
            y1={height - padY - ratio * (height - padY * 2)}
            y2={height - padY - ratio * (height - padY * 2)}
            stroke='currentColor'
            strokeOpacity='0.08'
            strokeDasharray='2 4'
          />
        ))}
        <path
          d={area}
          fill='url(#marketArea)'
          className='transition-opacity duration-300'
        />
        <path
          d={path}
          fill='none'
          stroke='var(--primary)'
          strokeWidth='2'
          strokeLinejoin='round'
          className='transition-all duration-300'
        />
        {points.map((p, i) => (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <circle cx={p.x} cy={p.y} r={10} fill='transparent' />
            <circle
              cx={p.x}
              cy={p.y}
              r={hover === i ? 5 : 3}
              fill='var(--primary)'
              className='transition-all duration-150'
            />
            <text
              x={p.x}
              y={height - 6}
              textAnchor='middle'
              fontSize='10'
              fill='currentColor'
              fillOpacity='0.5'
            >
              {p.d.date}
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}
