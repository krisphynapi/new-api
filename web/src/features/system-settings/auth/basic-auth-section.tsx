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
import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronDown } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { MOTION_TRANSITION } from '@/lib/motion'
import { cn } from '@/lib/utils'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { ReferralRebateRecords } from './referral-rebate-records'
import { RewardTiersEditor } from './reward-tiers-editor'

// spec 280：把「注册」与「登录」相关的所有开关集中到本页，并按层级联动：
//   登录总开关关闭 → 密码登录等子项全部置灰收起
//   注册总开关关闭 → 密码注册 / 邮箱验证 / 白名单 / 人机验证 / 注册奖励 全部置灰收起
// 顶层开关永远可操作，其余子项在总开关关闭时不可见、不可改，避免相互冲突的设置。
const basicAuthSchema = z.object({
  // —— 登录 ——
  PasswordLoginEnabled: z.boolean(),
  // —— 注册 ——
  RegisterEnabled: z.boolean(),
  PasswordRegisterEnabled: z.boolean(),
  EmailVerificationEnabled: z.boolean(),
  EmailDomainRestrictionEnabled: z.boolean(),
  EmailAliasRestrictionEnabled: z.boolean(),
  EmailDomainWhitelist: z.string(),
  RegisterEmailWhitelist: z.string(),
  DisposableEmailEnabled: z.boolean(),
  DisposableEmailDomains: z.string(),
  TurnstileCheckEnabled: z.boolean(),
  TurnstileSiteKey: z.string(),
  TurnstileSecretKey: z.string(),
  // 注册须绑定第三方账号（迁移自「额度设置」，集中到本页）
  RegisterOAuthRequired: z.boolean(),
  RegisterOAuthRequiredSince: z.string(),
  // 注册奖励额度（一次性固定额度）
  QuotaForNewUser: z.number(),
  QuotaForInvitee: z.number(),
  QuotaForInviter: z.number(),
  // 邀请梯度奖励（按完成绑定数）—— 原本在「计费 → 额度设置」，统一到这里
  InviteeRewardTiers: z.string(),
  InviterRewardTiers: z.string(),
  // 邀请注册奖励独立总开关（与注册总开关解耦）
  InviteRewardEnabled: z.boolean(),
  // 推荐返佣（按受邀者充值实付金额比例返给邀请者）
  ReferralRebateEnabled: z.boolean(),
  ReferralRebatePercent: z.string(),
  ReferralRebateMaxPerOrder: z.string(),
  ReferralRebateMonthlyCap: z.string(),
  // 支付合规确认状态（仅用于提示邀请奖励是否被锁定）
  'payment_setting.compliance_confirmed': z.boolean(),
  'payment_setting.compliance_terms_version': z.string(),
  // 签到奖励 —— 原本在「计费 → 签到奖励」，统一到这里。
  // 注意：表单字段名不能带 "." —— react-hook-form 会把 "a.b" 当成嵌套路径，
  // 导致读取的是嵌套值而提交时比较的是扁平值，修改会静默丢失。
  // 这里用扁平名，提交时映射回真实 option key。
  checkinEnabled: z.boolean(),
  checkinMinQuota: z.number(),
  checkinMaxQuota: z.number(),
  checkinExpireHours: z.number(),
  checkinQQOnly: z.boolean(),
  checkinQQGroupUrl: z.string(),
  checkinWebEnabled: z.boolean(),
  checkinQQBotEnabled: z.boolean(),
  checkinTelegramBotEnabled: z.boolean(),
  checkinWebRequireBinding: z.boolean(),
})

type BasicAuthFormValues = z.infer<typeof basicAuthSchema>

type BasicAuthSectionProps = {
  defaultValues: Omit<
    BasicAuthFormValues,
    | 'checkinEnabled'
    | 'checkinMinQuota'
    | 'checkinMaxQuota'
    | 'checkinExpireHours'
    | 'checkinQQOnly'
    | 'checkinQQGroupUrl'
    | 'checkinWebEnabled'
    | 'checkinQQBotEnabled'
    | 'checkinTelegramBotEnabled'
    | 'checkinWebRequireBinding'
  > & {
    'checkin_setting.enabled': boolean
    'checkin_setting.min_quota': number
    'checkin_setting.max_quota': number
    'checkin_setting.expire_hours': number
    'checkin_setting.qq_only': boolean
    'checkin_setting.qq_group_url': string
    'checkin_setting.web_enabled': boolean
    'checkin_setting.qq_bot_enabled': boolean
    'checkin_setting.telegram_bot_enabled': boolean
    'checkin_setting.web_require_binding': boolean
  }
}

const CURRENT_COMPLIANCE_TERMS_VERSION = 'v1'

/** 可折叠分组：标题 + 总开关，关闭时子项收起。 */
function CollapsibleGroup(props: {
  title: string
  description: string
  enabled: boolean
  onToggle: (value: boolean) => void
  disabled?: boolean
  children: React.ReactNode
}) {
  // spec 281：默认收起，节省空间；用户点箭头展开
  const [open, setOpen] = useState(false)
  // 总开关变化时同步展开状态：关→收起，开→展开
  const expanded = props.enabled && open

  return (
    <div className='border-border/60 rounded-lg border'>
      <div className='flex items-center justify-between gap-3 px-4 py-3'>
        <div className='min-w-0'>
          <div className='text-sm font-medium'>{props.title}</div>
          <p className='text-muted-foreground mt-0.5 text-[11px] leading-4'>
            {props.description}
          </p>
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          <Switch
            checked={props.enabled}
            onCheckedChange={(v) => {
              props.onToggle(v)
              if (!v) setOpen(false)
            }}
            disabled={props.disabled}
          />
          <button
            type='button'
            className={cn(
              'text-muted-foreground hover:text-foreground transition-transform',
              !props.enabled && 'pointer-events-none opacity-0'
            )}
            onClick={() => setOpen((prev) => !prev)}
            aria-label={props.title}
          >
            <ChevronDown
              className={cn(
                'h-4 w-4 transition-transform duration-200',
                expanded && 'rotate-180'
              )}
            />
          </button>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {expanded ? (
          <motion.div
            key='content'
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={MOTION_TRANSITION.fast}
            className='overflow-hidden'
          >
            <div className='border-border/60 space-y-3 border-t px-4 py-3'>
              {props.children}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

export function BasicAuthSection({ defaultValues }: BasicAuthSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const formDefaults = useMemo<BasicAuthFormValues>(
    () => ({
      ...defaultValues,
      checkinEnabled: defaultValues['checkin_setting.enabled'],
      checkinMinQuota: defaultValues['checkin_setting.min_quota'],
      checkinMaxQuota: defaultValues['checkin_setting.max_quota'],
      checkinExpireHours: defaultValues['checkin_setting.expire_hours'] ?? 0,
      checkinQQOnly: defaultValues['checkin_setting.qq_only'] ?? false,
      checkinQQGroupUrl: defaultValues['checkin_setting.qq_group_url'] ?? '',
      checkinWebEnabled: defaultValues['checkin_setting.web_enabled'] ?? true,
      checkinQQBotEnabled:
        defaultValues['checkin_setting.qq_bot_enabled'] ?? true,
      checkinTelegramBotEnabled:
        defaultValues['checkin_setting.telegram_bot_enabled'] ?? true,
      checkinWebRequireBinding:
        defaultValues['checkin_setting.web_require_binding'] ?? false,
      EmailDomainWhitelist: (defaultValues.EmailDomainWhitelist || '')
        .split(',')
        .map((domain) => domain.trim())
        .filter(Boolean)
        .join('\n'),
      RegisterEmailWhitelist: (defaultValues.RegisterEmailWhitelist || '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
        .join('\n'),
      DisposableEmailEnabled: defaultValues.DisposableEmailEnabled,
      DisposableEmailDomains: (defaultValues.DisposableEmailDomains || '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
        .join('\n'),
    }),
    [defaultValues]
  )

  const form = useForm<BasicAuthFormValues>({
    resolver: zodResolver(basicAuthSchema),
    defaultValues: formDefaults,
  })

  useResetForm(form, formDefaults)

  const loginEnabled = form.watch('PasswordLoginEnabled')
  const registerEnabled = form.watch('RegisterEnabled')
  const turnstileEnabled = form.watch('TurnstileCheckEnabled')
  const checkinEnabled = form.watch('checkinEnabled')
  const inviteRewardEnabled = form.watch('InviteRewardEnabled')
  const rebateEnabled = form.watch('ReferralRebateEnabled')
  const rebatePercent = form.watch('ReferralRebatePercent')
  const complianceConfirmed =
    defaultValues['payment_setting.compliance_confirmed'] === true &&
    defaultValues['payment_setting.compliance_terms_version'] ===
      CURRENT_COMPLIANCE_TERMS_VERSION

  const onSubmit = async (data: BasicAuthFormValues) => {
    const updates: Array<{ key: string; value: string | boolean | number }> = []

    // 表单扁平名 → 真实 option key
    const OPTION_KEY_MAP: Record<string, string> = {
      checkinEnabled: 'checkin_setting.enabled',
      checkinMinQuota: 'checkin_setting.min_quota',
      checkinMaxQuota: 'checkin_setting.max_quota',
      checkinExpireHours: 'checkin_setting.expire_hours',
      checkinQQOnly: 'checkin_setting.qq_only',
      checkinQQGroupUrl: 'checkin_setting.qq_group_url',
      checkinWebEnabled: 'checkin_setting.web_enabled',
      checkinQQBotEnabled: 'checkin_setting.qq_bot_enabled',
      checkinTelegramBotEnabled: 'checkin_setting.telegram_bot_enabled',
      checkinWebRequireBinding: 'checkin_setting.web_require_binding',
    }

    Object.entries(data).forEach(([formKey, rawValue]) => {
      const key = OPTION_KEY_MAP[formKey] ?? formKey
      const value = rawValue
      // 多行文本 → 逗号分隔
      if (
        key === 'EmailDomainWhitelist' ||
        key === 'RegisterEmailWhitelist' ||
        key === 'DisposableEmailDomains'
      ) {
        if (typeof value !== 'string') return
        const joined = value
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean)
          .join(',')
        const original =
          defaultValues[
            (OPTION_KEY_MAP[key] ?? key) as keyof typeof defaultValues
          ]
        if (joined !== original) {
          updates.push({ key, value: joined })
        }
        return
      }
      const original =
        defaultValues[
          (OPTION_KEY_MAP[key] ?? key) as keyof typeof defaultValues
        ]
      if (value !== original) {
        updates.push({ key, value: value as string | boolean | number })
      }
    })

    // 首次开启「要求绑定第三方账号」时记录时间戳（仅约束此后注册，老用户豁免）
    const turningOnOauthRequired =
      data.RegisterOAuthRequired === true &&
      defaultValues.RegisterOAuthRequired !== true
    if (turningOnOauthRequired) {
      const current = Number(data.RegisterOAuthRequiredSince || '0')
      if (!current) {
        const patch = String(Math.floor(Date.now() / 1000))
        data.RegisterOAuthRequiredSince = patch
        updates.push({ key: 'RegisterOAuthRequiredSince', value: patch })
      }
    }

    const turnstileEnableUpdate = updates.find(
      (update) =>
        update.key === 'TurnstileCheckEnabled' && update.value === true
    )
    const orderedUpdates = turnstileEnableUpdate
      ? [
          ...updates.filter((update) => update.key !== 'TurnstileCheckEnabled'),
          turnstileEnableUpdate,
        ]
      : updates

    for (const update of orderedUpdates) {
      await updateOption.mutateAsync(update)
    }
  }

  const renderSwitch = (
    name: keyof BasicAuthFormValues,
    label: string,
    description: string,
    disabled = false
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <SettingsSwitchItem>
          <SettingsSwitchContent>
            <FormLabel className={cn(disabled && 'opacity-50')}>
              {label}
            </FormLabel>
            <p className='text-muted-foreground text-xs'>{description}</p>
          </SettingsSwitchContent>
          <FormControl>
            <Switch
              checked={Boolean(field.value)}
              onCheckedChange={field.onChange}
              disabled={disabled}
            />
          </FormControl>
        </SettingsSwitchItem>
      )}
    />
  )

  const renderNumber = (
    name: keyof BasicAuthFormValues,
    label: string,
    description: string,
    disabled = false
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel className={cn(disabled && 'opacity-50')}>
            {label}
          </FormLabel>
          <FormControl>
            <Input
              type='number'
              min={0}
              disabled={disabled}
              value={
                Number.isFinite(field.value as number)
                  ? (field.value as number)
                  : 0
              }
              onChange={(e) => field.onChange(Number(e.target.value) || 0)}
              className='h-8 w-40 text-xs'
            />
          </FormControl>
          <p className='text-muted-foreground text-xs'>{description}</p>
          <FormMessage />
        </FormItem>
      )}
    />
  )

  const renderText = (
    name: keyof BasicAuthFormValues,
    label: string,
    description: string
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className='w-full'>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input
              {...field}
              value={String(field.value ?? '')}
              className='h-8 text-xs'
            />
          </FormControl>
          <p className='text-muted-foreground text-xs'>{description}</p>
          <FormMessage />
        </FormItem>
      )}
    />
  )

  // 返佣比例 / 上限：只允许非负数字，输入时即时过滤；上限用于比例（0-50）。
  const renderDecimal = (
    name: keyof BasicAuthFormValues,
    label: string,
    description: string,
    max?: number
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input
              type='text'
              inputMode='decimal'
              value={(field.value as string) ?? '0'}
              onChange={(e) => {
                let next = e.target.value.replaceAll(/[^\d.]/g, '')
                const firstDot = next.indexOf('.')
                if (firstDot >= 0) {
                  next =
                    next.slice(0, firstDot + 1) +
                    next.slice(firstDot + 1).replaceAll('.', '')
                }
                if (max !== undefined) {
                  const parsed = Number(next)
                  if (!Number.isNaN(parsed) && parsed > max) next = String(max)
                }
                field.onChange(next)
              }}
              className='h-8 w-40 text-xs'
            />
          </FormControl>
          <p className='text-muted-foreground text-xs'>{description}</p>
          <FormMessage />
        </FormItem>
      )}
    />
  )

  return (
    <SettingsSection title={t('Basic Authentication')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />

          {/* ================= 登录 ================= */}
          <CollapsibleGroup
            title={t('Login')}
            description={t(
              'Master switch for password login. When off, all login options below are disabled.'
            )}
            enabled={loginEnabled}
            onToggle={(v) =>
              form.setValue('PasswordLoginEnabled', v, { shouldDirty: true })
            }
          >
            {renderSwitch(
              'PasswordLoginEnabled',
              t('Password Login'),
              t('Allow users to log in with password')
            )}
          </CollapsibleGroup>

          {/* ================= 注册 ================= */}
          <CollapsibleGroup
            title={t('Registration')}
            description={t(
              'Master switch for registration. When off, every registration option below is disabled and hidden.'
            )}
            enabled={registerEnabled}
            onToggle={(v) =>
              form.setValue('RegisterEnabled', v, { shouldDirty: true })
            }
          >
            {renderSwitch(
              'PasswordRegisterEnabled',
              t('Password Registration'),
              t('Allow registration with password')
            )}

            {renderSwitch(
              'RegisterOAuthRequired',
              t('Require binding a third-party account to register'),
              t(
                'When on, users must bind WeChat / GitHub / Telegram before registering. Turn off to allow pure username + password registration.'
              )
            )}

            {renderSwitch(
              'EmailVerificationEnabled',
              t('Email Verification'),
              t('Require email verification for new accounts')
            )}
            {form.watch('EmailVerificationEnabled') ? (
              <p className='text-muted-foreground -mt-2 pl-0 text-[11px]'>
                {t(
                  'Email delivery (SMTP) is configured under Operations → SMTP Email.'
                )}
              </p>
            ) : null}

            {renderSwitch(
              'TurnstileCheckEnabled',
              t('Turnstile CAPTCHA'),
              t('Require Cloudflare Turnstile on registration')
            )}

            {/* Turnstile 密钥：开启后展开填写 */}
            {turnstileEnabled ? (
              <>
                <FormField
                  control={form.control}
                  name='TurnstileSiteKey'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Turnstile Site Key')}</FormLabel>
                      <FormControl>
                        <Input {...field} className='h-8 text-xs' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='TurnstileSecretKey'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Turnstile Secret Key')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='password'
                          className='h-8 text-xs'
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </>
            ) : null}

            {renderSwitch(
              'EmailAliasRestrictionEnabled',
              t('Email Alias Restriction'),
              t('Block email aliases (e.g., user+alias@domain.com)')
            )}

            {/* 一次性邮箱黑名单（spec 330）：默认内置 yopmail / mailinator 等 */}
            {renderSwitch(
              'DisposableEmailEnabled',
              t('Block disposable email domains'),
              t(
                'Reject registration from throwaway email providers (e.g. yopmail, mailinator).'
              )
            )}
            {form.watch('DisposableEmailEnabled') ? (
              <FormField
                control={form.control}
                name='DisposableEmailDomains'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Disposable email domains')}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t(
                          'One domain per line, comma-separated when saved'
                        )}
                        rows={3}
                        {...field}
                      />
                    </FormControl>
                    <p className='text-muted-foreground text-xs'>
                      {t('Leave empty to use the built-in default list.')}
                    </p>
                  </FormItem>
                )}
              />
            ) : null}

            {/* 注册邮箱白名单：始终可填，空=不限制 */}
            <FormField
              control={form.control}
              name='RegisterEmailWhitelist'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Registration email whitelist')}</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder={t(
                        'Empty = no restriction. One entry per line: full email, @domain, or bare domain'
                      )}
                      rows={3}
                      {...field}
                    />
                  </FormControl>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Only these emails/domains may register. Leave empty to allow any email.'
                    )}
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />

            {!complianceConfirmed ? (
              <Alert variant='destructive'>
                <AlertDescription>
                  {t(
                    'Non-zero invitation rewards require compliance confirmation in Payment Gateway settings.'
                  )}
                </AlertDescription>
              </Alert>
            ) : null}

            {/* 注册奖励：只保留新用户注册礼 */}
            <div className='space-y-3 border-t pt-3'>
              <div className='text-xs font-medium'>
                {t('Registration bonus')}
              </div>
              {renderNumber(
                'QuotaForNewUser',
                t('Gift for every new user'),
                t(
                  'How much quota each new account gets right after signing up. Fill 0 for none.'
                )
              )}
            </div>
          </CollapsibleGroup>

          {/* ================= 邀请奖励 ================= */}
          <CollapsibleGroup
            title={t('Invite rewards')}
            description={t(
              'Reward people for inviting friends: both sides can get quota.'
            )}
            enabled={inviteRewardEnabled}
            onToggle={(v) =>
              form.setValue('InviteRewardEnabled', v, { shouldDirty: true })
            }
          >
            <div className='space-y-3'>
              {renderNumber(
                'QuotaForInvitee',
                t('Gift for the invited friend'),
                t(
                  'How much quota the new user gets when signing up with an invite link. Fill 0 for none.'
                )
              )}
              {renderNumber(
                'QuotaForInviter',
                t('Gift for the inviter'),
                t(
                  'How much quota the inviter gets for each friend who signs up. Fill 0 for none.'
                )
              )}
            </div>
            <div className='space-y-3 border-t pt-3'>
              <div className='text-xs font-medium'>
                {t('Extra rewards for inviting more friends')}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Optional. When an invited friend binds a third-party login (WeChat / GitHub / Telegram), both sides can get extra quota at 1 / 2 / 3 bindings.'
                )}
              </p>
              <FormField
                control={form.control}
                name='InviteeRewardTiers'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Extra reward for the invited friend')}
                    </FormLabel>
                    <FormControl>
                      <RewardTiersEditor
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='InviterRewardTiers'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Extra reward for the inviter')}</FormLabel>
                    <FormControl>
                      <RewardTiersEditor
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Invite rewards go to the referral balance. Users can move them to their wallet balance from the Wallet page.'
              )}
            </p>
          </CollapsibleGroup>

          {/* ================= 充值返佣 ================= */}
          <CollapsibleGroup
            title={t('Top-up rebate')}
            description={t(
              'When an invited friend pays for a top-up, the inviter gets a percentage back.'
            )}
            enabled={rebateEnabled}
            onToggle={(v) =>
              form.setValue('ReferralRebateEnabled', v, { shouldDirty: true })
            }
          >
            {rebateEnabled ? (
              <div className='space-y-3'>
                <div className='flex flex-wrap gap-3'>
                  {renderDecimal(
                    'ReferralRebatePercent',
                    t('Percentage back on each top-up'),
                    t(
                      'For example, 10 means the inviter gets 10% of what the friend paid. Fill 0 to turn it off. Maximum 50.'
                    ),
                    50
                  )}
                  {renderDecimal(
                    'ReferralRebateMaxPerOrder',
                    t('Most the inviter can get from one top-up'),
                    t('Fill 0 for no limit.')
                  )}
                  {renderDecimal(
                    'ReferralRebateMonthlyCap',
                    t('Most the inviter can get each month'),
                    t('Fill 0 for no limit.')
                  )}
                </div>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Example: the friend pays 100, the inviter gets {{amount}}.',
                    {
                      amount: `$${(
                        ((Number(rebatePercent) || 0) * 100) /
                        100
                      ).toFixed(2)}`,
                    }
                  )}
                </p>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Rebates go to the inviter rebate balance. The inviter can move them to the wallet balance from the Wallet page after confirming the compliance declaration.'
                  )}
                </p>
                <ReferralRebateRecords />
              </div>
            ) : null}
          </CollapsibleGroup>

          {/* ================= 签到奖励 ================= */}
          <CollapsibleGroup
            title={t('Check-in rewards')}
            description={t(
              'Let users claim a random quota reward once per day.'
            )}
            enabled={checkinEnabled}
            onToggle={(v) =>
              form.setValue('checkinEnabled', v, { shouldDirty: true })
            }
          >
            {checkinEnabled ? (
              <div className='space-y-4'>
                <div className='flex flex-wrap gap-3'>
                  {renderNumber(
                    'checkinMinQuota',
                    t('Check-in minimum'),
                    t('Smallest daily reward.')
                  )}
                  {renderNumber(
                    'checkinMaxQuota',
                    t('Check-in maximum'),
                    t('Largest daily reward.')
                  )}
                  {renderNumber(
                    'checkinExpireHours',
                    t('Reward validity (hours)'),
                    t(
                      '0 = never expires. Each check-in reward expires this many hours after it is granted; only the unused part of that batch is reclaimed.'
                    )
                  )}
                </div>
                {renderSwitch(
                  'checkinWebEnabled',
                  t('Web check-in'),
                  t('Allow users to check in directly on the website.')
                )}
                {renderSwitch(
                  'checkinWebRequireBinding',
                  t('Require QQ or Telegram binding for web check-in'),
                  t(
                    'When enabled, web check-in requires the account to bind QQ or Telegram first.'
                  )
                )}
                {renderSwitch(
                  'checkinQQBotEnabled',
                  t('QQ bot check-in'),
                  t(
                    'Allow the authenticated QQ bot to check in on behalf of bound users.'
                  )
                )}
                {renderSwitch(
                  'checkinTelegramBotEnabled',
                  t('Telegram bot check-in'),
                  t(
                    'Allow the authenticated Telegram bot to check in on behalf of bound users.'
                  )
                )}
                {renderSwitch(
                  'checkinQQOnly',
                  t('QQ bot only'),
                  t(
                    'Legacy switch: only allow check-in through the QQ bot; this overrides the web and Telegram options above.'
                  )
                )}
                {renderText(
                  'checkinQQGroupUrl',
                  t('QQ group link'),
                  t(
                    'Where the web check-in button points when QQ bot only is enabled.'
                  )
                )}
              </div>
            ) : null}
          </CollapsibleGroup>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
