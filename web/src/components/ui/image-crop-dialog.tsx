import { Loader2, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export type CropRatio = '1:1' | '4:3' | '16:9'

const RATIO_VALUES: Record<CropRatio, number> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
}

/**
 * 通用图片裁剪弹窗：固定裁剪框 + 拖动图片 + 缩放，输出 JPEG/PNG Blob。
 * 上传组件拿到 Blob 后再走原有上传接口，站点任何图片上传点都能复用。
 */
export function ImageCropDialog(props: {
  open: boolean
  file: File | null
  ratio?: CropRatio
  onCancel: () => void
  onCropped: (blob: Blob) => void
}) {
  const { t } = useTranslation()
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [url, setUrl] = useState('')
  const [ratio, setRatio] = useState<CropRatio>(props.ratio ?? '1:1')
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  useEffect(() => {
    if (!props.file) return
    const objectUrl = URL.createObjectURL(props.file)
    setUrl(objectUrl)
    setReady(false)
    setScale(1)
    setOffset({ x: 0, y: 0 })
    return () => URL.revokeObjectURL(objectUrl)
  }, [props.file])

  const stageSize = () => {
    const stage = stageRef.current
    if (!stage) return { w: 0, h: 0 }
    return { w: stage.clientWidth, h: stage.clientHeight }
  }

  const cropBox = () => {
    const { w, h } = stageSize()
    const aspect = RATIO_VALUES[ratio]
    let cw = Math.min(w * 0.82, h * 0.82 * aspect)
    let ch = cw / aspect
    if (ch > h * 0.82) {
      ch = h * 0.82
      cw = ch * aspect
    }
    return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch }
  }

  const drawBox = () => {
    const img = imgRef.current
    const box = cropBox()
    if (!img || !img.naturalWidth) return null
    const base = Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight)
    const drawScale = base * scale
    const drawW = img.naturalWidth * drawScale
    const drawH = img.naturalHeight * drawScale
    const dx = box.x + (box.w - drawW) / 2 + offset.x
    const dy = box.y + (box.h - drawH) / 2 + offset.y
    return { box, img, drawScale, drawW, drawH, dx, dy }
  }

  const confirm = async () => {
    const state = drawBox()
    if (!state) return
    setBusy(true)
    try {
      const { box, img, drawScale, dx, dy } = state
      const outW = ratio === '16:9' ? 1280 : ratio === '4:3' ? 1024 : 800
      const outH = Math.round(outW / RATIO_VALUES[ratio])
      const canvas = document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('canvas unavailable')
      let sx = (box.x - dx) / drawScale
      let sy = (box.y - dy) / drawScale
      let sw = box.w / drawScale
      let sh = box.h / drawScale
      sx = Math.max(0, Math.min(sx, img.naturalWidth - 1))
      sy = Math.max(0, Math.min(sy, img.naturalHeight - 1))
      sw = Math.min(sw, img.naturalWidth - sx)
      sh = Math.min(sh, img.naturalHeight - sy)
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
      )
      if (!blob) throw new Error('crop failed')
      props.onCropped(blob)
    } finally {
      setBusy(false)
    }
  }

  const box = cropBox()

  return (
    <Dialog open={props.open} onOpenChange={(v) => !v && props.onCancel()}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle className='text-base'>{t('Crop image')}</DialogTitle>
          <DialogDescription className='text-xs'>
            {t('Drag the image to choose the visible area, then confirm to upload')}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-col gap-2'>
          <div
            ref={stageRef}
            className='bg-muted/40 relative h-72 w-full overflow-hidden rounded-lg border select-none'
            onPointerDown={(e) => {
              dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!dragRef.current) return
              setOffset({
                x: dragRef.current.ox + (e.clientX - dragRef.current.x),
                y: dragRef.current.oy + (e.clientY - dragRef.current.y),
              })
            }}
            onPointerUp={() => {
              dragRef.current = null
            }}
          >
            {url ? (
              <img
                src={url}
                alt=''
                ref={(el) => {
                  imgRef.current = el
                  if (el && el.complete) setReady(true)
                }}
                onLoad={() => setReady(true)}
                draggable={false}
                className='absolute origin-center'
                style={
                  ready && imgRef.current
                    ? (() => {
                        const base = Math.max(
                          box.w / imgRef.current.naturalWidth,
                          box.h / imgRef.current.naturalHeight
                        )
                        const s = base * scale
                        return {
                          width: imgRef.current.naturalWidth * s,
                          height: imgRef.current.naturalHeight * s,
                          left: box.x + (box.w - imgRef.current.naturalWidth * s) / 2 + offset.x,
                          top: box.y + (box.h - imgRef.current.naturalHeight * s) / 2 + offset.y,
                        }
                      })()
                    : { opacity: 0 }
                }
              />
            ) : null}
            <div
              className='pointer-events-none absolute border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]'
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            >
              <div className='absolute inset-0 grid grid-cols-3 grid-rows-3'>
                {Array.from({ length: 9 }).map((_, i) => (
                  <div key={i} className='border border-white/25' />
                ))}
              </div>
            </div>
          </div>
          <div className='flex items-center justify-between gap-2'>
            <div className='flex items-center gap-1'>
              {(['1:1', '4:3', '16:9'] as CropRatio[]).map((item) => (
                <button
                  key={item}
                  type='button'
                  onClick={() => {
                    setRatio(item)
                    setScale(1)
                    setOffset({ x: 0, y: 0 })
                  }}
                  className={
                    ratio === item
                      ? 'bg-primary text-primary-foreground rounded-full px-2.5 py-1 text-[11px]'
                      : 'border-border rounded-full border px-2.5 py-1 text-[11px]'
                  }
                >
                  {item}
                </button>
              ))}
            </div>
            <div className='flex items-center gap-2'>
              <span className='text-muted-foreground text-[11px]'>{t('Zoom')}</span>
              <input
                type='range'
                min={1}
                max={3}
                step={0.05}
                value={scale}
                onChange={(e) => setScale(Number(e.target.value))}
                className='w-28'
              />
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='size-7'
                onClick={() => {
                  setScale(1)
                  setOffset({ x: 0, y: 0 })
                }}
              >
                <RotateCcw className='size-3.5' />
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter className='gap-2'>
          <Button variant='outline' onClick={props.onCancel}>
            {t('Cancel')}
          </Button>
          <Button disabled={!ready || busy} onClick={() => void confirm()} className='gap-1.5'>
            {busy ? <Loader2 className='size-4 animate-spin' /> : null}
            {t('Crop and upload')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
