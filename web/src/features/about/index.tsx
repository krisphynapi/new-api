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
import { useQuery } from '@tanstack/react-query'
import { HeartHandshake, Scale, Zap } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { PublicLayout } from '@/components/layout'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { RichContent } from '@/components/rich-content'
import { Skeleton } from '@/components/ui/skeleton'
import { isHttpUrl, isLikelyHtml } from '@/lib/content-format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAboutContent } from './api'

/**
 * 默认关于页：后台没配内容时展示「双轨并行」定位。
 * 半公益半商业，两条线规则清晰分开，不互相补贴、不夸大承诺。
 */
function DefaultAboutState() {
  const { t } = useTranslation()
  const currentYear = new Date().getFullYear()

  return (
    <div className='mx-auto max-w-4xl px-4 py-12'>
      <div className='mb-8 text-center'>
        <h1 className='text-2xl font-bold tracking-tight md:text-3xl'>
          {t('About us')}
        </h1>
        <p className='text-muted-foreground mt-3 text-sm leading-relaxed'>
          {t('Half community, half commercial — two independent tracks on one platform.')}
        </p>
      </div>

      <div className='grid gap-3 md:grid-cols-2'>
        <Card className='gap-0 py-0'>
          <CardHeader className='px-4 py-4'>
            <CardTitle className='flex items-center gap-2 text-base'>
              <HeartHandshake className='size-4' />
              {t('Community track')}
            </CardTitle>
            <CardDescription className='text-xs'>
              {t('For individuals, learners and open-source builders')}
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-2 px-4 pb-4 text-sm leading-relaxed'>
            <p>
              {t('We keep a free or low-cost access tier so that students, hobbyists and open-source projects can build with AI without a procurement process.')}
            </p>
            <p className='text-muted-foreground text-xs'>
              {t('This tier is maintained by the project itself. Its quota and availability are independent of paid plans.')}
            </p>
          </CardContent>
        </Card>

        <Card className='gap-0 py-0'>
          <CardHeader className='px-4 py-4'>
            <CardTitle className='flex items-center gap-2 text-base'>
              <Zap className='size-4' />
              {t('Commercial track')}
            </CardTitle>
            <CardDescription className='text-xs'>
              {t('For teams and production workloads')}
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-2 px-4 pb-4 text-sm leading-relaxed'>
            <p>
              {t('Paid plans come with clear pricing, dedicated quotas and support for production use. This is what keeps the service sustainable.')}
            </p>
            <p className='text-muted-foreground text-xs'>
              {t('Commercial plans and the community tier are separate products with their own rules; one does not subsidise or limit the other.')}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className='mt-3 gap-0 py-0'>
        <CardHeader className='px-4 py-3'>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <Scale className='size-4' />
            {t('How the two tracks stay separate')}
          </CardTitle>
        </CardHeader>
        <CardContent className='px-4 pb-4'>
          <ul className='text-muted-foreground grid gap-2 text-xs sm:grid-cols-2'>
            <li>• {t('Separate quotas and rate limits')}</li>
            <li>• {t('Transparent, independently published pricing')}</li>
            <li>• {t('No cross-subsidy between the two tracks')}</li>
            <li>• {t('Same API surface and documentation for everyone')}</li>
          </ul>
          <div className='mt-3 flex flex-wrap gap-2'>
            <Link to='/pricing' className='text-primary text-xs hover:underline'>
              {t('View pricing')}
            </Link>
            <span className='text-muted-foreground text-xs'>·</span>
            <a
              href='https://github.com/QuantumNous/new-api'
              target='_blank'
              rel='noopener noreferrer'
              className='text-primary text-xs hover:underline'
            >
              {t('New API on GitHub')}
            </a>
          </div>
        </CardContent>
      </Card>

      <div className='text-muted-foreground mt-8 space-y-2 text-center text-xs'>
        <p>
          <a href='https://github.com/QuantumNous/new-api' target='_blank' rel='noopener noreferrer' className='text-primary hover:underline'>
            {t('NewAPI')}
          </a>{' '}
          © {currentYear}{' '}
          <a href='https://github.com/QuantumNous' target='_blank' rel='noopener noreferrer' className='text-primary hover:underline'>
            {t('QuantumNous')}
          </a>{' '}
          {t('| Based on')}{' '}
          <a href='https://github.com/songquanpeng/one-api' target='_blank' rel='noopener noreferrer' className='text-primary hover:underline'>
            {t('One API')}
          </a>{' '}
          © 2023{' '}
          <a href='https://github.com/songquanpeng' target='_blank' rel='noopener noreferrer' className='text-primary hover:underline'>
            {t('JustSong')}
          </a>
        </p>
        <p>
          {t('This project must be used in compliance with the')}{' '}
          <a href='https://github.com/QuantumNous/new-api/blob/main/LICENSE' target='_blank' rel='noopener noreferrer' className='text-primary hover:underline'>
            {t('AGPL v3.0 License')}
          </a>
          .
        </p>
      </div>
    </div>
  )
}

export function About() {
  const { t } = useTranslation()
  const { data, isLoading } = useQuery({
    queryKey: ['about-content'],
    queryFn: async () => requireServerSuccess(await getAboutContent()),
  })

  const rawContent = data?.data?.trim() ?? ''
  const hasContent = rawContent.length > 0
  const isUrl = hasContent && isHttpUrl(rawContent)
  const contentIsHtml = hasContent && isLikelyHtml(rawContent)

  if (isLoading) {
    return (
      <PublicLayout>
        <div className='mx-auto flex max-w-4xl flex-col gap-4 py-12'>
          <Skeleton className='h-8 w-[45%]' />
          <Skeleton className='h-4 w-full' />
          <Skeleton className='h-4 w-[90%]' />
          <Skeleton className='h-4 w-[80%]' />
        </div>
      </PublicLayout>
    )
  }

  if (!hasContent) {
    return (
      <PublicLayout>
        <DefaultAboutState />
      </PublicLayout>
    )
  }

  if (isUrl) {
    return (
      <PublicLayout showMainContainer={false}>
        <iframe
          src={rawContent}
          className='h-[calc(100vh-3.5rem)] w-full border-0'
          title={t('About')}
          sandbox='allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts'
        />
      </PublicLayout>
    )
  }

  if (contentIsHtml) {
    return (
      <PublicLayout showMainContainer={false}>
        <RichContent
          mode='html'
          htmlVariant='isolated'
          content={rawContent}
          className='prose-neutral dark:prose-invert max-w-none'
        />
      </PublicLayout>
    )
  }

  return (
    <PublicLayout>
      <div className='mx-auto max-w-6xl px-4 py-8'>
        <RichContent
          mode='markdown'
          content={rawContent}
          className='prose-neutral dark:prose-invert max-w-none'
        />
      </div>
    </PublicLayout>
  )
}
