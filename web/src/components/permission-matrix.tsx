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
import { Check, ChevronDown, Info, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Toggle } from '@/components/ui/toggle'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type {
  AdminPermissionMatrix,
  PermissionActionDef,
  PermissionResourceDef,
} from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'

export type PermissionMatrixGroup = {
  key: string
  labelKey: string
  resources: PermissionResourceDef[]
}

type PermissionMatrixProps = {
  value: AdminPermissionMatrix
  onChange: (value: AdminPermissionMatrix) => void
  disabled?: boolean
  actionFilterEnabled?: boolean
  highRiskPermissionKeys?: ReadonlySet<string>
} & (
  | { resources: PermissionResourceDef[] }
  // Groups render as collapsible sections with a selection count and a
  // select-all action.
  | { groups: PermissionMatrixGroup[]; collapseEmptyGroups?: boolean }
)

type PermissionResourceRowProps = {
  idPrefix: string
  resource: PermissionResourceDef
  value: AdminPermissionMatrix
  onChange: (value: AdminPermissionMatrix) => void
  disabled?: boolean
  className: string
  actionFilter?: PermissionActionFilter
  highRiskPermissionKeys?: ReadonlySet<string>
}

type PermissionActionFilter = 'all' | 'read' | 'write'

const READ_ACTIONS = new Set([
  'read',
  'plan_read',
  'order_read',
  'subscription_read',
  'recharge_read',
  'refund_read',
  'secret_view',
  'base_url_view',
])

function actionMatchesFilter(action: string, filter: PermissionActionFilter) {
  if (filter === 'all') return true
  const isRead = READ_ACTIONS.has(action) || action.endsWith('_read')
  return filter === 'read' ? isRead : !isRead
}

function isHighRiskPermission(
  resource: string,
  option: PermissionActionDef,
  highRiskPermissionKeys?: ReadonlySet<string>
) {
  return (
    highRiskPermissionKeys !== undefined &&
    (option.economic === true ||
      highRiskPermissionKeys.has(`${resource}:${option.action}`))
  )
}

// PermissionMatrix groups resource permissions and provides a quick read/write
// view without changing the underlying action granularity.
export function PermissionMatrix(props: PermissionMatrixProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const [filter, setFilter] = useState<PermissionActionFilter>('all')
  const actionFilterEnabled = props.actionFilterEnabled ?? false
  if (!('groups' in props)) {
    return (
      <div className='space-y-2'>
        {actionFilterEnabled && (
          <PermissionActionFilterBar value={filter} onChange={setFilter} />
        )}
        <div className='divide-y rounded-md border'>
          {props.resources.map((resource) => (
            <PermissionResourceRow
              key={resource.resource}
              idPrefix={idPrefix}
              resource={resource}
              value={props.value}
              onChange={props.onChange}
              disabled={props.disabled}
              className='px-3'
              actionFilter={filter}
              highRiskPermissionKeys={props.highRiskPermissionKeys}
            />
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className='space-y-2'>
      {actionFilterEnabled && (
        <PermissionActionFilterBar value={filter} onChange={setFilter} />
      )}
      {props.highRiskPermissionKeys && (
        <Alert
          role='note'
          className='border-warning/40 bg-warning/5 [&>svg]:text-warning flex items-center py-2'
        >
          <TriangleAlert aria-hidden='true' />
          <AlertDescription>
            {t('High-risk permissions are excluded from group selection.')}
          </AlertDescription>
        </Alert>
      )}
      <div className='divide-y rounded-md border'>
        {props.groups.map((group) => {
          const label = t(group.labelKey)
          const visibleActions = (resource: PermissionResourceDef) =>
            resource.actions.filter((option) =>
              actionMatchesFilter(option.action, filter)
            )
          const visibleResources = group.resources.filter(
            (resource) => visibleActions(resource).length > 0
          )
          if (visibleResources.length === 0) return null
          const actions = visibleResources.flatMap((resource) =>
            visibleActions(resource).map((option) => ({
              resource: resource.resource,
              option,
              selected:
                props.value[resource.resource]?.[option.action] === true,
              highRisk: isHighRiskPermission(
                resource.resource,
                option,
                props.highRiskPermissionKeys
              ),
            }))
          )
          const standardActions = actions.filter((action) => !action.highRisk)
          const highRiskActions = actions.filter((action) => action.highRisk)
          const selectedStandard = standardActions.filter(
            (action) => action.selected
          ).length
          const selectedHighRisk = highRiskActions.filter(
            (action) => action.selected
          ).length
          const allStandardSelected =
            standardActions.length > 0 &&
            selectedStandard === standardActions.length
          const selectedTotal = selectedStandard + selectedHighRisk
          const selectionCount = props.highRiskPermissionKeys
            ? t('Standard {{selected}} / {{total}}', {
                selected: selectedStandard,
                total: standardActions.length,
              })
            : t('Selected {{selected}} / {{total}}', {
                selected: selectedTotal,
                total: actions.length,
              })
          let selectButtonLabel = t('Select standard')
          if (props.highRiskPermissionKeys) {
            if (allStandardSelected) selectButtonLabel = t('Clear standard')
          } else if (selectedTotal === actions.length) {
            selectButtonLabel = t('Clear')
          } else {
            selectButtonLabel = t('Select all')
          }
          return (
            <section key={group.key} aria-label={label}>
              <Collapsible
                defaultOpen={!props.collapseEmptyGroups || selectedTotal > 0}
              >
                <div className='flex flex-wrap items-center gap-2 px-3 py-2'>
                  <CollapsibleTrigger className='group/trigger flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left text-sm font-medium'>
                    <ChevronDown
                      className='text-muted-foreground size-4 -rotate-90 transition-transform group-data-[panel-open]/trigger:rotate-0'
                      aria-hidden='true'
                    />
                    {label}
                    <Badge variant='secondary' className='tabular-nums'>
                      {selectionCount}
                    </Badge>
                    {highRiskActions.length > 0 && (
                      <Badge variant='warning' className='tabular-nums'>
                        {t('High-risk {{selected}} / {{total}}', {
                          selected: selectedHighRisk,
                          total: highRiskActions.length,
                        })}
                      </Badge>
                    )}
                  </CollapsibleTrigger>
                  {standardActions.length > 0 && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-7 text-xs'
                      disabled={props.disabled}
                      onClick={() => {
                        const next = { ...props.value }
                        for (const resource of visibleResources) {
                          const nextActions = { ...next[resource.resource] }
                          for (const option of visibleActions(resource)) {
                            if (
                              isHighRiskPermission(
                                resource.resource,
                                option,
                                props.highRiskPermissionKeys
                              )
                            ) {
                              continue
                            }
                            nextActions[option.action] = !allStandardSelected
                          }
                          next[resource.resource] = nextActions
                        }
                        props.onChange(next)
                      }}
                    >
                      {selectButtonLabel}
                    </Button>
                  )}
                </div>
                <CollapsibleContent>
                  <div className='divide-y border-t'>
                    {visibleResources.map((resource) => (
                      <PermissionResourceRow
                        key={resource.resource}
                        idPrefix={idPrefix}
                        resource={resource}
                        value={props.value}
                        onChange={props.onChange}
                        disabled={props.disabled}
                        className='pr-3 pl-9'
                        actionFilter={filter}
                        highRiskPermissionKeys={props.highRiskPermissionKeys}
                      />
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function PermissionActionFilterBar({
  value,
  onChange,
}: {
  value: PermissionActionFilter
  onChange: (value: PermissionActionFilter) => void
}) {
  const { t } = useTranslation()
  const options: Array<{ value: PermissionActionFilter; label: string }> = [
    { value: 'all', label: 'All permissions' },
    { value: 'read', label: 'Read only' },
    { value: 'write', label: 'Write & management' },
  ]
  return (
    <div
      className='bg-muted/40 flex flex-wrap gap-1 rounded-lg border p-1'
      aria-label={t('Filter permissions by action')}
    >
      {options.map((option) => (
        <Button
          key={option.value}
          type='button'
          size='sm'
          variant={value === option.value ? 'secondary' : 'ghost'}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className='h-7 text-xs'
        >
          {t(option.label)}
        </Button>
      ))}
    </div>
  )
}

function PermissionResourceRow(props: PermissionResourceRowProps) {
  const { t } = useTranslation()
  const resource = props.resource
  const label = t(resource.label_key)
  const visibleActions = resource.actions.filter((option) =>
    actionMatchesFilter(option.action, props.actionFilter ?? 'all')
  )
  const standardActions = visibleActions.filter(
    (option) =>
      !isHighRiskPermission(
        resource.resource,
        option,
        props.highRiskPermissionKeys
      )
  )
  const highRiskActions = visibleActions.filter((option) =>
    isHighRiskPermission(
      resource.resource,
      option,
      props.highRiskPermissionKeys
    )
  )
  return (
    <div
      role='group'
      aria-label={label}
      className={cn('flex items-start gap-3 py-2', props.className)}
    >
      <div className='flex w-32 shrink-0 items-center gap-1.5 pt-1 text-sm'>
        {label}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type='button'
                className='text-muted-foreground hover:text-foreground inline-flex'
                aria-label={t('Details')}
              />
            }
          >
            <Info className='size-3.5' aria-hidden='true' />
          </TooltipTrigger>
          <TooltipContent className='block max-w-sm py-2 text-left'>
            <dl className='space-y-1.5'>
              {resource.actions.map((option) => (
                <div key={option.action}>
                  <dt className='font-medium'>{t(option.label_key)}</dt>
                  <dd className='opacity-80'>{t(option.description_key)}</dd>
                </div>
              ))}
            </dl>
          </TooltipContent>
        </Tooltip>
      </div>
      <div className='flex min-w-0 flex-1 flex-col gap-2'>
        {standardActions.length > 0 && (
          <div className='flex flex-wrap gap-1.5'>
            {standardActions.map((option) => (
              <PermissionActionToggle
                key={option.action}
                idPrefix={props.idPrefix}
                resource={resource.resource}
                option={option}
                value={props.value}
                onChange={props.onChange}
                disabled={props.disabled}
              />
            ))}
          </div>
        )}
        {highRiskActions.length > 0 && (
          <div
            role='group'
            aria-label={t('High-risk permissions')}
            className='border-warning/40 bg-warning/5 flex min-w-0 flex-col gap-1.5 rounded-md border p-2'
          >
            <div className='text-warning flex flex-wrap items-center gap-1.5 text-xs font-medium'>
              <TriangleAlert className='size-3.5' aria-hidden='true' />
              <span>{t('High-risk permissions')}</span>
              <Badge variant='warning'>{t('Select individually')}</Badge>
            </div>
            <div className='flex flex-wrap gap-1.5'>
              {highRiskActions.map((option) => (
                <PermissionActionToggle
                  key={option.action}
                  idPrefix={props.idPrefix}
                  resource={resource.resource}
                  option={option}
                  value={props.value}
                  onChange={props.onChange}
                  disabled={props.disabled}
                  highRisk
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function PermissionActionToggle(props: {
  idPrefix: string
  resource: string
  option: PermissionActionDef
  value: AdminPermissionMatrix
  onChange: (value: AdminPermissionMatrix) => void
  disabled?: boolean
  highRisk?: boolean
}) {
  const { t } = useTranslation()
  const pressed = props.value[props.resource]?.[props.option.action] === true
  const descriptionId = `${props.idPrefix}-${props.resource}-${props.option.action}`
  return (
    <Toggle
      variant='outline'
      size='sm'
      pressed={pressed}
      disabled={props.disabled}
      aria-describedby={descriptionId}
      onPressedChange={(next) => {
        props.onChange({
          ...props.value,
          [props.resource]: {
            ...props.value[props.resource],
            [props.option.action]: next,
          },
        })
      }}
      className={cn(
        'h-auto min-h-7 max-w-full font-normal whitespace-normal',
        props.highRisk && 'border-warning/60 text-warning hover:bg-warning/10',
        pressed &&
          (props.highRisk
            ? 'border-warning bg-warning/10! text-warning hover:bg-warning/15'
            : 'border-primary bg-primary/10! text-primary hover:bg-primary/15')
      )}
    >
      {pressed && <Check aria-hidden='true' />}
      {t(props.option.label_key)}
      {/* spec 339：经济权限（能凭空产生额度/资产）加醒目警示 */}
      {props.option.economic ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                className='inline-flex text-amber-600 dark:text-amber-400'
                aria-label={t('Economic permission')}
              />
            }
          >
            <TriangleAlert className='size-3.5' aria-hidden='true' />
          </TooltipTrigger>
          <TooltipContent className='max-w-xs'>
            {t(
              'This permission can grant quota or assets directly. Grant it only to trusted accounts.'
            )}
          </TooltipContent>
        </Tooltip>
      ) : null}
      <span id={descriptionId} hidden>
        {t(props.option.description_key)}
      </span>
    </Toggle>
  )
}
