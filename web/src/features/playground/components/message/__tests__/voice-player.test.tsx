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
import { render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { beforeAll, describe, expect, test, vi } from 'vitest'

import { VoicePlayer } from '../voice-player'

describe('voice player bubble (spec219)', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      Play: 'Play',
      Pause: 'Pause',
    })
  })

  test('renders a custom bubble instead of the browser default controls', () => {
    const { container } = render(<VoicePlayer src='blob:test-audio' />)

    // 原生 audio 只作为播放载体，不展示浏览器默认控制条。
    const audio = container.querySelector('audio')
    expect(audio).not.toBeNull()
    expect(audio?.hasAttribute('controls')).toBe(false)

    // 自定义气泡：播放按钮 + 声波图标 + 左侧尖角。
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    const wave = container.querySelector('[data-testid="voice-wave"]')
    expect(wave).not.toBeNull()
    expect(wave?.querySelectorAll('svg path').length).toBe(3)
    // 白色气泡 + 左侧尖角（tail）
    const bubble = container.querySelector('button')
    expect(bubble?.className).toContain('bg-white')
    expect(bubble?.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })

  test('toggles playback through the custom button', async () => {
    const play = vi
      .spyOn(window.HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined)
    const { container } = render(<VoicePlayer src='blob:test-audio' />)

    container.querySelector('button')?.click()
    expect(play).toHaveBeenCalled()
    play.mockRestore()
  })
})
