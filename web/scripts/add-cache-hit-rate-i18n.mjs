import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/i18n/locales'
)
const translations = {
  en: 'Cache hit rate',
  zh: '缓存命中率',
  'zh-TW': '快取命中率',
  fr: 'Taux de succès du cache',
  ja: 'キャッシュヒット率',
  ru: 'Доля попаданий в кеш',
  vi: 'Tỷ lệ trúng bộ nhớ đệm',
}
for (const [language, value] of Object.entries(translations)) {
  const file = path.join(root, `${language}.json`)
  const raw = fs.readFileSync(file, 'utf8')
  const data = JSON.parse(raw)
  if (data.translation['Cache hit rate']) continue
  const end = raw.lastIndexOf('\n  }')
  if (end < 0) throw new Error(`Unexpected locale structure: ${file}`)
  fs.writeFileSync(
    file,
    `${raw.slice(0, end)},\n    "Cache hit rate": ${JSON.stringify(value)}${raw.slice(end)}`
  )
}
