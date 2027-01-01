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
// Static copies of the pelican prompt wording for the two challenge buttons.
// Loading the whole English/Chinese locale chunk just to read one sentence cost
// roughly 160 KB of Brotli traffic for visitors whose interface language
// differs from the challenge language, so keep the strings here instead.
// Keep in sync with the
// "Create a complete HTML document with an animated SVG pelican riding a
// bicycle" entry in src/i18n/locales/en.json and zh.json.
export const PELICAN_CHALLENGE_PROMPTS = {
  zhCN:
    '创建一个完整的 HTML 文档，内含一只骑自行车的鹈鹕 SVG，并用 SVG 和 CSS 制作生动的 2D 动画。只返回包含内联 CSS 和 SVG 的完整 HTML 文档，不要使用 Markdown 代码围栏，也不要解释。',
  en: 'Create a self-contained HTML document containing an SVG pelican riding a bicycle. Use SVG and CSS for a lively 2D animation. Return only the complete HTML document with inline CSS and SVG, with no Markdown fences or explanation.',
} as const

export type ChallengePromptLanguage = keyof typeof PELICAN_CHALLENGE_PROMPTS
