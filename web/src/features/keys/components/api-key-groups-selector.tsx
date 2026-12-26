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
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupCategoryCards } from '@/components/group-category-cards'
import { MultiSelect } from '@/components/multi-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import type { GroupCategorySetting } from '@/lib/group-categories'
import {
  buildGroupCategorySections,
  UNCATEGORIZED_SECTION_ID,
} from '@/lib/group-category-sections'
import { cn } from '@/lib/utils'

import type { ApiKeyGroupOption } from './api-key-group-combobox'
import { GroupRatioBadge } from './auto-group-visuals'

const VENDOR_PAGE_SIZE = 4

interface ApiKeyGroupsSelectorProps {
  options: ApiKeyGroupOption[]
  /** 选择顺序即优先级顺序，靠前的分组优先被使用。 */
  value: string[]
  maxCount: number
  groupCategories?: GroupCategorySetting
  onChange: (groups: string[]) => void
  className?: string
  id?: string
}

/**
 * 令牌分组多选（spec234）：一个令牌可以绑定多个分组。
 * 选择多个分组时，请求会按顺序尝试，前一个分组没有可用渠道时自动切到下一个。
 */
export function ApiKeyGroupsSelector(props: ApiKeyGroupsSelectorProps) {
  const { t } = useTranslation()
  const maxCount =
    Number.isInteger(props.maxCount) && props.maxCount > 0 ? props.maxCount : 5

  // 分组 → 该分组下实际可用的模型集合。用于提示「所选分组之间是否真的有共同模型」，
  // 因为选多个分组是**按顺序回退**：某个模型必须在其中一个分组里存在才能用。
  const [groupModels, setGroupModels] = useState<Record<string, string[]>>({})
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await api.get('/api/models/group-models')
        if (cancelled) return
        const rows: Array<{ group: string; models: Array<{ model: string }> }> =
          res.data?.data?.groups ?? []
        const map: Record<string, string[]> = {}
        for (const row of rows) {
          map[row.group] = (row.models ?? []).map((m) => m.model)
        }
        setGroupModels(map)
      } catch {
        // 拿不到就静默降级，不阻塞建令牌
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // 所选分组的模型并集与交集：并集=能用，交集=每个分组都能用（更稳）
  const { unionCount, commonCount } = useMemo(() => {
    if (props.value.length === 0) return { unionCount: 0, commonCount: 0 }
    const sets = props.value
      .map((g) => groupModels[g])
      .filter((m): m is string[] => Array.isArray(m))
    if (sets.length === 0) return { unionCount: 0, commonCount: 0 }
    const union = new Set<string>()
    sets.forEach((m) => m.forEach((x) => union.add(x)))
    let common = sets[0] ?? []
    for (let i = 1; i < sets.length; i++) {
      const cur = new Set(sets[i])
      common = common.filter((x) => cur.has(x))
    }
    return { unionCount: union.size, commonCount: common.length }
  }, [props.value, groupModels])

  const selectableOptions = useMemo(
    () =>
      props.options
        .filter((option) => option.value !== 'auto')
        .map((option) => {
          // 主标签始终是分组名本身；描述作为副文本，避免把「说明」当成分组名。
          // 没配置描述时上游会回退成分组名，这里不再重复显示一遍。
          const desc = option.desc?.trim()
          const hint =
            desc && desc !== option.label && desc !== option.value
              ? desc
              : undefined
          return {
            label: option.label,
            value: option.value,
            hint,
          }
        }),
    [props.options]
  )

  const sections = useMemo(
    () =>
      buildGroupCategorySections(
        selectableOptions.map((option) => option.value),
        props.groupCategories,
        t('Uncategorized')
      ),
    [props.groupCategories, selectableOptions, t]
  )
  const showCategories = useMemo(
    () => sections.some((section) => section.id !== UNCATEGORIZED_SECTION_ID),
    [sections]
  )
  const [activeCategory, setActiveCategory] = useState('')
  useEffect(() => {
    if (!showCategories || sections.length === 0) return
    if (sections.some((section) => section.id === activeCategory)) return
    const selectedSection = sections.find((section) =>
      props.value.some((group) => section.groups.includes(group))
    )
    setActiveCategory(selectedSection?.id ?? sections[0].id)
  }, [activeCategory, props.value, sections, showCategories])

  const activeSection =
    sections.find((section) => section.id === activeCategory) ?? sections[0]

  const [vendorPage, setVendorPage] = useState(0)
  const totalVendorPages = Math.max(
    1,
    Math.ceil(sections.length / VENDOR_PAGE_SIZE)
  )
  const safeVendorPage = Math.min(vendorPage, totalVendorPages - 1)
  const pagedSections = useMemo(
    () =>
      sections.slice(
        safeVendorPage * VENDOR_PAGE_SIZE,
        (safeVendorPage + 1) * VENDOR_PAGE_SIZE
      ),
    [safeVendorPage, sections]
  )
  const lastActiveCategoryRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (vendorPage !== safeVendorPage) setVendorPage(safeVendorPage)
  }, [safeVendorPage, vendorPage])
  // Keep the selected vendor visible when edit mode pre-selects a group on a
  // later page. Deliberately keyed on the category id so manually flipping
  // pages while keeping the same active vendor does not snap back.
  useEffect(() => {
    if (!activeSection) return
    if (lastActiveCategoryRef.current === activeSection.id) return
    lastActiveCategoryRef.current = activeSection.id
    const index = sections.findIndex(
      (section) => section.id === activeSection.id
    )
    if (index < 0) return
    const targetPage = Math.floor(index / VENDOR_PAGE_SIZE)
    if (targetPage !== vendorPage) setVendorPage(targetPage)
  }, [activeSection, sections, vendorPage])

  const visibleOptions = useMemo(() => {
    if (!showCategories || !activeSection) return selectableOptions
    const byValue = new Map(
      selectableOptions.map((option) => [option.value, option])
    )
    return activeSection.groups
      .map((group) => byValue.get(group))
      .filter((option): option is (typeof selectableOptions)[number] =>
        Boolean(option)
      )
  }, [activeSection, selectableOptions, showCategories])

  const labelOf = (group: string) => {
    const option = props.options.find((item) => item.value === group)
    return option ? option.label : group
  }

  const descOf = (group: string) =>
    props.options.find((item) => item.value === group)?.desc

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= props.value.length) return
    const next = [...props.value]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    props.onChange(next)
  }

  const renderGroupSelect = (
    options: typeof selectableOptions,
    placeholder: string
  ) => (
    <MultiSelect
      options={options}
      selected={props.value}
      onChange={(values) => props.onChange(values.slice(0, maxCount))}
      placeholder={placeholder}
      emptyText={t('No matching groups')}
      maxVisibleChips={6}
      optionLayout='detailed'
      renderOptionSuffix={(group) => {
        const option = props.options.find((entry) => entry.value === group)
        return (
          <span className='flex shrink-0 items-center gap-2'>
            <GroupRatioBadge ratio={option?.ratio} />
          </span>
        )
      }}
    />
  )

  return (
    <div className={cn('flex flex-col gap-2', props.className)} id={props.id}>
      {showCategories && activeSection ? (
        <div className='space-y-1.5'>
          <div
            key={safeVendorPage}
            className='animate-in fade-in-0 zoom-in-95 duration-200 ease-out motion-reduce:animate-none'
          >
            <GroupCategoryCards
              sections={pagedSections}
              value={activeSection.id}
              onChange={setActiveCategory}
              ariaLabel={t('Vendors')}
              compact
            />
          </div>
          {sections.length > VENDOR_PAGE_SIZE && (
            <div className='flex items-center justify-between gap-1.5'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='border-border/60 text-muted-foreground hover:text-foreground h-7 gap-0.5 rounded-md bg-transparent px-2 text-[11px] font-normal shadow-none'
                disabled={safeVendorPage === 0}
                onClick={() => setVendorPage(Math.max(0, safeVendorPage - 1))}
              >
                <ChevronLeft className='size-3' aria-hidden='true' />
                {t('Previous')}
              </Button>
              <div
                className='flex min-w-0 items-baseline gap-1 leading-none tabular-nums'
                aria-live='polite'
              >
                <span className='sr-only'>
                  {t('Page {{current}} of {{total}}', {
                    current: safeVendorPage + 1,
                    total: totalVendorPages,
                  })}
                </span>
                <span
                  aria-hidden='true'
                  className='text-foreground text-[11px] font-semibold'
                >
                  {safeVendorPage + 1} / {totalVendorPages}
                </span>
                <span
                  aria-hidden='true'
                  className='text-muted-foreground text-[10px]'
                >
                  · {t('{{count}} vendors', { count: sections.length })}
                </span>
              </div>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='border-border/60 text-muted-foreground hover:text-foreground h-7 gap-0.5 rounded-md bg-transparent px-2 text-[11px] font-normal shadow-none'
                disabled={safeVendorPage >= totalVendorPages - 1}
                onClick={() =>
                  setVendorPage(
                    Math.min(totalVendorPages - 1, safeVendorPage + 1)
                  )
                }
              >
                {t('Next')}
                <ChevronRight className='size-3' aria-hidden='true' />
              </Button>
            </div>
          )}
          <div className='space-y-1.5'>
            <div className='text-muted-foreground px-0.5 text-xs font-medium'>
              {t('Groups')}
            </div>
            <div
              key={activeSection.id}
              className='animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none'
            >
              {renderGroupSelect(
                visibleOptions,
                t('Select groups in {{vendor}}', {
                  vendor: activeSection.name,
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        renderGroupSelect(selectableOptions, t('Select one or more groups'))
      )}
      <p className='text-muted-foreground text-xs'>
        {t(
          'Select multiple groups to let this key fall back in order: the first group with an available channel wins.'
        )}
      </p>

      {props.value.length > 1 && unionCount > 0 && commonCount > 0 && (
        <p className='text-muted-foreground text-[11px]'>
          {t(
            'These groups cover {{union}} models, {{common}} of which are available in every selected group.',
            { union: unionCount, common: commonCount }
          )}
        </p>
      )}
      {props.value.length > 1 && unionCount > 0 && commonCount === 0 && (
        <p className='text-[11px] text-amber-600 dark:text-amber-500'>
          {t(
            'These groups cover {{union}} models in total but share none — each model must exist in at least one selected group, otherwise it reports "no available channel".',
            { union: unionCount }
          )}
        </p>
      )}

      {props.value.length > 0 ? (
        <div className='border-border/60 bg-muted/30 space-y-1.5 rounded-md border p-2'>
          <p className='text-muted-foreground text-[11px] font-medium'>
            {t('Fallback order ({{count}} / {{max}})', {
              count: props.value.length,
              max: maxCount,
            })}
          </p>
          <ol className='space-y-1'>
            {props.value.map((group, index) => (
              <li key={group} className='flex items-center gap-1.5'>
                <Badge
                  variant='outline'
                  className='h-5 min-w-4 justify-center px-1 text-[10px] tabular-nums'
                >
                  {index + 1}
                </Badge>
                <Badge
                  variant='outline'
                  className='h-5 shrink-0 px-1 text-[10px] font-normal'
                >
                  {index === 0 ? t('Primary group') : t('Fallback group')}
                </Badge>
                <span className='min-w-0 flex-1 truncate text-xs'>
                  {labelOf(group)}
                  {descOf(group) ? (
                    <span className='text-muted-foreground ml-1 text-[11px]'>
                      {descOf(group)}
                    </span>
                  ) : null}
                </span>
                {props.value.length > 1 ? (
                  <>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='size-6'
                      disabled={index === 0}
                      aria-label={t('Move up')}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp className='size-3.5' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='size-6'
                      disabled={index === props.value.length - 1}
                      aria-label={t('Move down')}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown className='size-3.5' />
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ol>
          {props.value.length === 1 ? (
            <p className='text-muted-foreground text-[11px]'>
              {t('Pick another group from the same vendor as a fallback')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
