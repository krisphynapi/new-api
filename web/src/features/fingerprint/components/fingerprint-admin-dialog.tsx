import { Fingerprint } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import { FingerprintTestPanel } from './fingerprint-test-panel'

export function FingerprintAdminDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='flex max-h-[min(92dvh,880px)] w-[calc(100vw-1rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl'>
        <DialogHeader className='border-b px-5 pt-5 pr-12 pb-3'>
          <DialogTitle className='flex items-center gap-2'>
            <Fingerprint className='size-4' />
            {t('Fingerprint test')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Sends 3 real numeric challenges upstream and scores the replies against the model fingerprint bank.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4'>
          <FingerprintTestPanel />
        </div>
      </DialogContent>
    </Dialog>
  )
}
