/* eslint-disable */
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
import {
  ArrowRight,
  BookOpen,
  Check,
  X,
  ShieldCheck,
  Boxes,
  Route,
  Gauge,
  Cpu,
  Zap,
} from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

import { HeroShardsBackground } from './hero-shards-background'
import { LiveStatusSection } from './live-status'
import { useSystemConfigStore } from '@/stores/system-config-store'

// 通用区块标题（居中，颜色全部走主题变量）
function SectionHeading(props: {
  eyebrow: string
  title: string
  desc?: string
}) {
  const { t } = useTranslation()
  return (
    <div className='mx-auto max-w-2xl text-center'>
      <div className='text-primary mb-2 text-[11px] font-semibold tracking-widest uppercase'>
        {t(props.eyebrow)}
      </div>
      <h2 className='text-xl font-bold tracking-tight md:text-2xl'>
        {t(props.title)}
      </h2>
      {props.desc ? (
        <p className='text-muted-foreground mt-2 text-[13px] leading-relaxed'>
          {t(props.desc)}
        </p>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 1. Hero —— 居中，主题色，跑马灯模型
// ---------------------------------------------------------------------------
const MODELS = [
  'GPT-5.4',
  'Claude 4.8',
  'Gemini 3',
  'DeepSeek V4',
  'Qwen 3.5',
  'Kimi K2',
  'GLM-5.3',
  'Grok 5',
  'Llama 4',
  'Mixtral',
  'Yi',
  'Doubao',
]

function BrandMark() {
  const { t } = useTranslation()
  const systemName = useSystemConfigStore((s) => s.config.systemName)
  const logo = useSystemConfigStore((s) => s.config.logo)
  return (
    <div className='flex flex-col items-center gap-2'>
      <div className='flex items-center gap-3'>
        <img
          src={logo || '/logo.png'}
          alt={systemName}
          className='size-11 rounded-xl object-contain shadow-sm'
        />
        <span className='text-2xl font-bold tracking-tight md:text-3xl'>
          {systemName}
        </span>
      </div>
      <span className='text-muted-foreground text-sm'>
        {t('Lower the barrier to AI · one API for every model')}
      </span>
    </div>
  )
}

function Hero() {
  const { t } = useTranslation()
  return (
    <section className='relative overflow-hidden px-6 pt-24 pb-16 md:pt-32 md:pb-24'>
      <HeroShardsBackground />
      <div
        aria-hidden
        className='absolute inset-0 -z-10 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_55%_45%_at_50%_30%,black_10%,transparent_100%)] bg-[size:4rem_4rem] opacity-[0.05]'
      />

      <div className='mx-auto flex max-w-3xl flex-col items-center text-center'>
        <BrandMark />
        <div className='border-primary/20 bg-primary/5 text-primary mb-5 mt-5 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium'>
          <span className='relative flex size-1.5'>
            <span className='bg-primary absolute inline-flex h-full w-full animate-ping rounded-full opacity-75' />
            <span className='bg-primary relative inline-flex size-1.5 rounded-full' />
          </span>
          <span>{t('An AI access layer for developers and everyone')}</span>
        </div>

        <h1 className='text-[clamp(2.2rem,5vw,3.6rem)] leading-[1.12] font-bold tracking-tight'>
          {t('One key. Every AI model.')}
        </h1>
        <p className='text-muted-foreground/80 mt-5 max-w-xl text-[15px] leading-relaxed'>
          {t(
            'No more separate sign-ups, top-ups and integrations for each vendor. One standard API, a few lines of code — put AI into your app.'
          )}
        </p>

        <div className='mt-7 flex flex-wrap items-center justify-center gap-3'>
          <Button
            size='lg'
            className='h-11 rounded-lg px-6 text-sm'
            render={<Link to='/dashboard' />}
          >
            {t('Start free')}
            <ArrowRight className='ml-1 size-4' />
          </Button>
          <Button
            variant='outline'
            size='lg'
            className='border-border/50 hover:border-border hover:bg-muted/50 h-11 rounded-lg px-5 text-sm'
            render={
              <a
                href='https://docs.newapi.pro'
                target='_blank'
                rel='noopener noreferrer'
              />
            }
          >
            <BookOpen className='text-muted-foreground/80 mr-1 size-4' />
            {t('View docs')}
          </Button>
        </div>

        {/* 模型跑马灯（纯 CSS 无限滚动） */}
        <div className='relative mt-10 w-full max-w-2xl overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]'>
          <div className='animate-marquee flex w-max gap-2'>
            {[...MODELS, ...MODELS].map((m, i) => (
              <Badge
                key={`${m}-${i}`}
                variant='outline'
                className='border-border/50 bg-background/60 rounded-full px-2.5 py-0.5 text-[11px] font-normal whitespace-nowrap backdrop-blur'
              >
                {m}
              </Badge>
            ))}
          </div>
        </div>

        {/* 底部窄代码条 */}
        <div className='border-border/50 bg-background/70 mt-10 w-full max-w-xl overflow-hidden rounded-xl border shadow-lg backdrop-blur'>
          <div className='border-border/50 flex items-center gap-2 border-b px-3 py-1.5'>
            <span className='size-2 rounded-full bg-red-400/70' />
            <span className='size-2 rounded-full bg-amber-400/70' />
            <span className='size-2 rounded-full bg-emerald-400/70' />
            <span className='text-muted-foreground ml-1.5 font-mono text-[10px]'>
              POST /v1/chat/completions
            </span>
            <span className='ml-auto font-mono text-[10px] text-emerald-500'>
              200 OK
            </span>
          </div>
          <pre className='text-muted-foreground overflow-x-auto px-3 py-2 text-left font-mono text-[11px] leading-relaxed'>
            <code>
              {'{ '}
              <span className='text-primary'>"model"</span>
              {': '}
              <span className='text-foreground'>"gpt-5.4"</span>
              {', '}
              <span className='text-primary'>"stream"</span>
              {': '}
              <span className='text-emerald-500'>true</span>
              {' }'}
            </code>
          </pre>
        </div>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// 2. 解决什么问题（Before / After）
// ---------------------------------------------------------------------------
const BEFORE = [
  'Multiple vendor accounts',
  'Different billing for each',
  'Integrate each API separately',
  'Switch models by rewriting code',
]
const AFTER = [
  'One account, one balance',
  'Unified billing',
  'One standard API',
  'Switch models with one field',
]

function Problem() {
  const { t } = useTranslation()
  return (
    <section className='mx-auto max-w-5xl px-6 py-14'>
      <SectionHeading
        eyebrow='Why we exist'
        title='Using AI used to be painful'
        desc='Every vendor means another account, another invoice, another integration. We turn that into one.'
      />
      <div className='mt-9 grid grid-cols-1 gap-4 md:grid-cols-2'>
        <Card className='border-border/50 gap-0 py-0'>
          <CardHeader className='border-border/50 border-b py-3 [.border-b]:pb-3'>
            <CardTitle className='text-muted-foreground flex items-center gap-2 text-sm'>
              <X className='size-4 text-red-400' />
              {t('Before')}
            </CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 py-4'>
            {BEFORE.map((r) => (
              <div key={r} className='text-muted-foreground flex items-center gap-2 text-[13px]'>
                <span className='size-1.5 rounded-full bg-red-400/60' />
                {t(r)}
              </div>
            ))}
          </CardContent>
        </Card>
        <Card className='border-primary/30 bg-primary/[0.03] gap-0 py-0 ring-1 ring-primary/10'>
          <CardHeader className='border-primary/20 border-b py-3 [.border-b]:pb-3'>
            <CardTitle className='text-primary flex items-center gap-2 text-sm'>
              <Check className='size-4' />
              {t('With us')}
            </CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 py-4'>
            {AFTER.map((r) => (
              <div key={r} className='flex items-center gap-2 text-[13px]'>
                <Check className='text-primary size-3.5 shrink-0' />
                <span className='text-foreground'>{t(r)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// 3. 核心能力（4 卡，主题色）
// ---------------------------------------------------------------------------
const CAPS = [
  { icon: Boxes, title: 'Unified model access', desc: 'Dozens of models from many vendors behind one standard protocol.' },
  { icon: Route, title: 'Smart routing', desc: 'Weighted, prioritized scheduling with automatic retry and failover.' },
  { icon: Gauge, title: 'Transparent billing', desc: 'Billed by token, character or duration. Live quota, clear statements.' },
  { icon: ShieldCheck, title: 'Security & control', desc: 'Tiered tokens, rate limits, content filtering and risk blocking.' },
] as const

function Capabilities() {
  const { t } = useTranslation()
  return (
    <section className='border-border/40 bg-muted/10 border-y'>
      <div className='mx-auto max-w-6xl px-6 py-14'>
        <SectionHeading
          eyebrow='What you get'
          title='Everything, in one place'
          desc='Access, routing and billing are handled for you — you only bring an idea.'
        />
        <div className='mt-9 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
          {CAPS.map((c) => {
            const Icon = c.icon
            return (
              <Card
                key={c.title}
                className='border-border/50 hover:border-primary/30 gap-2 py-4 transition-colors'
              >
                <CardHeader className='gap-1.5'>
                  <div className='border-primary/20 bg-primary/10 text-primary mb-0.5 flex size-9 items-center justify-center rounded-lg border'>
                    <Icon className='size-4.5' />
                  </div>
                  <CardTitle className='text-[15px]'>{t(c.title)}</CardTitle>
                  <CardDescription className='text-[13px] leading-relaxed'>
                    {t(c.desc)}
                  </CardDescription>
                </CardHeader>
              </Card>
            )
          })}
        </div>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// 4. 接入方式（代码优先）
// ---------------------------------------------------------------------------
// 代码高亮的行类型。'kw' 是关键字（python/node 的 import 等），
// 'cmd'/'flag'/'body'/'plain'/'arg' 是 cURL 与其它示例的分类。
type CodeLineKind =
  | 'cmd'
  | 'flag'
  | 'body'
  | 'kw'
  | 'plain'
  | 'arg'

interface CodeLine {
  t: string
  c: CodeLineKind
}

interface CodeTab {
  key: string
  label: string
  lines: CodeLine[]
}

const CODE_TABS: CodeTab[] = [
  {
    key: 'curl',
    label: 'cURL',
    lines: [
      { t: 'curl https://api.example.com/v1/chat/completions \\', c: 'cmd' },
      { t: '  -H "Authorization: Bearer $KEY" \\', c: 'flag' },
      { t: '  -d \'{"model":"gpt-5.4","stream":true,', c: 'body' },
      { t: '       "messages":[{"role":"user",', c: 'body' },
      { t: '       "content":"Hello"}]}\'', c: 'body' },
    ],
  },
  {
    key: 'python',
    label: 'Python',
    lines: [
      { t: 'from openai import OpenAI', c: 'kw' },
      { t: 'client = OpenAI(', c: 'plain' },
      { t: '  base_url="https://api.example.com/v1",', c: 'arg' },
      { t: '  api_key=KEY)', c: 'arg' },
      { t: 'client.chat.completions.create(', c: 'plain' },
      { t: '  model="gpt-5.4", messages=[...])', c: 'arg' },
    ],
  },
  {
    key: 'node',
    label: 'Node.js',
    lines: [
      { t: 'import OpenAI from "openai"', c: 'kw' },
      { t: 'const client = new OpenAI({', c: 'plain' },
      { t: '  baseURL: "https://api.example.com/v1",', c: 'arg' },
      { t: '  apiKey: KEY })', c: 'arg' },
      { t: 'await client.chat.completions.create({', c: 'plain' },
      { t: '  model: "gpt-5.4", messages })', c: 'arg' },
    ],
  },
]

function CodeIntegration() {
  const { t } = useTranslation()
  // 之前只渲染 CODE_TABS[0]（cURL），标签栏却列出三个 —— python / node 点不动，
  // 且 'kw' 高亮分支成了死代码。这里让标签真正可切换。
  const [activeTab, setActiveTab] = useState(0)
  const currentTab = CODE_TABS[activeTab] ?? CODE_TABS[0]
  return (
    <section className='mx-auto max-w-5xl px-6 py-14'>
      <SectionHeading
        eyebrow='Integration'
        title='Drop-in compatible with OpenAI SDK'
        desc='Point the base URL at us and keep your existing code. It just works.'
      />
      <div className='mt-9 overflow-hidden rounded-xl border border-border/50'>
        <div className='border-border/50 bg-muted/30 flex items-center gap-1 border-b px-3 py-2'>
          {CODE_TABS.map((tab, i) => (
            <button
              key={tab.key}
              type='button'
              aria-pressed={i === activeTab}
              onClick={() => setActiveTab(i)}
              className={
                i === activeTab
                  ? 'bg-background text-foreground rounded-md px-2.5 py-1 text-xs font-medium shadow-sm'
                  : 'text-muted-foreground hover:text-foreground px-2.5 py-1 text-xs'
              }
            >
              {tab.label}
            </button>
          ))}
          <span className='text-muted-foreground/60 ml-auto font-mono text-[10px]'>
            {t('OpenAI compatible')}
          </span>
        </div>
        <pre className='bg-card text-muted-foreground overflow-x-auto px-4 py-4 text-left font-mono text-[12px] leading-relaxed'>
          <code>
            {currentTab.lines.map((ln, i) => (
              <div key={i} className={ln.c === 'cmd' || ln.c === 'kw' ? 'text-primary' : ''}>
                {ln.t}
              </div>
            ))}
          </code>
        </pre>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// 品牌介绍（这是谁、做什么、为什么）
// ---------------------------------------------------------------------------
function BrandIntro() {
  const { t } = useTranslation()
  const systemName = useSystemConfigStore((s) => s.config.systemName)
  return (
    <section className='mx-auto max-w-4xl px-6 py-12'>
      <div className='border-primary/15 bg-primary/[0.03] rounded-2xl border p-6 text-center md:p-8'>
        <div className='text-primary mb-2 text-[11px] font-semibold tracking-widest uppercase'>
          {t('About')} {systemName}
        </div>
        <p className='text-foreground/90 mx-auto max-w-2xl text-[14px] leading-relaxed'>
          {t(
            'We are an AI API gateway built to make AI genuinely easy to use. Instead of juggling accounts, billing and SDKs across dozens of vendors, developers and everyday users reach many models through one standard, unified API — lower cost, lower barrier, no lock-in.'
          )}
        </p>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// 5. 数字带
// ---------------------------------------------------------------------------
function StatsBar() {
  const { t } = useTranslation()
  const stats = [
    { value: '50+', key: 'Upstream services integrated' },
    { value: '100+', key: 'Model billing support' },
    { value: '50+', key: 'Compatible API routes' },
    { value: '10+', key: 'Scheduling controls' },
  ]
  return (
    <div className='border-border/40 bg-muted/10 border-y'>
      <div className='mx-auto max-w-6xl px-6 py-7'>
        <div className='grid grid-cols-2 gap-6 md:grid-cols-4 md:gap-10'>
          {stats.map((s) => (
            <div key={s.key} className='flex flex-col items-center text-center'>
              <span className='text-primary text-xl font-bold tracking-tight md:text-2xl'>
                {s.value}
              </span>
              <span className='text-muted-foreground mt-1 text-xs'>{t(s.key)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 6. CTA
// ---------------------------------------------------------------------------
function Cta() {
  const { t } = useTranslation()
  return (
    <section className='mx-auto max-w-6xl px-6 py-14'>
      <Card className='border-primary/20 from-primary/[0.06] via-background to-background relative overflow-hidden bg-gradient-to-br'>
        <div
          aria-hidden
          className='pointer-events-none absolute inset-0 opacity-20'
          style={{
            background:
              'radial-gradient(ellipse 50% 80% at 80% 50%, color-mix(in oklch, var(--primary) 55%, transparent) 0%, transparent 70%)',
          }}
        />
        <div className='relative flex flex-col items-center gap-3.5 px-6 py-10 text-center'>
          <div className='from-primary to-secondary flex size-11 items-center justify-center rounded-2xl bg-gradient-to-br text-primary-foreground'>
            <Cpu className='size-5' />
          </div>
          <h2 className='text-xl font-bold tracking-tight md:text-2xl'>
            {t('Ready to build with AI?')}
          </h2>
          <p className='text-muted-foreground max-w-md text-[13px]'>
            {t('Create an account and call a vast range of models in minutes.')}
          </p>
          <div className='mt-1 flex flex-wrap items-center justify-center gap-3'>
            <Button
              size='lg'
              className='h-10 rounded-lg px-5'
              render={<Link to='/sign-up' />}
            >
              <Zap className='mr-1.5 size-4' />
              {t('Start free')}
            </Button>
            <Button
              variant='outline'
              size='lg'
              className='h-10 rounded-lg px-5'
              render={<Link to='/dashboard' />}
            >
              {t('Go to console')}
            </Button>
          </div>
        </div>
      </Card>
    </section>
  )
}

export function HomeRedesign() {
  return (
    <div className='bg-background min-h-screen w-full'>
      <Hero />
      <BrandIntro />
      <StatsBar />
      <LiveStatusSection />
      <Problem />
      <Capabilities />
      <CodeIntegration />
      <Cta />
    </div>
  )
}
