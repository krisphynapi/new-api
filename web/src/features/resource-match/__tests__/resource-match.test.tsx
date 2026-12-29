import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { ResourceMatchPage } from '..'
import { createResourceMatch, getMyResourceMatches } from '../api'

vi.mock('../api', () => ({
  createResourceMatch: vi.fn(),
  getMyResourceMatches: vi.fn(),
  getAdminResourceMatches: vi.fn(),
  updateResourceMatchStatus: vi.fn(),
}))

const mockedCreate = vi.mocked(createResourceMatch)
const mockedMine = vi.mocked(getMyResourceMatches)

afterEach(() => {
  vi.clearAllMocks()
})

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ResourceMatchPage />
    </QueryClientProvider>
  )
}

test('switches identity and validates required fields and unsafe URLs', async () => {
  mockedMine.mockResolvedValue([])
  const user = userEvent.setup()
  renderPage()

  const upstream = screen.getByRole('radio', {
    name: /I am an upstream provider/,
  })
  expect(upstream).toHaveAttribute('aria-checked', 'true')

  await user.click(
    screen.getByRole('radio', { name: /I am a downstream buyer/ })
  )
  expect(
    screen.getByRole('radio', { name: /I am a downstream buyer/ })
  ).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByLabelText(/What do I need/)).toBeInTheDocument()

  // 必填校验：未填区域与内容时不发起请求
  await user.click(screen.getByRole('button', { name: /^Submit$/ }))
  expect(mockedCreate).not.toHaveBeenCalled()
  expect(screen.getByText('Please enter your region')).toBeInTheDocument()
  expect(screen.getByText('Please fill in this field')).toBeInTheDocument()

  await user.type(screen.getByLabelText(/Region/), 'Hong Kong')
  await user.type(screen.getByLabelText(/What do I need/), 'Need GPU pool')
  await user.type(screen.getByLabelText(/Resource URL/), 'javascript:alert(1)')
  await user.click(screen.getByRole('button', { name: /^Submit$/ }))
  expect(mockedCreate).not.toHaveBeenCalled()
  expect(
    screen.getByText('Please enter a valid http(s) URL')
  ).toBeInTheDocument()
})

test('submits a valid record and shows success feedback', async () => {
  mockedMine.mockResolvedValue([])
  mockedCreate.mockResolvedValue({
    success: true,
    data: {
      id: 7,
      user_id: 1,
      role: 'upstream',
      region: 'Singapore',
      resource_url: 'https://example.com',
      content: 'API quota supply',
      anonymous: false,
      status: 'new',
      created_at: 1,
      updated_at: 1,
    },
  })
  const user = userEvent.setup()
  renderPage()

  await user.type(screen.getByLabelText(/Region/), 'Singapore')
  await user.type(
    screen.getByLabelText(/What can I provide/),
    'API quota supply'
  )
  await user.type(screen.getByLabelText(/Resource URL/), 'https://example.com')
  await user.click(screen.getByRole('button', { name: /^Submit$/ }))

  await waitFor(() => {
    expect(mockedCreate).toHaveBeenCalledWith({
      role: 'upstream',
      region: 'Singapore',
      resource_url: 'https://example.com',
      content: 'API quota supply',
      anonymous: false,
    })
  })
  expect(
    await screen.findByText(
      'Received. We will review your submission and follow up.'
    )
  ).toBeVisible()
})
