import { Copy, Download, FileText } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

export type DeliveryFileValue = {
  name: string
  size: number
  download_url: string
}

export type DeliveryItemValue = {
  id?: number
  content?: string
  images?: string[]
  files?: DeliveryFileValue[]
  revoked?: boolean
}

function formatFileSize(size: number): string {
  if (!size) return '0 B'
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${size} B`
}

/** 统一的订单发货内容渲染：文字、图片、附件都能直接看/下载。 */
export function DeliveryContentView(props: {
  item: DeliveryItemValue
  compact?: boolean
  /** 下载链接过期（403）时重新获取订单详情并返回新的文件链接。 */
  resolveDownloadUrl?: (
    file: DeliveryFileValue,
    index: number
  ) => Promise<string | undefined>
}) {
  const { t } = useTranslation()
  const [downloading, setDownloading] = useState<number | null>(null)
  const item = props.item

  const fetchBlob = async (url: string): Promise<Blob> => {
    const res = await api.get<Blob>(url, {
      responseType: 'blob',
      skipErrorHandler: true,
    })
    return res.data
  }

  const saveBlob = (blob: Blob, name: string) => {
    const href = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = href
    anchor.download = name || 'download'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(href), 1_000)
  }

  const downloadFile = async (file: DeliveryFileValue, index: number) => {
    if (downloading !== null) return
    setDownloading(index)
    try {
      let blob: Blob
      try {
        blob = await fetchBlob(file.download_url)
      } catch (error) {
        const status = (error as { response?: { status?: number } }).response
          ?.status
        const freshUrl =
          status === 403 && props.resolveDownloadUrl
            ? await props.resolveDownloadUrl(file, index)
            : undefined
        if (!freshUrl) throw error
        blob = await fetchBlob(freshUrl)
      }
      saveBlob(blob, file.name)
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? `${t('Download failed')}: ${error.message}`
          : t('Download failed')
      )
    } finally {
      setDownloading(null)
    }
  }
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
    return (
      <span className='text-muted-foreground text-xs'>
        {t('Revoked content')}
      </span>
    )
  }

  return (
    <div className='flex w-full min-w-0 flex-col gap-2'>
      {item.content ? (
        <div className='bg-muted/40 flex min-w-0 items-start justify-between gap-2 rounded-md border px-2.5 py-2'>
          <span className='min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap'>
            {item.content}
          </span>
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
        <div
          className={cn(
            'grid gap-2',
            props.compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'
          )}
        >
          {item.images.map((url, index) => (
            <a
              key={`${url}-${index}`}
              href={url}
              target='_blank'
              rel='noreferrer'
              className='bg-muted block min-w-0 overflow-hidden rounded-md border transition-opacity hover:opacity-90'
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
              className='bg-muted/40 flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5'
            >
              <FileText className='text-muted-foreground size-3.5 shrink-0' />
              <span className='min-w-0 flex-1 truncate text-xs'>
                {file.name}
              </span>
              <span className='text-muted-foreground shrink-0 font-mono text-[10px]'>
                {formatFileSize(file.size)}
              </span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-6 shrink-0 gap-1 px-1.5 text-[10px]'
                disabled={downloading !== null}
                onClick={() => void downloadFile(file, index)}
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
