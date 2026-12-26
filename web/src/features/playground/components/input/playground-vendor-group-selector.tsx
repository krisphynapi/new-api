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
import { Check, ChevronsUpDown, LayersIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupCategoryCards } from '@/components/group-category-cards'
import { formatGroupDetail } from '@/components/model-group-selector/group-detail'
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
import type { GroupCategorySetting } from '@/lib/group-categories'
import {
  buildGroupCategorySections,
  UNCATEGORIZED_SECTION_ID,
} from '@/lib/group-category-sections'
import { cn } from '@/lib/utils'

import type { GroupOption } from '../../types'

type PlaygroundVendorGroupSelectorProps = {
  disabled?: boolean
  groupCategories?: GroupCategorySetting
  groups: GroupOption[]
  groupValue: string
  onGroupChange: (value: string) => void
}

export function PlaygroundVendorGroupSelector(
  props: PlaygroundVendorGroupSelectorProps
) {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const sections = useMemo(
    () =>
      buildGroupCategorySections(
        props.groups.map((group) => group.value),
        props.groupCategories,
        t('Uncategorized')
      ),
    [props.groupCategories, props.groups, t]
  )
  // Only show the vendor step when at least one group is assigned to a real
  // category; otherwise keep the original flat group list.
  const showCategories = useMemo(
    () => sections.some((section) => section.id !== UNCATEGORIZED_SECTION_ID),
    [sections]
  )
  const activeSection = useMemo(
    () =>
      sections.find((section) => section.groups.includes(props.groupValue)) ??
      sections[0],
    [props.groupValue, sections]
  )
  const visibleGroups = useMemo(() => {
    if (!showCategories || !activeSection) return props.groups
    return activeSection.groups
      .map((group) => props.groups.find((option) => option.value === group))
      .filter((option): option is GroupOption => Boolean(option))
  }, [activeSection, props.groups, showCategories])

  const lastGroupByCategory = useRef<Record<string, string>>({})
  useEffect(() => {
    if (activeSection?.groups.includes(props.groupValue)) {
      lastGroupByCategory.current[activeSection.id] = props.groupValue
    }
  }, [activeSection, props.groupValue])

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return visibleGroups
    return visibleGroups.filter((group) =>
      [group.label, group.value, group.desc || '']
        .join(' ')
        .toLowerCase()
        .includes(query)
    )
  }, [searchQuery, visibleGroups])

  const currentGroup = props.groups.find(
    (group) => group.value === props.groupValue
  )
  const groupLabel = currentGroup?.label || t('Group')

  const handleCategoryChange = (categoryId: string) => {
    const section = sections.find((item) => item.id === categoryId)
    if (!section) return
    const remembered = lastGroupByCategory.current[categoryId]
    const nextGroup =
      remembered && section.groups.includes(remembered)
        ? remembered
        : section.groups[0]
    setSearchQuery('')
    if (nextGroup && nextGroup !== props.groupValue) {
      props.onGroupChange(nextGroup)
    }
  }

  const handleGroupChange = (value: string) => {
    props.onGroupChange(value)
    setOpen(false)
    setSearchQuery('')
  }

  const trigger = (
    <Button
      aria-expanded={open}
      aria-label={
        showCategories && activeSection
          ? `${t('Model Group')}: ${activeSection.name} · ${groupLabel}`
          : `${t('Model Group')}: ${groupLabel}`
      }
      className={cn(
        'flex h-7 items-center gap-2 border px-0 font-medium sm:h-8 sm:px-2.5',
        'w-7 justify-center sm:w-auto sm:justify-start',
        'bg-background text-foreground hover:bg-accent min-w-0 transition-colors',
        'focus:!ring-0 focus:!outline-none shadow-none'
      )}
      disabled={props.disabled}
      role='combobox'
      size='sm'
      title={
        showCategories && activeSection
          ? `${activeSection.name} · ${groupLabel}`
          : groupLabel
      }
      type='button'
      variant='outline'
    >
      <LayersIcon className='text-muted-foreground block size-4 shrink-0 sm:hidden' />
      {showCategories && activeSection ? (
        <span className='bg-muted text-muted-foreground hidden max-w-24 shrink-0 truncate rounded px-1.5 py-0.5 text-[10px] sm:inline-flex'>
          {activeSection.name}
        </span>
      ) : null}
      <span className='text-muted-foreground sm:text-foreground hidden max-w-28 truncate text-xs sm:block'>
        {groupLabel}
      </span>
      <ChevronsUpDown className='text-muted-foreground hidden size-3.5 shrink-0 opacity-50 sm:block' />
    </Button>
  )

  const content = (
    <div className='grid gap-3'>
      {showCategories && activeSection ? (
        <div className='grid gap-2'>
          <div className='text-muted-foreground px-1 text-xs font-medium'>
            {t('Vendor')}
          </div>
          <GroupCategoryCards
            ariaLabel={t('Vendors')}
            disabled={props.disabled}
            onChange={handleCategoryChange}
            sections={sections}
            value={activeSection.id}
          />
        </div>
      ) : null}
      <div className='grid gap-1'>
        <div className='text-muted-foreground px-1 text-xs font-medium'>
          {t('Model Group')}
        </div>
        <Command className='rounded-lg' filter={() => 1} shouldFilter={false}>
          <CommandInput
            className='h-8'
            onValueChange={setSearchQuery}
            placeholder={t('Search groups...')}
            value={searchQuery}
          />
          <CommandList className={isMobile ? 'max-h-[35vh]' : 'max-h-[200px]'}>
            {filteredGroups.length === 0 ? (
              <div className='text-muted-foreground px-3 py-4 text-xs'>
                {t('No group found.')}
              </div>
            ) : (
              <CommandGroup>
                {filteredGroups.map((group) => (
                  <CommandItem
                    className={cn(
                      'mb-0.5 flex items-center justify-between rounded-lg px-2 py-1.5 text-xs',
                      'hover:bg-accent data-[selected=true]:bg-accent'
                    )}
                    key={group.value}
                    onSelect={handleGroupChange}
                    value={group.value}
                  >
                    <div className='flex min-w-0 flex-1 flex-col'>
                      <span className='text-foreground truncate text-[11px] font-medium'>
                        {group.label}
                      </span>
                      {group.desc && (
                        <span className='text-muted-foreground truncate text-[10px] leading-tight'>
                          {formatGroupDetail(group, t)}
                        </span>
                      )}
                    </div>
                    <Check
                      className={cn(
                        'ml-auto size-4 shrink-0',
                        props.groupValue === group.value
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
    </div>
  )

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
        <DrawerContent className='max-h-[80vh]'>
          <DrawerHeader className='pb-2 text-left'>
            <DrawerTitle>{t('Choose Group')}</DrawerTitle>
          </DrawerHeader>
          <div className='max-h-[calc(80vh-100px)] overflow-y-auto px-4 pb-4'>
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
        className='bg-popover z-50 w-[24rem] max-w-[calc(100vw-2rem)] rounded-xl border p-2 shadow-lg'
        collisionPadding={8}
        side='top'
        sideOffset={8}
      >
        <div className='max-h-[min(60vh,30rem)] overflow-y-auto'>{content}</div>
      </PopoverContent>
    </Popover>
  )
}

PlaygroundVendorGroupSelector.displayName = 'PlaygroundVendorGroupSelector'
