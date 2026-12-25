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
import { Check, ChevronsUpDown, CpuIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import { REASONING_EFFORT_OPTIONS } from '../../constants'
import { getReasoningEffortLabelKey } from '../../lib/parameters/playground-parameters'
import type { ModelOption, PlaygroundConfig } from '../../types'

type PlaygroundModelThinkingSelectorProps = {
  config: PlaygroundConfig
  disabled?: boolean
  models: ModelOption[]
  modelValue: string
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onModelChange: (value: string) => void
}

const REASONING_EFFORT_VALUES: Array<string | null> = [
  null,
  ...REASONING_EFFORT_OPTIONS,
]

export function PlaygroundModelThinkingSelector(
  props: PlaygroundModelThinkingSelectorProps
) {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const currentModel = props.models.find(
    (model) => model.value === props.modelValue
  )
  const modelLabel = currentModel?.label || t('Model')
  const showThinking = props.config.mode === 'chat'

  const filteredModels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return props.models
    return props.models.filter((model) =>
      [model.label, model.value].join(' ').toLowerCase().includes(query)
    )
  }, [props.models, searchQuery])

  const handleModelChange = (value: string) => {
    props.onModelChange(value)
    setOpen(false)
    setSearchQuery('')
  }

  const trigger = (
    <Button
      aria-expanded={open}
      aria-label={`${t('Model')}: ${modelLabel}`}
      className={cn(
        'flex h-7 items-center gap-2 border px-0 font-medium sm:h-8 sm:px-2.5',
        'w-7 justify-center sm:w-auto sm:justify-start',
        'bg-background text-foreground hover:bg-accent min-w-0 max-w-56 transition-colors',
        'focus:!ring-0 focus:!outline-none shadow-none'
      )}
      disabled={props.disabled}
      role='combobox'
      size='sm'
      title={
        showThinking && props.config.reasoning_effort
          ? `${modelLabel} · ${t(
              getReasoningEffortLabelKey(props.config.reasoning_effort)
            )}`
          : modelLabel
      }
      type='button'
      variant='outline'
    >
      <CpuIcon className='text-muted-foreground block size-4 shrink-0 sm:hidden' />
      <span className='text-muted-foreground sm:text-foreground hidden min-w-0 truncate text-xs sm:block'>
        {modelLabel}
      </span>
      {showThinking && props.config.reasoning_effort ? (
        <span className='bg-primary/10 text-primary hidden shrink-0 rounded px-1.5 py-0.5 text-[10px] sm:inline-flex'>
          {t(getReasoningEffortLabelKey(props.config.reasoning_effort))}
        </span>
      ) : null}
      <ChevronsUpDown className='text-muted-foreground hidden size-3.5 shrink-0 opacity-50 sm:block' />
    </Button>
  )

  const content = (
    <div className='grid gap-2'>
      {showThinking ? (
        <div className='grid gap-1.5 border-b pb-2'>
          <div className='grid gap-0.5 px-1'>
            <span className='text-xs font-medium'>{t('Thinking effort')}</span>
            <span className='text-muted-foreground text-[10px] leading-tight'>
              {t('Controls how much reasoning effort is sent to the model.')}
            </span>
          </div>
          <div className='flex flex-wrap gap-1 px-1'>
            {REASONING_EFFORT_VALUES.map((option) => {
              const selected = props.config.reasoning_effort === option
              return (
                <Button
                  aria-pressed={selected}
                  className='h-7 px-2 text-[11px]'
                  disabled={props.disabled}
                  key={option ?? 'default'}
                  onClick={() =>
                    props.onConfigChange('reasoning_effort', option)
                  }
                  size='sm'
                  type='button'
                  variant={selected ? 'secondary' : 'outline'}
                >
                  {t(getReasoningEffortLabelKey(option))}
                </Button>
              )
            })}
          </div>
        </div>
      ) : null}
      <Command className='rounded-lg' filter={() => 1} shouldFilter={false}>
        <CommandInput
          className='h-8'
          onValueChange={setSearchQuery}
          placeholder={t('Search models...')}
          value={searchQuery}
        />
        <CommandList className={isMobile ? 'max-h-[35vh]' : 'max-h-[260px]'}>
          {filteredModels.length === 0 ? (
            <div className='text-muted-foreground px-3 py-6 text-xs'>
              {t('No model found.')}
            </div>
          ) : (
            <CommandGroup>
              {filteredModels.map((model) => (
                <CommandItem
                  className={cn(
                    'mb-0.5 flex items-center justify-between rounded-lg px-2 py-1.5 text-xs',
                    'hover:bg-accent data-[selected=true]:bg-accent'
                  )}
                  key={model.value}
                  onSelect={handleModelChange}
                  value={model.value}
                >
                  <span className='min-w-0 flex-1 truncate text-[11px] font-medium'>
                    {model.label}
                  </span>
                  <Check
                    className={cn(
                      'ml-auto size-4 shrink-0',
                      props.modelValue === model.value
                        ? 'opacity-100'
                        : 'opacity-0'
                    )}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </div>
  )

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
        <DrawerContent className='max-h-[80vh]'>
          <DrawerHeader className='pb-2 text-left'>
            <DrawerTitle>{t('Select Model')}</DrawerTitle>
          </DrawerHeader>
          <div className='min-h-0 flex-1 overflow-y-auto px-4 pb-5'>
            {content}
          </div>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align='end'
        className='bg-popover z-50 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl border p-2 shadow-lg'
        collisionPadding={8}
        side='top'
        sideOffset={8}
      >
        <div className='max-h-[min(60vh,30rem)] overflow-y-auto'>{content}</div>
      </PopoverContent>
    </Popover>
  )
}

PlaygroundModelThinkingSelector.displayName = 'PlaygroundModelThinkingSelector'
