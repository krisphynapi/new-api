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
} & (
  | { resources: PermissionResourceDef[] }
  // Groups render as collapsible sections with a selection count and a
  // select-all action.
  | { groups: PermissionMatrixGroup[] }
)

type PermissionResourceRowProps = {
  idPrefix: string
  resource: PermissionResourceDef
  value: AdminPermissionMatrix
  onChange: (value: AdminPermissionMatrix) => void
  disabled?: boolean
  className: string
  actionFilter?: PermissionActionFilter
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
          const cells = visibleResources.flatMap((resource) =>
            visibleActions(resource).map(
              (option) =>
                props.value[resource.resource]?.[option.action] === true
            )
          )
          const selected = cells.filter(Boolean).length
          const allSelected = selected === cells.length
          return (
            <section key={group.key} aria-label={label}>
              {/* 默认收起：新建令牌时一组都没勾选，收起后「全选」就在第一屏，
                不用先滚过一整屏的细项；编辑已有令牌时仍展开已选中的分组。 */}
              <Collapsible defaultOpen={selected > 0}>
                <div className='flex items-center gap-2 px-3 py-2'>
                  <CollapsibleTrigger className='group/trigger flex flex-1 items-center gap-2 text-left text-sm font-medium'>
                    <ChevronDown
                      className='text-muted-foreground size-4 -rotate-90 transition-transform group-data-[panel-open]/trigger:rotate-0'
                      aria-hidden='true'
                    />
                    {label}
                    <Badge variant='secondary' className='tabular-nums'>
                      {t('Selected {{selected}} / {{total}}', {
                        selected,
                        total: cells.length,
                      })}
                    </Badge>
                  </CollapsibleTrigger>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-7 text-xs'
                    disabled={props.disabled}
                    onClick={() => {
                      const next = { ...props.value }
                      for (const resource of visibleResources) {
                        const actions = { ...next[resource.resource] }
                        for (const option of visibleActions(resource)) {
                          actions[option.action] = !allSelected
                        }
                        next[resource.resource] = actions
                      }
                      props.onChange(next)
                    }}
                  >
                    {allSelected ? t('Clear') : t('Select all')}
                  </Button>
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
      <div className='flex min-w-0 flex-1 flex-wrap gap-1.5'>
        {resource.actions
          .filter((option) =>
            actionMatchesFilter(option.action, props.actionFilter ?? 'all')
          )
          .map((option) => {
            const pressed =
              props.value[resource.resource]?.[option.action] === true
            const descriptionId = `${props.idPrefix}-${resource.resource}-${option.action}`
            return (
              <Toggle
                key={option.action}
                variant='outline'
                size='sm'
                pressed={pressed}
                disabled={props.disabled}
                aria-describedby={descriptionId}
                onPressedChange={(next) => {
                  props.onChange({
                    ...props.value,
                    [resource.resource]: {
                      ...props.value[resource.resource],
                      [option.action]: next,
                    },
                  })
                }}
                className={cn(
                  'h-auto min-h-7 max-w-full font-normal whitespace-normal',
                  pressed &&
                    'border-primary bg-primary/10! text-primary hover:bg-primary/15'
                )}
              >
                {pressed && <Check aria-hidden='true' />}
                {t(option.label_key)}
                {/* spec 339：经济权限（能凭空产生额度/资产）加醒目警示 */}
                {option.economic ? (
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
                  {t(option.description_key)}
                </span>
              </Toggle>
            )
          })}
      </div>
    </div>
  )
}
