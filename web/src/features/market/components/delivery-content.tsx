import { Copy, Download, FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type DeliveryItemValue = {
  content?: string
  images?: string[]
  files?: Array<{ name: string; size: number; download_url: string }>
  revoked?: boolean
}

function formatFileSize(size: number): string {
  if (!size) return '0 B'
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${size} B`
}

/** 统一的订单发货内容渲染：文字、图片、附件都能直接看/下载。 */
export function DeliveryContentView(props: { item: DeliveryItemValue; compact?: boolean }) {
  const { t } = useTranslation()
  const item = props.item
  const copy = async () => {
    if (!item.content) return
    try {
      await navigator.clipboard.writeText(item.content)
      toast.success(t('Copied'))
    } catch {
      toast.error(t('Copy failed'))
    }
  }

  if (item.revoked) {
    return <span className='text-muted-foreground text-xs'>{t('Revoked content')}</span>
  }

  return (
    <div className='flex w-full min-w-0 flex-col gap-2'>
      {item.content ? (
        <div className='bg-muted/40 flex items-start justify-between gap-2 rounded-md border px-2.5 py-2'>
          <span className='font-mono text-xs break-all whitespace-pre-wrap'>{item.content}</span>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-6 shrink-0'
            onClick={() => void copy()}
          >
            <Copy className='size-3.5' />
          </Button>
        </div>
      ) : null}

      {item.images && item.images.length > 0 ? (
        <div className={cn('grid gap-2', props.compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3')}>
          {item.images.map((url, index) => (
            <a
              key={`${url}-${index}`}
              href={url}
              target='_blank'
              rel='noreferrer'
              className='bg-muted block overflow-hidden rounded-md border transition-opacity hover:opacity-90'
            >
              <img
                src={url}
                alt={t('Delivery image {{n}}', { n: index + 1 })}
                loading='lazy'
                className='aspect-[4/3] w-full object-cover'
              />
            </a>
          ))}
        </div>
      ) : null}

      {item.files && item.files.length > 0 ? (
        <div className='flex flex-col gap-1.5'>
          {item.files.map((file, index) => (
            <div
              key={`${file.download_url}-${index}`}
              className='bg-muted/40 flex items-center gap-2 rounded-md border px-2 py-1.5'
            >
              <FileText className='text-muted-foreground size-3.5 shrink-0' />
              <span className='min-w-0 flex-1 truncate text-xs'>{file.name}</span>
              <span className='text-muted-foreground shrink-0 font-mono text-[10px]'>
                {formatFileSize(file.size)}
              </span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-6 shrink-0 gap-1 px-1.5 text-[10px]'
                onClick={() => window.open(file.download_url, '_blank', 'noopener')}
              >
                <Download className='size-3' />
                {t('Download')}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
