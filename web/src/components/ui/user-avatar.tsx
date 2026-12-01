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
import * as React from 'react'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  getUserAvatarFallback,
  getUserAvatarStyle,
  resolveAvatarUrl,
  type AvatarSource,
} from '@/lib/avatar'
import { cn } from '@/lib/utils'

// ============================================================================
// UserAvatar —— 全站统一头像组件（spec 036）
// ============================================================================
//
// 渲染优先级（由 resolveAvatarUrl 决定）：自定义头像 → GitHub 头像 → 字母头像。
//
// 安全（老板硬要求）：
//   1. 只通过 <img src> 渲染（React 属性绑定，天然转义，绝不 innerHTML / href）；
//   2. referrerPolicy="no-referrer"，避免向第三方图床泄露页面地址与来源；
//   3. onError 兜底 —— 死链 / 恶意 URL 加载失败时自动回退字母头像，不撑破布局。

type UserAvatarProps = {
  /** 头像来源：AuthUser / UserProfile / 排行榜条目（含 avatar、github_id、username） */
  source: AvatarSource | null | undefined
  /** 外层 Avatar 的 class（控制尺寸、圆角、边框） */
  className?: string
  /** 回退字母的额外 class（如字号） */
  fallbackClassName?: string
  /** 覆盖回退字母样式（默认按 username 哈希生成背景色） */
  fallbackStyle?: React.CSSProperties
  /** img alt 文案（默认取 username） */
  alt?: string
  /** 是否加 referrerPolicy=no-referrer，默认 true */
  noReferrer?: boolean
}

export function UserAvatar({
  source,
  className,
  fallbackClassName,
  fallbackStyle,
  alt,
  noReferrer = true,
}: UserAvatarProps) {
  const [broken, setBroken] = React.useState(false)

  const url = resolveAvatarUrl(source)
  const name = source?.username || ''
  const fallback = getUserAvatarFallback(name)
  const style = fallbackStyle ?? getUserAvatarStyle(name)

  // 头像 URL 变化时重置「加载失败」状态（例如用户刚换成新的链接）
  React.useEffect(() => {
    setBroken(false)
  }, [url])

  return (
    <Avatar className={className}>
      {url && !broken && (
        <AvatarImage
          src={url}
          alt={alt ?? name}
          referrerPolicy={noReferrer ? 'no-referrer' : undefined}
          loading='lazy'
          onError={() => setBroken(true)}
        />
      )}
      <AvatarFallback
        className={cn('font-semibold text-white', fallbackClassName)}
        style={style}
      >
        {fallback}
      </AvatarFallback>
    </Avatar>
  )
}
