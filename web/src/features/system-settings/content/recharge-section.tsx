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
import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'

/**
 * spec 069 / 074：钱包充值弹窗的提醒与倒计时（「控制台内容 → 充值提醒」）。
 *
 * ★★ 2026-10-14 修的真实 bug（老板反馈「狂点保存没反应」）：
 *   react-hook-form 把**带点**的字段名（如 `console_setting.recharge_notice`）
 *   当成**嵌套路径**去对象里取值，而 defaultValues 是**扁平**的带点键对象
 *   → `field.value` 恒为 undefined → 提交时 zod 校验缺键而失败 →
 *   `onSubmit` 根本不执行 → 保存按钮点了**毫无反应**（连报错都不出）。
 *   根因证据：`options` 表里 `console_setting.recharge_notice*` 一行都没有。
 *
 *   修法：表单内部一律用**简单字段名**（noticeEnabled / notice / countdownSeconds），
 *   只在提交时映射回带点的 option key —— 与 faq-section 等既有分区保持同一写法。
 *   并补了回归测试 `__tests__/recharge-section.test.tsx`。
 */
const rechargeSchema = z.object({
  noticeEnabled: z.boolean(),
  notice: z.string().max(2000),
  countdownSeconds: z.number().int().min(0).max(60),
})

type RechargeFormValues = z.infer<typeof rechargeSchema>

/** 表单字段 → 后端 option key 的映射（只在提交时用） */
const OPTION_KEY: Record<keyof RechargeFormValues, string> = {
  noticeEnabled: 'console_setting.recharge_notice_enabled',
  notice: 'console_setting.recharge_notice',
  countdownSeconds: 'console_setting.recharge_countdown_seconds',
}

type RechargeSectionProps = {
  defaultValues: {
    'console_setting.recharge_notice_enabled': boolean
    'console_setting.recharge_notice': string
    'console_setting.recharge_countdown_seconds': number
  }
}

/** 选项可能以字符串形式落库，统一夹到 [0, 60] 的整数。 */
function toSeconds(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  return Math.min(60, Math.floor(parsed))
}

export function RechargeSection({ defaultValues }: RechargeSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const initialValues = useMemo<RechargeFormValues>(
    () => ({
      noticeEnabled:
        defaultValues['console_setting.recharge_notice_enabled'] !== false,
      notice: defaultValues['console_setting.recharge_notice'] ?? '',
      countdownSeconds: toSeconds(
        defaultValues['console_setting.recharge_countdown_seconds']
      ),
    }),
    [defaultValues]
  )

  const form = useForm<RechargeFormValues>({
    resolver: zodResolver(rechargeSchema),
    defaultValues: initialValues,
  })

  useEffect(() => {
    form.reset(initialValues)
  }, [initialValues, form])

  const onSubmit = async (values: RechargeFormValues) => {
    let changed = false
    if (values.noticeEnabled !== initialValues.noticeEnabled) {
      changed = true
      await updateOption.mutateAsync({
        key: OPTION_KEY.noticeEnabled,
        value: values.noticeEnabled,
      })
    }
    if (values.notice !== initialValues.notice) {
      changed = true
      await updateOption.mutateAsync({
        key: OPTION_KEY.notice,
        value: values.notice,
      })
    }
    if (values.countdownSeconds !== initialValues.countdownSeconds) {
      changed = true
      await updateOption.mutateAsync({
        key: OPTION_KEY.countdownSeconds,
        value: values.countdownSeconds,
      })
    }
    // 没有任何改动也要给个反馈，避免「点了没反应」的误判。
    if (!changed) {
      toast.info(t('No changes to save'))
    }
  }

  const isEnabled = form.watch('noticeEnabled')

  return (
    <SettingsSection title={t('Recharge Notice')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          <FormField
            control={form.control}
            name='noticeEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Show a notice before recharge')}</FormLabel>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />

          <FormField
            control={form.control}
            name='notice'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Recharge notice content')}</FormLabel>
                <FormControl>
                  <Textarea rows={4} {...field} disabled={!isEnabled} />
                </FormControl>
                <FormDescription>
                  {t(
                    'Shown in the payment confirm dialog when the user picks a payment method.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='countdownSeconds'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Countdown seconds')}</FormLabel>
                <FormControl>
                  <Input
                    type='number'
                    min={0}
                    max={60}
                    step={1}
                    {...safeNumberFieldProps(field)}
                    disabled={!isEnabled}
                  />
                </FormControl>
                <FormDescription>
                  {t('0 disables the wait before confirmation')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
