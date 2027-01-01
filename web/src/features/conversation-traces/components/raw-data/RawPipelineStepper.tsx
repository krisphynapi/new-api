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
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type RawStepId = 'capture' | 'records' | 'jsonl' | 's3' | 'archive'

const STEPS: { id: RawStepId; labelKey: string }[] = [
  { id: 'capture', labelKey: 'Capture scope' },
  { id: 'records', labelKey: 'Gateway records' },
  { id: 'jsonl', labelKey: 'JSONL files' },
  { id: 's3', labelKey: 'S3 storage' },
  { id: 'archive', labelKey: 'Disk backup' },
]

export interface RawPipelineStepperProps {
  activeStep: RawStepId
  onStepChange: (step: RawStepId) => void
}

export function RawPipelineStepper(props: RawPipelineStepperProps) {
  const { t } = useTranslation()

  return (
    <nav
      aria-label={t('Trajectory data pipeline')}
      className='overflow-x-auto pb-1'
    >
      <ol className='flex min-w-max items-center gap-2 sm:gap-3'>
        {STEPS.map((step, index) => {
          const active = step.id === props.activeStep
          return (
            <li key={step.id} className='flex items-center gap-2 sm:gap-3'>
              <Button
                type='button'
                variant={active ? 'secondary' : 'ghost'}
                size='sm'
                aria-current={active ? 'step' : undefined}
                onClick={() => props.onStepChange(step.id)}
                className='h-auto gap-2 px-2.5 py-2'
              >
                <span
                  aria-hidden='true'
                  className={cn(
                    'flex size-5 items-center justify-center rounded-full text-xs font-medium',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  {index + 1}
                </span>
                <span className='whitespace-nowrap'>{t(step.labelKey)}</span>
              </Button>
              {index < STEPS.length - 1 ? (
                <ArrowRight
                  className='text-muted-foreground size-4'
                  aria-hidden='true'
                />
              ) : null}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
