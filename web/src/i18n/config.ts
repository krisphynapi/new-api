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
import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import {
  convertDetectedLanguage,
  normalizeInterfaceLanguage,
  type InterfaceLanguageCode,
} from './languages'
import { loadLocaleModule } from './locale-loaders'

const SUPPORTED_LANGUAGES: readonly InterfaceLanguageCode[] = [
  'en',
  'zhCN',
  'fr',
  'ru',
  'ja',
  'vi',
  'zhTW',
]

// Every locale, including English, is loaded on demand so the entry chunk stays
// small and doesn't ship a language the visitor isn't using.
export const resources = {} as const

async function loadInterfaceLanguage(
  code: InterfaceLanguageCode
): Promise<void> {
  if (i18n.hasResourceBundle(code, 'translation')) return
  const locale = await loadLocaleModule(code)
  i18n.addResourceBundle(
    code,
    'translation',
    locale.default.translation,
    true,
    true
  )
}

export async function changeInterfaceLanguage(code: string): Promise<void> {
  const normalized = normalizeInterfaceLanguage(code) as InterfaceLanguageCode
  await loadInterfaceLanguage(normalized)
  await i18n.changeLanguage(normalized)
}

export const i18nReady = i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES,
    load: 'currentOnly',
    partialBundledLanguages: true,
    nsSeparator: false, // Allow literal colons in keys (e.g., URLs, labels)
    debug: import.meta.env.DEV,
    interpolation: {
      escapeValue: false, // not needed for react as it escapes by default
    },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      // Browsers report `zh-CN`/`zh-TW`/`zh`; map them onto our `zhCN`/`zhTW`
      // codes (non-Chinese codes pass through for normal supportedLngs matching).
      convertDetectedLanguage,
    },
  })
  .then(async () => {
    const language = normalizeInterfaceLanguage(
      i18n.language
    ) as InterfaceLanguageCode
    try {
      await loadInterfaceLanguage(language)
    } catch {
      // Fall back to English when the requested locale chunk cannot load.
      if (language !== 'en') {
        try {
          await loadInterfaceLanguage('en')
          await i18n.changeLanguage('en')
        } catch {
          // Keep keys visible if even the fallback chunk is unavailable.
        }
      }
      return i18n
    }
    if (language !== i18n.language) {
      await i18n.changeLanguage(language)
    }
    return i18n
  })

export default i18n
