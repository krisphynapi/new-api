import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.dirname(web)
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const head = 'e489b0826d37d189f4dff6a268a2cd30d0e1fab6'
const featurePaths = git('ls-tree', '-r', '--name-only', head, 'web/src')
  .trim().split('\n').filter((file) =>
    /^web\/src\/(features\/(ads|coupons)\/|routes\/_authenticated\/(ads|coupons)\/)/.test(file) ||
    ['web/src/features/system-settings/billing/coupon-settings-section.tsx',
      'web/src/features/wallet/components/coupon-select.tsx',
      'web/src/features/wallet/hooks/use-coupons.ts'].includes(file))
assert(featurePaths.length > 0, 'Original feature files must exist in HEAD')
assert(featurePaths.every((file) => !fs.existsSync(path.join(root, file))),
  'All original feature files must be removed before cleanup')
const originals = featurePaths.map((file) => ({ file, text: git('show', `${head}:${file}`) }))
for (const source of originals) {
  source.keys = new Set([...source.text.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*?)\1/g)]
    .map((match) => match[2].replaceAll("\\'", "'").replaceAll('\\"', '"')))
}
const live = []
function collect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (full !== path.join(web, 'src/i18n/locales')) collect(full)
    } else if (/\.(tsx?|[cm]?jsx?|json|html)$/.test(entry.name)) {
      if (full === path.join(web, 'src/i18n/ads-coupons-cleanup-audit.json')) continue
      live.push({ file: path.relative(root, full), text: fs.readFileSync(full, 'utf8') })
    }
  }
}
collect(path.join(web, 'src'))

// Match full text as well as common quoted encodings, including dynamic labels.
function mentions(text, key) {
  return [key, JSON.stringify(key).slice(1, -1), key.replaceAll('\\', '\\\\').replaceAll("'", "\\'")]
    .some((form) => text.includes(form))
}
const locales = ['en', 'fr', 'ja', 'ru', 'vi', 'zh-TW', 'zh']
const files = locales.map((locale) => {
  const file = path.join(web, 'src/i18n/locales', `${locale}.json`)
  const raw = fs.readFileSync(file, 'utf8')
  return { locale, file, raw, json: JSON.parse(raw) }
})
const keys = [...new Set(files.flatMap(({ locale, json }) => [
  ...Object.keys(json.translation),
  ...Object.keys(JSON.parse(git('show', `${head}:web/src/i18n/locales/${locale}.json`)).translation),
]))].sort()
const protectedText = /new[\s_-]*api|quantum\s*nous|attribution|copyright/i
const dedicated = /\b(?:ads?|advertisements?|advertising|coupons?|placements?)\b/i
const audit = keys.flatMap((key) => {
  const sources = originals.filter(({ keys }) => keys.has(key)).map(({ file }) => file)
  if (!sources.length) return []
  const references = live.filter(({ text }) => mentions(text, key)).map(({ file }) => file)
  const protectedEntry = protectedText.test(key) || files.some(({ json }) =>
    protectedText.test(json.translation[key] ?? ''))
  let decision = 'retain-generic'
  if (protectedEntry) decision = 'retain-protected'
  else if (references.length) decision = 'retain-referenced'
  else if (dedicated.test(key)) decision = 'remove'
  return [{ key, decision, sources, references }]
})
const removed = new Set(audit.filter(({ decision }) => decision === 'remove').map(({ key }) => key))
const result = { head, featurePaths, counts: {}, audit }
for (const locale of files) {
  const expected = structuredClone(locale.json)
  for (const key of removed) delete expected.translation[key]
  // Preserve all retained lines verbatim, including attribution Unicode escapes.
  const output = locale.raw.split('\n').filter((line) => {
    const match = line.match(/^ {4}("(?:\\.|[^"\\])*")\s*:/)
    return !match || !removed.has(JSON.parse(match[1]))
  }).join('\n').replaceAll(/,(\r?\n {2}})/g, '$1')
  assert.deepEqual(JSON.parse(output), expected, `Unexpected change in ${locale.locale}`)
  result.counts[locale.locale] = Object.keys(locale.json.translation).length - Object.keys(expected.translation).length
  if (process.argv.includes('--write')) fs.writeFileSync(locale.file, output)
}
const reportIndex = process.argv.indexOf('--report')
if (reportIndex !== -1) {
  fs.writeFileSync(path.resolve(process.argv[reportIndex + 1]), `${JSON.stringify(result, null, 2)}\n`)
}
console.log(JSON.stringify({ head, counts: result.counts,
  decisions: Object.fromEntries([...new Set(audit.map(({ decision }) => decision))]
    .map((decision) => [decision, audit.filter((entry) => entry.decision === decision).length])),
  removed: [...removed],
  retainedGeneric: audit.filter(({ decision }) => decision === 'retain-generic').map(({ key }) => key),
}, null, 2))

if (process.argv.includes('--sync-check')) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ads-coupons-i18n-'))
  fs.cpSync(path.join(web, 'src'), path.join(temporary, 'src'), { recursive: true })
  fs.mkdirSync(path.join(temporary, 'scripts'))
  fs.copyFileSync(path.join(web, 'scripts/sync-i18n.mjs'), path.join(temporary, 'scripts/sync-i18n.mjs'))
  fs.copyFileSync(path.join(web, 'package.json'), path.join(temporary, 'package.json'))
  // package.json's i18n:sync command is node scripts/sync-i18n.mjs.
  const execution = execFileSync(process.execPath, ['scripts/sync-i18n.mjs'], { cwd: temporary, encoding: 'utf8' })
  console.log(execution)
  for (const locale of files) {
    const before = JSON.parse(fs.readFileSync(locale.file, 'utf8'))
    const after = JSON.parse(fs.readFileSync(path.join(temporary, 'src/i18n/locales', `${locale.locale}.json`), 'utf8'))
    assert.deepEqual(after, before, `Sync added or changed translations in ${locale.locale}`)
  }
  console.log(fs.readFileSync(path.join(temporary, 'src/i18n/locales/_reports/_sync-report.json'), 'utf8'))
  console.log(`Sync preserved every locale key/value. Temporary reports: ${temporary}`)
}
