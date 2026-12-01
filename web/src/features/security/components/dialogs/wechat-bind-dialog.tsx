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
import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { SecureVerificationDialog } from '@/features/auth/secure-verification'
import { bindWeChat } from '@/features/profile/api'
import { getWeChatQRCode } from '@/features/auth/api'

import { useAccountSecurity } from '../../hooks/use-account-security'

const wechatBindingSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Enter the verification code')
    .max(128, 'Invalid verification code'),
})

interface WeChatBindDialogProps {
  open: boolean
  qrCodeUrl: string
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}

function QrFallbackHint(props: { hint: string; loading: boolean }) {
  const { t } = useTranslation()
  if (props.hint) {
    return <p className='text-muted-foreground text-sm'>{props.hint}</p>
  }
  const text = props.loading
    ? t('Loading QR code…')
    : t('QR code is not configured. Please contact support.')
  return <p className='text-muted-foreground text-sm'>{text}</p>
}

export function WeChatBindDialog(props: WeChatBindDialogProps) {
  const { t } = useTranslation()
  const security = useAccountSecurity()
  const form = useForm<z.infer<typeof wechatBindingSchema>>({
    resolver: zodResolver(wechatBindingSchema),
    defaultValues: { code: '' },
  })
  const reset = form.reset
  const cancel = security.cancel
  const [qrContent, setQrContent] = useState('')
  const [qrState, setQrState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [qrHint, setQrHint] = useState('')

  const loadQrCode = useCallback(async () => {
    setQrState('loading')
    setQrHint('')
    setQrContent('')
    try {
      const res = await getWeChatQRCode()
      if (res?.success && res.data?.qr_content) {
        setQrContent(res.data.qr_content)
        setQrState('ready')
      } else {
        setQrState('error')
        setQrHint(res?.message || t('Failed to load QR code'))
      }
    } catch (e) {
      setQrState('error')
      setQrHint(e instanceof Error ? e.message : t('Failed to load QR code'))
    }
  }, [t])

  // 打开弹窗即拉二维码；关闭清空
  useEffect(() => {
    if (props.open) void loadQrCode()
  }, [props.open, loadQrCode])
  useEffect(() => {
    reset({ code: '' })
  }, [reset, security.sessionKey])
  useEffect(() => {
    if (!props.open) {
      cancel()
      reset({ code: '' })
      setQrContent('')
        setQrState('loading')
      setQrHint('')
    }
  }, [props.open, cancel, reset])

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      security.cancel()
      form.reset({ code: '' })
    }
    props.onOpenChange(open)
  }
  const submit = async (values: z.infer<typeof wechatBindingSchema>) => {
    const result = await security.run(async (signal) => {
      const proof = await security.verify(
        {
          scope: 'account.binding.bind',
          context: { provider: 'wechat', code: values.code },
        },
        signal
      )
      return bindWeChat(values.code, proof, signal)
    })
    if (!result) return
    toast.success(t('Binding successful!'))
    handleOpenChange(false)
    props.onSuccess()
  }

  let qrBody = 'fallback'
  if (qrContent) qrBody = 'dynamic'
  else if (props.qrCodeUrl) qrBody = 'static'

  return (
    <>
      <Dialog
        open={props.open && !security.showVerification}
        onOpenChange={handleOpenChange}
        title={t('Bind WeChat')}
        contentClassName='sm:max-w-md'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => handleOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='submit'
              form='wechat-bind-form'
              disabled={security.pending}
            >
              {security.pending && <Spinner data-icon='inline-start' />}
              {t('Bind')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <form
            id='wechat-bind-form'
            onSubmit={form.handleSubmit(submit)}
            className='space-y-4'
          >
            {qrBody === 'dynamic' && (
              <div className='flex flex-col items-center gap-2'>
                <QRCodeSVG
                  value={qrContent}
                  size={176}
                  marginSize={1}
                  className='rounded-md border bg-white p-2'
                />
                <div className='flex items-center gap-2'>
                  <span className='text-muted-foreground text-xs'>
                    {t('Open the app and scan to bind')}
                  </span>
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    className='h-6 gap-1 px-2 text-xs'
                    onClick={() => void loadQrCode()}
                    disabled={qrState === 'loading'}
                  >
                    <RefreshCw
                      className={qrState === 'loading' ? 'size-3 animate-spin' : 'size-3'}
                    />
                    {t('Refresh')}
                  </Button>
                </div>
              </div>
            )}
            {qrBody === 'static' && (
              <div className='flex justify-center'>
                <img
                  src={props.qrCodeUrl}
                  alt={t('WeChat login QR code')}
                  className='size-48 rounded-lg border object-contain'
                />
              </div>
            )}
            {qrBody === 'fallback' && (
              <QrFallbackHint hint={qrHint} loading={qrState === 'loading'} />
            )}
            <FormField
              control={form.control}
              name='code'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Verification code')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder={t('Enter the verification code')}
                      autoComplete='one-time-code'
                      disabled={security.pending}
                      autoFocus
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
      </Dialog>
      {security.showVerification && (
        <SecureVerificationDialog {...security.verificationDialogProps} />
      )}
    </>
  )
}
