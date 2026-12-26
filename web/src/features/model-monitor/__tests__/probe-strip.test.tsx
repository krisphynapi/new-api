import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { MonitorConfig } from '../config'
import { ProbeStrip } from '../probe-strip'

const config = {
  thresholds: { green: 90, yellow: 70 },
  probe: { height: 42, width: 3, count: 120 },
  groupProbe: { height: 42 },
  tones: {
    emerald: 'emerald',
    green: 'green',
    amber: 'amber',
    yellow: 'yellow',
    red: 'red',
    slate: 'slate',
    gray: 'gray',
  },
} as unknown as MonitorConfig

describe('ProbeStrip canvas painting', () => {
  let fillRect: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fillRect = vi.fn()
    vi.spyOn(
      HTMLCanvasElement.prototype,
      'getBoundingClientRect'
    ).mockReturnValue({
      width: 320,
      height: 42,
      top: 0,
      left: 0,
      right: 320,
      bottom: 42,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect,
      strokeRect: vi.fn(),
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('paints probe bars synchronously even when animation frames are throttled', async () => {
    render(
      <ProbeStrip
        spark={[
          { id: 1, ts: 1, success_rate: 100 },
          { id: 2, ts: 2, success_rate: 0 },
        ]}
        count={120}
        config={config}
        height={42}
        width={3}
      />
    )

    await waitFor(() => expect(fillRect).toHaveBeenCalled())
  })

  test('repaints after the page returns to the foreground', async () => {
    render(
      <ProbeStrip
        spark={[{ id: 1, ts: 1, success_rate: 100 }]}
        count={120}
        config={config}
        height={42}
        width={3}
      />
    )

    await waitFor(() => expect(fillRect).toHaveBeenCalled())
    fillRect.mockClear()

    window.dispatchEvent(new Event('pageshow'))

    expect(fillRect).toHaveBeenCalled()
  })
})
