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
import { api } from '@/lib/api'
import type { CustomOAuthBinding } from '@/lib/oauth'
import { authRequestOptions, authResult } from '@/lib/secure-verification'
import type { LoginSession } from '@/stores/auth-store'

import { normalizeUserSettings } from './lib/user-settings'
import type {
  ApiResponse,
  UserProfile,
  UpdateUserRequest,
  UpdateUserSettingsRequest,
  CheckinStatusResponse,
  CheckinResponse,
  AccountSecurityResult,
  EmailBindingFlow,
} from './types'

// ============================================================================
// User Profile APIs
// ============================================================================

/**
 * Get current user profile
 */
export async function getUserProfile(): Promise<ApiResponse<UserProfile>> {
  const res = await api.get('/api/user/self')
  return res.data
}

/**
 * 用户可用分组（spec 039）：身份声明卡展示「可使用以下分组」用。
 * 返回 { groupName: { ratio, desc } }；未声明用户看不到需声明分组（服务端已过滤）。
 *
 * ⚠️ spec 047 起，身份声明卡**不再使用这个接口**（它返回的是用户全部可用分组，
 * 会让卡片显示「全部分组」而不是「需声明的那几个」）。保留它是因为
 * 其他地方（如模型广场）仍依赖。
 */
export async function getUserUsableGroups(): Promise<
  ApiResponse<Record<string, { ratio: number | string; desc: string }>>
> {
  const res = await api.get('/api/user/self/groups')
  return res.data
}

/**
 * 需身份声明的分组列表（spec 047，声明卡专用）。
 *
 * 只返回管理员在「分组定价」页勾选的那些分组（option
 * `declaration_setting.overseas_groups`），并已服务端过滤掉
 * 在 GroupRatio 里已不存在的分组（避免删分组后的残留）。
 *
 * 例：老板只勾了 free / sensenova / zcode → 这里就只返回这 3 个，
 * 而不是用户全部可用分组。
 */
export async function getDeclaredOverseasGroups(): Promise<
  ApiResponse<string[]> & { enabled?: boolean }
> {
  const res = await api.get('/api/user/self/declared-groups')
  return res.data
}

/**
 * 提交「非中国大陆用户身份声明」（spec 039）。
 * 幂等：重复提交返回首次声明时间与 IP。
 */
export async function submitIdentityDeclaration(): Promise<
  ApiResponse<{ declaration_accepted_at: number; declaration_ip: string }>
> {
  const res = await api.post('/api/user/declaration')
  return res.data
}

/**
 * Submit referral-program compliance declaration (Krisphyn).
 * Confirms the user will not abuse invites / farm quota; required to
 * transfer referral rewards out. Recorded on the user profile, idempotent.
 */
export async function submitReferralDeclaration(): Promise<
  ApiResponse<{ referral_declaration_accepted_at: number }>
> {
  const res = await api.post('/api/user/referral-declaration')
  return res.data
}

/**
 * Update user profile
 */
export async function updateUserProfile(
  data: UpdateUserRequest
): Promise<ApiResponse> {
  const res = await api.put('/api/user/self', data, {
    acceptAuthRotation: Boolean(data.password),
  })
  return res.data
}

export function changeAccountPassword(
  data: UpdateUserRequest,
  proofToken: string,
  signal: AbortSignal
): Promise<AccountSecurityResult & { has_password: boolean }> {
  return authResult(
    api.put('/api/user/self', data, {
      ...authRequestOptions,
      headers: { 'X-Security-Proof': proofToken },
      acceptAuthRotation: true,
      singleUseAuthorization: true,
      signal,
    })
  )
}

/**
 * Update user settings
 */
export async function updateUserSettings(
  data: UpdateUserSettingsRequest
): Promise<ApiResponse> {
  const profile = await getUserProfile()
  if (!profile.success || !profile.data) {
    return { success: false, message: profile.message }
  }
  const settings = normalizeUserSettings(profile.data.setting)
  const res = await api.put('/api/user/setting', { ...settings, ...data })
  return res.data
}

/**
 * Update interface language preference
 */
export async function updateUserLanguage(
  language: string
): Promise<ApiResponse> {
  const res = await api.put('/api/user/self', { language })
  return res.data
}

/**
 * Delete user account
 */
export function deleteUserAccount(
  proof: string,
  signal: AbortSignal
): Promise<AccountSecurityResult> {
  return authResult(
    api.delete('/api/user/self', {
      ...authRequestOptions,
      headers: { 'X-Security-Proof': proof },
      singleUseAuthorization: true,
      signal,
    }),
    'Failed to delete account'
  )
}

// ============================================================================
// Account Binding APIs
// ============================================================================

/**
 * Send email verification code
 */
export async function sendEmailVerification(
  email: string,
  turnstileToken?: string
): Promise<ApiResponse> {
  const params = new URLSearchParams({ email })
  if (turnstileToken) {
    params.append('turnstile', turnstileToken)
  }
  const res = await api.get(`/api/verification?${params}`)
  return res.data
}

/**
 * Bind email account
 */
export function startEmailBinding(
  email: string,
  proofToken: string,
  signal: AbortSignal
): Promise<EmailBindingFlow> {
  return authResult(
    api.post(
      '/api/oauth/email/bind/start',
      { email },
      {
        ...authRequestOptions,
        headers: { 'X-Security-Proof': proofToken },
        singleUseAuthorization: true,
        signal,
      }
    )
  )
}

export function resendEmailBinding(
  flowToken: string,
  signal: AbortSignal
): Promise<EmailBindingFlow> {
  return authResult(
    api.post(
      '/api/oauth/email/bind/resend',
      { flow_token: flowToken },
      {
        ...authRequestOptions,
        singleUseAuthorization: true,
        signal,
      }
    )
  )
}

export function bindEmail(
  flowToken: string,
  newCode: string,
  oldCode: string,
  signal: AbortSignal
): Promise<AccountSecurityResult> {
  return authResult(
    api.post(
      '/api/oauth/email/bind',
      { flow_token: flowToken, new_code: newCode, old_code: oldCode },
      {
        ...authRequestOptions,
        singleUseAuthorization: true,
        signal,
      }
    )
  )
}

/**
 * Bind WeChat account
 */
export function bindWeChat(
  code: string,
  proofToken: string,
  signal: AbortSignal
): Promise<AccountSecurityResult> {
  return authResult(
    api.post(
      '/api/oauth/wechat/bind',
      { code },
      {
        ...authRequestOptions,
        headers: { 'X-Security-Proof': proofToken },
        singleUseAuthorization: true,
        signal,
      }
    )
  )
}

export interface TelegramBindFlow {
  flow_token: string
  callback_url: string
  expires_at: number
}

export async function startTelegramBind(): Promise<
  ApiResponse<TelegramBindFlow>
> {
  const res = await api.post('/api/oauth/telegram/bind/start')
  return res.data
}

// ============================================================================
// Login Session APIs
// ============================================================================

export async function getLoginSessions(): Promise<ApiResponse<LoginSession[]>> {
  const res = await api.get('/api/user/sessions')
  return res.data
}

export async function revokeLoginSession(sid: string): Promise<ApiResponse> {
  const res = await api.delete(`/api/user/sessions/${encodeURIComponent(sid)}`)
  return res.data
}

export async function revokeOtherLoginSessions(): Promise<ApiResponse> {
  const res = await api.post('/api/user/sessions/revoke-others')
  return res.data
}

// ============================================================================
// Custom OAuth Binding APIs
// ============================================================================

/**
 * Get current user's custom OAuth bindings
 */
export async function getSelfOAuthBindings(): Promise<
  ApiResponse<CustomOAuthBinding[]>
> {
  const res = await api.get('/api/user/oauth/bindings')
  return res.data
}

/**
 * Unbind a custom OAuth provider for current user
 */
export function unbindCustomOAuth(
  providerId: number,
  proofToken: string,
  signal: AbortSignal
): Promise<AccountSecurityResult> {
  return authResult(
    api.delete(`/api/user/oauth/bindings/${providerId}`, {
      ...authRequestOptions,
      headers: { 'X-Security-Proof': proofToken },
      singleUseAuthorization: true,
      signal,
    })
  )
}

// ============================================================================
// Checkin APIs
// ============================================================================

/**
 * Get checkin status for a specific month
 */
export async function getCheckinStatus(
  month: string
): Promise<ApiResponse<CheckinStatusResponse>> {
  const res = await api.get(`/api/user/checkin?month=${month}`)
  return res.data
}

/**
 * Perform daily checkin
 */
export async function performCheckin(
  turnstileToken?: string
): Promise<ApiResponse<CheckinResponse>> {
  const url = turnstileToken
    ? `/api/user/checkin?turnstile=${encodeURIComponent(turnstileToken)}`
    : '/api/user/checkin'
  const res = await api.post(url)
  return res.data
}

// ============================================================================
// Avatar APIs（spec 036）
// ============================================================================

/**
 * 上传本地头像：multipart 字段 avatar。服务端重编码 PNG 落盘并写 users.avatar。
 * 返回新的头像 URL（自托管 /api/avatar/<id>?v=<ts>）。
 */
export async function uploadUserAvatar(
  file: File
): Promise<ApiResponse<{ avatar?: string }>> {
  const form = new FormData()
  form.append('avatar', file)
  // 不显式设置 Content-Type，交给 axios 自动带 multipart boundary
  const res = await api.post('/api/user/avatar', form)
  return res.data
}

/**
 * 删除本地上传头像并清空自定义头像（恢复 GitHub / 字母头像）。
 */
export async function deleteUserAvatar(): Promise<ApiResponse> {
  const res = await api.delete('/api/user/avatar')
  return res.data
}
