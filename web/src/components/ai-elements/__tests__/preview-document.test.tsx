import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'

import { Response } from '../response'

afterEach(cleanup)
const page =
  '<!doctype html>\n<html><head><style>svg{width:100%}</style></head>\n\n<body><svg><circle r="8"/></svg></body></html>'
test.each([
  page,
  `\`\`\`html\n${page}\n\`\`\``,
  `<html><body>${'a'.repeat(20001)}<svg></svg></body></html>`,
])('opens the complete document only on demand (%#)', async (source) => {
  const user = userEvent.setup()
  render(<Response final>{source}</Response>)
  expect(document.querySelector('iframe')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Preview HTML' }))
  const frame = await screen.findByTitle('Preview')
  expect(frame.tabIndex).toBe(-1)
  expect(frame.getAttribute('sandbox')).toBe('')
  expect(frame.getAttribute('srcdoc')).toContain('<svg')
  expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'")
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'Copy code' })).toBeEnabled()
})
test('does not offer an HTML preview for JavaScript', () => {
  render(<Response>{'```js\nconst x = 1\n```'}</Response>)
  expect(screen.queryByRole('button', { name: 'Preview HTML' })).toBeNull()
})
