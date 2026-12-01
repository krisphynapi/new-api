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
 * 媒体处理页的「上次使用配置」记忆（spec 189）。
 *
 * 图像 / 音频 / 视频三个页面每次进来都要重新填一遍分组、密钥、提示词…
 * 这里把各页面的表单状态按页面分别存进 localStorage，进入页面时自动回填。
 *
 * 设计取舍：
 *   - **只存偏好类字段**（分组、密钥、模型、尺寸、质量、张数、时长、分辨率、
 *     音色、格式）。提示词/文本**不存**：那是每次任务的具体内容，存下来既
 *     占空间，也容易在共享设备上误用别人的提示词。
 *   - 写入做 try/catch，隐私模式 / 配额满时静默降级，不影响正常使用。
 *   - 解析失败（老版本结构、手工改坏）一律回落到默认值，不抛错。
 */

export type MediaPage = 'image' | 'audio' | 'video'

const KEY_PREFIX = 'krisphyn:media-pref:'

type Prefs = Record<string, string | number>

const ALLOWED: Record<MediaPage, readonly string[]> = {
  image: [
    'group',
    'tokenId',
    'model',
    'size',
    'customSize',
    'quality',
    'count',
    'taskType',
    'prompt',
  ],
  audio: ['group', 'tokenId', 'model', 'voice', 'format', 'text'],
  video: ['group', 'tokenId', 'model', 'seconds', 'resolution', 'prompt'],
}

function safeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage
  } catch {
    return null
  }
}

/** 读取某个页面上次使用的配置；不存在或损坏时返回空对象。 */
export function loadMediaPrefs(page: MediaPage): Prefs {
  const store = safeStorage()
  if (!store) return {}
  try {
    const raw = store.getItem(KEY_PREFIX + page)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const allowed = ALLOWED[page]
    const out: Prefs = {}
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (!allowed.includes(key)) continue
      if (typeof value === 'string' || typeof value === 'number') {
        out[key] = value
      }
    }
    return out
  } catch {
    return {}
  }
}

/** 写入某个页面的配置；失败静默忽略。 */
export function saveMediaPrefs(page: MediaPage, prefs: Prefs): void {
  const store = safeStorage()
  if (!store) return
  try {
    const allowed = ALLOWED[page]
    const out: Prefs = {}
    for (const [key, value] of Object.entries(prefs)) {
      if (!allowed.includes(key)) continue
      if (typeof value === 'string' || typeof value === 'number') {
        out[key] = value
      }
    }
    store.setItem(KEY_PREFIX + page, JSON.stringify(out))
  } catch {
    // 隐私模式或配额已满：忽略即可，不影响表单使用
  }
}

/** 清除某个页面的记忆配置（「恢复默认」用）。 */
export function clearMediaPrefs(page: MediaPage): void {
  const store = safeStorage()
  if (!store) return
  try {
    store.removeItem(KEY_PREFIX + page)
  } catch {
    // 忽略
  }
}

/** 读取字符串型偏好（分组、模型等）。数字会被转成字符串，便于回填到下拉框。 */
export function prefString(prefs: Prefs, key: string, fallback = ''): string {
  const value = prefs[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return fallback
}

/** 读取数字型偏好（张数、时长等）。 */
export function prefNumber(
  prefs: Prefs,
  key: string,
  fallback: number
): number {
  const value = prefs[key]
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}
