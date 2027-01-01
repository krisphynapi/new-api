import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { RawCaptureStep } from '../components/raw-data/RawCaptureStep'

const settings = {
  enabled: false,
  mode: 'conversation' as const,
  all_groups: false,
  groups: null as string[] | null,
  models: null as string[] | null,
  allowed_users: null as number[] | null,
  excluded_users: null as number[] | null,
  retention_days: 17,
  max_size_mb: 1024,
}

let client: QueryClient

function renderStep() {
  return render(
    <QueryClientProvider client={client}>
      <RawCaptureStep />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/settings') {
      return { data: { success: true, data: settings } }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/channel/models_enabled') {
      return { data: { success: true, data: ['example-model'] } }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

describe('RawCaptureStep', () => {
  it('keeps controls usable when saved list fields are null', async () => {
    renderStep()
    expect(await screen.findByDisplayValue('17')).toBeEnabled()
    expect(
      screen.getByRole('combobox', { name: 'Groups to collect' })
    ).toBeEnabled()
    expect(
      screen.getByRole('combobox', { name: 'Models to collect' })
    ).toBeEnabled()
    expect(
      screen.getByRole('combobox', { name: 'Always collect' })
    ).toBeEnabled()
    expect(
      screen.getByRole('combobox', { name: 'Never collect' })
    ).toBeEnabled()
    expect(
      screen.getByRole('switch', { name: 'Enable raw capture' })
    ).toBeEnabled()
  })

  it('saves edited capture scope with mode rawdata', async () => {
    const user = userEvent.setup()
    const save = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: settings } })
    renderStep()
    await screen.findByDisplayValue('17')

    await user.click(screen.getByRole('switch', { name: 'Enable raw capture' }))
    const models = screen.getByRole('combobox', { name: 'Models to collect' })
    await user.click(models)
    await user.click(
      await screen.findByRole('option', { name: 'example-model' })
    )
    await user.keyboard('{Escape}')
    await user.click(
      screen.getByRole('button', { name: 'Save capture settings' })
    )

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        '/api/conversation-traces/settings',
        expect.objectContaining({
          mode: 'rawdata',
          enabled: true,
          all_groups: false,
          groups: [],
          models: ['example-model'],
          allowed_users: [],
          excluded_users: [],
          retention_days: 17,
          max_size_mb: 1024,
        }),
        expect.objectContaining({ skipAuthRefresh: true })
      )
    )
  })

  it('reverts the draft when reset changes is confirmed', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, data: settings },
    })
    renderStep()
    await screen.findByDisplayValue('17')

    const models = screen.getByRole('combobox', { name: 'Models to collect' })
    await user.click(models)
    await user.click(
      await screen.findByRole('option', { name: 'example-model' })
    )
    await user.keyboard('{Escape}')
    expect(await screen.findByText('example-model')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Reset changes' }))
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard unsaved changes?',
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Reset changes' })
    )

    await waitFor(() =>
      expect(screen.queryByText('example-model')).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole('button', { name: 'Save capture settings' })
    ).toBeDisabled()
  })

  it('shows an error and keeps the draft when saving fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'put').mockRejectedValue(new Error('save failed'))
    const error = vi.spyOn(toast, 'error')
    renderStep()
    await screen.findByDisplayValue('17')

    await user.click(screen.getByRole('switch', { name: 'Enable raw capture' }))
    await user.click(
      screen.getByRole('button', { name: 'Save capture settings' })
    )

    await waitFor(() => expect(error).toHaveBeenCalled())
    expect(
      screen.getByRole('button', { name: 'Save capture settings' })
    ).toBeEnabled()
  })

  it('clears the group selection when collect all groups is enabled', async () => {
    const user = userEvent.setup()
    const save = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: settings } })
    renderStep()
    await screen.findByDisplayValue('17')

    const groups = screen.getByRole('combobox', { name: 'Groups to collect' })
    await user.click(groups)
    await user.click(await screen.findByRole('option', { name: 'default' }))
    await user.keyboard('{Escape}')
    await user.click(
      screen.getByRole('checkbox', { name: 'Collect all groups' })
    )

    expect(
      screen.queryByRole('combobox', { name: 'Groups to collect' })
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Save capture settings' })
    )
    await waitFor(() =>
      expect(save).toHaveBeenLastCalledWith(
        '/api/conversation-traces/settings',
        expect.objectContaining({ all_groups: true, groups: [] }),
        expect.objectContaining({ skipAuthRefresh: true })
      )
    )
  })
})
