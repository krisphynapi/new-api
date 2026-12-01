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
import { Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { EmailTestDialog } from '../integrations/email-test-dialog'
import {
  EmailTemplateSection,
  type EmailTemplateValues,
} from '../integrations/email-template-section'

type PoolAccount = {
  label: string
  provider: 'smtp' | 'resend'
  server: string
  port: number
  account: string
  from: string
  ssl: boolean
  start_tls: boolean
  skip_verify: boolean
  force_login: boolean
  resend_from: string
  token: string
  resend_key: string
  has_token: boolean
  has_resend_key: boolean
}

const emptyAccount = (): PoolAccount => ({
  label: '',
  provider: 'smtp',
  server: '',
  port: 465,
  account: '',
  from: '',
  ssl: false,
  start_tls: false,
  skip_verify: false,
  force_login: false,
  resend_from: '',
  token: '',
  resend_key: '',
  has_token: false,
  has_resend_key: false,
})

/**
 * spec 294：发信账号池。配置多个邮箱，发送时轮流使用；某个报错（如 550）自动切下一个。
 */
type EmailAccountPoolSectionProps = {
  templateValues: EmailTemplateValues
}

export function EmailAccountPoolSection(props: EmailAccountPoolSectionProps) {
  const { t } = useTranslation()
  const [accounts, setAccounts] = useState<PoolAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get('/api/option/email-pool')
      const list = (res.data?.data?.accounts ?? []) as PoolAccount[]
      setAccounts(list.length ? list : [])
    } catch (error) {
      handleServerError(error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const update = (idx: number, patch: Partial<PoolAccount>) => {
    setAccounts((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, ...patch } : a))
    )
  }

  const save = async () => {
    setSaving(true)
    try {
      const res = await api.put('/api/option/email-pool', { accounts })
      if (res.data?.success) {
        toast.success(t('Settings saved'))
        await load()
      } else {
        handleServerError(res.data, t('Failed to save settings'))
      }
    } catch (error) {
      handleServerError(error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className='space-y-4'>
      <Card size='sm'>
        <CardHeader>
          <CardTitle>{t('Sender account pool')}</CardTitle>
          <CardDescription>
            {t(
              'Configure one or more sender accounts. Emails are sent round-robin; if one fails (e.g. 550 not authorized), the next is tried automatically. Add at least one account to enable email delivery.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          {loading ? (
            <p className='text-muted-foreground text-sm'>{t('Loading…')}</p>
          ) : null}

          {!loading && accounts.length === 0 ? (
            <p className='text-muted-foreground text-sm'>
              {t('No pooled accounts yet. Add one below.')}
            </p>
          ) : null}

          {accounts.map((acc, idx) => (
            // eslint-disable-next-line react/no-array-index-key -- 池账号暂无稳定 ID，保留输入身份即可。
            <div key={idx} className='rounded-xl border p-3'>
              <div className='mb-2 flex items-center justify-between'>
                <span className='text-sm font-medium'>
                  {t('Account {{n}}', { n: idx + 1 })}
                </span>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  className='text-destructive h-7 text-xs'
                  onClick={() =>
                    setAccounts((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  <Trash2 className='mr-1 h-3.5 w-3.5' />
                  {t('Remove')}
                </Button>
              </div>

              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1'>
                  <Label className='text-xs'>{t('Label')}</Label>
                  <Input
                    className='h-8 text-xs'
                    value={acc.label}
                    onChange={(e) => update(idx, { label: e.target.value })}
                    placeholder='main / backup'
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>{t('Provider')}</Label>
                  <Select
                    value={acc.provider}
                    onValueChange={(v) =>
                      update(idx, { provider: v as 'smtp' | 'resend' })
                    }
                  >
                    <SelectTrigger className='h-8 text-xs'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='smtp'>SMTP</SelectItem>
                      <SelectItem value='resend'>Resend</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {acc.provider === 'smtp' ? (
                  <>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('SMTP server')}</Label>
                      <Input
                        className='h-8 text-xs'
                        value={acc.server}
                        onChange={(e) =>
                          update(idx, { server: e.target.value })
                        }
                        placeholder='smtp.yeah.net'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Port')}</Label>
                      <Input
                        className='h-8 text-xs'
                        type='number'
                        value={acc.port}
                        onChange={(e) =>
                          update(idx, { port: Number(e.target.value) || 0 })
                        }
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Account')}</Label>
                      <Input
                        className='h-8 text-xs'
                        value={acc.account}
                        onChange={(e) =>
                          update(idx, { account: e.target.value })
                        }
                        placeholder='user@example.com'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('From')}</Label>
                      <Input
                        className='h-8 text-xs'
                        value={acc.from}
                        onChange={(e) => update(idx, { from: e.target.value })}
                        placeholder='user@example.com'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>
                        {t('SMTP token / password')}
                      </Label>
                      <Input
                        className='h-8 text-xs'
                        type='password'
                        value={acc.token}
                        onChange={(e) => update(idx, { token: e.target.value })}
                        placeholder={
                          acc.has_token ? t('•••••• (leave blank to keep)') : ''
                        }
                      />
                    </div>
                    <div className='flex flex-wrap items-center gap-3 pt-1'>
                      <label className='flex items-center gap-1.5 text-xs'>
                        <Switch
                          checked={acc.ssl}
                          onCheckedChange={(v) => update(idx, { ssl: v })}
                        />
                        SSL
                      </label>
                      <label className='flex items-center gap-1.5 text-xs'>
                        <Switch
                          checked={acc.start_tls}
                          onCheckedChange={(v) => update(idx, { start_tls: v })}
                        />
                        STARTTLS
                      </label>
                      <label className='flex items-center gap-1.5 text-xs'>
                        <Switch
                          checked={acc.skip_verify}
                          onCheckedChange={(v) =>
                            update(idx, { skip_verify: v })
                          }
                        />
                        {t('Skip verify')}
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Resend from')}</Label>
                      <Input
                        className='h-8 text-xs'
                        value={acc.resend_from}
                        onChange={(e) =>
                          update(idx, { resend_from: e.target.value })
                        }
                        placeholder='Name <noreply@example.com>'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Resend API key')}</Label>
                      <Input
                        className='h-8 text-xs'
                        type='password'
                        value={acc.resend_key}
                        onChange={(e) =>
                          update(idx, { resend_key: e.target.value })
                        }
                        placeholder={
                          acc.has_resend_key
                            ? t('•••••• (leave blank to keep)')
                            : ''
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}

          <div className='flex items-center gap-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              className='h-8 text-xs'
              onClick={() => setAccounts((prev) => [...prev, emptyAccount()])}
            >
              <Plus className='mr-1 h-3.5 w-3.5' />
              {t('Add account')}
            </Button>
            <Button
              type='button'
              size='sm'
              className='ml-auto h-8 text-xs'
              onClick={() => void save()}
              disabled={saving}
            >
              {saving ? t('Saving…') : t('Save settings')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card size='sm'>
        <CardHeader>
          <CardTitle>{t('Test email')}</CardTitle>
          <CardDescription>
            {t(
              'Send a test email using the account pool. The next available account is chosen automatically.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <EmailTestDialog />
        </CardContent>
      </Card>

      <EmailTemplateSection defaultValues={props.templateValues} />
    </div>
  )
}
