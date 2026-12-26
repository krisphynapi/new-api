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
import { BicycleIcon, CandyIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  BarChartIcon,
  CodeSquareIcon,
  GraduationCapIcon,
  MessageSquarePlusIcon,
  NotepadTextIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { usePromptInputController } from '@/components/ai-elements/prompt-input'
import { Button } from '@/components/ui/button'
import { loadLocaleModule } from '@/i18n/locale-loaders'

type PlaygroundEmptyStateProps = {
  onSelectPrompt: (prompt: string) => void
  showChallenges?: boolean
}

const promptButtonClass =
  'h-auto min-h-11 min-w-0 justify-start gap-2 px-3 py-2.5 text-left whitespace-normal'

const starterPrompts = [
  { icon: BarChartIcon, text: 'Analyze data' },
  { icon: NotepadTextIcon, text: 'Summarize text' },
  { icon: CodeSquareIcon, text: 'Code' },
  { icon: GraduationCapIcon, text: 'Get advice' },
]

function ModelChallenges() {
  const { t } = useTranslation()
  const { textInput } = usePromptInputController()
  const challenges = [
    {
      icon: CandyIcon,
      label: t('Candy puzzle'),
      prompt: [
        t(
          'A black bag contains three flavors of candy. Each flavor comes in two shapes, round and five-pointed star, which you can tell apart by touch. The table shows how many candies there are of each kind.'
        ),
        '',
        `| ${t('Shape')} | ${t('Apple')} | ${t('Peach')} | ${t('Watermelon')} |`,
        '| --- | --- | --- | --- |',
        `| ${t('Round')} | 7 | 9 | 8 |`,
        `| ${t('Five-pointed star')} | 7 | 6 | 4 |`,
        '',
        t(
          'Before the game starts, you must decide how many candies to draw. What is the smallest number that guarantees an apple candy and a peach candy of different shapes? Either a round apple candy and a peach star or a round peach candy and an apple star counts.'
        ),
      ].join('\n'),
    },
    {
      icon: BicycleIcon,
      label: t('Pelican HTML animation (Chinese)'),
      language: 'zhCN' as const,
    },
    {
      icon: BicycleIcon,
      label: t('Pelican HTML animation (English)'),
      language: 'en' as const,
    },
  ]

  return (
    <section className='grid gap-2 text-left'>
      <h3 className='text-muted-foreground text-sm font-medium'>
        {t('Model challenges')}
      </h3>
      <div className='grid gap-2 sm:grid-cols-3'>
        {challenges.map((challenge) => (
          <Button
            className={promptButtonClass}
            key={challenge.label}
            onClick={async () => {
              if (!challenge.language) {
                textInput.setInput(challenge.prompt)
                return
              }
              const locale = await loadLocaleModule(challenge.language)
              textInput.setInput(
                locale.default.translation[
                  'Create a complete HTML document with an animated SVG pelican riding a bicycle'
                ]
              )
            }}
            variant='outline'
          >
            <HugeiconsIcon
              aria-hidden='true'
              className='text-muted-foreground'
              data-icon='inline-start'
              icon={challenge.icon}
            />
            <span>{challenge.label}</span>
          </Button>
        ))}
      </div>
    </section>
  )
}

export function PlaygroundEmptyState({
  onSelectPrompt,
  showChallenges,
}: PlaygroundEmptyStateProps) {
  const { t } = useTranslation()

  return (
    <div className='flex min-h-[min(520px,calc(100svh-18rem))] items-center justify-center px-1 py-8 md:py-12'>
      <div className='grid w-full max-w-2xl gap-5 text-center'>
        <div className='bg-muted/50 text-muted-foreground mx-auto flex size-11 items-center justify-center rounded-xl border'>
          <MessageSquarePlusIcon className='size-5' aria-hidden='true' />
        </div>

        <div className='grid gap-2'>
          <h2 className='text-xl font-semibold tracking-tight text-balance md:text-2xl'>
            {t('Start a playground chat')}
          </h2>
          <p className='text-muted-foreground mx-auto max-w-lg text-sm leading-6 text-balance'>
            {t(
              'Test a model with a starter prompt, or write your own request below.'
            )}
          </p>
        </div>

        <div className='grid gap-2 sm:grid-cols-2'>
          {starterPrompts.map(({ icon: Icon, text }) => {
            const prompt = t(text)

            return (
              <Button
                className={promptButtonClass}
                key={text}
                onClick={() => onSelectPrompt(prompt)}
                variant='outline'
              >
                <Icon
                  aria-hidden='true'
                  className='text-muted-foreground'
                  data-icon='inline-start'
                />
                <span>{prompt}</span>
              </Button>
            )
          })}
        </div>
        {showChallenges && <ModelChallenges />}
      </div>
    </div>
  )
}
