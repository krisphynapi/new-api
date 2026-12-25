import {
  Fingerprint as FingerprintIcon,
  FlaskConical,
  GalleryHorizontalEnd,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { ProbeGallery } from './components/probe-gallery'
import { ProbeTestPanel } from './components/probe-test-panel'

import './fingerprint.css'

type DetectionCenterTab = 'test' | 'gallery'

export function Fingerprint() {
  const { t } = useTranslation()
  const [pageTab, setPageTab] = useState<DetectionCenterTab>('test')

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>
          <FingerprintIcon className='size-5' />
          {t('Detection Center')}
        </span>
      </SectionPageLayout.Title>

      <SectionPageLayout.Content>
        <Tabs
          value={pageTab}
          onValueChange={(value) => setPageTab(value as DetectionCenterTab)}
          className='gap-3'
        >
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
            <ProbeTestPanel onOpenShowcase={() => setPageTab('gallery')} />
          </TabsContent>
          <TabsContent value='gallery' className='mt-0.5'>
            <ProbeGallery />
          </TabsContent>
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
