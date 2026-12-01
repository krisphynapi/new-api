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
/**
 * 关于 / 平台介绍页（路由 /about）。
 *
 * 注意：这一页是 /about 真正挂载的组件，后台「系统设置 → 关于」那个
 * 文本框与它无关（那个 option 由 features/about 使用，未挂到此路由）。
 *
 * 口径（2026-11-13 老板确认）：平台介绍为主，不做「公益 / 商业 / 非盈利」
 * 之类的定性；信息要更足；全页不使用 emoji，图标一律 lucide SVG。
 */
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  BookOpen,
  Bot,
  FileText,
  Gauge,
  Key,
  Layers,
  MessageCircle,
  Megaphone,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { PublicLayout } from '@/components/layout'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import {
  CARD_ITEM_VARIANTS,
  CARD_STAGGER_VARIANTS,
  MOTION_TRANSITION,
} from '@/lib/motion'

const QQ_GROUP = '1126949271'
const QQ_GROUP_URL =
  'https://qun.qq.com/universal-share/share?ac=1&authKey=qNVOhh17IjxPgbXHNhLxoKYgOJ1zSBY0OWwNi%2BLDbDsufg1tVv%2ByFfP4zA1oQIfz&busi_data=eyJncm91cENvZGUiOiIxMTI2OTQ5MjcxIiwidG9rZW4iOiJ3bjU1TldxdmczVzZPU1ZzWXBJUDJjZXFtVEx6TUpXOFlLdWNKNE9Qa1VzejhuN3VqMC9nQ2JNbnhiOTQ5TWtYIiwidWluIjoiMzE5NDQyODk0OCJ9&data=NPLUZvBG3d_S_63-p0F8gclJdZJa5YbpulXHsY-si5M7O7m_SM7QPoaxcRdVO8JVXE2QcaeqNNHE-dfKmIC_C5ywEt84mYnjaWM1ejVnbY0&svctype=5&tempid=h5_group_info'
const TELEGRAM_URL = 'https://t.me/+oNk9wfnLeVkxNDJh'

/** 三张价值卡：只讲产品能力，不做性质定性。 */
const VALUES = [
  {
    icon: Key,
    titleKey: 'One key, many models',
    descKey:
      'Call models from different providers through a single OpenAI-compatible endpoint and one API key.',
  },
  {
    icon: Gauge,
    titleKey: 'Transparent usage',
    descKey:
      'Request logs, quotas and billing ratios are visible in the console, so every call can be traced.',
  },
  {
    icon: ShieldCheck,
    titleKey: 'Built for stability',
    descKey:
      'Channels, retries and failover are managed centrally, with model availability shown in one place.',
  },
] as const

/** 能力清单：中性、具体。 */
const CAPABILITIES = [
  { icon: Bot, key: 'Unified API (OpenAI / Claude / Gemini compatible)' },
  { icon: Layers, key: 'Many providers aggregated behind one endpoint' },
  { icon: Gauge, key: 'Per-request usage and cost logs' },
  { icon: MessageCircle, key: 'Chat, image, audio and video in one console' },
  { icon: FileText, key: 'Documentation for every supported protocol' },
  { icon: BookOpen, key: 'Model pricing and availability catalogue' },
] as const

/** 接入四步。 */
const STEPS = [
  { step: '01', key: 'Create an account' },
  { step: '02', key: 'Generate an API key' },
  { step: '03', key: 'Pick a model from the catalogue' },
  { step: '04', key: 'Follow the docs and start calling' },
] as const

export function Community() {
  const { t } = useTranslation()

  return (
    <PublicLayout>
      <div className='mx-auto max-w-4xl space-y-8 pb-12'>
        {/* Hero：沿用原来的暗金渐变与圆角卡片，只换文案 */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={MOTION_TRANSITION.default}
          className='via-background to-background relative overflow-hidden rounded-2xl border border-amber-300/50 bg-gradient-to-br from-amber-50/80 p-6 sm:p-10 dark:border-amber-500/25 dark:from-amber-500/10'
        >
          <div className='pointer-events-none absolute -top-16 -right-10 size-56 rounded-full bg-amber-400/15 blur-3xl' />
          <div className='relative space-y-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant='warning' className='gap-1'>
                <Sparkles className='size-3' />
                {t('AI gateway')}
              </Badge>
              <Badge variant='outline'>{t('One API for every model')}</Badge>
              <Badge variant='secondary'>{t('Self-service')}</Badge>
            </div>
            <h1 className='text-2xl font-bold tracking-tight sm:text-3xl'>
              {t('One interface for the models you use')}
            </h1>
            <p className='text-muted-foreground max-w-2xl text-sm leading-relaxed sm:text-base'>
              {t(
                'We bring mainstream models, channels and billing behind one console, so you can go from an idea to a working integration without maintaining a separate account and SDK for each provider.'
              )}
            </p>
            <div className='flex flex-wrap items-center gap-2 pt-1'>
              <Button render={<Link to='/sign-in' />}>
                {t('Get started')}
                <ArrowRight className='ml-1 size-3.5' />
              </Button>
              <Button variant='outline' render={<Link to='/pricing' />}>
                {t('View pricing')}
              </Button>
            </div>
          </div>
        </motion.section>

        {/* 价值三卡 */}
        <motion.section
          variants={CARD_STAGGER_VARIANTS}
          initial='initial'
          animate='animate'
          className='grid gap-3 sm:grid-cols-3'
        >
          {VALUES.map((item) => {
            const Icon = item.icon
            return (
              <motion.div key={item.titleKey} variants={CARD_ITEM_VARIANTS}>
                <Card data-card-hover='true' className='h-full'>
                  <CardContent className='space-y-2 p-4'>
                    <div className='flex size-8 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600'>
                      <Icon className='size-4' />
                    </div>
                    <h3 className='text-sm font-semibold'>{t(item.titleKey)}</h3>
                    <p className='text-muted-foreground text-xs leading-relaxed'>
                      {t(item.descKey)}
                    </p>
                  </CardContent>
                </Card>
              </motion.div>
            )
          })}
        </motion.section>

        {/* 平台介绍：为什么需要这样一层 */}
        <section className='space-y-2'>
          <h2 className='text-base font-semibold'>{t('What this platform does')}</h2>
          <div className='border-primary/40 space-y-3 border-l-2 pl-4'>
            <p className='text-sm leading-relaxed'>
              {t(
                'Each model provider has its own sign-up, key format, SDK and billing rules. Integrating several of them means duplicating authentication, error handling and usage tracking in every project.'
              )}
            </p>
            <p className='text-sm leading-relaxed'>
              {t(
                'This gateway sits between your application and those providers. It normalises the request format, routes to an available channel, records the usage and presents a single place to manage keys, quotas and logs.'
              )}
            </p>
            <p className='text-sm leading-relaxed'>
              {t(
                'You keep your existing OpenAI-compatible client code. Models, channels and pricing can be reviewed in the console before you send a request.'
              )}
            </p>
          </div>
        </section>

        {/* 能力清单 */}
        <section className='space-y-2'>
          <h2 className='text-base font-semibold'>{t('What we provide')}</h2>
          <div className='grid gap-2 sm:grid-cols-2 lg:grid-cols-3'>
            {CAPABILITIES.map((item) => {
              const Icon = item.icon
              return (
                <div
                  key={item.key}
                  className='border-border/60 bg-muted/20 flex items-start gap-2 rounded-lg border p-3'
                >
                  <Icon className='text-muted-foreground mt-0.5 size-4 shrink-0' />
                  <span className='text-xs leading-relaxed'>{t(item.key)}</span>
                </div>
              )
            })}
          </div>
        </section>

        {/* 服务边界：中性、可验证，不谈性质 */}
        <section className='space-y-2'>
          <h2 className='text-base font-semibold'>{t('Service notes')}</h2>
          <Alert>
            <Sparkles className='size-4' />
            <AlertTitle>{t('Practical things to know')}</AlertTitle>
            <AlertDescription>
              <div className='space-y-2 text-xs leading-relaxed'>
                <p>
                  {t(
                    'Model availability, speed and pricing depend on upstream providers and may change. Current values are always shown in the console and the pricing page.'
                  )}
                </p>
                <p>
                  {t(
                    'Usage is metered per request; quotas, logs and ratios are visible to the account owner. Keep your own backups for anything important.'
                  )}
                </p>
                <p>
                  {t(
                    'Please use the service in compliance with applicable laws and upstream provider terms. Resale or abusive traffic is not allowed.'
                  )}
                </p>
              </div>
            </AlertDescription>
          </Alert>
        </section>

        {/* 接入步骤 */}
        <section className='space-y-2'>
          <h2 className='text-base font-semibold'>{t('How to get started')}</h2>
          <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
            {STEPS.map((item) => (
              <Card key={item.step} data-card-hover='true'>
                <CardContent className='space-y-1 p-4'>
                  <span className='text-primary/60 text-lg font-bold tabular-nums'>
                    {item.step}
                  </span>
                  <p className='text-sm'>{t(item.key)}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <p className='text-muted-foreground text-xs'>
            {t('Detailed steps live in the documentation:')}{' '}
            <Link to='/docs' className='text-primary hover:underline'>
              {t('Documentation')}
            </Link>
          </p>
        </section>

        <Separator />

        {/* 联系：沿用原来的 QQ / Telegram 卡片 */}
        <section id='contact' className='scroll-mt-24 space-y-2'>
          <h2 className='text-base font-semibold'>{t('Stay in touch')}</h2>
          <div className='grid gap-3 sm:grid-cols-2'>
            <Card data-card-hover='true'>
              <CardContent className='space-y-2 p-4'>
                <div className='flex items-center gap-2'>
                  <Megaphone className='size-4 text-emerald-600' />
                  <span className='text-sm font-medium'>{t('QQ group')}</span>
                  <Badge variant='secondary' className='ml-auto text-[10px]'>
                    {t('Recommended')}
                  </Badge>
                </div>
                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {t(
                    'Announcements and updates are posted in the QQ group. Joining there is the fastest way to reach us.'
                  )}
                </p>
                <div className='flex items-center gap-1'>
                  <code className='bg-muted rounded px-2 py-1 font-mono text-xs'>
                    {QQ_GROUP}
                  </code>
                  <CopyButton
                    value={QQ_GROUP}
                    tooltip={t('Copy group number')}
                    successTooltip={t('Copied')}
                    aria-label={t('Copy group number')}
                  />
                  <Button
                    size='sm'
                    className='ml-auto'
                    nativeButton={false}
                    render={
                      <a href={QQ_GROUP_URL} target='_blank' rel='noopener noreferrer' />
                    }
                  >
                    {t('Join QQ group')}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card data-card-hover='true'>
              <CardContent className='space-y-2 p-4'>
                <div className='flex items-center gap-2'>
                  <Send className='size-4 text-sky-600' />
                  <span className='text-sm font-medium'>Telegram</span>
                </div>
                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {t('Used only as a fallback channel so we do not lose contact.')}
                </p>
                <Button
                  size='sm'
                  variant='outline'
                  nativeButton={false}
                  render={<a href={TELEGRAM_URL} target='_blank' rel='noopener noreferrer' />}
                >
                  {t('Open Telegram')}
                </Button>
              </CardContent>
            </Card>
          </div>
        </section>

        {/* 底部：开源归属与使用说明 */}
        <section className='space-y-2'>
          <Accordion>
            <AccordionItem value='terms'>
              <AccordionTrigger className='text-sm'>
                {t('Usage notes and disclaimer')}
              </AccordionTrigger>
              <AccordionContent>
                <div className='text-muted-foreground space-y-2 text-xs leading-relaxed'>
                  <p>
                    {t(
                      'This service is open for study, research and personal projects. Commercial resale, abuse, or any use that violates the law or upstream provider terms is not allowed.'
                    )}
                  </p>
                  <p>
                    {t(
                      'Model availability and speed depend on upstream providers and may change without notice. Please keep your own backups for anything important.'
                    )}
                  </p>
                  <p>
                    {t('Based on')}{' '}
                    <a
                      href='https://github.com/QuantumNous/new-api'
                      target='_blank'
                      rel='noopener noreferrer'
                      className='text-primary hover:underline'
                    >
                      New API
                    </a>{' '}
                    {t('| Based on')}{' '}
                    <a
                      href='https://github.com/songquanpeng/one-api'
                      target='_blank'
                      rel='noopener noreferrer'
                      className='text-primary hover:underline'
                    >
                      One API
                    </a>
                    .
                  </p>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>
      </div>
    </PublicLayout>
  )
}
