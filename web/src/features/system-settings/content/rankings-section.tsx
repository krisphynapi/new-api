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
import * as z from 'zod'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import {
  RANKINGS_OPTION_KEYS,
  type RankingsFormValues,
} from './rankings-option-keys'

/**
 * 排行榜各区块开关（spec 273）：赞助榜、用量榜等可以单独关掉。
 *
 * ★★ 表单字段名**不能**直接用带点的 option key
 * （如 `console_setting.rankings_models_enabled`）：react-hook-form 会把带点的
 * 名字当成**嵌套路径**去取值，而 defaultValues 是扁平的带点键对象 →
 * `field.value` 恒为 undefined → zod 校验缺键失败 → `onSubmit` 根本不执行 →
 * 保存按钮点了**毫无反应**（连报错都没有）。
 * 根因证据：`options` 表里 `console_setting.rankings*` 一行都没有，
 * 而同一页面的 `console_setting.api_info` 却能正常保存。
 *
 * 修法：表单内部用**简单字段名**，只在提交时映射回带点的 option key
 * —— 与 recharge-section（同样踩过这个坑）保持同一写法。
 */
const rankingsSchema = z.object({
  modelsEnabled: z.boolean(),
  vendorsEnabled: z.boolean(),
  pulseEnabled: z.boolean(),
  hotUsersEnabled: z.boolean(),
  sponsorsEnabled: z.boolean(),
})


/** 表单字段 → option key 的映射（提交时才用到带点的 key）。 */


type RankingsSectionProps = {
  defaultValues: Record<string, boolean>
}

export function RankingsSection({ defaultValues }: RankingsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  // 先取出各个原始开关值作为依赖，避免在依赖数组里写复杂表达式
  // （oxlint react-hooks/exhaustive-deps 会对 `defaultValues['x']` 报警）。
  const modelsEnabled =
    defaultValues['console_setting.rankings_models_enabled'] ?? true
  const vendorsEnabled =
    defaultValues['console_setting.rankings_vendors_enabled'] ?? true
  const pulseEnabled =
    defaultValues['console_setting.rankings_pulse_enabled'] ?? true
  const hotUsersEnabled =
    defaultValues['console_setting.rankings_hot_users_enabled'] ?? true
  const sponsorsEnabled =
    defaultValues['console_setting.rankings_sponsors_enabled'] ?? true

  // 必须 memo：defaultValues 每次渲染都是新对象，若直接放进 useEffect 依赖，
  // effect 会跟着每次渲染都跑 → form.reset → 再渲染 → 无限循环（页面卡死、
  // 保存按钮点不动）。
  const formDefaults = useMemo<RankingsFormValues>(
    () => ({
      modelsEnabled,
      vendorsEnabled,
      pulseEnabled,
      hotUsersEnabled,
      sponsorsEnabled,
    }),
    [
      modelsEnabled,
      vendorsEnabled,
      pulseEnabled,
      hotUsersEnabled,
      sponsorsEnabled,
    ]
  )

  const form = useForm<RankingsFormValues>({
    resolver: zodResolver(rankingsSchema),
    defaultValues: formDefaults,
  })

  useEffect(() => {
    form.reset(formDefaults)
  }, [formDefaults, form])

  const onSubmit = async (values: RankingsFormValues) => {
    for (const field of Object.keys(RANKINGS_OPTION_KEYS) as Array<
      keyof RankingsFormValues
    >) {
      if (values[field] === formDefaults[field]) continue
      await updateOption.mutateAsync({
        key: RANKINGS_OPTION_KEYS[field],
        value: values[field],
      })
    }
    form.reset(values)
  }

  const switches: Array<{
    name: keyof RankingsFormValues
    label: string
    description: string
  }> = [
    {
      name: 'modelsEnabled',
      label: t('Model leaderboard'),
      description: t('Ranking of models by traffic and spend.'),
    },
    {
      name: 'vendorsEnabled',
      label: t('Vendor share'),
      description: t('Market share by model vendor.'),
    },
    {
      name: 'pulseEnabled',
      label: t('Movers and droppers'),
      description: t('Biggest gainers and losers in the period.'),
    },
    {
      name: 'hotUsersEnabled',
      label: t('Usage leaderboard'),
      description: t('Top users by request count or spend.'),
    },
    {
      name: 'sponsorsEnabled',
      label: t('Sponsor leaderboard'),
      description: t('Rolling list of sponsors and their contribution.'),
    },
  ]

  return (
    <SettingsSection title={t('Ranking boards')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          <div className='space-y-4'>
            {switches.map((item) => (
              <FormField
                key={item.name}
                control={form.control}
                name={item.name}
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{item.label}</FormLabel>
                      <FormDescription>{item.description}</FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </SettingsSwitchItem>
                )}
              />
            ))}
          </div>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
