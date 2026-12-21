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
import type { InterfaceLanguageCode } from './languages'

type LocaleModule = { default: { translation: Record<string, string> } }

const LOCALE_LOADERS: Record<
  InterfaceLanguageCode,
  () => Promise<LocaleModule>
> = {
  en: () => import('./locales/en.json'),
  zhCN: () => import('./locales/zh.json'),
  zhTW: () => import('./locales/zh-TW.json'),
  fr: () => import('./locales/fr.json'),
  ru: () => import('./locales/ru.json'),
  ja: () => import('./locales/ja.json'),
  vi: () => import('./locales/vi.json'),
}

const loading = new Map<InterfaceLanguageCode, Promise<LocaleModule>>()

/**
 * Load one interface locale on demand. English is the fallback and is the only
 * bundle embedded in the entry chunk; every other locale is a separate chunk
 * fetched the first time the user's language needs it.
 */
export function loadLocaleModule(
  code: InterfaceLanguageCode
): Promise<LocaleModule> {
  const existing = loading.get(code)
  if (existing) return existing
  const request = LOCALE_LOADERS[code]().catch((error) => {
    loading.delete(code)
    throw error
  })
  loading.set(code, request)
  return request
}
