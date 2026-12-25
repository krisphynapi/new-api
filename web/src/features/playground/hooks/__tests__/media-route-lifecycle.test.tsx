import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { usePlaygroundStore } from '@/stores/playground-store'

import { DEFAULT_CONFIG } from '../../constants'
import { useMediaGeneration } from '../use-media-generation'

const deferred = <T,>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const calls = vi.hoisted(() => ({ image: 0, video: 0, aborted: 0, task: 0 }))
let image = deferred<unknown>()
let video = deferred<unknown>()
vi.mock('../../api', () => ({
  generateImage: (_payload: unknown, signal: AbortSignal) => {
    calls.image += 1
    signal.addEventListener('abort', () => {
      calls.aborted += 1
    })
    return image.promise
  },
  submitVideoTask: (_payload: unknown, signal: AbortSignal) => {
    calls.video += 1
    signal.addEventListener('abort', () => {
      calls.aborted += 1
    })
    return video.promise
  },
  getVideoTask: () => {
    calls.task += 1
    return Promise.resolve({ id: 'v1', status: 'processing' })
  },
}))

function Page() {
  const session = useMediaGeneration({
    config: { ...DEFAULT_CONFIG, mode: 'image' },
  })
  return (
    <>
      <output data-testid='busy'>{String(session.isMediaGenerating)}</output>
      <button type='button' onClick={() => void session.sendMedia('a cat')}>
        Generate
      </button>
    </>
  )
}

beforeEach(() => {
  calls.image = 0
  calls.video = 0
  calls.aborted = 0
  calls.task = 0
  usePlaygroundStore.getState().stopMedia()
  usePlaygroundStore.setState({
    messages: [],
    stream: null,
    requestPending: false,
  })
  usePlaygroundStore.getState().attach()
  image = deferred()
  video = deferred()
})
afterEach(cleanup)

test('switching pages keeps an image request running and publishes it on return', async () => {
  const user = userEvent.setup()
  const page = render(<Page />)
  await user.click(screen.getByRole('button', { name: 'Generate' }))
  expect(screen.getByTestId('busy')).toHaveTextContent('true')
  page.unmount()
  expect(calls.aborted).toBe(0)
  const attach = usePlaygroundStore.getState().attach()
  await act(async () => {
    image.resolve([{ url: 'https://example.test/image.png' }])
  })
  expect(calls.image).toBe(1)
  expect(usePlaygroundStore.getState().messages.at(-1)?.media?.status).toBe(
    'ready'
  )
  attach()
  expect(usePlaygroundStore.getState().messages.at(-1)?.media?.status).toBe(
    'ready'
  )
})

function VideoPage() {
  const session = useMediaGeneration({
    config: { ...DEFAULT_CONFIG, mode: 'video' },
  })
  return (
    <>
      <output data-testid='busy'>{String(session.isMediaGenerating)}</output>
      <button type='button' onClick={() => void session.sendMedia('a cat')}>
        Generate
      </button>
    </>
  )
}

test('switching pages keeps video polling alive until the task is ready', async () => {
  const user = userEvent.setup()
  const page = render(<VideoPage />)
  await user.click(screen.getByRole('button', { name: 'Generate' }))
  expect(screen.getByTestId('busy')).toHaveTextContent('true')
  page.unmount()
  await act(async () => {
    video.resolve({ id: 'v1', status: 'queued' })
  })
  await vi.waitFor(() => expect(calls.task).toBe(1), { timeout: 6000 })
  expect(usePlaygroundStore.getState().mediaBusy).toBe(true)
  await act(async () => usePlaygroundStore.getState().clearMessages())
})
