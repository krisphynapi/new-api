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
import { Eye, Loader2, Mail, Send } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { handleServerError } from '@/lib/handle-server-error'

import { sendTestEmail, type EmailTestResult } from '../api'

// ============================================================================
// EmailTestDialog —— 邮件模板测试（spec 047，仅 root）
// ============================================================================
//
// 老板需求：「因为我是管理员，需要增加一个测试按钮。点击按钮后可以输入邮箱，
// 模拟发送一封邮件（例如用于测试邮箱验证码）」「设计出的所有模板都需要支持
// 我来进行实际测试」。
//
// ## 交互设计（为什么这样组织）
//
//   1. **左侧表单 / 右侧预览**：填完邮箱与场景后，可以先点「仅预览」——
//      后端只渲染不发送，前端用 iframe 把渲染结果展示出来。
//      这样即使 SMTP 没配好，也能先确认「模板长什么样」。
//   2. **预览用 iframe**：邮件 HTML 是完整文档（含 <html>/<body>），
//      直接塞进 React 树会污染页面样式。iframe + srcdoc 是最干净的隔离方式。
//      这里**必须给 allow-same-origin**（否则读不到高度），但**不给 allow-scripts**
//      —— 邮件内容是我们自己渲染的，不需要脚本，禁掉更安全。
//   3. **发送结果双反馈**：toast 提示「已发送/失败原因」，同时把后端返回的
//      SMTP 错误原文展示在弹窗内（老板要排查配置，模糊的「发送失败」没用）。
//
// ## 可测试场景
//
//   verification    邮箱验证码（注册/验证邮箱）
//   password_reset  密码重置（带按钮 + 链接）
//   email_bind      绑定新邮箱
//   email_change    变更邮箱（含新旧地址对比）
//   security        账户安全通知
//
// 与后端 controller/email_test_send.go 的 emailTestScenarios 一一对应。

/** 可测试场景（value 与后端约定一致，label 走 i18n）。 */
const SCENARIOS = [
  { value: 'verification', labelKey: 'Email verification code' },
  { value: 'password_reset', labelKey: 'Password reset' },
  { value: 'email_bind', labelKey: 'Bind new email address' },
  { value: 'email_change', labelKey: 'Change email address' },
  { value: 'security', labelKey: 'Account security notification' },
] as const

type EmailTestDialogProps = {
  /** 默认收件邮箱（可留空，用户自己填） */
  defaultEmail?: string
}

export function EmailTestDialog({ defaultEmail = '' }: EmailTestDialogProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState(defaultEmail)
  const [scenario, setScenario] = useState<string>('verification')
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null)
  const [result, setResult] = useState<EmailTestResult | null>(null)
  const [error, setError] = useState<string>('')

  const run = async (mode: 'preview' | 'send') => {
    const email = to.trim()
    if (!email) {
      toast.error(t('Please enter a recipient email'))
      return
    }
    setBusy(mode)
    setError('')
    try {
      const res = await sendTestEmail({
        to: email,
        scenario,
        preview_only: mode === 'preview',
      })
      if (res.success && res.data) {
        setResult(res.data)
        if (mode === 'send') {
          toast.success(t('Test email sent to {{email}}', { email }))
        } else {
          toast.success(t('Template rendered'))
        }
      } else {
        // 后端把 SMTP 的原始错误放在 message 里，直接展示
        const msg = res.message || t('Operation failed')
        setError(msg)
        handleServerError(res, t('Operation failed'))
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(msg)
      handleServerError(e, t('Operation failed'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setError('')
          setResult(null)
        }
      }}
    >
      <DialogTrigger
        render={
          <Button type='button' size='sm' variant='outline'>
            <Mail data-icon='inline-start' />
            {t('Test email')}
          </Button>
        }
      />
      <DialogContent className='sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>{t('Test email templates')}</DialogTitle>
          <DialogDescription>
            {t(
              'Send a real test email, or render the template without sending to check how it looks.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-3'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Recipient email')}</Label>
              <Input
                type='email'
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder='you@example.com'
              />
            </div>
            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Scenario')}</Label>
              <Select
                value={scenario}
                onValueChange={(v) => setScenario(String(v))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCENARIOS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {t(s.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* 错误信息：把后端（SMTP）的原始报错原样展示，方便排查配置 */}
          {error && (
            <div className='rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs break-all text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300'>
              {error}
            </div>
          )}

          {/* 渲染预览：iframe 隔离（邮件是完整 HTML 文档） */}
          {result && (
            <div className='space-y-1.5'>
              <div className='text-muted-foreground flex items-center justify-between text-xs'>
                <span className='truncate'>
                  {t('Subject')}: <span className='text-foreground'>{result.subject}</span>
                </span>
                <span className='shrink-0'>
                  {result.sent ? t('Sent') : t('Preview only')}
                </span>
              </div>
              <iframe
                title='email-preview'
                // 不给 allow-scripts：邮件内容不需要脚本，禁掉更安全
                sandbox='allow-same-origin'
                srcDoc={result.html}
                className='h-80 w-full rounded-md border bg-white'
              />
            </div>
          )}
        </div>

        <DialogFooter className='gap-2 sm:justify-between'>
          <span className='text-muted-foreground text-xs'>
            {t('Test emails do not affect real verification codes.')}
          </span>
          <div className='flex gap-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void run('preview')}
              disabled={busy !== null}
            >
              {busy === 'preview' ? (
                <Loader2 className='animate-spin' />
              ) : (
                <Eye />
              )}
              {t('Preview only')}
            </Button>
            <Button
              type='button'
              size='sm'
              onClick={() => void run('send')}
              disabled={busy !== null}
            >
              {busy === 'send' ? <Loader2 className='animate-spin' /> : <Send />}
              {t('Send test email')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
