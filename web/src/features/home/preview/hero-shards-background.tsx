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
import { Suspense, lazy, useEffect, useState } from 'react'

import { useTheme } from '@/context/theme-provider'

// AeroShards 是 WebGL 重组件（依赖 vgpu），按需懒加载，避免拖慢首页首屏。
const AeroShards = lazy(() => import('@/components/react-bits/AeroShards/AeroShards'))

/**
 * 首页 Hero 背景：Aero Shards 玻璃碎片流。
 *
 * 跟随站点主题（浅色/深色）自动切换参数：
 *   - 浅色：玻璃材质、蓝紫配色、透明度压低，避免盖住文字。
 *   - 深色：玻璃材质、蓝紫配色、亮度略高，暗底更通透。
 *   - 统一放右侧（placement=right），左侧留白给标题，保证可读性。
 */
function hasWebGPU(): boolean {
  if (typeof navigator === 'undefined') return false
  return typeof (navigator as { gpu?: unknown }).gpu !== 'undefined'
}

export function HeroShardsBackground() {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const [gpuOk, setGpuOk] = useState(true)

  useEffect(() => {
    setGpuOk(hasWebGPU())
  }, [])

  // 无 WebGPU（Safari/iOS/旧浏览器）时回退到品牌蓝紫渐变，保证任何设备都不难看。
  if (!gpuOk) {
    return (
      <div
        aria-hidden
        className='pointer-events-none absolute inset-0 -z-10 overflow-hidden'
        style={{
          background: isDark
            ? 'radial-gradient(ellipse 55% 60% at 78% 30%, rgba(91,141,239,0.30) 0%, transparent 70%), radial-gradient(ellipse 45% 45% at 90% 70%, rgba(124,124,240,0.22) 0%, transparent 70%)'
            : 'radial-gradient(ellipse 55% 60% at 78% 30%, rgba(91,141,239,0.18) 0%, transparent 70%), radial-gradient(ellipse 45% 45% at 90% 70%, rgba(124,124,240,0.14) 0%, transparent 70%)',
        }}
      />
    )
  }

  return (
    <div
      aria-hidden
      className='pointer-events-none absolute inset-0 -z-10 overflow-hidden'
    >
      <Suspense fallback={null}>
        <AeroShards
          className='h-full w-full'
          lightMode={!isDark}
          material='glass'
          placement='right'
          shardColor={isDark ? '#8fb6ff' : '#5b8def'}
          accentColor={isDark ? '#a78bfa' : '#7c7cf0'}
          backgroundColor='transparent'
          count={isDark ? 1000 : 850}
          shardSize={1}
          spread={1}
          twist={1.2}
          billow={1}
          speed={0.8}
          scale={1}
          depthOfField={0.8}
          glow={isDark ? 0.28 : 0.2}
          grain={0.05}
          vignette={0.25}
          parallax={0.3}
          intro
          mouseInteraction
          mouseStrength={0.35}
          pulseOnClick={false}
          holdToGather={false}
          markers='dots'
          dpr={1.5}
        />
      </Suspense>
    </div>
  )
}
