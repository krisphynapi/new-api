import { Fingerprint as FingerprintIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'

import { FingerprintRecordsCard } from './components/fingerprint-records-card'
import { ProbeGallery } from './components/probe-gallery'
import { ProbeTestPanel } from './components/probe-test-panel'

import './fingerprint.css'

export function Fingerprint() {
  const { t } = useTranslation()
  const [pageTab, setPageTab] = useState<'test' | 'gallery'>('test')

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>
          <FingerprintIcon className='size-5' />
          {t('Detection Center')}
        </span>
      </SectionPageLayout.Title>

      <SectionPageLayout.Content>
        <div className='space-y-4'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant={pageTab === 'test' ? 'default' : 'outline'}
              size='sm'
              onClick={() => setPageTab('test')}
            >
              {t('Test area')}
            </Button>
            <Button
              variant={pageTab === 'gallery' ? 'default' : 'outline'}
              size='sm'
              onClick={() => setPageTab('gallery')}
            >
              {t('Showcase')}
            </Button>
          </div>

          {pageTab === 'gallery' ? (
            <div className='space-y-6'>
              <ProbeGallery />
              <FingerprintRecordsCard />
            </div>
          ) : (
            <ProbeTestPanel />
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}