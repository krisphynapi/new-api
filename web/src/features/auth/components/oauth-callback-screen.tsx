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
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Send,
  Shield,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { IconGithub, IconLinuxDo, IconWeChat } from '@/assets/brand-icons'

import { AuthLayout } from '../auth-layout'

export type OAuthCallbackOutcome = {
  status: 'processing' | 'success' | 'error'
  message?: string
}

type OAuthCallbackScreenProps = {
  provider: string
  mode: 'login' | 'bind' | 'verify' | 'register_prebind'
  outcome?: OAuthCallbackOutcome
}

type ProviderMeta = {
  label: string
  Icon: LucideIcon | ((props: { className?: string }) => React.JSX.Element)
}

const providerDictionary: Record<string, ProviderMeta> = {
  github: {
    label: 'GitHub',
    Icon: (props: { className?: string }) => (
      <IconGithub className={props.className} focusable='false' />
    ),
  },
  oidc: { label: 'OIDC', Icon: Shield },
  linuxdo: {
    label: 'LinuxDO',
    Icon: (props: { className?: string }) => (
      <IconLinuxDo className={props.className} focusable='false' />
    ),
  },
  telegram: { label: 'Telegram', Icon: Send },
  wechat: {
    label: 'WeChat',
    Icon: (props: { className?: string }) => (
      <IconWeChat className={props.className} focusable='false' />
    ),
  },
}

export function OAuthCallbackScreen({
  provider,
  mode,
  outcome,
}: OAuthCallbackScreenProps) {
  const { t } = useTranslation()
  const { label, Icon } = useMemo(() => {
    const normalized = provider?.toLowerCase() ?? ''
    return (
      providerDictionary[normalized] || {
        label: 'account',
        Icon: UserRound,
      }
    )
  }, [provider])

  const providerLabel = t(label)

  // 注册前预绑定已经由回调页完成兑换，这里直接给出结果，
  // 不再显示「请回到原窗口」这类对移动端无效的提示。
  if (mode === 'register_prebind' && outcome?.status === 'success') {
    return (
      <AuthLayout>
        <div className='w-full space-y-8'>
          <div className='flex flex-col items-center space-y-4 text-center'>
            <div className='bg-muted flex h-16 w-16 items-center justify-center rounded-2xl'>
              <CheckCircle2 className='h-8 w-8 text-emerald-600' />
            </div>
            <div className='space-y-2'>
              <h2 className='text-center text-2xl font-semibold tracking-tight'>
                {t('Third-party account bound')}
              </h2>
              <p className='text-muted-foreground text-sm sm:text-base'>
                {t('Returning to the sign-up page…')}
              </p>
            </div>
          </div>
          <div className='text-center'>
            <Link
              to='/sign-up'
              className='hover:text-primary text-sm font-medium underline underline-offset-4'
            >
              {t('Return to sign-up')}
            </Link>
          </div>
        </div>
      </AuthLayout>
    )
  }

  if (mode === 'register_prebind' && outcome?.status === 'error') {
    return (
      <AuthLayout>
        <div className='w-full space-y-8'>
          <div className='flex flex-col items-center space-y-4 text-center'>
            <div className='bg-muted flex h-16 w-16 items-center justify-center rounded-2xl'>
              <AlertCircle className='text-destructive h-8 w-8' />
            </div>
            <div className='space-y-2'>
              <h2 className='text-center text-2xl font-semibold tracking-tight'>
                {t('Authorization failed')}
              </h2>
              <p className='text-muted-foreground text-sm sm:text-base'>
                {outcome.message || t('OAuth failed')}
              </p>
            </div>
          </div>
          <div className='text-center'>
            <Link
              to='/sign-up'
              className='hover:text-primary text-sm font-medium underline underline-offset-4'
            >
              {t('Return to sign-up')}
            </Link>
          </div>
        </div>
      </AuthLayout>
    )
  }

  let headline = t('Signing you in with {{provider}}', {
    provider: providerLabel,
  })
  let description = t('Hang tight while we finish connecting your account.')
  let secondaryNote = t(
    "You'll be redirected automatically. You can return to the previous page if nothing happens after a few seconds."
  )
  if (mode === 'bind' || mode === 'register_prebind') {
    headline = t('Binding your {{provider}} account', {
      provider: providerLabel,
    })
    description = t(
      'Hang tight while we securely link this account to your profile.'
    )
  }
  if (mode === 'verify') {
    headline = t('Verifying your {{provider}} account', {
      provider: providerLabel,
    })
    description = t('Confirming the account linked to your profile.')
  }
  if (mode !== 'login') {
    secondaryNote = t('Return to the original window to continue.')
  }

  return (
    <AuthLayout>
      <div className='w-full space-y-8'>
        <div className='flex flex-col items-center space-y-4 text-center'>
          <div className='bg-muted flex h-16 w-16 items-center justify-center rounded-2xl'>
            <Icon className='h-8 w-8' />
          </div>
          <div className='space-y-2'>
            <h2 className='text-center text-2xl font-semibold tracking-tight'>
              {headline}
            </h2>
            <p className='text-muted-foreground text-sm sm:text-base'>
              {description}
            </p>
          </div>
        </div>

        <div className='space-y-4 text-center'>
          <div className='flex items-center justify-center gap-2 text-sm font-medium'>
            <Loader2 className='h-4 w-4 animate-spin' />
            <span>{t('Processing OAuth response...')}</span>
          </div>
          <p className='text-muted-foreground text-sm'>{secondaryNote}</p>
          <p className='text-muted-foreground text-xs'>
            {t(
              'This may take a few moments while we validate the request and update your session.'
            )}
          </p>
        </div>
      </div>
    </AuthLayout>
  )
}
