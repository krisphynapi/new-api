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
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'

import './hold-button.css'

const TAP_MS = 250
const HIT_PAD = 10
const LINEAR = (t: number) => t
const EASE_OUT = (t: number) => 1 - Math.pow(1 - t, 3)

type Phase = 'idle' | 'holding' | 'done'
type InputKind = 'pointer' | 'key' | null

export interface HoldButtonProps {
  children?: ReactNode
  doneLabel?: ReactNode
  icon?: ReactNode
  doneIcon?: ReactNode
  backgroundColor?: string
  fillColor?: string
  textColor?: string
  fillTextColor?: string
  size?: 'sm' | 'md' | 'lg'
  radius?: number
  fillDirection?: 'right' | 'up'
  holdTime?: number
  releaseTime?: number
  pressScale?: number
  wave?: boolean
  waveAmplitude?: number
  glow?: boolean
  resetAfter?: number
  disabled?: boolean
  onHold?: () => void
  onTap?: () => void
  className?: string
}

/**
 * HoldButton —— 按住蓄力确认按钮。
 *
 * 实现照搬 React Bits 的 HoldButton（DavidHDev/react-bits，Micro/HoldButton）：
 * 按下后液体从左侧（或底部）带波浪边缘缓缓注满，充满即触发 onHold；
 * 松手会在 releaseTime 内回弹；指针移出按钮一定范围、窗口失焦、页面隐藏
 * 都会取消；短按（< 250ms）走 onTap；支持空格/回车按住、Esc 取消；
 * 尊重 prefers-reduced-motion。
 */
export function HoldButton(props: HoldButtonProps) {
  const {
    children = 'Hold to confirm',
    doneLabel = 'Done',
    icon = null,
    doneIcon = null,
    backgroundColor = '#27272a',
    fillColor = '#5227ff',
    textColor = '#f5f5f5',
    fillTextColor = '#ffffff',
    size = 'md',
    radius = 14,
    fillDirection = 'right',
    holdTime = 2000,
    releaseTime = 200,
    pressScale = 0.97,
    wave = true,
    waveAmplitude = 6,
    glow = true,
    resetAfter = 1200,
    disabled = false,
    onHold,
    onTap,
    className = '',
  } = props

  const [phase, setPhase] = useState<Phase>('idle')
  const [input, setInput] = useState<InputKind>(null)
  const phaseRef = useRef<Phase>('idle')
  const inputRef = useRef<InputKind>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const gesture = useRef<{
    pointerId: number | null
    start: number
    rect: DOMRect | null
  }>({ pointerId: null, start: 0, rect: null })
  const timers = useRef<{ complete: number; reset: number }>({
    complete: 0,
    reset: 0,
  })
  const hintId = useId()

  const go = (next: Phase, kind: InputKind = null) => {
    phaseRef.current = next
    inputRef.current = kind
    setPhase(next)
    setInput(kind)
  }

  const clearTimers = () => {
    clearTimeout(timers.current.complete)
    clearTimeout(timers.current.reset)
  }

  const motion = useRef({ raf: 0, p: 0, from: 0, to: 0, start: 0 })

  const complete = () => {
    if (phaseRef.current !== 'holding') return
    if (performance.now() - gesture.current.start < holdTime - 50) return
    clearTimers()
    go('done', inputRef.current)
    onHold?.()
    if (resetAfter > 0) {
      timers.current.reset = window.setTimeout(() => {
        go('idle')
        drive(0, releaseTime, EASE_OUT)
      }, resetAfter)
    }
  }

  const drive = (to: number, duration: number, ease: (t: number) => number) => {
    const m = motion.current
    cancelAnimationFrame(m.raf)
    m.from = m.p
    m.to = to
    m.start = performance.now()
    const step = (now: number) => {
      const t = duration > 0 ? Math.min(1, (now - m.start) / duration) : 1
      m.p = m.from + (m.to - m.from) * ease(t)
      buttonRef.current?.style.setProperty('--hb-p', m.p.toFixed(4))
      if (t < 1) {
        m.raf = requestAnimationFrame(step)
        return
      }
      m.raf = 0
      if (m.to === 1) complete()
    }
    m.raf = requestAnimationFrame(step)
  }

  const begin = (kind: Exclude<InputKind, null>) => {
    if (disabled || phaseRef.current !== 'idle') return false
    const button = buttonRef.current
    if (!button) return false
    gesture.current.start = performance.now()
    gesture.current.rect = button.getBoundingClientRect()
    go('holding', kind)
    drive(1, holdTime, LINEAR)
    timers.current.complete = window.setTimeout(complete, holdTime + 100)
    return true
  }

  const release = ({ drifted = false } = {}) => {
    if (phaseRef.current !== 'holding') return
    clearTimers()
    const held = performance.now() - gesture.current.start
    go('idle')
    drive(0, releaseTime, EASE_OUT)
    if (!drifted && held < TAP_MS) onTap?.()
  }

  const releaseRef = useRef(release)
  releaseRef.current = release

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary || gesture.current.pointerId !== null) {
      return
    }
    if (!begin('pointer')) return
    gesture.current.pointerId = e.pointerId
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      /* 部分环境不支持 pointer capture */
    }
  }

  const endPointer = (
    e: React.PointerEvent<HTMLButtonElement>,
    options?: { drifted?: boolean }
  ) => {
    if (e.pointerId !== gesture.current.pointerId) return
    gesture.current.pointerId = null
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId)
      }
    } catch {
      /* ignore */
    }
    release(options)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== gesture.current.pointerId) return
    const r = gesture.current.rect
    if (!r) return
    const out =
      e.clientX < r.left - HIT_PAD ||
      e.clientX > r.right + HIT_PAD ||
      e.clientY < r.top - HIT_PAD ||
      e.clientY > r.bottom + HIT_PAD
    if (out) endPointer(e, { drifted: true })
  }

  const handlePointerLeave = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType !== 'touch') endPointer(e, { drifted: true })
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape') {
      if (inputRef.current === 'key') release({ drifted: true })
      return
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) begin('key')
    }
  }

  const handleKeyUp = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      if (inputRef.current === 'key') release()
    }
  }

  useLayoutEffect(() => {
    const button = buttonRef.current
    if (!button) return undefined
    const measure = () => {
      button.style.setProperty('--hb-w', `${button.offsetWidth}px`)
      button.style.setProperty('--hb-h', `${button.offsetHeight}px`)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(button)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (phase !== 'holding') return undefined
    const cancel = () => releaseRef.current({ drifted: true })
    const onVisibility = () => {
      if (document.hidden) cancel()
    }
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [phase])

  useEffect(() => {
    const t = timers.current
    const m = motion.current
    return () => {
      clearTimeout(t.complete)
      clearTimeout(t.reset)
      cancelAnimationFrame(m.raf)
    }
  }, [])

  const direction = fillDirection === 'up' ? 'up' : 'right'
  const labels = (
    <>
      <span className='hold-button__idle' aria-hidden={phase === 'done'}>
        {icon ? <span className='hold-button__icon'>{icon}</span> : null}
        {children}
      </span>
      <span className='hold-button__done' aria-hidden={phase !== 'done'}>
        {doneIcon ? (
          <span className='hold-button__icon'>{doneIcon}</span>
        ) : null}
        {doneLabel}
      </span>
    </>
  )

  const style = {
    '--hb-radius': `${radius}px`,
    '--hb-bg': backgroundColor,
    '--hb-fill': fillColor,
    '--hb-text': textColor,
    '--hb-fill-text': fillTextColor,
    '--hb-hold': `${holdTime}ms`,
    '--hb-cycles': holdTime / 1100,
    '--hb-release': `${releaseTime}ms`,
    '--hb-press': pressScale,
    '--hb-wave': `${wave ? waveAmplitude : 0}px`,
  } as CSSProperties

  return (
    <button
      ref={buttonRef}
      type='button'
      disabled={disabled}
      className={`hold-button hold-button--${size}${className ? ` ${className}` : ''}`}
      data-phase={phase}
      data-input={input ?? undefined}
      data-direction={direction}
      data-glow={glow ? 'true' : undefined}
      aria-describedby={hintId}
      style={style}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => endPointer(e)}
      onPointerCancel={(e) => endPointer(e, { drifted: true })}
      onLostPointerCapture={(e) => endPointer(e, { drifted: true })}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className='hold-button__pulse' aria-hidden='true' />
      <span className='hold-button__label'>{labels}</span>
      <span className='hold-button__clip' aria-hidden='true'>
        <span className='hold-button__fill'>
          <span className='hold-button__label hold-button__label--fill'>
            {labels}
          </span>
        </span>
        <span className='hold-button__crest' aria-hidden='true'>
          <span className='hold-button__label hold-button__label--fill'>
            {labels}
          </span>
        </span>
      </span>
      <span id={hintId} className='hold-button__sr'>
        Press and hold for {Math.round(holdTime / 100) / 10} seconds to confirm
      </span>
    </button>
  )
}
