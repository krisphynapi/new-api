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
import { Check, Copy, MessageCircle } from 'lucide-react'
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
import { cn } from '@/lib/utils'

import { createQQBindCode, getQQBindStatus, type QQBindCode } from './api'

/**
 * 「账号绑定」里的 QQ 绑定项。
 * 点「绑定」生成六位码，用户在 QQ 群发 /绑定 123456 完成关联；本组件轮询状态自动刷新。
 */
export function QQBindItem({
  bindingsLocked,
  onChanged,
}: {
  bindingsLocked?: boolean
  onChanged?: () => void
}) {
  const { t } = useTranslation()
  const [bound, setBound] = useState(false)
  const [mask, setMask] = useState('')
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState<QQBindCode | null>(null)
  const [countdown, setCountdown] = useState(0)
  const [copiedKey, setCopiedKey] = useState('')
  const pollRef = useRef<number | null>(null)
  const onChangedRef = useRef(onChanged)
  useEffect(() => {
    onChangedRef.current = onChanged
  }, [onChanged])

  const refresh = async () => {
    try {
      const s = await getQQBindStatus()
      setBound(s.bound)
      setMask(s.qq_mask)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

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
    // 轮询绑定状态，绑定成功后自动关闭并刷新
    pollRef.current = window.setInterval(async () => {
      try {
        const s = await getQQBindStatus()
        if (s.bound) {
          setBound(true)
          setMask(s.qq_mask)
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

  const handleBind = async () => {
    try {
      const c = await createQQBindCode()
      setCode(c)
      setOpen(true)
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('Failed to generate code'))
    }
  }

  const fmt = (s: number) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${String(sec).padStart(2, '0')}`
  }

  const handleCopy = async (text: string, key: string) => {
    if (!text) return
    const ok = await copyToClipboard(text)
    if (ok) {
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey((v) => (v === key ? '' : v)), 1500)
      toast.success(t('Copied to clipboard'))
    } else {
      toast.error(t('Copy failed'))
    }
  }

  const bindCommand = code?.command || '/绑定 123456'

  return (
    <>
      <li className='flex min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-2'>
        <div className='flex min-w-0 items-center gap-2'>
          <div className='bg-muted shrink-0 rounded-md p-1.5'>
            <MessageCircle className='h-4 w-4' />
          </div>
          <div className='min-w-0'>
            <div className='flex items-center gap-1.5'>
              <p className='truncate text-sm font-medium'>{t('QQ')}</p>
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
        <Button
          variant='outline'
          size='sm'
          className='h-7 shrink-0 px-2.5 text-xs'
          onClick={handleBind}
          disabled={bindingsLocked || bound}
        >
          {bound ? t('Bound') : t('Bind')}
        </Button>
      </li>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{t('Bind QQ')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <p className='text-muted-foreground text-sm'>
              {t('Send this command in the QQ group to finish binding')}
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
                onClick={() => handleCopy(bindCommand, 'bind')}
              >
                {copiedKey === 'bind' ? (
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

/**
 * 独立的「QQ 机器人指令」卡片：绑定弹窗关闭后用户仍能复制 /签到、/解绑 等指令。
 */
export function QQBotCommandsCard({ className }: { className?: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState('')
  const [channel, setChannel] = useState<'qq' | 'telegram'>('qq')

  const qqRows = [
    {
      key: 'checkin',
      command: '/签到',
      desc: t('Daily check-in in the QQ group'),
    },
    {
      key: 'mybind',
      command: '/我的绑定',
      desc: t('Check the bound account'),
    },
    {
      key: 'unbind',
      command: '/解绑',
      desc: t('Unbind the current QQ'),
    },
  ]

  const telegramRows = [
    {
      key: 'checkin',
      command: '/checkin',
      desc: t('Daily check-in in the Telegram bot'),
    },
    {
      key: 'me',
      command: '/me',
      desc: t('Check the bound account'),
    },
    {
      key: 'unbind',
      command: '/unbind',
      desc: t('Unbind the current Telegram'),
    },
  ]

  const rows = channel === 'qq' ? qqRows : telegramRows

  const copy = async (text: string, key: string) => {
    const ok = await copyToClipboard(text)
    if (ok) {
      setCopied(key)
      window.setTimeout(() => setCopied((v) => (v === key ? '' : v)), 1500)
      toast.success(t('Copied to clipboard'))
    } else {
      toast.error(t('Copy failed'))
    }
  }

  return (
    <div className={cn('bg-card rounded-xl border p-4', className)}>
      <div className='flex items-center gap-2'>
        <MessageCircle className='h-4 w-4' />
        <p className='text-sm font-semibold'>{t('Bot commands')}</p>
      </div>
      <p className='text-muted-foreground mt-1 text-xs'>
        {t(
          'After binding, send these commands in the bot. They stay here so you can copy them at any time.'
        )}
      </p>
      <div
        className='mt-3 flex gap-1.5'
        role='tablist'
        aria-label={t('Bot platform')}
      >
        <Button
          type='button'
          size='sm'
          variant={channel === 'qq' ? 'secondary' : 'ghost'}
          role='tab'
          aria-selected={channel === 'qq'}
          className='h-7 px-2.5 text-xs'
          onClick={() => setChannel('qq')}
        >
          {t('QQ')}
        </Button>
        <Button
          type='button'
          size='sm'
          variant={channel === 'telegram' ? 'secondary' : 'ghost'}
          role='tab'
          aria-selected={channel === 'telegram'}
          className='h-7 px-2.5 text-xs'
          onClick={() => setChannel('telegram')}
        >
          {t('Telegram')}
        </Button>
      </div>
      <ul className='mt-2 divide-y'>
        {rows.map((row) => (
          <li
            key={row.key}
            className='flex items-center justify-between gap-2 py-2'
          >
            <div className='min-w-0'>
              <code className='bg-muted rounded px-1.5 py-0.5 font-mono text-xs'>
                {row.command}
              </code>
              <span className='text-muted-foreground ms-2 text-xs'>
                {row.desc}
              </span>
            </div>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              aria-label={t('Copy command')}
              title={t('Copy command')}
              className='h-7 w-7 shrink-0'
              onClick={() => copy(row.command, `${channel}-${row.key}`)}
            >
              {copied === `${channel}-${row.key}` ? (
                <Check className='h-3.5 w-3.5 text-emerald-600' />
              ) : (
                <Copy className='h-3.5 w-3.5' />
              )}
            </Button>
          </li>
        ))}
      </ul>
      <p className='text-muted-foreground mt-2 text-xs'>
        {channel === 'qq'
          ? t(
              'To bind a new QQ, tap Bind above to get a code, then send /绑定 123456 in the group.'
            )
          : t(
              'To bind a new Telegram account, tap Bind above to get a code, then send /bind 123456 to the bot.'
            )}
      </p>
    </div>
  )
}
