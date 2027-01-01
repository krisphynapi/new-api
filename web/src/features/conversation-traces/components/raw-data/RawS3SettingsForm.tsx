import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { handleServerError } from '@/lib/handle-server-error'

import {
  rawS3BrowseQueryKey,
  rawUploadQueryKey,
  saveRawUploadSettings,
  type RawUploadSettings,
  type RawUploadSettingsView,
} from '../../api'

type SettingsDraft = {
  endpoint: string
  bucket: string
  region: string
  prefix: string
  access_key: string
  secret_key: string
  proxy: string
}

const EMPTY_DRAFT: SettingsDraft = {
  endpoint: '',
  bucket: '',
  region: '',
  prefix: '',
  access_key: '',
  secret_key: '',
  proxy: '',
}

function toDraft(settings: RawUploadSettingsView): SettingsDraft {
  return {
    endpoint: settings.endpoint ?? '',
    bucket: settings.bucket ?? '',
    region: settings.region ?? '',
    prefix: settings.prefix ?? '',
    access_key: settings.access_key ?? '',
    secret_key: '',
    proxy: settings.proxy ?? '',
  }
}

export function RawS3SettingsForm(props: { settings: RawUploadSettingsView }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<SettingsDraft>(EMPTY_DRAFT)
  const [initialized, setInitialized] = useState(false)

  useEffect(() => {
    if (initialized) return
    setDraft(toDraft(props.settings))
    setInitialized(true)
  }, [props.settings, initialized])

  const saveSettings = useMutation({
    mutationFn: (values: SettingsDraft) => {
      const payload: RawUploadSettings = {
        endpoint: values.endpoint.trim(),
        bucket: values.bucket.trim(),
        region: values.region.trim(),
        prefix: values.prefix.trim(),
        access_key: values.access_key.trim(),
        secret_key: values.secret_key.trim() || undefined,
        proxy: values.proxy.trim(),
      }
      return saveRawUploadSettings(payload)
    },
    onSuccess: (next) => {
      setDraft(toDraft(next))
      setInitialized(true)
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      void queryClient.invalidateQueries({ queryKey: rawS3BrowseQueryKey })
      toast.success(t('Rawdata upload settings saved'))
    },
    onError: (error) =>
      handleServerError(error, t('Failed to save rawdata upload settings')),
  })

  const updateField = (field: keyof SettingsDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  return (
    <form
      aria-label={t('S3 upload settings')}
      className='space-y-3'
      onSubmit={(event) => {
        event.preventDefault()
        saveSettings.mutate(draft)
      }}
    >
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        <div className='space-y-2'>
          <Label htmlFor='raw-s3-endpoint'>{t('Endpoint')}</Label>
          <Input
            id='raw-s3-endpoint'
            value={draft.endpoint}
            autoComplete='off'
            placeholder='https://s3.ap-southeast-1.amazonaws.com'
            onChange={(event) => updateField('endpoint', event.target.value)}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='raw-s3-bucket'>{t('Bucket')}</Label>
          <Input
            id='raw-s3-bucket'
            value={draft.bucket}
            autoComplete='off'
            onChange={(event) => updateField('bucket', event.target.value)}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='raw-s3-region'>{t('Region')}</Label>
          <Input
            id='raw-s3-region'
            value={draft.region}
            autoComplete='off'
            onChange={(event) => updateField('region', event.target.value)}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='raw-s3-prefix'>{t('Prefix')}</Label>
          <Input
            id='raw-s3-prefix'
            value={draft.prefix}
            autoComplete='off'
            onChange={(event) => updateField('prefix', event.target.value)}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='raw-s3-access-key'>{t('Access key ID')}</Label>
          <Input
            id='raw-s3-access-key'
            value={draft.access_key}
            autoComplete='off'
            onChange={(event) => updateField('access_key', event.target.value)}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='raw-s3-secret-key'>{t('Secret key')}</Label>
          <Input
            id='raw-s3-secret-key'
            type='password'
            value={draft.secret_key}
            autoComplete='new-password'
            placeholder={
              props.settings.secret_configured
                ? t('Leave blank to keep the existing secret key')
                : ''
            }
            onChange={(event) => updateField('secret_key', event.target.value)}
          />
        </div>
        <div className='space-y-2 sm:col-span-2 lg:col-span-3'>
          <Label htmlFor='raw-s3-proxy'>{t('Proxy')}</Label>
          <Input
            id='raw-s3-proxy'
            value={draft.proxy}
            autoComplete='off'
            placeholder='http://user:pass@host:port or socks5://host:port'
            onChange={(event) => updateField('proxy', event.target.value)}
          />
          <p className='text-muted-foreground text-xs'>
            {t('Optional HTTP/HTTPS or SOCKS5 proxy for S3 uploads')}
          </p>
        </div>
      </div>
      <Button size='sm' type='submit' disabled={saveSettings.isPending}>
        {saveSettings.isPending ? t('Saving...') : t('Save S3 settings')}
      </Button>
    </form>
  )
}
