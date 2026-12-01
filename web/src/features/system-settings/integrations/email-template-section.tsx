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
import { Save } from 'lucide-react'
import { useRef } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
} from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import type { OperationsSettings } from '../types'
import { EmailTestDialog } from './email-test-dialog'

// ============================================================================
// Email templates（spec 037）
// ============================================================================
//
// 管理员可自定义各类邮件的「主题 + 正文」。正文支持 {{变量}} 占位符，
// 发送时由后端 RenderEmailTemplate 替换为真实值（值统一 HTML 转义）。
// 任一字段留空 = 使用内置默认模板（后端 GetEmailTemplateSetting 已做空值回退）。

/** 邮件模板字段集合（option key → 值）。 */
export type EmailTemplateValues = Pick<
  OperationsSettings,
  | 'email_template.verification_subject'
  | 'email_template.verification_body'
  | 'email_template.password_reset_subject'
  | 'email_template.password_reset_body'
  | 'email_template.email_bind_subject'
  | 'email_template.email_bind_body'
  | 'email_template.email_change_subject'
  | 'email_template.email_change_body'
  | 'email_template.security_subject'
  | 'email_template.security_body'
>

/** 变量中文说明（按钮 title 提示用）。 */
const VAR_LABELS: Record<string, string> = {
  code: 'Verification code',
  expires_minutes: 'Validity (minutes)',
  site_name: 'Site name',
  email: 'Recipient email',
  time: 'Send time',
  link: 'Reset link',
  new_email: 'New email address',
  old_email: 'Current email address',
  event: 'Event description',
}

type Scene = {
  /** option key 中间段：email_template.<id>_subject / _body */
  id: string
  labelKey: string
  descKey: string
  /** 该场景可用变量（不含 {{}}） */
  vars: string[]
}

const SCENES: Scene[] = [
  {
    id: 'verification',
    labelKey: 'Email verification code',
    descKey: 'Sent when a user registers or verifies an email address',
    vars: ['code', 'expires_minutes', 'site_name', 'email', 'time'],
  },
  {
    id: 'password_reset',
    labelKey: 'Password reset',
    descKey: 'Sent when a user requests a password reset link',
    vars: ['link', 'expires_minutes', 'site_name', 'email', 'time'],
  },
  {
    id: 'email_bind',
    labelKey: 'Bind new email address',
    descKey: 'Sent to the new address to confirm email binding',
    vars: [
      'code',
      'expires_minutes',
      'site_name',
      'new_email',
      'old_email',
      'time',
    ],
  },
  {
    id: 'email_change',
    labelKey: 'Change email address (current address)',
    descKey: 'Sent to the current address to confirm an email change',
    vars: [
      'code',
      'expires_minutes',
      'site_name',
      'new_email',
      'old_email',
      'time',
    ],
  },
  {
    id: 'security',
    labelKey: 'Account security notification',
    descKey: 'Sent when account security settings change',
    vars: ['event', 'site_name', 'email', 'time'],
  },
]

/** 与 Input 组件视觉一致的 textarea 样式。 */
const TEXTAREA_CLASS =
  'border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 w-full min-w-0 rounded-lg border bg-transparent px-2.5 py-2 font-mono text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-inset disabled:opacity-50'

type EmailTemplateSectionProps = {
  defaultValues: EmailTemplateValues
}

export function EmailTemplateSection({
  defaultValues,
}: EmailTemplateSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const form = useForm<EmailTemplateValues>({ defaultValues })
  useResetForm(form, defaultValues)

  const onSubmit = async (values: EmailTemplateValues) => {
    const updates: Array<{ key: string; value: string }> = []
    for (const key of Object.keys(values) as Array<keyof EmailTemplateValues>) {
      const next = values[key] ?? ''
      const initial = defaultValues[key] ?? ''
      if (next !== initial) {
        updates.push({ key, value: next })
      }
    }
    for (const update of updates) {
      await updateOption.mutateAsync(update)
    }
  }

  return (
    <SettingsSection title={t('Email templates')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)} autoComplete='off'>
          {/* ★ spec 047 修复「右上角两个保存按钮」：
              原来这里也 portal 了一个 SettingsPageFormActions，于是页面上
              「SMTP 设置」和「邮件模板」两个 section 各往右上角塞一个按钮，
              且两者的 saveLabel 都是硬编码英文（未走 i18n）→
              老板看到「一个中文一个英文、内容重复」。

              改法：本 section 不再往右上角 portal，改用**页内按钮**，
              与「测试发送」放在同一行。这样右上角只剩 SMTP 那个按钮，
              且它的文案已改为走 i18n（见 email-settings-section.tsx）。 */}
          <p className='text-muted-foreground text-sm'>
            {t(
              'Customize the subject and body of outgoing emails. Variables are replaced with real values when the email is sent. Leave a field blank to use the built-in default template.'
            )}{' '}
            <code className='bg-muted rounded px-1 py-0.5 font-mono text-xs'>
              {'{{code}}'}
            </code>
          </p>

          {/* 操作行：保存模板 + 发送测试邮件（仅 root 可见，本页本身已是 root 专属） */}
          <div className='flex flex-wrap items-center justify-end gap-2'>
            <EmailTestDialog defaultEmail='' />
            <Button
              type='button'
              size='sm'
              onClick={form.handleSubmit(onSubmit)}
              disabled={updateOption.isPending}
            >
              <Save data-icon='inline-start' />
              {t('Save email templates')}
            </Button>
          </div>

          {SCENES.map((scene) => (
            <SceneEditor key={scene.id} scene={scene} form={form} />
          ))}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}

function SceneEditor({
  scene,
  form,
}: {
  scene: Scene
  form: UseFormReturn<EmailTemplateValues>
}) {
  const { t } = useTranslation()
  const bodyRef = useRef<HTMLTextAreaElement | null>(null)

  const subjectKey =
    `email_template.${scene.id}_subject` as keyof EmailTemplateValues
  const bodyKey = `email_template.${scene.id}_body` as keyof EmailTemplateValues

  // 在光标处插入 {{变量}}，并把光标移到插入内容之后
  const insertVariable = (name: string) => {
    const token = `{{${name}}}`
    const current = (form.getValues(bodyKey) as string) ?? ''
    const el = bodyRef.current
    let start = current.length
    let end = start
    if (el && el.selectionStart != null) {
      start = el.selectionStart
      end = el.selectionEnd ?? start
    }
    const next = current.slice(0, start) + token + current.slice(end)
    // RHF 对「联合类型字段名」会把 value 推导成 never；值一定是 string，断言绕过
    form.setValue(bodyKey, next as never, { shouldDirty: true })
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      const pos = start + token.length
      el.setSelectionRange(pos, pos)
    })
  }

  return (
    <div className='space-y-4 rounded-lg border p-4'>
      <div>
        <p className='text-sm font-medium'>{t(scene.labelKey)}</p>
        <p className='text-muted-foreground text-xs'>{t(scene.descKey)}</p>
      </div>

      <FormField
        control={form.control}
        name={subjectKey}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('Subject')}</FormLabel>
            <FormControl>
              <Input
                {...field}
                autoComplete='off'
                placeholder={t('Email subject')}
              />
            </FormControl>
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name={bodyKey}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('Body (HTML)')}</FormLabel>
            <FormControl>
              <textarea
                {...field}
                ref={(el) => {
                  field.ref(el)
                  bodyRef.current = el
                }}
                rows={5}
                spellCheck={false}
                className={cn(TEXTAREA_CLASS)}
              />
            </FormControl>
            <FormDescription>
              {t('Leave blank to use the built-in default template.')}
            </FormDescription>
          </FormItem>
        )}
      />

      <div className='flex flex-wrap items-center gap-1.5'>
        <span className='text-muted-foreground text-xs'>
          {t('Insert variable:')}
        </span>
        {scene.vars.map((name) => (
          <button
            key={name}
            type='button'
            onClick={() => insertVariable(name)}
            title={t(VAR_LABELS[name] ?? name)}
            className='bg-muted hover:bg-muted/70 text-foreground rounded-md px-2 py-0.5 font-mono text-xs transition-colors'
          >
            {'{{' + name + '}}'}
          </button>
        ))}
      </div>
    </div>
  )
}
