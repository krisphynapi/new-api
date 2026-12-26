import { Fingerprint, type LucideIcon } from 'lucide-react'

export type ComprehensiveTestType = 'fingerprint'

export type ComprehensiveTestMeta = {
  title: string
  description: string
  shortDescription: string
  icon: LucideIcon
  tone: string
}

export const COMPREHENSIVE_TEST_ORDER: ComprehensiveTestType[] = ['fingerprint']

export const COMPREHENSIVE_TEST_META: Record<
  ComprehensiveTestType,
  ComprehensiveTestMeta
> = {
  fingerprint: {
    title: 'Fingerprint test',
    description:
      'Sends 3 real numeric challenges upstream and scores the replies against the model fingerprint bank. The detection record appears in the showcase.',
    shortDescription: 'Matches 3 replies against the model fingerprint bank.',
    icon: Fingerprint,
    tone: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
  },
}

export function testTypeTitle(
  t: (key: string, options?: Record<string, unknown>) => string,
  testType: string
): string {
  const meta = COMPREHENSIVE_TEST_META[testType as ComprehensiveTestType]
  return meta ? t(meta.title) : testType
}
