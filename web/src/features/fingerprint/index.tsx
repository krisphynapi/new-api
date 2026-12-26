import { Bike, BrainCircuit, Fingerprint as FingerprintIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { FingerprintTestSection } from './components/fingerprint-test-section'
import { PelicanAdminDialog } from './components/pelican-admin-dialog'
import { PelicanGallery } from './components/pelican-gallery'

import './fingerprint.css'

type IqTestTab = 'bike' | 'fingerprint'

export function Fingerprint() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? 0) >= ROLE.ADMIN
  const [pageTab, setPageTab] = useState<IqTestTab>('bike')
  const [adminOpen, setAdminOpen] = useState(false)

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>
          <BrainCircuit className='size-5' />
          {t('IQ Test')}
        </span>
      </SectionPageLayout.Title>

      <SectionPageLayout.Content>
        <Tabs
          value={pageTab}
          onValueChange={(value) => setPageTab(value as IqTestTab)}
          className='gap-3'
        >
          <TabsList className='grid h-9 w-full grid-cols-2 rounded-md p-0.5 sm:inline-flex sm:w-fit'>
            <TabsTrigger value='bike' className='gap-1.5 px-3.5'>
              <Bike className='size-4' />
              {t('Bicycle test')}
            </TabsTrigger>
            <TabsTrigger value='fingerprint' className='gap-1.5 px-3.5'>
              <FingerprintIcon className='size-4' />
              {t('Fingerprint test')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value='bike' className='mt-0.5'>
            <PelicanGallery
              onOpenAdmin={isAdmin ? () => setAdminOpen(true) : undefined}
            />
          </TabsContent>
          <TabsContent value='fingerprint' className='mt-0.5'>
            <FingerprintTestSection />
          </TabsContent>
        </Tabs>

        {isAdmin ? (
          <PelicanAdminDialog open={adminOpen} onOpenChange={setAdminOpen} />
        ) : null}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
