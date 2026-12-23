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
import { BoxesIcon, ChevronsUpDown } from 'lucide-react'
import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupCategoryCards } from '@/components/group-category-cards'
import { Button } from '@/components/ui/button'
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
import type { GroupCategorySection } from '@/lib/group-category-sections'
import { cn } from '@/lib/utils'

interface CategorySelectorProps {
  selectedCategory: string
  sections: GroupCategorySection[]
  onCategoryChange: (categoryId: string) => void
  className?: string
  disabled?: boolean
}

const CategoryTriggerButton = React.forwardRef<
  React.ComponentRef<typeof Button>,
  React.ComponentPropsWithoutRef<typeof Button> & {
    currentLabel: string
    triggerClassName?: string
    isDisabled?: boolean
  }
>(({ currentLabel, triggerClassName, isDisabled, ...props }, ref) => {
  const { t } = useTranslation()
  return (
    <Button
      ref={ref}
      variant='outline'
      role='combobox'
      size='sm'
      disabled={isDisabled}
      aria-label={t('Vendor')}
      title={currentLabel}
      className={cn(
        'flex h-7 items-center gap-2 border px-0 font-medium sm:h-8 sm:px-3',
        'w-7 justify-center sm:w-auto sm:justify-start',
        'bg-background text-foreground hover:bg-accent transition-[background-color,border-color,box-shadow] duration-200',
        'focus:!ring-0 focus:!outline-none shadow-none',
        triggerClassName
      )}
      {...props}
    >
      <BoxesIcon className='text-muted-foreground block size-4 sm:hidden' />
      <span className='text-muted-foreground sm:text-foreground hidden max-w-28 truncate text-xs sm:block'>
        {currentLabel}
      </span>
      <ChevronsUpDown className='text-muted-foreground hidden h-4 w-4 opacity-50 sm:block' />
    </Button>
  )
})

CategoryTriggerButton.displayName = 'CategoryTriggerButton'

/**
 * Vendor/category picker shown before the group and model selectors. The
 * categories come from the same admin-defined group categories used by the
 * model square sidebar.
 */
export const CategorySelector: React.FC<CategorySelectorProps> = React.memo(
  ({
    selectedCategory,
    sections,
    onCategoryChange,
    className,
    disabled = false,
  }) => {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const isMobile = useIsMobile()

    const currentSection = sections.find(
      (section) => section.id === selectedCategory
    )

    const handleSelect = useCallback(
      (categoryId: string) => {
        onCategoryChange(categoryId)
        setOpen(false)
      },
      [onCategoryChange]
    )

    const renderCards = () => (
      <div className='space-y-2'>
        <GroupCategoryCards
          sections={sections}
          value={selectedCategory}
          onChange={handleSelect}
          disabled={disabled}
          ariaLabel={t('Vendors')}
        />
        <p className='text-muted-foreground px-0.5 text-[11px] leading-relaxed'>
          {t('Choose a vendor to see its groups')}
        </p>
      </div>
    )

    return isMobile ? (
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerTrigger asChild>
          <CategoryTriggerButton
            currentLabel={currentSection?.name || t('Vendor')}
            triggerClassName={className}
            isDisabled={disabled}
            aria-expanded={open}
          />
        </DrawerTrigger>
        <DrawerContent className='max-h-[80vh]'>
          <DrawerHeader className='pb-3 text-left'>
            <DrawerTitle>{t('Choose Vendor')}</DrawerTitle>
          </DrawerHeader>
          <div className='max-h-[calc(80vh-100px)] overflow-y-auto px-4 pb-5'>
            {renderCards()}
          </div>
        </DrawerContent>
      </Drawer>
    ) : (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <CategoryTriggerButton
              currentLabel={currentSection?.name || t('Vendor')}
              triggerClassName={className}
              isDisabled={disabled}
              aria-expanded={open}
            />
          }
        />
        <PopoverContent
          className='bg-popover z-50 w-[21em] max-w-[calc(100vw-2rem)] rounded-xl border p-2.5 shadow-lg'
          align='start'
          side='top'
          sideOffset={6}
          collisionPadding={8}
        >
          <div className='text-muted-foreground px-1 pb-2 text-xs font-medium'>
            {t('Vendor')}
          </div>
          {renderCards()}
        </PopoverContent>
      </Popover>
    )
  }
)

CategorySelector.displayName = 'CategorySelector'
