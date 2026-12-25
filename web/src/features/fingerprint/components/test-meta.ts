import {
  Fingerprint,
  Palette,
  PlugZap,
  ScrollText,
  Wrench,
  type LucideIcon,
} from 'lucide-react'

import type { ComprehensiveTestType } from '../probe-api'

export type ComprehensiveTestMeta = {
  title: string
  description: string
  shortDescription: string
  icon: LucideIcon
  tone: string
}

export const COMPREHENSIVE_TEST_ORDER: ComprehensiveTestType[] = [
  'connectivity',
  'tool_call',
  'context',
  'iq',
  'fingerprint',
]

export const COMPREHENSIVE_TEST_META: Record<
  ComprehensiveTestType,
  ComprehensiveTestMeta
> = {
  connectivity: {
    title: 'Connectivity test',
    description: 'Sends "Hi!" and checks whether the upstream returns a reply.',
    shortDescription: 'Checks whether the upstream returns a normal reply.',
    icon: PlugZap,
    tone: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
  },
  tool_call: {
    title: 'Tool call test',
    description:
      'Sends a native tool-calling request and checks whether the model returns a tool call.',
    shortDescription: 'Checks whether native tool calling works.',
    icon: Wrench,
    tone: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
  },
  context: {
    title: 'Context test',
    description:
      'Sends a ~1 MB (~250k token) request with one passcode at the beginning and one in the middle, checking whether the channel accepts it and reads it to the end.',
    shortDescription: 'Long-context passcode check (~250k tokens).',
    icon: ScrollText,
    tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  iq: {
    title: 'IQ test',
    description:
      'Asks the model to draw a "pelican riding a bicycle" SVG poster with a random verification code, then verifies whether the code matches.',
    shortDescription: 'SVG poster test with a random verification code.',
    icon: Palette,
    tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  fingerprint: {
    title: 'Fingerprint detection',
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
