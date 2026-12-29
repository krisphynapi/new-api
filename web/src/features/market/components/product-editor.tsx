/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { FileUp, Loader2, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  createMarketProduct,
  createSellerProduct,
  importMarketStock,
  importSellerStock,
  updateMarketProduct,
  updateSellerProduct,
  uploadMarketFile,
  type MarketAdminProduct,
} from '../api'
import { cloverInput, quotaFromClover } from '../format'
import {
  CoverPicker,
  GalleryEditor,
  ImageUploadButton,
  type GalleryValueItem,
} from './image-uploader'

type Pair = { k: string; v: string }
type FaqPair = { q: string; a: string }
type DeliveryFile = { key: string; name: string; size: number }

type FormState = {
  name: string
  subtitle: string
  category: string
  priceClover: string
  deliverType: string
  stockMode: string
  quotaPerCode: string
  purchaseLimit: string
  sortOrder: string
  status: number
  visibleGroups: string
  coverUrl: string
  gallery: GalleryValueItem[]
  specs: Pair[]
  faq: FaqPair[]
  description: string
  purchaseNotes: string
  successTips: string
  content: string
  fileKey: string
  fileName: string
  fileSize: number
  remainStock: string
  deliveryImages: string[]
  deliveryFiles: DeliveryFile[]
  testContent: string
  stockText: string
  /** 卖家修改已上架商品时，是否立即下架旧版（默认保留在架）。 */
  offlineOnUpdate: boolean
}

const EMPTY: FormState = {
  name: '',
  subtitle: '',
  category: '',
  priceClover: '0',
  deliverType: 'text',
  stockMode: 'pool',
  quotaPerCode: '0',
  purchaseLimit: '0',
  sortOrder: '0',
  status: 1,
  visibleGroups: '',
  coverUrl: '',
  gallery: [],
  specs: [],
  faq: [],
  description: '',
  purchaseNotes: '',
  successTips: '',
  content: '',
  fileKey: '',
  fileName: '',
  fileSize: 0,
  remainStock: '0',
  deliveryImages: [],
  deliveryFiles: [],
  testContent: '',
  stockText: '',
  offlineOnUpdate: false,
}

function parseStringArray(raw?: string): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : []
  } catch {
    return []
  }
}

function parseFileArray(raw?: string): DeliveryFile[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (x): x is DeliveryFile =>
        x &&
        typeof x.key === 'string' &&
        typeof x.name === 'string' &&
        typeof x.size === 'number'
    )
  } catch {
    return []
  }
}

function parseArray<T>(raw: string, fallback: T[]): T[] {
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length > 0
      ? (parsed as T[])
      : fallback
  } catch {
    return fallback
  }
}

function fromProduct(product: MarketAdminProduct): FormState {
  return {
    ...EMPTY,
    name: product.name,
    subtitle: product.subtitle,
    category: product.category,
    priceClover: cloverInput(product.price_quota),
    deliverType:
      product.deliver_type === 'quota_redemption'
        ? 'text'
        : product.deliver_type,
    stockMode: product.stock_mode,
    quotaPerCode: String(product.quota_per_code),
    purchaseLimit: String(product.purchase_limit),
    sortOrder: String(product.sort_order),
    status: product.status,
    visibleGroups: product.visible_groups,
    coverUrl: product.cover_url,
    gallery: parseArray<GalleryValueItem>(product.gallery, []),
    specs: parseArray<Pair>(product.specs, []),
    faq: parseArray<FaqPair>(product.faq, []),
    description: product.description,
    purchaseNotes: product.purchase_notes,
    successTips: product.success_tips,
    content:
      product.deliver_type === 'bundle' ? (product.delivery_text ?? '') : '',
    fileKey: product.file_key,
    fileName: product.file_name,
    fileSize: product.file_size,
    remainStock: String(product.remain_stock),
    deliveryImages: parseStringArray(product.delivery_images),
    deliveryFiles: parseFileArray(product.delivery_files),
    stockText: '',
  }
}

const selectClass =
  'border-input bg-background focus-visible:border-ring h-8 w-full rounded-md border px-2 text-xs outline-none'

function Field(props: {
  label: string
  hint?: string
  children: React.ReactNode
  wide?: boolean
}) {
  return (
    <div className={cn('flex flex-col gap-1', props.wide && 'sm:col-span-2')}>
      <Label className='text-xs'>{props.label}</Label>
      {props.children}
      {props.hint ? (
        <span className='text-muted-foreground text-[10px]'>{props.hint}</span>
      ) : null}
    </div>
  )
}

export function ProductEditor(props: {
  open: boolean
  product: MarketAdminProduct | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  /** 卖家模式：隐藏官方专属项（私有文件、状态、可见分组），强制填测试卡密。 */
  sellerMode?: boolean
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState<FormState>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [uploadingFile, setUploadingFile] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const stockFileRef = useRef<HTMLInputElement>(null)
  const deliveryFileRef = useRef<HTMLInputElement>(null)
  const [uploadingDeliveryFile, setUploadingDeliveryFile] = useState(false)

  useEffect(() => {
    if (!props.open) return
    setForm(props.product ? fromProduct(props.product) : EMPTY)
  }, [props.open, props.product])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const isEdit = Boolean(props.product)
  const isFile = form.deliverType === 'file'
  const isText = form.deliverType === 'text'
  const isBundle = form.deliverType === 'bundle'
  // 文本 + copyable：同一份卡密/内容复制卖 N 份，库存由卖家直接设置可售份数。
  const isCopyableText = isText && form.stockMode === 'copyable'
  const stockEditable = isBundle || isFile || isCopyableText

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 200 * 1024 * 1024) {
      toast.error(t('File must be under 200MB'))
      return
    }
    setUploadingFile(true)
    try {
      const res = await uploadMarketFile(file)
      setForm((prev) => ({
        ...prev,
        fileKey: res.key,
        fileName: res.name,
        fileSize: res.size,
      }))
      toast.success(t('Uploaded'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Upload failed'))
    } finally {
      setUploadingFile(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const pickDeliveryFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploadingDeliveryFile(true)
    try {
      const uploaded: DeliveryFile[] = []
      for (const file of Array.from(files)) {
        if (file.size > 200 * 1024 * 1024) {
          toast.error(t('{{name}} is over 200MB', { name: file.name }))
          continue
        }
        const res = await uploadMarketFile(file, Boolean(props.sellerMode))
        uploaded.push({ key: res.key, name: res.name, size: res.size })
      }
      if (uploaded.length > 0) {
        setForm((prev) => ({
          ...prev,
          deliveryFiles: [...prev.deliveryFiles, ...uploaded].slice(0, 5),
        }))
        toast.success(t('Uploaded'))
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Upload failed'))
    } finally {
      setUploadingDeliveryFile(false)
      if (deliveryFileRef.current) deliveryFileRef.current.value = ''
    }
  }

  const pickStockFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 4 * 1024 * 1024) {
      toast.error(t('File must be under 4MB'))
      return
    }
    const text = await file.text()
    setForm((prev) => ({
      ...prev,
      stockText: prev.stockText.trim()
        ? `${prev.stockText.trim()}\n${text.trim()}`
        : text.trim(),
    }))
    if (stockFileRef.current) stockFileRef.current.value = ''
  }

  const save = async () => {
    if (!form.name.trim()) {
      toast.error(t('Product name is required'))
      return
    }
    if (
      !/^\d+(\.\d+)?$/.test(form.priceClover) ||
      quotaFromClover(Number(form.priceClover)) <= 0
    ) {
      toast.error(t('Price must be greater than 0'))
      return
    }
    if (props.sellerMode && !isEdit && !form.testContent.trim()) {
      toast.error(t('Test card code is required for review'))
      return
    }
    if (isFile && !form.fileKey) {
      toast.error(t('Please upload the delivery file'))
      return
    }
    if (
      isBundle &&
      !form.content.trim() &&
      form.deliveryImages.length === 0 &&
      form.deliveryFiles.length === 0
    ) {
      toast.error(t('Add text, an image, or a file to the delivery'))
      return
    }
    const payload = {
      name: form.name.trim(),
      subtitle: form.subtitle.trim(),
      category: form.category.trim(),
      price_quota: quotaFromClover(Number(form.priceClover)),
      deliver_type: form.deliverType,
      stock_mode: isFile || isBundle ? 'copyable' : form.stockMode,
      quota_per_code: 0,
      purchase_limit: Number(form.purchaseLimit || 0),
      sort_order: Number(form.sortOrder || 0),
      status: form.status,
      visible_groups: form.visibleGroups.trim(),
      cover_url: form.coverUrl,
      gallery: JSON.stringify(form.gallery),
      specs: JSON.stringify(form.specs.filter((row) => row.k.trim())),
      faq: JSON.stringify(form.faq.filter((row) => row.q.trim())),
      description: form.description,
      purchase_notes: form.purchaseNotes,
      success_tips: form.successTips,
      content: form.content,
      file_key: isFile ? form.fileKey : '',
      file_name: isFile ? form.fileName : '',
      file_size: isFile ? form.fileSize : 0,
      delivery_images:
        form.deliveryImages.length > 0
          ? JSON.stringify(form.deliveryImages)
          : '',
      delivery_files:
        form.deliveryFiles.length > 0 ? JSON.stringify(form.deliveryFiles) : '',
      remain_stock: stockEditable
        ? Number(form.remainStock || 0)
        : props.product
          ? props.product.remain_stock
          : 0,
      test_content: props.sellerMode ? form.testContent.trim() : '',
      offline_on_update: props.sellerMode ? form.offlineOnUpdate : false,
    }
    setSaving(true)
    try {
      let savedId = props.product?.id ?? 0
      if (props.sellerMode) {
        if (isEdit && props.product) {
          await updateSellerProduct(props.product.id, payload)
        } else {
          const created = await createSellerProduct(payload)
          savedId = created?.id ?? 0
        }
      } else if (isEdit && props.product) {
        await updateMarketProduct(props.product.id, payload)
      } else {
        const created = await createMarketProduct(payload)
        savedId = created?.id ?? 0
      }
      const codes = form.stockText.trim()
      if (isText && form.stockMode === 'pool' && codes && savedId > 0) {
        const res = props.sellerMode
          ? await importSellerStock(savedId, codes)
          : await importMarketStock(savedId, codes)
        toast.success(
          t('Imported {{imported}}, duplicated {{duplicated}}', {
            imported: res.imported,
            duplicated: res.duplicated,
          })
        )
      } else {
        toast.success(t('Saved'))
      }
      props.onSaved()
      props.onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Save failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='flex max-h-[92vh] flex-col sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle className='text-base'>
            {isEdit ? t('Edit product') : t('New product')}
          </DialogTitle>
          <DialogDescription className='text-xs'>
            {props.sellerMode
              ? t(
                  'Submitted products are reviewed by admin before going on sale'
                )
              : isEdit
                ? t('Changes take effect immediately')
                : t('Fill in the basics, then publish')}
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue='basic' className='flex min-h-0 flex-1 flex-col'>
          <TabsList
            variant='line'
            className='h-auto w-full shrink-0 justify-start gap-5 overflow-x-auto rounded-none border-b bg-transparent p-0'
          >
            <TabsTrigger
              value='basic'
              className='text-muted-foreground hover:text-foreground data-active:border-foreground data-active:text-foreground dark:text-muted-foreground dark:data-active:text-foreground -mb-px h-8 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 pb-2 text-xs font-medium shadow-none transition-colors after:hidden hover:bg-transparent data-active:bg-transparent dark:data-active:bg-transparent'
            >
              {t('Basic info')}
            </TabsTrigger>
            <TabsTrigger
              value='detail'
              className='text-muted-foreground hover:text-foreground data-active:border-foreground data-active:text-foreground dark:text-muted-foreground dark:data-active:text-foreground -mb-px h-8 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 pb-2 text-xs font-medium shadow-none transition-colors after:hidden hover:bg-transparent data-active:bg-transparent dark:data-active:bg-transparent'
            >
              {t('Description & images')}
            </TabsTrigger>
            <TabsTrigger
              value='deliver'
              className='text-muted-foreground hover:text-foreground data-active:border-foreground data-active:text-foreground dark:text-muted-foreground dark:data-active:text-foreground -mb-px h-8 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 pb-2 text-xs font-medium shadow-none transition-colors after:hidden hover:bg-transparent data-active:bg-transparent dark:data-active:bg-transparent'
            >
              {t('Card codes & delivery')}
            </TabsTrigger>
          </TabsList>

          <div className='min-h-0 flex-1 overflow-y-auto px-0.5'>
            <TabsContent value='basic' className='mt-0'>
              <div className='grid grid-cols-1 gap-3 py-2 sm:grid-cols-2'>
                <Field label={t('Product name')} wide>
                  <Input
                    value={form.name}
                    maxLength={80}
                    onChange={(e) => set('name', e.target.value)}
                    placeholder={t('e.g. Monthly membership code')}
                  />
                </Field>
                <Field label={t('Subtitle')}>
                  <Input
                    value={form.subtitle}
                    maxLength={120}
                    onChange={(e) => set('subtitle', e.target.value)}
                  />
                </Field>
                <Field label={t('Category')}>
                  <Input
                    value={form.category}
                    maxLength={32}
                    onChange={(e) => set('category', e.target.value)}
                  />
                </Field>
                <Field
                  label={t('Price (🍀)')}
                  hint={t('1 🍀 = 1 site credit. Enter a decimal, e.g. 0.05')}
                >
                  <Input
                    value={form.priceClover}
                    inputMode='decimal'
                    onChange={(e) =>
                      set(
                        'priceClover',
                        e.target.value
                          .replace(/[^\d.]/g, '')
                          .replace(/(\..*)\./g, '$1')
                      )
                    }
                  />
                </Field>
                <Field label={t('Cover image')} wide>
                  <CoverPicker
                    value={form.coverUrl}
                    onChange={(url) => set('coverUrl', url)}
                    sellerMode={props.sellerMode}
                  />
                </Field>
              </div>
              <details className='border-border/70 mt-1 rounded-md border px-3 py-2'>
                <summary className='text-muted-foreground cursor-pointer text-xs font-medium'>
                  {t('Advanced settings')}
                </summary>
                <div className='grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2'>
                  <Field
                    label={t('Purchase limit')}
                    hint={t('0 = unlimited per user')}
                  >
                    <Input
                      value={form.purchaseLimit}
                      inputMode='numeric'
                      onChange={(e) =>
                        set(
                          'purchaseLimit',
                          e.target.value.replace(/[^\d]/g, '')
                        )
                      }
                    />
                  </Field>
                  <Field label={t('Sort order')}>
                    <Input
                      value={form.sortOrder}
                      inputMode='numeric'
                      onChange={(e) =>
                        set('sortOrder', e.target.value.replace(/[^\-\d]/g, ''))
                      }
                    />
                  </Field>
                  {props.sellerMode ? null : (
                    <Field
                      label={t('Visible groups')}
                      hint={t('Leave empty = all groups, comma separated')}
                    >
                      <Input
                        value={form.visibleGroups}
                        onChange={(e) => set('visibleGroups', e.target.value)}
                        placeholder='default,vip'
                      />
                    </Field>
                  )}
                  {props.sellerMode ? null : (
                    <Field label={t('Status')}>
                      <select
                        className={selectClass}
                        value={String(form.status)}
                        onChange={(e) => set('status', Number(e.target.value))}
                      >
                        <option value='1'>{t('On shelf')}</option>
                        <option value='0'>{t('Off shelf')}</option>
                      </select>
                    </Field>
                  )}
                </div>
              </details>
            </TabsContent>

            <TabsContent value='detail' className='mt-0'>
              <div className='grid grid-cols-1 gap-4 py-2 sm:grid-cols-2'>
                <Field label={t('Gallery')} wide>
                  <GalleryEditor
                    value={form.gallery}
                    onChange={(v) => set('gallery', v)}
                    sellerMode={props.sellerMode}
                  />
                </Field>
                <Field label={t('Description (Markdown)')} wide>
                  <Textarea
                    value={form.description}
                    className='min-h-[120px] text-xs'
                    onChange={(e) => set('description', e.target.value)}
                  />
                </Field>
                <Field label={t('Purchase notes')} wide>
                  <Textarea
                    value={form.purchaseNotes}
                    className='min-h-[60px] text-xs'
                    onChange={(e) => set('purchaseNotes', e.target.value)}
                  />
                </Field>
                <Field label={t('Success tips')} wide>
                  <Input
                    value={form.successTips}
                    maxLength={200}
                    onChange={(e) => set('successTips', e.target.value)}
                  />
                </Field>

                <div className='flex flex-col gap-2 sm:col-span-2'>
                  <div className='flex items-center justify-between'>
                    <Label className='text-xs'>{t('Specs')}</Label>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='gap-1'
                      onClick={() =>
                        set('specs', [...form.specs, { k: '', v: '' }])
                      }
                    >
                      <Plus className='size-3.5' />
                      {t('Add')}
                    </Button>
                  </div>
                  {form.specs.map((row, index) => (
                    <div key={index} className='flex items-center gap-2'>
                      <Input
                        value={row.k}
                        placeholder={t('Name')}
                        className='h-7 text-xs'
                        onChange={(e) => {
                          const next = [...form.specs]
                          next[index] = { ...row, k: e.target.value }
                          set('specs', next)
                        }}
                      />
                      <Input
                        value={row.v}
                        placeholder={t('Value')}
                        className='h-7 text-xs'
                        onChange={(e) => {
                          const next = [...form.specs]
                          next[index] = { ...row, v: e.target.value }
                          set('specs', next)
                        }}
                      />
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='size-7 shrink-0'
                        onClick={() =>
                          set(
                            'specs',
                            form.specs.filter((_, i) => i !== index)
                          )
                        }
                      >
                        <Trash2 className='size-3.5' />
                      </Button>
                    </div>
                  ))}
                </div>

                <div className='flex flex-col gap-2 sm:col-span-2'>
                  <div className='flex items-center justify-between'>
                    <Label className='text-xs'>{t('FAQ')}</Label>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='gap-1'
                      onClick={() =>
                        set('faq', [...form.faq, { q: '', a: '' }])
                      }
                    >
                      <Plus className='size-3.5' />
                      {t('Add')}
                    </Button>
                  </div>
                  {form.faq.map((row, index) => (
                    <div key={index} className='flex items-start gap-2'>
                      <div className='flex flex-1 flex-col gap-1'>
                        <Input
                          value={row.q}
                          placeholder={t('Question')}
                          className='h-7 text-xs'
                          onChange={(e) => {
                            const next = [...form.faq]
                            next[index] = { ...row, q: e.target.value }
                            set('faq', next)
                          }}
                        />
                        <Textarea
                          value={row.a}
                          placeholder={t('Answer')}
                          className='min-h-[48px] text-xs'
                          onChange={(e) => {
                            const next = [...form.faq]
                            next[index] = { ...row, a: e.target.value }
                            set('faq', next)
                          }}
                        />
                      </div>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='size-7 shrink-0'
                        onClick={() =>
                          set(
                            'faq',
                            form.faq.filter((_, i) => i !== index)
                          )
                        }
                      >
                        <Trash2 className='size-3.5' />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </TabsContent>

            <TabsContent value='deliver' className='mt-0'>
              <div className='grid grid-cols-1 gap-3 py-2 sm:grid-cols-2'>
                {isText && form.stockMode === 'pool' ? (
                  <div className='bg-muted/40 text-muted-foreground rounded-md px-3 py-2 text-[11px] sm:col-span-2'>
                    {t(
                      'One code per line. After saving, use Import stock on the product card.'
                    )}
                  </div>
                ) : null}
                <Field label={t('Delivery type')} wide>
                  <select
                    className={selectClass}
                    value={form.deliverType}
                    onChange={(e) => set('deliverType', e.target.value)}
                  >
                    <option value='text'>{t('Text / card code')}</option>
                    <option value='bundle'>{t('Text + images + files')}</option>
                    {props.sellerMode ? null : (
                      <option value='file'>{t('Private file download')}</option>
                    )}
                  </select>
                </Field>

                {isText ? (
                  <Field label={t('Stock mode')}>
                    <select
                      className={selectClass}
                      value={form.stockMode}
                      onChange={(e) => set('stockMode', e.target.value)}
                    >
                      <option value='pool'>
                        {t('One code per stock line')}
                      </option>
                      <option value='copyable'>
                        {t('Same content, sell N copies')}
                      </option>
                    </select>
                  </Field>
                ) : null}

                {isText && form.stockMode === 'pool' ? (
                  <Field
                    label={t('Codes (one per line)')}
                    hint={t(
                      'Paste or import card codes; they go into the stock pool after saving.'
                    )}
                    wide
                  >
                    <div className='flex flex-col gap-2'>
                      <Textarea
                        value={form.stockText}
                        className='min-h-[96px] font-mono text-xs'
                        placeholder={'CARD-0001\nCARD-0002'}
                        onChange={(e) => set('stockText', e.target.value)}
                      />
                      <div className='flex flex-wrap items-center gap-2'>
                        <input
                          ref={stockFileRef}
                          type='file'
                          accept='.txt,.csv'
                          className='hidden'
                          onChange={(e) =>
                            void pickStockFile(e.target.files?.[0])
                          }
                        />
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='gap-1.5'
                          onClick={() => stockFileRef.current?.click()}
                        >
                          <FileUp className='size-3.5' />
                          {t('Import from file')}
                        </Button>
                        {form.stockText.trim() ? (
                          <span className='text-muted-foreground text-[10px]'>
                            {t('{{n}} lines pending import', {
                              n: form.stockText
                                .split('\n')
                                .filter((line) => line.trim()).length,
                            })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </Field>
                ) : null}

                {isBundle ? (
                  <>
                    <Field
                      label={t('Delivery text')}
                      wide
                      hint={t('Leave empty to keep the current delivery text')}
                    >
                      <Textarea
                        value={form.content}
                        className='min-h-[110px] text-xs'
                        placeholder={t(
                          'Account, password, notes, or any instructions the buyer needs'
                        )}
                        onChange={(e) => set('content', e.target.value)}
                      />
                    </Field>
                    <Field label={t('Delivery images')} wide>
                      <div className='flex flex-wrap gap-2'>
                        {form.deliveryImages.map((url, index) => (
                          <div
                            key={`${url}-${index}`}
                            className='bg-muted relative aspect-[4/3] w-28 overflow-hidden rounded-md border'
                          >
                            <img
                              src={url}
                              alt=''
                              className='size-full object-cover'
                            />
                            <button
                              type='button'
                              className='bg-background/85 hover:bg-background absolute top-1 right-1 rounded-sm p-0.5'
                              onClick={() =>
                                set(
                                  'deliveryImages',
                                  form.deliveryImages.filter(
                                    (_, i) => i !== index
                                  )
                                )
                              }
                            >
                              <X className='size-3' />
                            </button>
                          </div>
                        ))}
                        {form.deliveryImages.length < 9 ? (
                          <div className='flex w-28 items-center justify-center'>
                            <ImageUploadButton
                              onUploaded={(url) =>
                                set('deliveryImages', [
                                  ...form.deliveryImages,
                                  url,
                                ])
                              }
                              label={t('Add image')}
                              sellerMode={props.sellerMode}
                            />
                          </div>
                        ) : null}
                      </div>
                      <span className='text-muted-foreground text-[10px]'>
                        {t('Up to 9 images')}
                      </span>
                    </Field>
                    <Field
                      label={t('Delivery files')}
                      wide
                      hint={t(
                        'zip / pdf / 7z / txt, up to 5 files, 200MB each'
                      )}
                    >
                      <div className='flex flex-col gap-2'>
                        {form.deliveryFiles.map((file, index) => (
                          <div
                            key={`${file.key}-${index}`}
                            className='bg-muted/40 flex items-center gap-2 rounded-md border px-2 py-1.5'
                          >
                            <FileUp className='text-muted-foreground size-3.5 shrink-0' />
                            <span className='min-w-0 flex-1 truncate text-xs'>
                              {file.name}
                            </span>
                            <span className='text-muted-foreground shrink-0 font-mono text-[10px]'>
                              {(file.size / 1024 / 1024).toFixed(2)} MB
                            </span>
                            <button
                              type='button'
                              className='hover:text-destructive shrink-0 rounded-sm p-0.5'
                              onClick={() =>
                                set(
                                  'deliveryFiles',
                                  form.deliveryFiles.filter(
                                    (_, i) => i !== index
                                  )
                                )
                              }
                            >
                              <X className='size-3.5' />
                            </button>
                          </div>
                        ))}
                        {form.deliveryFiles.length < 5 ? (
                          <>
                            <input
                              ref={deliveryFileRef}
                              type='file'
                              multiple
                              accept='.zip,.pdf,.7z,.txt'
                              className='hidden'
                              onChange={(e) =>
                                void pickDeliveryFiles(e.target.files)
                              }
                            />
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              className='w-fit gap-1.5'
                              disabled={uploadingDeliveryFile}
                              onClick={() => deliveryFileRef.current?.click()}
                            >
                              {uploadingDeliveryFile ? (
                                <Loader2 className='size-3.5 animate-spin' />
                              ) : (
                                <FileUp className='size-3.5' />
                              )}
                              {t('Upload files')}
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </Field>
                  </>
                ) : null}

                {isFile ? (
                  <Field
                    label={t('Delivery file')}
                    wide
                    hint={t('zip / pdf / 7z / txt, up to 200MB')}
                  >
                    <div className='flex flex-wrap items-center gap-2'>
                      <input
                        ref={fileRef}
                        type='file'
                        accept='.zip,.pdf,.7z,.txt'
                        className='hidden'
                        onChange={(e) => void pickFile(e.target.files?.[0])}
                      />
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        className='gap-1.5'
                        disabled={uploadingFile}
                        onClick={() => fileRef.current?.click()}
                      >
                        {uploadingFile ? (
                          <Loader2 className='size-3.5 animate-spin' />
                        ) : (
                          <FileUp className='size-3.5' />
                        )}
                        {form.fileKey ? t('Replace file') : t('Upload file')}
                      </Button>
                      {form.fileKey ? (
                        <span className='text-muted-foreground font-mono text-[11px]'>
                          {form.fileName} ·{' '}
                          {(form.fileSize / 1024 / 1024).toFixed(2)} MB
                        </span>
                      ) : null}
                    </div>
                  </Field>
                ) : null}

                {isText && form.stockMode === 'copyable' ? (
                  <Field
                    label={t('Shared content')}
                    wide
                    hint={t('Editing replaces the shared content')}
                  >
                    <Textarea
                      value={form.content}
                      className='min-h-[100px] font-mono text-xs'
                      onChange={(e) => set('content', e.target.value)}
                      placeholder={t('Leave empty to keep current content')}
                    />
                  </Field>
                ) : null}

                {props.sellerMode && isEdit ? (
                  <Field
                    label={t('Update policy')}
                    wide
                    hint={t(
                      'By default the current version stays on sale until the change is approved'
                    )}
                  >
                    <label className='flex items-start gap-2 text-xs leading-relaxed'>
                      <Checkbox
                        checked={form.offlineOnUpdate}
                        onCheckedChange={(v) =>
                          set('offlineOnUpdate', v === true)
                        }
                        className='mt-0.5'
                      />
                      <span>
                        {t(
                          'Take the current version off shelf while the change is under review'
                        )}
                      </span>
                    </label>
                  </Field>
                ) : null}
                {props.sellerMode ? (
                  <Field
                    label={t('Test card code')}
                    hint={t(
                      'Admin verifies this code before approving; encrypted at rest'
                    )}
                    wide
                  >
                    <Textarea
                      value={form.testContent}
                      className='min-h-[60px] font-mono text-xs'
                      placeholder={t(
                        'Leave empty to keep the current test code'
                      )}
                      onChange={(e) => set('testContent', e.target.value)}
                    />
                  </Field>
                ) : null}
                <Field
                  label={t('Stock on hand')}
                  hint={
                    stockEditable
                      ? t('Number of copies available for sale')
                      : t('Adjusted via stock manager')
                  }
                >
                  <Input
                    value={
                      stockEditable
                        ? form.remainStock
                        : props.product
                          ? String(props.product.remain_stock)
                          : '0'
                    }
                    disabled={!stockEditable}
                    inputMode='numeric'
                    onChange={(e) =>
                      set('remainStock', e.target.value.replace(/[^\d]/g, ''))
                    }
                  />
                </Field>
              </div>
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter className='shrink-0 gap-2'>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button
            onClick={() => void save()}
            disabled={saving}
            className='gap-1.5'
          >
            {saving ? <Loader2 className='size-4 animate-spin' /> : null}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
