import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { usePlaygroundStore } from '@/stores/playground-store'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../constants'
import { useChatHandler } from '../use-chat-handler'

const deferred = <T,>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const cancel = vi.fn()
let reply = deferred<unknown>()
vi.mock('../../api', () => ({
  sendChatCompletion: (_payload: unknown, signal: AbortSignal) => {
    signal.addEventListener('abort', cancel)
    return reply.promise
  },
}))

function Page({ stream = false }: { stream?: boolean }) {
  const session = useChatHandler({
    config: { ...DEFAULT_CONFIG, stream },
    parameterEnabled: DEFAULT_PARAMETER_ENABLED,
  })
  return (
    <>
      <output data-testid='loading'>{String(session.isGenerating)}</output>
      <button
        type='button'
        onClick={() =>
          void session.sendChat([
            {
              key: 'pending',
              from: 'assistant',
              versions: [{ id: 'v1', content: '' }],
              status: 'loading',
            },
          ])
        }
      >
        Send
      </button>
    </>
  )
}

beforeEach(() => {
  usePlaygroundStore.setState({ messages: [], stream: null })
  usePlaygroundStore.getState().attach()
  cancel.mockClear()
  reply = deferred()
})
afterEach(cleanup)

test('leaving the playground keeps a normal chat completion running', async () => {
  const user = userEvent.setup()
  const page = render(<Page />)
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect(screen.getByTestId('loading')).toHaveTextContent('true')
  page.unmount()
  expect(cancel).not.toHaveBeenCalled()
  reply.resolve({
    choices: [
      {
        message: { role: 'assistant', content: 'finished while away' },
        finish_reason: 'stop',
      },
    ],
  })
  await vi.waitFor(() =>
    expect(
      usePlaygroundStore.getState().messages.at(-1)?.versions[0].content
    ).toBe('finished while away')
  )
  expect(usePlaygroundStore.getState().requestPending).toBe(false)
})
