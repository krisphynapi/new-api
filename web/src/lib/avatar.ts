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
import type { CSSProperties } from 'react'

export type UserAvatarStyle = Pick<CSSProperties, 'backgroundColor' | 'color'>

function hashString(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return hash
}

export function getUserAvatarStyle(name: string): UserAvatarStyle {
  const hash = hashString(name)
  const hue = hash % 360
  const saturation = 54 + (hash % 8)
  const lightness = 52 + ((hash >> 4) % 8)

  return {
    backgroundColor: `hsl(${hue} ${saturation}% ${lightness}%)`,
    color: 'white',
  }
}

export function getUserAvatarFallback(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?'
}

// ----------------------------------------------------------------------------
// 用户自定义头像（spec 036）
// ----------------------------------------------------------------------------

/**
 * 头像来源对象：AuthUser / UserProfile / 排行榜条目等只要带这些字段即可。
 */
export type AvatarSource = {
  /** 用户自定义头像 URL（外链 http(s)，或自托管 /api/avatar/<id>） */
  avatar?: string
  /** 绑定的 GitHub 数字 ID（用于自动获取 GitHub 头像） */
  github_id?: string
  /** 用户名（回退字母头像用） */
  username?: string
}

/** 头像链接最大长度，与后端 validateAvatarURL 保持一致。 */
export const AVATAR_URL_MAX_LEN = 512

/**
 * isSafeAvatarUrl 前端预校验头像链接，规则与后端 validateAvatarURL 一致：
 * 仅允许 http / https；长度 ≤ 512；拒绝控制字符、空白与 HTML 属性逃逸字符。
 *
 * 自托管路径 `/api/avatar/...` 由服务端生成（上传接口写入），视为安全直接放行。
 * 注意：这里是「纵深防御」的前置校验，真正的权威校验在后端。
 */
export function isSafeAvatarUrl(value: string): boolean {
  const url = value.trim()
  if (!url) return false
  if (url.startsWith('/api/avatar/')) return true
  if (url.length > AVATAR_URL_MAX_LEN) return false
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i)
    const ch = url[i]
    if (
      code < 0x20 ||
      code === 0x7f ||
      ch === ' ' ||
      ch === '<' ||
      ch === '>' ||
      ch === '"' ||
      ch === "'" ||
      ch === '`'
    ) {
      return false
    }
  }
  return /^https?:\/\/.+/i.test(url)
}

/**
 * 显式「使用 GitHub 头像」特殊值（spec 043）。
 *
 * 与后端 `controller.avatarGitHubSource` 保持一致：写入 `User.Avatar` 时表示
 * 「按绑定的 github_id 取 GitHub 官方头像」，而不是一个真实 URL。
 */
export const AVATAR_SOURCE_GITHUB = 'github'

/** 拼 GitHub 官方头像地址（github_id 为数字 ID，非用户输入） */
function githubAvatarUrl(githubId: string): string {
  return `https://avatars.githubusercontent.com/u/${githubId}?v=4`
}

/**
 * resolveAvatarUrl 计算展示用头像 URL，优先级：
 *   0. `avatar === 'github'` → 显式选择 GitHub 头像（spec 043）；未绑定则回退字母；
 *   1. 自定义 avatar（外链或自托管 /api/avatar/<id>）；
 *   2. 绑定 GitHub（github_id）→ GitHub 固定域名头像；
 *   3. 都没有 → 空串（调用方回退字母头像）。
 */
export function resolveAvatarUrl(
  source: AvatarSource | null | undefined
): string {
  if (!source) return ''
  const avatar = (source.avatar ?? '').trim()
  const githubId = (source.github_id ?? '').trim()
  if (avatar === AVATAR_SOURCE_GITHUB) {
    return githubId ? githubAvatarUrl(githubId) : ''
  }
  if (avatar && isSafeAvatarUrl(avatar)) return avatar
  if (githubId) return githubAvatarUrl(githubId)
  return ''
}
