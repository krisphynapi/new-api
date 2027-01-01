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
import type { AuthSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'
import { BasicAuthSection } from './basic-auth-section'
import { CustomOAuthSection } from './custom-oauth/custom-oauth-section'
import { OAuthSection } from './oauth-section'
import { PasskeySection } from './passkey-section'

const AUTH_SECTIONS = [
  {
    id: 'basic-auth',
    titleKey: 'Basic Authentication',
    build: (settings: AuthSettings) => (
      <BasicAuthSection
        defaultValues={{
          PasswordLoginEnabled: settings.PasswordLoginEnabled,
          PasswordRegisterEnabled: settings.PasswordRegisterEnabled,
          EmailVerificationEnabled: settings.EmailVerificationEnabled,
          RegisterEnabled: settings.RegisterEnabled,
          EmailDomainRestrictionEnabled: settings.EmailDomainRestrictionEnabled,
          EmailAliasRestrictionEnabled: settings.EmailAliasRestrictionEnabled,
          EmailDomainWhitelist: settings.EmailDomainWhitelist,
          RegisterEmailWhitelist: settings.RegisterEmailWhitelist,
          DisposableEmailEnabled: settings.DisposableEmailEnabled,
          DisposableEmailDomains: settings.DisposableEmailDomains,
          TurnstileCheckEnabled: settings.TurnstileCheckEnabled,
          TurnstileSiteKey: settings.TurnstileSiteKey,
          TurnstileSecretKey: settings.TurnstileSecretKey,
          RegisterOAuthRequired: settings.RegisterOAuthRequired,
          RegisterOAuthRequiredSince: settings.RegisterOAuthRequiredSince,
          QuotaForNewUser: settings.QuotaForNewUser,
          QuotaForInvitee: settings.QuotaForInvitee,
          QuotaForInviter: settings.QuotaForInviter,
          InviteeRewardTiers: settings.InviteeRewardTiers,
          InviterRewardTiers: settings.InviterRewardTiers,
          InviteRewardEnabled: settings.InviteRewardEnabled,
          ReferralRebateEnabled: settings.ReferralRebateEnabled,
          ReferralRebatePercent: settings.ReferralRebatePercent,
          ReferralRebateMaxPerOrder: settings.ReferralRebateMaxPerOrder,
          ReferralRebateMonthlyCap: settings.ReferralRebateMonthlyCap,
          'payment_setting.compliance_confirmed':
            settings['payment_setting.compliance_confirmed'],
          'payment_setting.compliance_terms_version':
            settings['payment_setting.compliance_terms_version'],
          'checkin_setting.enabled': settings['checkin_setting.enabled'],
          'checkin_setting.min_quota': settings['checkin_setting.min_quota'],
          'checkin_setting.max_quota': settings['checkin_setting.max_quota'],
          'checkin_setting.expire_hours':
            settings['checkin_setting.expire_hours'],
          'checkin_setting.qq_only': settings['checkin_setting.qq_only'],
          'checkin_setting.qq_group_url':
            settings['checkin_setting.qq_group_url'],
          'checkin_setting.web_enabled':
            settings['checkin_setting.web_enabled'],
          'checkin_setting.qq_bot_enabled':
            settings['checkin_setting.qq_bot_enabled'],
          'checkin_setting.telegram_bot_enabled':
            settings['checkin_setting.telegram_bot_enabled'],
          'checkin_setting.web_require_binding':
            settings['checkin_setting.web_require_binding'],
        }}
      />
    ),
  },
  {
    id: 'oauth',
    titleKey: 'OAuth Integrations',
    build: (settings: AuthSettings) => (
      <OAuthSection
        serverAddress={settings.ServerAddress}
        defaultValues={{
          GitHubOAuthEnabled: settings.GitHubOAuthEnabled,
          GitHubClientId: settings.GitHubClientId,
          GitHubClientSecret: settings.GitHubClientSecret,
          'discord.enabled': settings['discord.enabled'],
          'discord.client_id': settings['discord.client_id'],
          'discord.client_secret': settings['discord.client_secret'],
          'oidc.enabled': settings['oidc.enabled'],
          'oidc.display_name': settings['oidc.display_name'],
          'oidc.client_id': settings['oidc.client_id'],
          'oidc.client_secret': settings['oidc.client_secret'],
          'oidc.well_known': settings['oidc.well_known'],
          'oidc.authorization_endpoint':
            settings['oidc.authorization_endpoint'],
          'oidc.token_endpoint': settings['oidc.token_endpoint'],
          'oidc.user_info_endpoint': settings['oidc.user_info_endpoint'],
          TelegramOAuthEnabled: settings.TelegramOAuthEnabled,
          'telegram.client_id': settings['telegram.client_id'],
          'telegram.client_secret': settings['telegram.client_secret'],
          LinuxDOOAuthEnabled: settings.LinuxDOOAuthEnabled,
          LinuxDOClientId: settings.LinuxDOClientId,
          LinuxDOClientSecret: settings.LinuxDOClientSecret,
          LinuxDOMinimumTrustLevel: settings.LinuxDOMinimumTrustLevel,
          WeChatAuthEnabled: settings.WeChatAuthEnabled,
          WeChatServerAddress: settings.WeChatServerAddress,
          WeChatServerToken: settings.WeChatServerToken,
          WeChatAccountQRCodeImageURL: settings.WeChatAccountQRCodeImageURL,
        }}
      />
    ),
  },
  {
    id: 'passkey',
    titleKey: 'Passkey Authentication',
    build: (settings: AuthSettings) => (
      <PasskeySection
        defaultValues={{
          'passkey.enabled': settings['passkey.enabled'],
          'passkey.rp_display_name': settings['passkey.rp_display_name'],
          'passkey.rp_id': settings['passkey.rp_id'],
          'passkey.legacy_rp_ids': settings['passkey.legacy_rp_ids'],
          'passkey.origins': settings['passkey.origins'],
          'passkey.allow_insecure_origin':
            settings['passkey.allow_insecure_origin'],
          'passkey.user_verification': settings['passkey.user_verification'] as
            | 'required'
            | 'preferred'
            | 'discouraged',
          'passkey.attachment_preference':
            settings['passkey.attachment_preference'],
        }}
      />
    ),
  },
  {
    id: 'custom-oauth',
    titleKey: 'Custom OAuth',
    build: (settings: AuthSettings) => (
      <CustomOAuthSection serverAddress={settings.ServerAddress} />
    ),
  },
] as const

export type AuthSectionId = (typeof AUTH_SECTIONS)[number]['id']

export const authRegistry = createSectionRegistry<AuthSectionId, AuthSettings>({
  sections: AUTH_SECTIONS,
  defaultSection: 'basic-auth',
  basePath: '/system-settings/auth',
  urlStyle: 'path',
})

export const getAuthSectionContent = authRegistry.getSectionContent
export const getAuthSectionMeta = authRegistry.getSectionMeta
