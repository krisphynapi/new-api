import { FlaskConical, GalleryHorizontalEnd } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { FingerprintGallery } from './fingerprint-gallery'
import { FingerprintTestPanel } from './fingerprint-test-panel'

type FingerprintTab = 'test' | 'gallery'

export function FingerprintTestSection() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<FingerprintTab>('test')

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as FingerprintTab)} className='gap-3'>
      <TabsList className='grid h-9 w-full grid-cols-2 rounded-md p-0.5 sm:inline-flex sm:w-fit'>
        <TabsTrigger value='test' className='gap-1.5 px-3.5'>
          <FlaskConical className='size-4' />
          {t('Test area')}
        </TabsTrigger>
        <TabsTrigger value='gallery' className='gap-1.5 px-3.5'>
          <GalleryHorizontalEnd className='size-4' />
          {t('Showcase')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value='test' className='mt-0.5'>
        <FingerprintTestPanel onOpenShowcase={() => setTab('gallery')} />
      </TabsContent>
      <TabsContent value='gallery' className='mt-0.5'>
        <FingerprintGallery />
      </TabsContent>
    </Tabs>
  )
}
