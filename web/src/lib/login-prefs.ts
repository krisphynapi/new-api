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

// 「记住密码 / 自动登录」本地存储（登录表单与退出登录共用）
//   存储键：krisphyn:login-prefs
//   结构：  { remember: boolean, auto: boolean, username: string, password: string }
//   ⚠️ password 落库前仅做 base64 混淆（防肉眼直读），**不是加密** —— 存在 XSS
//      窃取风险，这是「记住密码」功能的固有代价，请仅在可信设备上勾选。
export const LOGIN_PREFS_KEY = 'krisphyn:login-prefs'

export type LoginPrefs = {
  remember: boolean
  auto: boolean
  username: string
  password: string
}

/** base64 编码（兼容 unicode 明文密码）。 */
export function encodePassword(plain: string): string {
  if (!plain) return ''
  try {
    const bytes = new TextEncoder().encode(plain)
    let bin = ''
    bytes.forEach((b) => {
      bin += String.fromCharCode(b)
    })
    return btoa(bin)
  } catch {
    return ''
  }
}

/** base64 解码（兼容 unicode）。 */
export function decodePassword(encoded: string): string {
  if (!encoded) return ''
  try {
    const bin = atob(encoded)
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return ''
  }
}

/** 读取本地保存的登录偏好；不存在或损坏时返回 null。 */
export function loadLoginPrefs(): LoginPrefs | null {
  try {
    const raw = localStorage.getItem(LOGIN_PREFS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LoginPrefs>
    return {
      remember: Boolean(parsed.remember),
      auto: Boolean(parsed.auto),
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password:
        typeof parsed.password === 'string'
          ? decodePassword(parsed.password)
          : '',
    }
  } catch {
    return null
  }
}

/** 写入登录偏好（password 以 base64 混淆后存储）。 */
export function saveLoginPrefs(prefs: LoginPrefs) {
  try {
    localStorage.setItem(
      LOGIN_PREFS_KEY,
      JSON.stringify({
        remember: prefs.remember,
        auto: prefs.auto,
        username: prefs.username,
        password: encodePassword(prefs.password),
      })
    )
  } catch {
    /* 忽略写入失败（隐私模式 / 配额满） */
  }
}

/** 清除本地登录偏好。 */
export function clearLoginPrefs() {
  try {
    localStorage.removeItem(LOGIN_PREFS_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * 退出登录时调用：关闭「自动登录」开关，但**保留「记住密码」与已存账号密码**。
 *
 * 目的：避免「退出登录 → 回登录页 → 又被自动登入」的死循环。
 * 退出后下次打开登录页仍会自动回填账号密码（「记住密码」保持勾选），
 * 只是不再自动提交登录；用户想恢复自动登录，重新勾选即可。
 */
export function disableAutoLogin() {
  const prefs = loadLoginPrefs()
  if (!prefs || !prefs.auto) return
  saveLoginPrefs({ ...prefs, auto: false })
}
