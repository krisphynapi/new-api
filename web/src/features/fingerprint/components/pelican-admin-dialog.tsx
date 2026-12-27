import { Bike, Image, ListChecks, Shuffle } from 'lucide-react'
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
import { PelicanAdminPool } from './pelican-admin-pool'
import { PelicanAdminSettings } from './pelican-admin-settings'

type AdminTab = 'prompts' | 'settings' | 'drawings'

export function PelicanAdminDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<AdminTab>('prompts')

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='flex max-h-[min(92dvh,880px)] w-[calc(100vw-1rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl'>
        <DialogHeader className='shrink-0 border-b px-5 pt-5 pr-12 pb-3'>
          <DialogTitle className='flex items-center gap-2 text-base font-semibold'>
            <Bike className='size-4' />
            {t('Bicycle test management')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Manage cycling prompts, generation targets, and drawing tasks.'
            )}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as AdminTab)}
          className='flex min-h-0 flex-1 flex-col gap-0 px-5 py-4'
        >
          <TabsList className='grid h-9 w-full shrink-0 grid-cols-3 sm:inline-flex sm:w-fit'>
            <TabsTrigger value='prompts' className='gap-1.5'>
              <Shuffle className='size-4' />
              {t('Prompt pools')}
            </TabsTrigger>
            <TabsTrigger value='settings' className='gap-1.5'>
              <ListChecks className='size-4' />
              {t('Generation settings')}
            </TabsTrigger>
            <TabsTrigger value='drawings' className='gap-1.5'>
              <Image className='size-4' />
              {t('Drawings')}
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value='prompts'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminPool />
          </TabsContent>
          <TabsContent
            value='settings'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminSettings />
          </TabsContent>
          <TabsContent
            value='drawings'
            className='mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1'
          >
            <PelicanAdminDrawings />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
