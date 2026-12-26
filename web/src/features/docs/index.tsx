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
  BookOpen,
  Bug,
  ChevronRight,
  Gauge,
  HelpCircle,
  Image as ImageIcon,
  Clapperboard,
  KeyRound,
  Rocket,
  Search,
  SlidersHorizontal,
  Terminal,
  Wallet,
  Wrench,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { PublicLayout } from '@/components/layout'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { useStatus } from '@/hooks/use-status'
import { normalizeInterfaceLanguage } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { DocBlockRenderer } from './components/doc-blocks'
import { DOCS_CONTENT } from './content'
import { docBlockKey } from './lib/block-key'
import type { DocIconName } from './types'

const SECTION_ICONS: Record<DocIconName, typeof Rocket> = {
  rocket: Rocket,
  terminal: Terminal,
  wrench: Wrench,
  sliders: SlidersHorizontal,
  bug: Bug,
  wallet: Wallet,
  gauge: Gauge,
  image: ImageIcon,
  video: Clapperboard,
  help: HelpCircle,
}

const TONE_BY_INDEX: IconBadgeTone[] = [
  'primary',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'info',
  'success',
]

function resolveContent(language: string) {
  return DOCS_CONTENT[normalizeInterfaceLanguage(language)] ?? DOCS_CONTENT.en
}

export function Docs() {
  const { t, i18n } = useTranslation()
  const { status } = useStatus()
  const content = useMemo(
    () => resolveContent(i18n.resolvedLanguage || i18n.language || 'en'),
    [i18n.resolvedLanguage, i18n.language]
  )
  const [query, setQuery] = useState('')
  const [activeSection, setActiveSection] = useState(
    content.sections[0]?.id ?? ''
  )
  const containerRef = useRef<HTMLDivElement>(null)

  const baseUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://api.krisphyn.cc'
    return window.location.origin
  }, [])

  const sections = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return content.sections
    return content.sections.filter(
      (section) =>
        section.title.toLowerCase().includes(keyword) ||
        (section.summary ?? '').toLowerCase().includes(keyword) ||
        JSON.stringify(section.blocks).toLowerCase().includes(keyword)
    )
  }, [content.sections, query])

  useEffect(() => {
    setActiveSection(content.sections[0]?.id ?? '')
  }, [content])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]?.target.id) {
          setActiveSection(visible[0].target.id)
        }
      },
      { rootMargin: '-120px 0px -65% 0px', threshold: 0 }
    )
    sections.forEach((section) => {
      const node = container.querySelector(`#doc-section-${section.id}`)
      if (node) observer.observe(node)
    })
    return () => observer.disconnect()
  }, [sections])

  const scrollToSection = (id: string) => {
    const node = containerRef.current?.querySelector(`#doc-section-${id}`)
    node?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setActiveSection(id)
  }

  const systemName =
    (status?.system_name as string | undefined) || 'Krisphyn API'

  return (
    <PublicLayout>
      <div className='mx-auto w-full max-w-7xl space-y-6'>
        {/* 顶部信息区 */}
        <div className='from-primary/10 via-chart-2/8 to-chart-4/10 border-border/60 relative overflow-hidden rounded-2xl border bg-gradient-to-br p-5 sm:p-7'>
          <div className='bg-primary/20 pointer-events-none absolute -top-24 -right-16 size-64 rounded-full blur-3xl' />
          <div className='relative space-y-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <IconBadge tone='primary' size='title'>
                <BookOpen />
              </IconBadge>
              <div>
                <h1 className='text-xl font-semibold tracking-tight sm:text-2xl'>
                  {content.title}
                </h1>
                <p className='text-muted-foreground mt-1 max-w-3xl text-xs leading-relaxed sm:text-sm'>
                  {content.subtitle}
                </p>
                {content === DOCS_CONTENT.en &&
                !['en'].includes(
                  normalizeInterfaceLanguage(
                    i18n.resolvedLanguage || i18n.language || 'en'
                  )
                ) ? (
                  <p className='text-muted-foreground/80 mt-1 text-[11px]'>
                    {t('This page is available in Chinese and English only.')}
                  </p>
                ) : null}
              </div>
            </div>

            <div className='grid gap-2.5 sm:grid-cols-3'>
              <div className='bg-background/80 border-border/50 flex min-w-0 items-center gap-2 rounded-xl border p-2.5 backdrop-blur'>
                <IconBadge tone='chart-1' size='sm'>
                  <Terminal />
                </IconBadge>
                <div className='min-w-0 flex-1'>
                  <p className='text-muted-foreground text-[10px] font-medium tracking-wider uppercase'>
                    {content.quickInfo.baseUrlLabel}
                  </p>
                  <p className='truncate font-mono text-xs font-medium'>
                    {baseUrl}
                  </p>
                </div>
                <CopyButton
                  value={baseUrl}
                  variant='outline'
                  className='size-7 shrink-0'
                  iconClassName='size-3.5'
                  tooltip={t('Copy')}
                />
              </div>
              <div className='bg-background/80 border-border/50 flex min-w-0 items-center gap-2 rounded-xl border p-2.5 backdrop-blur'>
                <IconBadge tone='chart-3' size='sm'>
                  <KeyRound />
                </IconBadge>
                <div className='min-w-0 flex-1'>
                  <p className='text-muted-foreground text-[10px] font-medium tracking-wider uppercase'>
                    {content.quickInfo.keyLabel}
                  </p>
                  <p className='truncate text-xs'>
                    {content.quickInfo.keyHint}
                  </p>
                </div>
                <ChevronRight className='text-muted-foreground size-4 shrink-0' />
              </div>
              <div className='bg-background/80 border-border/50 flex min-w-0 items-center gap-2 rounded-xl border p-2.5 backdrop-blur'>
                <IconBadge tone='chart-2' size='sm'>
                  <Rocket />
                </IconBadge>
                <div className='min-w-0 flex-1'>
                  <p className='text-muted-foreground text-[10px] font-medium tracking-wider uppercase'>
                    {content.quickInfo.modelLabel}
                  </p>
                  <p className='truncate text-xs'>
                    {content.quickInfo.modelHint}
                  </p>
                </div>
                <ChevronRight className='text-muted-foreground size-4 shrink-0' />
              </div>
            </div>
          </div>
        </div>

        <div className='flex flex-col gap-6 lg:flex-row'>
          {/* 侧边导航 */}
          <aside className='hidden w-56 shrink-0 lg:block'>
            <div className='lg:sticky lg:top-24'>
              <div className='relative mb-2'>
                <Search className='text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('Search docs')}
                  className='h-8 pl-8 text-xs'
                  aria-label={t('Search docs')}
                />
              </div>
              <nav className='space-y-0.5'>
                {sections.map((section, index) => {
                  const SectionIcon = SECTION_ICONS[section.icon]
                  const isActive = activeSection === section.id
                  return (
                    <button
                      key={section.id}
                      type='button'
                      onClick={() => scrollToSection(section.id)}
                      className={cn(
                        'group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                        isActive
                          ? 'bg-primary/10 text-foreground font-medium'
                          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      )}
                    >
                      <IconBadge
                        tone={TONE_BY_INDEX[index % TONE_BY_INDEX.length]}
                        size='xs'
                      >
                        <SectionIcon />
                      </IconBadge>
                      <span className='truncate'>{section.title}</span>
                    </button>
                  )
                })}
                {sections.length === 0 ? (
                  <p className='text-muted-foreground px-2 py-3 text-xs'>
                    {t('No results')}
                  </p>
                ) : null}
              </nav>
            </div>
          </aside>

          {/* 正文 */}
          <div ref={containerRef} className='min-w-0 flex-1 space-y-4'>
            {sections.map((section, index) => (
              <section
                key={section.id}
                id={`doc-section-${section.id}`}
                className='border-border/60 bg-card scroll-mt-24 overflow-hidden rounded-2xl border'
              >
                <header className='border-border/50 from-muted/40 flex items-start gap-3 border-b bg-gradient-to-r to-transparent p-4 sm:p-5'>
                  <IconBadge
                    tone={TONE_BY_INDEX[index % TONE_BY_INDEX.length]}
                    size='md'
                  >
                    {(() => {
                      const SectionIcon = SECTION_ICONS[section.icon]
                      return <SectionIcon />
                    })()}
                  </IconBadge>
                  <div className='min-w-0'>
                    <h2 className='text-base font-semibold tracking-tight'>
                      {section.title}
                    </h2>
                    {section.summary ? (
                      <p className='text-muted-foreground mt-1 text-xs leading-relaxed'>
                        {section.summary}
                      </p>
                    ) : null}
                  </div>
                </header>
                <div className='space-y-3 p-4 sm:p-5'>
                  {section.blocks.map((block) => (
                    <DocBlockRenderer key={docBlockKey(block)} block={block} />
                  ))}
                </div>
              </section>
            ))}

            <p className='text-muted-foreground py-6 text-center text-xs'>
              {systemName} · {content.title}
            </p>
          </div>
        </div>
      </div>
    </PublicLayout>
  )
}
