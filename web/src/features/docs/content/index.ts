import type { DocContent } from '../types'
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
import { en } from './en'
import { zh } from './zh'

/**
 * 文档内容按语言提供。当前提供简体中文与英文两套完整内容，
 * 繁体中文沿用简体文案，其余语言回退英文；新增语言只需在此登记。
 */
export const DOCS_CONTENT: Record<string, DocContent> = {
  zhCN: zh,
  zhTW: zh,
  en,
  fr: en,
  ja: en,
  ru: en,
  vi: en,
}
