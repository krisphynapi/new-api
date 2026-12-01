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
import { beforeEach, describe, expect, test } from 'vitest'

import {
  clearMediaPrefs,
  loadMediaPrefs,
  prefNumber,
  prefString,
  saveMediaPrefs,
} from '../media-prefs'

beforeEach(() => {
  clearMediaPrefs('image')
  clearMediaPrefs('audio')
  clearMediaPrefs('video')
})

describe('media preferences', () => {
  test('saves and restores the previous image configuration', () => {
    saveMediaPrefs('image', {
      group: 'loomy',
      tokenId: 7,
      model: 'spark-x2.5',
      prompt: '一只猫',
      size: '1280x720',
      count: 2,
    })
    const prefs = loadMediaPrefs('image')
    expect(prefString(prefs, 'group')).toBe('loomy')
    expect(prefNumber(prefs, 'tokenId', 0)).toBe(7)
    expect(prefString(prefs, 'model')).toBe('spark-x2.5')
    expect(prefString(prefs, 'prompt')).toBe('一只猫')
    expect(prefNumber(prefs, 'count', 1)).toBe(2)
  })

  test('keeps each page independent', () => {
    saveMediaPrefs('image', { group: 'image-group' })
    saveMediaPrefs('video', { group: 'video-group' })
    expect(prefString(loadMediaPrefs('image'), 'group')).toBe('image-group')
    expect(prefString(loadMediaPrefs('video'), 'group')).toBe('video-group')
  })

  test('drops keys that are not part of the page whitelist', () => {
    saveMediaPrefs('image', { group: 'g', evilKey: 'x' } as never)
    const prefs = loadMediaPrefs('image')
    expect(prefString(prefs, 'group')).toBe('g')
    expect(prefString(prefs, 'evilKey')).toBe('')
  })

  test('survives corrupted storage content', () => {
    window.localStorage.setItem('krisphyn:media-pref:image', '{broken')
    expect(loadMediaPrefs('image')).toEqual({})
  })

  test('ignores a non-object payload', () => {
    window.localStorage.setItem('krisphyn:media-pref:image', '["a"]')
    expect(loadMediaPrefs('image')).toEqual({})
  })

  test('falls back when a value has an unexpected type', () => {
    const prefs = { tokenId: 'abc', count: '5' }
    expect(prefNumber(prefs, 'tokenId', 0)).toBe(0)
    expect(prefNumber(prefs, 'count', 1)).toBe(5)
    // 数字型字段回填到下拉框时被转成字符串
    expect(prefString(prefs, 'count', 'fallback')).toBe('5')
  })

  test('clearing removes the stored configuration', () => {
    saveMediaPrefs('audio', { group: 'audio-group' })
    clearMediaPrefs('audio')
    expect(loadMediaPrefs('audio')).toEqual({})
  })
})
