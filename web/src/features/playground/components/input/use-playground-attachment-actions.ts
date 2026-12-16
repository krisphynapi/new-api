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
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { usePromptInputAttachments } from '@/components/ai-elements/prompt-input'

export function usePlaygroundAttachmentActions() {
  const { t } = useTranslation()
  const attachments = usePromptInputAttachments()

  const captureScreen = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error(t('Screen capture is not available in this browser.'))
      return
    }

    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        audio: false,
        video: true,
      })
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve()
        video.onerror = () => reject(new Error('Screen capture failed'))
      })
      await video.play()

      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d')
      if (!context || canvas.width === 0 || canvas.height === 0) {
        throw new Error('Screen capture failed')
      }
      context.drawImage(video, 0, 0)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => {
          if (result) resolve(result)
          else reject(new Error('Screen capture failed'))
        }, 'image/png')
      })
      attachments.add([new File([blob], 'screenshot.png', { type: 'image/png' })])
    } catch {
      toast.error(t('Unable to capture the selected screen.'))
    } finally {
      for (const track of stream?.getTracks() ?? []) track.stop()
    }
  }, [attachments, t])

  const handleAttachmentAction = useCallback(
    (action: string) => {
      if (action === 'upload-file') {
        attachments.openFileDialog()
        return
      }
      if (action === 'take-photo') {
        attachments.openFileDialog({ accept: 'image/*', capture: 'environment' })
        return
      }
      if (action === 'take-screenshot') {
        void captureScreen()
        return
      }
      attachments.openFileDialog({ accept: 'image/*' })
    },
    [attachments, captureScreen]
  )

  return handleAttachmentAction
}
