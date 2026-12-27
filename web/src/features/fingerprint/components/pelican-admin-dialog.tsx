import { Bike, CalendarClock, FlaskConical, Image, Shuffle } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { PelicanAdminDrawings } from './pelican-admin-drawings'
import { PelicanAdminManualTest } from './pelican-admin-manual-test'
import { PelicanAdminPool } from './pelican-admin-pool'
import { PelicanAdminSettings } from './pelican-admin-settings'

type AdminTab = 'prompts' | 'manual' | 'schedule' | 'gallery'

export function PelicanAdminDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<AdminTab>('prompts')

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='flex max-h-[min(92dvh,900px)] w-[calc(100vw-1rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl'>
        <DialogHeader className='shrink-0 border-b px-5 pt-5 pr-12 pb-3'>
          <DialogTitle className='flex items-center gap-2 text-base font-semibold'>
            <Bike className='size-4' />
            {t('Bicycle test management')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Manage prompt pools, manual tests, automatic schedules, and gallery drawings.'
            )}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as AdminTab)}
          className='flex min-h-0 flex-1 flex-col gap-0 px-5 py-4'
        >
          <TabsList className='grid w-full shrink-0 grid-cols-2 gap-1 p-1 group-data-horizontal/tabs:h-auto sm:inline-flex sm:h-9 sm:w-fit'>
            <TabsTrigger
              value='prompts'
              className='h-auto min-h-8 gap-1.5 px-2 py-1.5 text-xs whitespace-normal sm:text-sm sm:whitespace-nowrap'
            >
              <Shuffle className='size-4' />
              {t('Prompt pools')}
            </TabsTrigger>
            <TabsTrigger
              value='manual'
              className='h-auto min-h-8 gap-1.5 px-2 py-1.5 text-xs whitespace-normal sm:text-sm sm:whitespace-nowrap'
            >
              <FlaskConical className='size-4' />
              {t('Manual test')}
            </TabsTrigger>
            <TabsTrigger
              value='schedule'
              className='h-auto min-h-8 gap-1.5 px-2 py-1.5 text-xs whitespace-normal sm:text-sm sm:whitespace-nowrap'
            >
              <CalendarClock className='size-4' />
              {t('Auto schedule')}
            </TabsTrigger>
            <TabsTrigger
              value='gallery'
              className='h-auto min-h-8 gap-1.5 px-2 py-1.5 text-xs whitespace-normal sm:text-sm sm:whitespace-nowrap'
            >
              <Image className='size-4' />
              {t('Gallery management')}
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value='prompts'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminPool />
          </TabsContent>
          <TabsContent
            value='manual'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminManualTest />
          </TabsContent>
          <TabsContent
            value='schedule'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminSettings />
          </TabsContent>
          <TabsContent
            value='gallery'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminDrawings />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
