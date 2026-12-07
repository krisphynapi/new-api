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
import type { ChangeEvent, ReactElement, ReactNode } from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  Bot,
  Bug,
  Check,
  CircleHelp,
  Clock3,
  Code2,
  CreditCard,
  FileText,
  ImagePlus,
  Lightbulb,
  Link2,
  Loader2,
  MessageSquareWarning,
  Paperclip,
  Send,
  Sparkles,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'

import { DateTimePicker } from '@/components/datetime-picker'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import { ImageCropDialog } from '@/components/ui/image-crop-dialog'
import { uploadTicketImage, type TicketCategory } from '../api'
import { TICKET_CATEGORY_LABELS } from '../constants'

const MAX_IMAGES = 3
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

const CATEGORY_ICONS: Record<TicketCategory, LucideIcon> = {
  billing: CreditCard,
  account: UserRound,
  api: Code2,
  model: Sparkles,
  feature: Lightbulb,
  bug: Bug,
  complaint: MessageSquareWarning,
  other: CircleHelp,
}

type TicketCreateDialogProps = {
  /** 触发按钮，交给 base-ui DialogTrigger 声明式接管点击/键盘/焦点/可访问性。 */
  trigger: ReactElement
  open: boolean
  onOpenChange: (open: boolean) => void
  subject: string
  category: TicketCategory
  content: string
  requestId: string
  occurredAt?: Date
  images: string[]
  askBot: boolean
  onSubjectChange: (value: string) => void
  onCategoryChange: (value: TicketCategory) => void
  onContentChange: (value: string) => void
  onRequestIdChange: (value: string) => void
  onOccurredAtChange: (value: Date | undefined) => void
  onImagesChange: (value: string[]) => void
  onAskBotChange: (value: boolean) => void
  onSubmit: () => void
  submitting: boolean
}

function FieldShell({
  icon: Icon,
  label,
  hint,
  children,
}: {
  icon: LucideIcon
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-2'>
        <Icon className='text-primary size-3.5' aria-hidden='true' />
        <span className='text-foreground text-xs font-semibold'>{label}</span>
        {hint ? (
          <span className='text-muted-foreground text-[11px] font-normal'>
            {hint}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  )
}

export function TicketCreateDialog(props: TicketCreateDialogProps) {
  const { t } = useTranslation()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [cropFile, setCropFile] = useState<File | null>(null)
  const canSubmit =
    props.subject.trim().length > 0 && props.content.trim().length > 0

  const upload = async (file: File) => {
    setUploading(true)
    try {
      const { url } = await uploadTicketImage(file)
      props.onImagesChange([...props.images, url])
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Failed to upload image')
      )
    } finally {
      setUploading(false)
    }
  }

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!/^image\/(png|jpeg|gif)$/.test(file.type)) {
      toast.error(t('Only PNG / JPG / GIF images are supported'))
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(t('Image must be smaller than 5MB'))
      return
    }
    if (props.images.length >= MAX_IMAGES) {
      toast.error(t('You can attach at most 3 images'))
      return
    }
    // GIF 裁成静态图会丢动画，直接原样上传；截图先裁掉无关区域再上传。
    if (file.type === 'image/gif') {
      void upload(file)
      return
    }
    setCropFile(file)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogTrigger render={props.trigger} />
      <DialogContent className='max-h-[88vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='border-b pb-4 text-left'>
          <div className='bg-primary/10 text-primary mb-2 flex size-9 items-center justify-center rounded-xl'>
            <MessageSquareWarning className='size-5' />
          </div>
          <DialogTitle className='text-lg'>{t('Create ticket')}</DialogTitle>
          <DialogDescription className='leading-relaxed'>
            {t(
              'Describe the problem and the support team will follow up. You can also ask the support bot first.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-5 py-1'>
          <FieldShell icon={FileText} label={t('Subject')}>
            <Input
              value={props.subject}
              onChange={(event) => props.onSubjectChange(event.target.value)}
              placeholder={t('Summarize the issue in one line')}
              maxLength={200}
              className='h-10'
            />
          </FieldShell>

          <FieldShell icon={CircleHelp} label={t('Category')}>
            <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
              {(Object.keys(TICKET_CATEGORY_LABELS) as TicketCategory[]).map(
                (value) => {
                  const Icon = CATEGORY_ICONS[value]
                  const active = props.category === value
                  return (
                    <button
                      key={value}
                      type='button'
                      onClick={() => props.onCategoryChange(value)}
                      aria-pressed={active}
                      className={cn(
                        'relative flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-center text-[11px] font-medium transition-all',
                        active
                          ? 'border-primary bg-primary/10 text-primary shadow-sm'
                          : 'border-border bg-background text-muted-foreground hover:border-primary/40 hover:bg-accent'
                      )}
                    >
                      {active ? (
                        <span className='bg-primary absolute top-1.5 right-1.5 flex size-3.5 items-center justify-center rounded-full text-white'>
                          <Check className='size-2.5' strokeWidth={3} />
                        </span>
                      ) : null}
                      <Icon className='size-5' strokeWidth={1.8} />
                      <span className='leading-tight'>
                        {t(TICKET_CATEGORY_LABELS[value])}
                      </span>
                    </button>
                  )
                }
              )}
            </div>
          </FieldShell>

          <FieldShell icon={FileText} label={t('Details')}>
            <Textarea
              rows={5}
              value={props.content}
              onChange={(event) => props.onContentChange(event.target.value)}
              placeholder={t(
                'Include error codes, request IDs, and when it happened so we can find it faster.'
              )}
              className='resize-y text-sm'
            />
          </FieldShell>

          <div className='grid gap-5 sm:grid-cols-2'>
            <FieldShell icon={Clock3} label={t('Occurred at (optional)')}>
              <DateTimePicker
                value={props.occurredAt}
                onChange={props.onOccurredAtChange}
                placeholder={t('Select when the issue happened')}
              />
            </FieldShell>
            <FieldShell icon={Link2} label={t('Request ID (optional)')}>
              <Input
                value={props.requestId}
                onChange={(event) => props.onRequestIdChange(event.target.value)}
                placeholder={t('The request id shown in your logs')}
              />
            </FieldShell>
          </div>

          <FieldShell icon={Paperclip} label={t('Attachments (optional)')}>
            <div className='flex flex-wrap items-start gap-2'>
              {props.images.map((url, index) => (
                <div key={url + index} className='relative'>
                  <img
                    src={url}
                    alt='attachment'
                    className='size-20 rounded-lg border object-cover'
                  />
                  <button
                    type='button'
                    aria-label={t('Remove image')}
                    onClick={() =>
                      props.onImagesChange(
                        props.images.filter((_, i) => i !== index)
                      )
                    }
                    className='bg-destructive text-destructive-foreground absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full shadow-sm transition-opacity'
                  >
                    <X className='size-3' />
                  </button>
                </div>
              ))}
              {props.images.length < MAX_IMAGES ? (
                <button
                  type='button'
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className='border-border bg-background hover:border-primary/40 hover:bg-accent flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-[10px] text-muted-foreground transition'
                >
                  {uploading ? (
                    <Loader2 className='size-5 animate-spin' />
                  ) : (
                    <ImagePlus className='size-5' />
                  )}
                  <span>{uploading ? t('Uploading...') : t('Add image')}</span>
                </button>
              ) : null}
              <input
                ref={fileRef}
                type='file'
                accept='image/png,image/jpeg,image/gif'
                className='hidden'
                onChange={handleFile}
              />
            </div>
            <span className='text-muted-foreground mt-1.5 block text-[11px]'>
              {t('Up to 3 images, 5MB each')}
            </span>
          </FieldShell>

          <label className='bg-muted/40 flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3'>
            <span className='flex items-start gap-3'>
              <Bot className='text-primary mt-0.5 size-4 shrink-0' />
              <span className='flex flex-col gap-0.5'>
                <span className='text-foreground text-xs font-semibold'>
                  {t('Ask the support bot')}
                </span>
                <span className='text-muted-foreground text-[11px]'>
                  {t(
                    'The bot answers from the knowledge base before a human replies.'
                  )}
                </span>
              </span>
            </span>
            <Switch
              checked={props.askBot}
              onCheckedChange={props.onAskBotChange}
            />
          </label>
        </div>

        <DialogFooter className='border-t pt-4'>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={props.onSubmit}
            disabled={!canSubmit || props.submitting}
          >
            <Send data-icon='inline-start' className='size-3.5' />
            {props.submitting ? t('Creating…') : t('Create ticket')}
          </Button>
        </DialogFooter>
      </DialogContent>
      <ImageCropDialog
        open={Boolean(cropFile)}
        file={cropFile}
        ratio='4:3'
        onCancel={() => setCropFile(null)}
        onCropped={(blob) => {
          const base = cropFile?.name?.replace(/\.\w+$/, '') || 'ticket'
          const file = new File([blob], `${base}.jpg`, { type: 'image/jpeg' })
          setCropFile(null)
          void upload(file)
        }}
      />
    </Dialog>
  )
}
