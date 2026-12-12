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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { getLobeIcon } from '@/lib/lobe-icon'
import { resolveModelProvider } from '@/lib/model-provider'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { isResponseModelMismatch } from '../lib/response-model'
import type { LogOtherData } from '../types'
import { DetailRow } from './dialogs/log-detail-layout'

interface ModelBadgeProps {
  modelName: string
  actualModel?: string
  responseModel?: LogOtherData['response_model']
  className?: string
  wrapText?: boolean
  onInspect?: () => void
}

function ModelBadgeContent(props: ModelBadgeProps & { copyable: boolean }) {
  const provider = resolveModelProvider(props.modelName)

  return (
    <StatusBadge
      copyText={props.modelName}
      copyable={props.copyable}
      size='sm'
      showDot={!provider?.icon}
      autoColor={provider?.icon ? undefined : props.modelName}
      className={cn(
        'border-border/60 bg-muted/30 h-6 max-w-none gap-1.5 rounded-md border px-2 [font-family:var(--font-body)]',
        provider?.icon && 'text-foreground',
        props.wrapText && 'h-auto min-h-6 max-w-full py-px whitespace-normal',
        props.className
      )}
    >
      <span
        className={cn(
          'flex items-center gap-1.5',
          props.wrapText ? 'max-w-full min-w-0' : 'max-w-none'
        )}
      >
        {provider?.icon && (
          <span
            className='flex h-[18px] w-[18px] shrink-0 items-center justify-center'
            title={provider.label ?? provider.name}
            aria-label={provider.label ?? provider.name}
          >
            {getLobeIcon(provider.icon, 18)}
          </span>
        )}
        <span
          className={
            props.wrapText
              ? 'line-clamp-2 leading-5 [overflow-wrap:anywhere]'
              : 'whitespace-nowrap'
          }
        >
          {props.modelName}
        </span>
      </span>
    </StatusBadge>
  )
}

export function ModelObservationDetails({
  actualModel,
  responseModel,
}: Pick<ModelBadgeProps, 'actualModel' | 'responseModel'>) {
  const { t } = useTranslation()
  const showWarning =
    useSystemConfigStore(
      (state) => state.config.responseModelMismatchWarning
    ) !== false && isResponseModelMismatch(responseModel)
  return (
    <div className='min-w-0 space-y-1.5'>
      {showWarning && responseModel?.returned_model && (
        <div className='space-y-1 text-xs break-all'>
          <p className='font-medium text-amber-700 dark:text-amber-300'>
            {t('Response model: {{model}}', {
              model: responseModel.returned_model,
            })}
          </p>
          <p className='text-muted-foreground'>
            {t(
              'The upstream returned a model name different from both the requested and upstream models. Aliases or dated versions may also cause this; this warning alone does not prove model substitution.'
            )}
          </p>
        </div>
      )}
      {responseModel?.requested_model && (
        <DetailRow
          label={t('Request Model')}
          value={responseModel.requested_model}
          mono
        />
      )}
      {responseModel?.upstream_model && (
        <DetailRow
          label={t('Upstream Model')}
          value={responseModel.upstream_model}
          mono
        />
      )}
      {responseModel?.returned_model && (
        <DetailRow
          label={t('Response Model')}
          value={responseModel.returned_model}
          mono
        />
      )}
      {!responseModel?.upstream_model && actualModel && (
        <DetailRow label={t('Actual Model')} value={actualModel} mono />
      )}
    </div>
  )
}

export function ModelBadge(props: ModelBadgeProps) {
  const { t } = useTranslation()
  const { modelName, actualModel, responseModel, onInspect, wrapText } = props
  const warningsEnabled =
    useSystemConfigStore(
      (state) => state.config.responseModelMismatchWarning
    ) !== false
  const hasDetails = Boolean(
    (actualModel && actualModel !== modelName) ||
    [responseModel?.upstream_model, responseModel?.returned_model].some(
      (name) => name && name !== modelName
    )
  )
  const mismatch = warningsEnabled && isResponseModelMismatch(responseModel)
  const warning =
    mismatch && responseModel?.returned_model
      ? t('Response model: {{model}}', { model: responseModel.returned_model })
      : ''
  const modelLabel = `${t('Model')}: ${modelName}`
  const triggerClass =
    'h-auto min-h-8 max-w-full min-w-0 justify-start px-0 py-0 text-left font-normal whitespace-normal'
  if (!hasDetails) {
    if (wrapText) {
      return (
        <CopyButton
          value={modelName}
          aria-label={modelLabel}
          size='sm'
          iconClassName='hidden'
          className={triggerClass}
        >
          <ModelBadgeContent {...props} copyable={false} />
        </CopyButton>
      )
    }
    return <ModelBadgeContent {...props} copyable />
  }

  const label = warning ? `${modelLabel}, ${warning}` : modelLabel
  const name = <ModelBadgeContent {...props} copyable={false} />
  return (
    <div className='flex min-w-0 flex-col items-start gap-0.5'>
      {onInspect ? (
        <Button
          variant='ghost'
          className={triggerClass}
          aria-label={label}
          aria-haspopup='dialog'
          onClick={onInspect}
        >
          {name}
        </Button>
      ) : (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant='ghost'
                className={triggerClass}
                aria-label={label}
              />
            }
          >
            {name}
          </PopoverTrigger>
          <PopoverContent
            align='start'
            className='w-80 max-w-[calc(100vw-2rem)]'
          >
            <PopoverTitle>{t('Model')}</PopoverTitle>
            <ModelObservationDetails
              actualModel={actualModel}
              responseModel={responseModel}
            />
          </PopoverContent>
        </Popover>
      )}
      {warning && (
        <span className='text-xs break-all text-amber-700 dark:text-amber-300'>
          {warning}
        </span>
      )}
    </div>
  )
}
