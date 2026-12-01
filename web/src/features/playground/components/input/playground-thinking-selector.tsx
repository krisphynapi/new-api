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
import { BrainIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { REASONING_EFFORT_OPTIONS } from '../../constants'

function getEffortLabelKey(value: string): string {
  if (value === 'minimal') return 'Minimal'
  if (value === 'low') return 'Low'
  if (value === 'medium') return 'Medium'
  if (value === 'xhigh') return 'Extra high'
  return 'High'
}

type PlaygroundThinkingSelectorProps = {
  disabled?: boolean
  value: string | null
  onChange: (value: string | null) => void
}

/**
 * 思考强度选择（spec 208）：低 / 中 / 高或不发送 reasoning_effort。
 */
export function PlaygroundThinkingSelector({
  disabled,
  value,
  onChange,
}: PlaygroundThinkingSelectorProps) {
  const { t } = useTranslation()
  const isActive = Boolean(value)

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <PromptInputButton
                  aria-label={t('Thinking effort')}
                  className={cn(
                    'font-medium',
                    isActive
                      ? 'bg-primary/10 text-primary hover:bg-primary/15'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                  )}
                  disabled={disabled}
                  variant='ghost'
                />
              }
            >
              <BrainIcon size={16} />
              {value && (
                <span className='hidden text-xs sm:inline'>
                  {t(getEffortLabelKey(value))}
                </span>
              )}
            </DropdownMenuTrigger>
          }
        />
        <TooltipContent>
          <p>{t('Thinking effort')}</p>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align='end'>
        <DropdownMenuItem onClick={() => onChange(null)}>
          {t('Default (not sent)')}
        </DropdownMenuItem>
        {REASONING_EFFORT_OPTIONS.map((option) => (
          <DropdownMenuItem key={option} onClick={() => onChange(option)}>
            {t(getEffortLabelKey(option))}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
