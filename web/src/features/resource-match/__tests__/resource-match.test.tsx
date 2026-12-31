import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { ResourceMatchPage } from '..'
import {
  createResourceMatch,
  getMyResourceMatches,
  getResourceMatchThread,
  postResourceMatchMessage,
} from '../api'

vi.mock('../api', () => ({
  createResourceMatch: vi.fn(),
  getMyResourceMatches: vi.fn(),
  getAdminResourceMatches: vi.fn(),
  updateResourceMatchStatus: vi.fn(),
  getResourceMatchThread: vi.fn(),
  postResourceMatchMessage: vi.fn(),
  useResourceMatchUnread: () => ({
    data: { user: 0, admin: 0, total: 0 },
  }),
}))

const mockedCreate = vi.mocked(createResourceMatch)
const mockedMine = vi.mocked(getMyResourceMatches)
const mockedThread = vi.mocked(getResourceMatchThread)
const mockedPostMessage = vi.mocked(postResourceMatchMessage)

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

test('opens the conversation thread and sends a message', async () => {
  const record = {
    id: 7,
    user_id: 1,
    role: 'upstream' as const,
    region: 'Hong Kong',
    resource_url: 'https://example.com',
    content: 'my submission',
    anonymous: false,
    status: 'new' as const,
    created_at: 1,
    updated_at: 1,
    user_unread: 1,
    message_count: 1,
  }
  mockedMine.mockResolvedValue([record])
  mockedThread.mockResolvedValue({
    match: record,
    messages: [
      {
        id: 1,
        match_id: 7,
        author_id: 9,
        author_name: 'admin',
        author_role: 'admin',
        content: 'hello there',
        created_at: 2,
      },
    ],
  })
  mockedPostMessage.mockResolvedValue({
    success: true,
    data: {
      message: {
        id: 2,
        match_id: 7,
        author_id: 1,
        author_name: 'me',
        author_role: 'user',
        content: 'thanks',
        created_at: 3,
      },
    },
  })
  const user = userEvent.setup()
  renderPage()

  await user.click(
    await screen.findByRole('button', { name: 'Open conversation' })
  )
  expect(mockedThread).toHaveBeenCalledWith(7)
  expect(await screen.findByText('hello there')).toBeVisible()
  // 记录卡片与弹窗「初始提交」各出现一次
  expect(screen.getAllByText('my submission').length).toBeGreaterThan(1)

  await user.type(
    screen.getByPlaceholderText('Reply to this match conversation'),
    'thanks'
  )
  await user.click(screen.getByRole('button', { name: 'Send message' }))

  await waitFor(() => {
    expect(mockedPostMessage).toHaveBeenCalledWith(7, 'thanks')
  })
})
