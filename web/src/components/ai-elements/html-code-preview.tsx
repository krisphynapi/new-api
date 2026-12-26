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
import { EyeIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'

import { WebPreview, WebPreviewBody } from './web-preview'

// Keep generated markup out of the application DOM. CSS and SVG animation
// work without granting a generated document script or origin privileges.
function previewDocument(source: string): string {
  const policy =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'"
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><style>svg:root,body>svg{max-width:100%}</style>${source}`
}

type HtmlCodePreviewProps = {
  code: string
}

export function HtmlCodePreview(props: HtmlCodePreviewProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button
        aria-label={t('Preview HTML')}
        onClick={() => setOpen(true)}
        size='sm'
        type='button'
        variant='ghost'
      >
        <EyeIcon aria-hidden className='size-4' />
        {t('Preview')}
      </Button>
      <Dialog
        contentClassName='h-[85vh] sm:max-w-5xl'
        contentHeight='calc(85vh - 7rem)'
        onOpenChange={setOpen}
        open={open}
        title={t('Preview')}
      >
        {open && (
          <WebPreview className='h-[min(65dvh,720px)] overflow-hidden bg-white'>
            <WebPreviewBody
              tabIndex={-1}
              sandbox=''
              referrerPolicy='no-referrer'
              srcDoc={previewDocument(props.code)}
            />
          </WebPreview>
        )}
      </Dialog>
    </>
  )
}
