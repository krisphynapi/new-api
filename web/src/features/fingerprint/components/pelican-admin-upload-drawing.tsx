import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  FileCode2,
  Shuffle,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import { getFingerprintCatalog } from '../api'
import {
  getPelicanSettings,
  pickPelicanRandomPrompt,
  uploadPelicanDrawing,
} from '../pelican-api'

const MAX_SVG_BYTES = 1024 * 1024

function cleanSVGText(input: string): string {
  const trimmed = input.trim()
  const fenced = trimmed.match(/^```(?:svg|xml)?\s*([\s\S]*?)\s*```$/i)
  return (fenced ? fenced[1] : trimmed).trim()
}

function isSVGLike(input: string): boolean {
  const lower = input.toLowerCase()
  return lower.includes('<svg') && lower.includes('</svg>')
}

export function PelicanAdminUploadDrawing() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [open, setOpen] = useState(true)
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [promptTitle, setPromptTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [svg, setSvg] = useState('')
  const [inputMode, setInputMode] = useState<'file' | 'code'>('file')
  const [codeInput, setCodeInput] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileSize, setFileSize] = useState(0)
  const [fileError, setFileError] = useState('')
  const [dragging, setDragging] = useState(false)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const settingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'settings'],
    queryFn: getPelicanSettings,
    staleTime: 30_000,
  })

  const groups = catalogQuery.data ?? []
  const models = useMemo(
    () => groups.find((item) => item.group === group)?.models ?? [],
    [group, groups]
  )

  useEffect(() => {
    if (group || groups.length === 0) return
    const preferred = settingsQuery.data?.targets?.[0]
    if (preferred && groups.some((item) => item.group === preferred.group)) {
      setGroup(preferred.group)
      return
    }
    setGroup(groups[0].group)
  }, [group, groups, settingsQuery.data])

  useEffect(() => {
    if (!group) return
    if (models.length === 0) {
      setModel('')
      return
    }
    if (model && models.includes(model)) return
    const preferred = settingsQuery.data?.targets?.find(
      (item) => item.group === group
    )?.model
    if (preferred && models.includes(preferred)) {
      setModel(preferred)
      return
    }
    setModel(models[0])
  }, [group, model, models, settingsQuery.data])

  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))
  const modelOptions = models.map((item) => ({ value: item, label: item }))

  const applyFile = async (file: File) => {
    setFileError('')
    if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') {
      setFileError(t('Please choose an SVG file'))
      return
    }
    if (file.size > MAX_SVG_BYTES) {
      setFileError(t('File must be under 1 MB'))
      return
    }
    const text = cleanSVGText(await file.text())
    if (!isSVGLike(text)) {
      setFileError(t('Invalid SVG'))
      return
    }
    setSvg(text)
    setFileName(file.name)
    setFileSize(file.size)
  }

  const applyPastedSVG = (text: string) => {
    const cleaned = cleanSVGText(text)
    setInputMode('code')
    setCodeInput(cleaned)
    if (!isSVGLike(cleaned)) {
      setFileError(t('Invalid SVG'))
      return
    }
    if (new Blob([cleaned]).size > MAX_SVG_BYTES) {
      setFileError(t('File must be under 1 MB'))
      return
    }
    setFileError('')
    setSvg(cleaned)
    setFileName('pasted.svg')
    setFileSize(new Blob([cleaned]).size)
  }

  const handleCodeChange = (value: string) => {
    setCodeInput(value)
    const cleaned = cleanSVGText(value)
    if (!cleaned) {
      setSvg('')
      setFileName('')
      setFileSize(0)
      setFileError('')
      return
    }
    if (!isSVGLike(cleaned)) {
      setSvg('')
      setFileName('')
      setFileSize(0)
      return
    }
    if (new Blob([cleaned]).size > MAX_SVG_BYTES) {
      setSvg('')
      setFileName('')
      setFileSize(0)
      setFileError(t('File must be under 1 MB'))
      return
    }
    setFileError('')
    setSvg(cleaned)
    setFileName('pasted.svg')
    setFileSize(new Blob([cleaned]).size)
  }

  const switchInputMode = (mode: 'file' | 'code') => {
    setInputMode(mode)
    setFileError('')
    if (mode === 'code' && !codeInput && svg) {
      setCodeInput(svg)
    }
  }

  const clearFile = () => {
    setSvg('')
    setCodeInput('')
    setFileName('')
    setFileSize(0)
    setFileError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const randomMutation = useMutation({
    mutationFn: pickPelicanRandomPrompt,
    onSuccess: (picked) => {
      setPromptTitle(picked.title)
      setPrompt(picked.prompt)
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error
          ? error.message
          : t('Failed to load random prompt')
      )
    },
  })

  const uploadMutation = useMutation({
    mutationFn: () =>
      uploadPelicanDrawing({
        group,
        model,
        model_display: model,
        prompt_title: promptTitle,
        prompt,
        svg,
      }),
    onSuccess: () => {
      toast.success(t('SVG uploaded'))
      setPromptTitle('')
      setPrompt('')
      clearFile()
      setOpen(false)
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'drawings'],
      })
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'groups'] })
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'group-drawings'],
      })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to upload SVG')
      )
    },
  })

  const handleSubmit = () => {
    if (!group || !model) {
      toast.error(t('Please select a group and model'))
      return
    }
    if (!svg) {
      setFileError(t('Please upload a file or paste SVG code'))
      return
    }
    uploadMutation.mutate()
  }

  return (
    <div className='bg-muted/20 overflow-hidden rounded-xl border'>
      <button
        type='button'
        className='hover:bg-muted/40 flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors'
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <div className='flex min-w-0 items-center gap-2.5'>
          <span className='bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg'>
            <UploadCloud className='size-4' />
          </span>
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <p className='text-sm font-semibold'>{t('Upload SVG')}</p>
              <Badge variant='secondary' className='h-5 px-1.5 text-[10px]'>
                {t('Manual')}
              </Badge>
            </div>
            <p className='text-muted-foreground mt-0.5 truncate text-xs'>
              {t(
                'Upload an external SVG file or paste SVG code without calling upstream.'
              )}
            </p>
          </div>
        </div>
        <ChevronDown
          className={cn(
            'text-muted-foreground size-4 shrink-0 transition-transform',
            open && 'rotate-180'
          )}
        />
      </button>

      {open ? (
        <div className='bg-background space-y-4 border-t px-3.5 py-4'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label>{t('Group')}</Label>
              <Combobox
                options={groupOptions}
                value={group}
                onValueChange={(value) => setGroup(value ?? '')}
                placeholder={t('Group')}
                emptyText={t('No group found.')}
                className='h-9 w-full'
              />
            </div>
            <div className='space-y-1.5'>
              <Label>{t('Model')}</Label>
              <Combobox
                options={modelOptions}
                value={model}
                onValueChange={(value) => setModel(value ?? '')}
                placeholder={t('Model')}
                emptyText={t('No model found.')}
                className='h-9 w-full'
              />
            </div>
          </div>

          <div className='rounded-lg border p-3'>
            <div className='mb-2.5 flex flex-wrap items-center justify-between gap-2'>
              <div>
                <p className='text-sm font-medium'>{t('Random prompt')}</p>
                <p className='text-muted-foreground mt-0.5 text-xs'>
                  {t('Pick from the prompt pools, then edit if needed.')}
                </p>
              </div>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => randomMutation.mutate()}
                disabled={randomMutation.isPending}
              >
                {randomMutation.isPending ? (
                  <Spinner className='size-3.5' />
                ) : (
                  <Shuffle className='size-3.5' />
                )}
                {t('Pick random prompt')}
              </Button>
            </div>
            <div className='space-y-2'>
              <Input
                value={promptTitle}
                onChange={(event) => setPromptTitle(event.target.value)}
                placeholder={t('Prompt title')}
                maxLength={120}
              />
              <Textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={t(
                  'The prompt used for this drawing. Click “Pick random prompt” to fill it from the pool.'
                )}
                maxLength={8000}
                className='max-h-32 min-h-20 resize-y'
              />
            </div>
          </div>

          <div className='space-y-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <Label>{t('SVG')}</Label>
              <div className='bg-muted inline-flex rounded-lg p-0.5'>
                <button
                  type='button'
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                    inputMode === 'file'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => switchInputMode('file')}
                >
                  <Upload className='size-3.5' />
                  {t('Upload file')}
                </button>
                <button
                  type='button'
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                    inputMode === 'code'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => switchInputMode('code')}
                >
                  <FileCode2 className='size-3.5' />
                  {t('Paste SVG code')}
                </button>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type='file'
              accept='.svg,image/svg+xml'
              className='hidden'
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void applyFile(file)
              }}
            />
            {inputMode === 'code' ? (
              <Textarea
                value={codeInput}
                onChange={(event) => handleCodeChange(event.target.value)}
                placeholder={
                  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900">...</svg>'
                }
                spellCheck={false}
                className='max-h-72 min-h-40 resize-y font-mono text-xs leading-relaxed'
              />
            ) : null}
            {inputMode === 'code' && !svg ? (
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Paste complete SVG code here. A preview appears automatically.'
                )}
              </p>
            ) : null}
            {svg ? (
              <div className='flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center'>
                <div className='bg-muted/30 flex h-32 w-full shrink-0 items-center justify-center overflow-hidden rounded-md border p-2 sm:h-28 sm:w-44'>
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
                    alt={t('SVG preview')}
                    className='h-full w-full object-contain'
                  />
                </div>
                <div className='flex min-w-0 flex-1 items-start justify-between gap-2'>
                  <div className='min-w-0'>
                    <p className='flex items-center gap-1.5 text-sm font-medium'>
                      <FileCode2 className='size-4 shrink-0' />
                      <span className='truncate'>
                        {fileName || 'drawing.svg'}
                      </span>
                    </p>
                    <p className='text-muted-foreground mt-1 text-xs tabular-nums'>
                      {(fileSize / 1024).toFixed(1)} KB ·{' '}
                      {t('SVG ready to upload')}
                    </p>
                    {inputMode === 'file' ? (
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        className='mt-2 h-7'
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className='size-3.5' />
                        {t('Replace file')}
                      </Button>
                    ) : null}
                  </div>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Remove file')}
                    title={t('Remove file')}
                    onClick={clearFile}
                  >
                    <X className='size-4' />
                  </Button>
                </div>
              </div>
            ) : inputMode === 'file' ? (
              <button
                type='button'
                className={cn(
                  'hover:bg-muted/30 focus-visible:ring-ring flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-center transition-colors focus-visible:ring-2 focus-visible:outline-none',
                  dragging && 'border-primary bg-primary/5'
                )}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragging(false)
                  const file = event.dataTransfer.files?.[0]
                  if (file) void applyFile(file)
                }}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text')
                  if (text) {
                    event.preventDefault()
                    applyPastedSVG(text)
                  }
                }}
              >
                <UploadCloud className='text-muted-foreground size-5' />
                <span className='text-sm font-medium'>
                  {t('Drop an SVG here, or click to choose a file')}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {t(
                    'You can also paste SVG code. Only .svg files, up to 1 MB.'
                  )}
                </span>
              </button>
            ) : null}
            {fileError ? (
              <p className='text-destructive text-xs'>{fileError}</p>
            ) : null}
          </div>

          <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
            <p className='text-muted-foreground text-xs'>
              {t('Uploading only saves the SVG and does not call any model.')}
            </p>
            <Button
              type='button'
              onClick={handleSubmit}
              disabled={uploadMutation.isPending || !group || !model || !svg}
            >
              {uploadMutation.isPending ? (
                <Spinner className='size-3.5' />
              ) : (
                <UploadCloud className='size-4' />
              )}
              {t('Upload to gallery')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
