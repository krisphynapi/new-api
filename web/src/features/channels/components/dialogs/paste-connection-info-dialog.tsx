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
import { ClipboardPaste } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { parseChannelConnectionInfo } from '@/lib/channel-connection-info'

interface PasteConnectionInfoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  seed?: string
  onFill: (key: string, url: string) => void
}

/**
 * Manual fallback for "Paste Connection Info". Browsers regularly refuse
 * navigator.clipboard.readText() (no permission, insecure context, embedded
 * webview), so this dialog lets the user paste the connection info by hand.
 */
export function PasteConnectionInfoDialog({
  open,
  onOpenChange,
  seed = '',
  onFill,
}: PasteConnectionInfoDialogProps) {
  const { t } = useTranslation()
  const [text, setText] = useState(seed)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (open) {
      setText(seed)
      setError(false)
    }
  }, [open, seed])

  const handleFill = () => {
    const parsed = parseChannelConnectionInfo(text)
    if (!parsed) {
      setError(true)
      return
    }
    onFill(parsed.key, parsed.url)
    onOpenChange(false)
  }

  const handleReadClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      setText(clip)
      setError(false)
    } catch {
      setError(true)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <>
          <ClipboardPaste className='h-5 w-5' />
          {t('Paste connection info')}
        </>
      }
      titleClassName='flex items-center gap-2'
      contentHeight='auto'
      bodyClassName='space-y-3'
      footer={
        <>
          <Button
            type='button'
            variant='ghost'
            onClick={handleReadClipboard}
          >
            {t('Read from clipboard')}
          </Button>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={!text.trim()}
            onClick={handleFill}
          >
            {t('Fill in')}
          </Button>
        </>
      }
    >
      <p className='text-muted-foreground text-sm'>
        {t(
          'This browser blocked clipboard access. Paste the connection info below and click Fill in.'
        )}
      </p>
      <Textarea
        autoFocus
        rows={6}
        value={text}
        placeholder={t('Paste the connection info here')}
        onChange={(event) => {
          setText(event.target.value)
          if (error) setError(false)
        }}
        className='font-mono text-xs'
      />
      {error ? (
        <p className='text-destructive text-xs'>
          {t('Could not recognize the pasted connection info')}
        </p>
      ) : null}
    </Dialog>
  )
}
