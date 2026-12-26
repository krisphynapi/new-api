import { Image, ListChecks, MessageSquareText } from 'lucide-react'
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
import { PelicanAdminPrompts } from './pelican-admin-prompts'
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
      <DialogContent className='max-h-[92vh] max-w-5xl overflow-y-auto'>
        <DialogHeader>
          <DialogTitle>{t('Bicycle test management')}</DialogTitle>
          <DialogDescription>
            {t('Manage cycling prompts, generation targets, and drawing tasks.')}
          </DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(value) => setTab(value as AdminTab)}>
          <TabsList className='grid h-9 w-full grid-cols-3 sm:inline-flex sm:w-fit'>
            <TabsTrigger value='prompts' className='gap-1.5'>
              <MessageSquareText className='size-4' />
              {t('Prompts')}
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
          <TabsContent value='prompts' className='mt-3'>
            <PelicanAdminPrompts />
          </TabsContent>
          <TabsContent value='settings' className='mt-3'>
            <PelicanAdminSettings />
          </TabsContent>
          <TabsContent value='drawings' className='mt-3'>
            <PelicanAdminDrawings />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
