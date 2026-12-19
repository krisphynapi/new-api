import { useEffect, useState } from 'react'
import { motion, useMotionValueEvent, useSpring } from 'motion/react'
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

import { FingerprintPalette } from './fingerprint-palette'
import { PixelShader } from './pixel-shader'
import { brandLogos } from './brand-logos'
import { listStagger, listItem, spring, useMotionPreset } from '../lib/motion'
import { NORMAL_CONFIDENCE_THRESHOLD } from '../lib/result-confidence'
import type { FingerprintAnalysis, FingerprintCandidate } from '../api'

const VISIBLE = 8

export function AnimatedPercent({ value, className }: { value: number; className?: string }) {
  const { reduced } = useMotionPreset()
  const springValue = useSpring(reduced ? value : 0, spring.gentle)
  const [shown, setShown] = useState(reduced ? value : 0)
  useEffect(() => {
    if (reduced) springValue.jump(value)
    else springValue.set(value)
  }, [springValue, value, reduced])
  useMotionValueEvent(springValue, 'change', (v) => setShown(v))
  return (
    <span className={className} aria-label={percentText(value)}>
      {percentText(reduced ? value : Math.min(1, Math.max(0, shown)))}
    </span>
  )
}

function percentText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat(undefined, {
    style: 'percent',
    maximumFractionDigits: 2,
    minimumFractionDigits: 1,
  }).format(value)
}

export function ConfidenceBar({ value }: { value: number | null }) {
  const { gentle, reduced } = useMotionPreset()
  return (
    <div className='fp-bar' aria-hidden='true'>
      {value !== null && (
        <motion.span
          style={{ width: '100%', transformOrigin: 'left' }}
          initial={reduced ? false : { scaleX: 0 }}
          animate={{ scaleX: Math.min(1, Math.max(0, value)) }}
          transition={gentle}
        />
      )}
    </div>
  )
}

export function FingerprintResult({
  analysis,
}: {
  analysis: FingerprintAnalysis
}) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const { reduced } = useMotionPreset()
  const notModel = analysis.decision === 'not_model'
  const unscorable =
    notModel || analysis.decision === 'unscorable' || !analysis.results?.length
  const top = analysis.results?.[0]
  const logo = top ? brandLogos[top.family] : undefined
  const topConfidence = top?.probability ?? null
  const lowConfidence =
    !unscorable &&
    topConfidence !== null &&
    topConfidence < NORMAL_CONFIDENCE_THRESHOLD
  const hasScores = analysis.results?.some((item) => item.probability !== null)
  const rows = all ? analysis.results : analysis.results?.slice(0, VISIBLE)

  return (
    <section className='flex flex-col gap-4' aria-labelledby='fp-result-title'>
      <h2 id='fp-result-title' className='text-sm font-semibold'>
        {t('Result')}
      </h2>
      <div className='bg-card overflow-hidden rounded-xl border p-4'>
        {unscorable ? (
          <div className='flex flex-col gap-1'>
            <span className='text-muted-foreground text-xs'>
              {t('Result')}
            </span>
            <span className='text-2xl font-semibold'>
              {notModel ? t('Not a language model') : t('Not scorable')}
            </span>
            <span className='text-muted-foreground text-sm'>
              {notModel
                ? t(
                    'The replies do not look like numeric choices from a language model. Check the raw replies below.',
                  )
                : t('Valid answers', { defaultValue: '' })}
            </span>
            <PixelShader
              effect='static'
              className='text-muted-foreground/40 mt-3 h-16 w-full rounded-lg'
            />
          </div>
        ) : (
          <div className='fp-result-summary'>
            <div className='flex min-w-0 flex-col-reverse items-start gap-2 sm:flex-row sm:items-center sm:gap-4'>
              <div className='flex min-w-0 flex-col gap-1'>
                <span className='text-muted-foreground text-xs'>
                  {t('Top-ranked library candidate')}
                </span>
                <span className='text-2xl font-semibold [overflow-wrap:anywhere]'>
                  {top?.display_name}
                </span>
                {top?.family_name && (
                  <span className='text-muted-foreground text-sm'>
                    {top.family_name}
                  </span>
                )}
              </div>
              {logo && (
                <PixelShader
                  effect='logo'
                  image={logo}
                  className='text-foreground size-12 shrink-0 sm:size-18'
                />
              )}
            </div>
            {analysis.palette && (
              <FingerprintPalette
                cells={analysis.palette}
                label={t('Fingerprint palette of this model')}
                className='fp-result-palette bg-card size-24'
              />
            )}
            <div className='fp-result-score flex flex-col items-end gap-1 text-right'>
              {topConfidence === null ? (
                <span className='text-muted-foreground text-sm'>
                  {t('Unavailable')}
                </span>
              ) : (
                <AnimatedPercent
                  value={topConfidence}
                  className='text-2xl font-semibold tabular-nums'
                />
              )}
              <span className='text-muted-foreground text-xs'>
                {t('Confidence')}
              </span>
            </div>
          </div>
        )}
      </div>
      {lowConfidence && (
        <Alert className='p-4'>
          <TriangleAlert aria-hidden='true' />
          <AlertTitle>{t('Low confidence')}</AlertTitle>
        </Alert>
      )}
      {!unscorable && (
        <p className='text-muted-foreground text-sm'>
          {analysis.used_outputs < 3
            ? t('Ranking uses {{n}}/3 valid samples. Complete all three replies to calculate confidence.', {
                n: analysis.used_outputs,
              })
            : t('Ranked against all 83 reference models; results are indicative only.')}
        </p>
      )}
      {!unscorable && (
        <motion.ol
          className='bg-card rounded-xl border px-4'
          variants={reduced ? undefined : listStagger}
          initial={reduced ? false : 'hidden'}
          animate='show'
          aria-label={t('Result')}
        >
          {rows?.map((item, index) => (
            <RankRow
              key={item.model}
              item={item}
              index={index}
              hasScores={hasScores}
              reduced={reduced}
            />
          ))}
          {(analysis.results?.length ?? 0) > VISIBLE && (
            <li className='flex h-12 items-center border-t'>
              <Button
                variant='ghost'
                size='sm'
                className='text-primary hover:text-primary h-7 px-2'
                onClick={() => setAll((previous) => !previous)}
                aria-expanded={all}
              >
                {all
                  ? t('Show less')
                  : t('Show all {{n}}', { n: analysis.results?.length ?? 0 })}
              </Button>
            </li>
          )}
        </motion.ol>
      )}
      <div className='text-muted-foreground flex flex-col gap-2 text-sm'>
        <p>
          {t(
            'Comparison is limited to models in the reference library. Results are indicative and cannot by themselves prove a model\'s identity.',
          )}
        </p>
      </div>
    </section>
  )
}

function RankRow({
  item,
  index,
  hasScores,
  reduced,
}: {
  item: FingerprintCandidate
  index: number
  hasScores: boolean | undefined
  reduced: boolean
}) {
  const value = item.probability
  const variants = !reduced && index < VISIBLE ? listItem : undefined
  return (
    <motion.li
      className='fp-result-row text-sm'
      data-unscored={!hasScores || undefined}
      variants={variants}
    >
      <span className='text-muted-foreground'>{index + 1}</span>
      <span className='fp-result-name min-w-0 break-words font-medium'>
        {item.display_name}
      </span>
      <span className='fp-result-family truncate text-right text-muted-foreground'>
        {item.family_name}
      </span>
      {hasScores && (
        <>
          <ConfidenceBar value={value} />
          <span className='fp-result-percent text-right tabular-nums'>
            {value === null ? '—' : percentText(value)}
          </span>
        </>
      )}
    </motion.li>
  )
}
