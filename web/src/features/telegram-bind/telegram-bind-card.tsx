/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or (at your
option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, contact support@quantumnous.com
*/
import { Check, Copy, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { copyToClipboard } from '@/lib/copy-to-clipboard'

import {
  createTelegramBindCode,
  getTelegramBindStatus,
  type TelegramBindCode,
} from './api'

/**
 * 「账号绑定」里的 Telegram 绑定项。
 * 支持 Telegram OAuth 一键绑定，也支持生成 6 位码后在 Telegram 机器人里 /bind 核销。
 */
export function TelegramBindItem(props: {
  bindingsLocked?: boolean
  onChanged?: () => void
  telegramOAuthEnabled?: boolean
  onBindOAuth?: () => void
  profileTelegramId?: string
}) {
  const { t } = useTranslation()
  const [bound, setBound] = useState(false)
  const [mask, setMask] = useState('')
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState<TelegramBindCode | null>(null)
  const [countdown, setCountdown] = useState(0)
  const [copied, setCopied] = useState(false)
  const pollRef = useRef<number | null>(null)
  const onChangedRef = useRef(props.onChanged)
  useEffect(() => {
    onChangedRef.current = props.onChanged
  }, [props.onChanged])

  const refresh = async () => {
    try {
      const s = await getTelegramBindStatus()
      setBound(s.bound)
      setMask(s.telegram_mask)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void refresh()
  }, [props.profileTelegramId])

  useEffect(() => {
    if (!open || !code) return
    const tick = () => {
      const left = Math.max(0, code.expires_at - Math.floor(Date.now() / 1000))
      setCountdown(left)
      if (left <= 0) {
        setCode(null)
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    pollRef.current = window.setInterval(async () => {
      try {
        const s = await getTelegramBindStatus()
        if (s.bound) {
          setBound(true)
          setMask(s.telegram_mask)
          setOpen(false)
          setCode(null)
          toast.success(t('Binding succeeded'))
          onChangedRef.current?.()
        }
      } catch {
        /* ignore */
      }
    }, 3000)
    return () => {
      window.clearInterval(timer)
      if (pollRef.current) window.clearInterval(pollRef.current)
    }
  }, [open, code, t])

  const openBindCodeDialog = async () => {
    setCode(null)
    setOpen(true)
    try {
      const c = await createTelegramBindCode()
      setCode(c)
    } catch (e: unknown) {
      const message =
        e instanceof Error ? e.message : t('Failed to generate code')
      toast.error(message)
    }
  }

  const handleBind = () => {
    if (props.telegramOAuthEnabled && props.onBindOAuth) {
      props.onBindOAuth()
      return
    }
    void openBindCodeDialog()
  }

  const handleCopy = async () => {
    if (!code?.command) return
    const ok = await copyToClipboard(code.command)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
      toast.success(t('Copied to clipboard'))
    } else {
      toast.error(t('Copy failed'))
    }
  }

  const fmt = (s: number) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${String(sec).padStart(2, '0')}`
  }

  const bindCommand = code?.command || '/bind 123456'

  return (
    <>
      <li className='flex min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-2'>
        <div className='flex min-w-0 items-center gap-2'>
          <div className='bg-muted shrink-0 rounded-md p-1.5'>
            <Send className='h-4 w-4' />
          </div>
          <div className='min-w-0'>
            <div className='flex items-center gap-1.5'>
              <p className='truncate text-sm font-medium'>{t('Telegram')}</p>
              {bound && (
                <StatusBadge
                  label={t('Bound')}
                  variant='success'
                  copyable={false}
                />
              )}
            </div>
            <p className='text-muted-foreground truncate text-xs'>
              {bound ? mask : t('Not bound')}
            </p>
          </div>
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          {!bound && props.telegramOAuthEnabled && props.onBindOAuth ? (
            <Button
              variant='ghost'
              size='icon'
              className='h-7 w-7'
              aria-label={t('Bind via Telegram bot')}
              title={t('Bind via Telegram bot')}
              onClick={() => void openBindCodeDialog()}
              disabled={props.bindingsLocked}
            >
              <Send className='h-3.5 w-3.5' />
            </Button>
          ) : null}
          <Button
            variant='outline'
            size='sm'
            className='h-7 shrink-0 px-2.5 text-xs'
            onClick={handleBind}
            disabled={props.bindingsLocked || bound}
          >
            {bound ? t('Bound') : t('Bind')}
          </Button>
        </div>
      </li>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{t('Bind Telegram')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            {props.telegramOAuthEnabled && props.onBindOAuth ? (
              <div className='space-y-2'>
                <Button
                  variant='outline'
                  className='w-full'
                  onClick={() => {
                    setOpen(false)
                    props.onBindOAuth?.()
                  }}
                >
                  {t('Bind with Telegram OAuth')}
                </Button>
                <p className='text-muted-foreground text-center text-xs'>
                  {t('Or bind through the Telegram bot below')}
                </p>
              </div>
            ) : null}
            {code?.deep_link ? (
              <Button
                className='w-full'
                render={
                  <a
                    href={code.deep_link}
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                {t('Open Telegram bot')}
              </Button>
            ) : null}
            <p className='text-muted-foreground text-sm'>
              {t(
                'Open the Telegram bot and send this command to finish binding'
              )}
            </p>
            <div className='bg-muted flex items-center justify-between gap-3 rounded-lg px-4 py-5'>
              <span className='min-w-0 flex-1 truncate font-mono text-2xl font-bold tracking-wider sm:text-3xl'>
                {code ? bindCommand : '------'}
              </span>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                aria-label={t('Copy command')}
                title={t('Copy command')}
                className='h-9 w-9 shrink-0'
                disabled={!code}
                onClick={() => void handleCopy()}
              >
                {copied ? (
                  <Check className='h-4 w-4 text-emerald-600' />
                ) : (
                  <Copy className='h-4 w-4' />
                )}
              </Button>
            </div>
            <p className='text-muted-foreground text-center text-xs'>
              {code ? `${t('Expires in')} ${fmt(countdown)}` : t('Expired')}
            </p>
            <p className='text-muted-foreground text-center text-xs'>
              {t('This page will refresh automatically once bound')}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
