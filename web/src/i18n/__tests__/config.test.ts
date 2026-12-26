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
import { beforeEach, describe, expect, test, vi } from 'vitest'

const addResourceBundle = vi.fn()
const changeLanguage = vi.fn()

vi.mock('i18next', () => {
  const instance = {
    language: 'en',
    use: vi.fn(),
    init: vi.fn(() => Promise.resolve(instance)),
    hasResourceBundle: vi.fn(() => false),
    addResourceBundle,
    changeLanguage,
  }
  instance.use.mockReturnValue(instance)
  instance.changeLanguage.mockResolvedValue(undefined)
  return { default: instance }
})

vi.mock('i18next-browser-languagedetector', () => ({ default: {} }))
vi.mock('react-i18next', () => ({ initReactI18next: {} }))

describe('interface locale loading', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('changeInterfaceLanguage loads the requested locale before switching', async () => {
    const { changeInterfaceLanguage } = await import('../config')
    const zh = await import('../locales/zh.json')

    await changeInterfaceLanguage('zhCN')

    expect(addResourceBundle).toHaveBeenCalledWith(
      'zhCN',
      'translation',
      zh.default.translation,
      true,
      true
    )
    expect(changeLanguage).toHaveBeenCalledWith('zhCN')
    expect(addResourceBundle.mock.invocationCallOrder[0]).toBeLessThan(
      changeLanguage.mock.invocationCallOrder[0]
    )
  })

  test('English also loads on demand before switching', async () => {
    const { changeInterfaceLanguage } = await import('../config')
    const en = await import('../locales/en.json')

    await changeInterfaceLanguage('en')

    expect(addResourceBundle).toHaveBeenCalledWith(
      'en',
      'translation',
      en.default.translation,
      true,
      true
    )
    expect(changeLanguage).toHaveBeenCalledWith('en')
    expect(addResourceBundle.mock.invocationCallOrder[0]).toBeLessThan(
      changeLanguage.mock.invocationCallOrder[0]
    )
  })
})
