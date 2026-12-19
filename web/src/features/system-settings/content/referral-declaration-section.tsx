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
// ----------------------------------------------------------------------------
// 推荐计划合规声明配置（系统设置 / 控制台内容），spec 192 起支持多语言。
//
// 存储结构：option key = referral_declaration，值为 JSON：
//   {"en": "...", "zh": "...", ...}
// 留空的语言回退到英文，再回退到通用文案（*）与内置默认。
// ----------------------------------------------------------------------------
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { api } from '@/lib/api'
import { useSettingsCanWrite } from '../components/settings-page-context'
import {
  REFERRAL_DECLARATION_LANGUAGES,
  parseReferralDeclaration,
  type ReferralDeclarationMap,
} from '@/lib/referral-declaration'

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  zh: '简体中文',
  'zh-TW': '繁體中文',
  ja: '日本語',
  fr: 'Français',
  ru: 'Русский',
  vi: 'Tiếng Việt',
}

export function ReferralDeclarationSection() {
  const { t } = useTranslation()
  const canWrite = useSettingsCanWrite()
  const [values, setValues] = useState<ReferralDeclarationMap>({})
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [activeLang, setActiveLang] = useState<string>(
    REFERRAL_DECLARATION_LANGUAGES[0]
  )

  useEffect(() => {
    let cancelled = false
    void api
      .get<{ success: boolean; data?: { key?: string; value?: string } }>(
        '/api/option/referral_declaration'
      )
      .then((res) => {
        if (cancelled) return
        // 轻量接口只返回这一条配置，避免拉取全部 option（上百条、含大 JSON）
        // 导致首屏长时间停留在「加载中」。
        const value = res.data?.data?.value
        if (value) setValues(parseReferralDeclaration(value))
        setLoaded(true)
      })
      .catch(() => setLoaded(true))
    return () => {
      cancelled = true
    }
  }, [])

  const save = async () => {
    if (!canWrite) return
    setSaving(true)
    try {
      const payload: ReferralDeclarationMap = {}
      for (const lang of REFERRAL_DECLARATION_LANGUAGES) {
        const text = (values[lang] ?? '').trim()
        if (text) payload[lang] = text
      }
      const res = await api.put<{ success: boolean; message?: string }>(
        '/api/option/',
        {
          key: 'referral_declaration',
          value: JSON.stringify(payload),
        }
      )
      if (res.data?.success === false) {
        toast.error(res.data.message || t('Operation failed'))
      } else {
        toast.success(t('Saved'))
      }
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setSaving(false)
    }
  }

  if (!loaded) {
    return <div className='text-muted-foreground text-sm'>{t('Loading…')}</div>
  }

  const universal = values['*'] ?? ''

  return (
    <div className='space-y-3'>
      <p className='text-muted-foreground text-xs leading-5'>
        {t(
          'This declaration is shown at the bottom of the Referral Program card on the Wallet page. Users must confirm it (after a 5-second wait) before transferring referral rewards out. Configure each language separately; empty languages fall back to English.'
        )}
      </p>
      {universal ? (
        <p className='rounded-md border border-dashed px-2 py-1.5 text-xs'>
          {t(
            'A legacy single-language declaration is still saved. Saving this form replaces it.'
          )}
        </p>
      ) : null}
      <div className='flex flex-wrap gap-1'>
        {REFERRAL_DECLARATION_LANGUAGES.map((lang) => {
          const filled = Boolean((values[lang] ?? '').trim())
          return (
            <button
              key={lang}
              type='button'
              onClick={() => setActiveLang(lang)}
              disabled={!canWrite}
              className={
                'rounded-md border px-2 py-1 text-xs transition ' +
                (activeLang === lang
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted/60')
              }
            >
              {LANGUAGE_LABELS[lang] ?? lang}
              {filled ? ' •' : ''}
            </button>
          )
        })}
      </div>
      <textarea
        value={values[activeLang] ?? ''}
          onChange={(e) =>
            canWrite && setValues((prev) => ({ ...prev, [activeLang]: e.target.value }))
          }
        readOnly={!canWrite}
        rows={6}
        placeholder={t('Leave empty to fall back to English')}
        className='w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-5 outline-none focus:border-primary'
      />
      <p className='text-muted-foreground text-[11px]'>
        {t('Editing')}: {LANGUAGE_LABELS[activeLang] ?? activeLang}
      </p>
      <div className='flex justify-end gap-2 border-t pt-3'>
        <button
          type='button'
          onClick={save}
          disabled={saving}
          className='rounded-md bg-primary px-4 py-1.5 text-sm text-primary-foreground transition hover:opacity-90 disabled:opacity-50'
        >
          {saving ? t('Saving…') : t('Save')}
        </button>
      </div>
    </div>
  )
}
