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
import { zodResolver } from '@hookform/resolvers/zod'
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { positiveIntegerSchema } from '../../utils/numeric-field'
import { GroupRatioForm } from '../group-ratio-form'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const defaults = {
  GroupRatio: '{"default":1,"vip":0.8}',
  TopupGroupRatio: '{"vip":1.2}',
  UserUsableGroups: '{"default":"Standard access","vip":"Premium access"}',
  GroupGroupRatio: '{}',
  AutoGroups: '["default","vip"]',
  MaxTokenAutoGroups: 5,
  DefaultUseAutoGroup: false,
  GroupSpecialUsableGroup: '{}',
  DeclarationGroups: '[]',
  DeclarationEnabled: false,
  GroupMediaTags: '{}',
  MonitorExcludedGroups: '[]',
  GroupCategories:
    '{"categories":[{"id":"openai","name":"OpenAI"}],"assignments":{}}',
}

const schema = z.object({
  GroupRatio: z.string(),
  TopupGroupRatio: z.string(),
  UserUsableGroups: z.string(),
  GroupGroupRatio: z.string(),
  AutoGroups: z.string(),
  MaxTokenAutoGroups: positiveIntegerSchema('Enter a positive integer'),
  DefaultUseAutoGroup: z.boolean(),
  GroupSpecialUsableGroup: z.string(),
  DeclarationGroups: z.string(),
  DeclarationEnabled: z.boolean(),
  GroupMediaTags: z.string(),
  MonitorExcludedGroups: z.string(),
  GroupCategories: z.string(),
})

function Fixture(props: {
  onSave?: (values: typeof defaults) => Promise<void>
  initial?: Partial<typeof defaults>
  isSaving?: boolean
}) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const form = useForm({
    defaultValues: { ...defaults, ...props.initial },
    resolver: zodResolver(schema),
  })
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <GroupRatioForm
        form={form}
        onSave={props.onSave ?? (async () => {})}
        isSaving={props.isSaving ?? false}
      />
    </SettingsPageProvider>
  )
}

describe('group settings workspace', () => {
  it('sorts names alphabetically and Chinese names by pinyin', () => {
    render(
      <Fixture
        initial={{
          GroupRatio: '{"张":1,"赵":1,"李":1,"阿":1,"Zebra":1,"Apple":1}',
          UserUsableGroups: '{}',
          TopupGroupRatio: '{}',
        }}
      />
    )
    const names = screen
      .getAllByRole('textbox', { name: 'Group name' })
      .map((input) => (input as HTMLInputElement).value)
    expect(names.indexOf('Apple')).toBeLessThan(names.indexOf('Zebra'))
    expect(
      names.filter((name) => ['张', '赵', '李', '阿'].includes(name))
    ).toEqual(['阿', '李', '张', '赵'])
  })
  it('groups pricing rows by vendor and filters them with vendor chips', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupRatio: '{"default":1,"vip":1,"z-openai":1,"a-anthropic":1}',
          UserUsableGroups: '{}',
          TopupGroupRatio: '{}',
          GroupCategories: JSON.stringify({
            categories: [
              { id: 'openai', name: 'OpenAI' },
              { id: 'anthropic', name: 'Anthropic' },
            ],
            assignments: {
              default: 'openai',
              'z-openai': 'openai',
              vip: 'anthropic',
              'a-anthropic': 'anthropic',
            },
          }),
        }}
      />
    )
    const groupNames = () =>
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)

    expect(groupNames()).toEqual(['default', 'z-openai', 'a-anthropic', 'vip'])

    const vendorGroup = screen.getByRole('group', { name: 'Vendors' })
    await user.click(
      within(vendorGroup).getByRole('button', { name: /^OpenAI/ })
    )
    expect(groupNames()).toEqual(['default', 'z-openai'])

    await user.click(screen.getByRole('button', { name: 'Add group' }))
    // 新建分组默认未分组，并自动切回全部供应商，保证新行可见。
    expect(groupNames()).toEqual([
      'default',
      'z-openai',
      'a-anthropic',
      'vip',
      'group_1',
    ])
  })

  it('saves a newly added named group without renaming a nonexistent group', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(
      async (_values: typeof defaults, _renames?: Record<string, string>) => {}
    )
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    const name = screen.getByDisplayValue('group_1')
    await user.clear(name)
    await user.type(name, 'new-group')
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][1]).toEqual({})
    expect(JSON.parse(onSave.mock.calls[0][0].GroupRatio)).toHaveProperty(
      'new-group',
      1
    )
    expect(toast.success).toHaveBeenCalledWith('Settings saved')
  })
  it('shows the server error and keeps edited groups after a failed save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => {
      throw new Error('original group does not exist')
    })
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('original group does not exist')
    )
    expect(screen.getByDisplayValue('group_1')).toBeVisible()
  })
  it('preserves the original group identifier when saving a renamed group', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(
      async (_values: typeof defaults, _renames?: Record<string, string>) => {}
    )
    render(<Fixture onSave={onSave} />)
    const name = screen.getAllByRole('textbox', { name: 'Group name' })[1]
    await user.clear(name)
    await user.type(name, 'premium')
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][1]).toEqual({ vip: 'premium' })
    expect(JSON.parse(onSave.mock.calls[0][0].GroupRatio)).toHaveProperty(
      'premium'
    )
  })
  it('filters by description and clears search without discarding edits', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    const search = screen.getByRole('textbox', {
      name: 'Search groups by name or description',
    })
    await user.type(search, 'PREMIUM')
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      1
    )
    expect(screen.getByRole('textbox', { name: 'Group name' })).toHaveValue(
      'vip'
    )
    await user.clear(screen.getByRole('spinbutton', { name: 'Ratio' }))
    await user.type(screen.getByRole('spinbutton', { name: 'Ratio' }), '0.6')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      2
    )
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]).toHaveValue(
      0.6
    )
    await user.type(search, 'missing')
    expect(screen.getByText('No results found')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(search).toHaveValue('')
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['default', 'group_1', 'vip'])
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[2]).toHaveValue(
      0.6
    )
  })

  it('sorts consecutive new groups and saves them without changing existing settings', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: 'Add group' }))
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['default', 'group_1', 'group_2', 'vip'])

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = onSave.mock.calls[0][0]
    expect(JSON.parse(saved.GroupRatio)).toEqual({
      group_2: 1,
      group_1: 1,
      default: 1,
      vip: 0.8,
    })
    expect(JSON.parse(saved.UserUsableGroups)).toEqual({
      group_2: '',
      group_1: '',
      default: 'Standard access',
      vip: 'Premium access',
    })
    expect(JSON.parse(saved.TopupGroupRatio)).toEqual({ vip: 1.2 })
    expect(saved.AutoGroups).toBe(defaults.AutoGroups)
  })

  it('keeps unfinished visibility rules while switching sections and supports keyboard tabs', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupSpecialUsableGroup: '{"vip":{"+:default":"Standard"}}',
        }}
      />
    )
    const pricing = screen.getByRole('tab', { name: 'Pricing groups' })
    pricing.focus()
    await user.keyboard('{ArrowRight}{Enter}')
    expect(
      screen.getByRole('tab', { name: 'Special ratio rules' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.queryByRole('table', { name: 'Pricing groups' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    await user.click(pricing)
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    const toggle = screen.getByRole('button', { name: 'Rules for vip' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('reorders and removes auto groups with named controls and saves across sections', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Move vip up' }))
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('vip')
    await user.click(
      screen.getByRole('switch', { name: 'Default to auto groups' })
    )
    await user.click(screen.getByRole('button', { name: 'Remove default' }))
    expect(screen.getByRole('button', { name: 'Move vip up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        AutoGroups: '[\n  "vip"\n]',
        DefaultUseAutoGroup: true,
      })
    )
  })

  it('reorders from the drag handle with arrow keys, preserves unknown groups and saves the new order', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(
      <Fixture
        onSave={onSave}
        initial={{
          AutoGroups: '["default","vip","retired"]',
          MaxTokenAutoGroups: 1,
        }}
      />
    )
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(
      'default'
    )
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(within(list).getAllByRole('listitem')[2]).toHaveTextContent(
      'default'
    )
    expect(handle).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent(
      'default'
    )
    expect(screen.getByText('Not in pricing table')).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(JSON.parse(onSave.mock.calls[0][0].AutoGroups)).toEqual([
      'vip',
      'default',
      'retired',
    ])
  })

  it('keeps a single auto group unchanged when using its drag handle keyboard controls', async () => {
    const user = userEvent.setup()
    render(<Fixture initial={{ AutoGroups: '["default"]' }} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}{ArrowDown}')
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(within(list).getByRole('listitem')).toHaveTextContent('default')
    expect(handle).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Move default down' })
    ).toBeDisabled()
  })

  it('opens the auto section and focuses its invalid limit when saving from another section', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    fireEvent.change(
      screen.getByRole('spinbutton', {
        name: 'Maximum custom groups per token',
      }),
      { target: { value: '0' } }
    )
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Auto group order' })
      ).toHaveAttribute('aria-selected', 'true')
    )
    const input = screen.getByRole('spinbutton', {
      name: 'Maximum custom groups per token',
    })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(input).toHaveFocus())
    expect(screen.getByText('Enter a positive integer')).toBeVisible()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows empty state guidance and disables save during a pending request', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        isSaving
        initial={{
          GroupRatio: '{}',
          TopupGroupRatio: '{}',
          UserUsableGroups: '{}',
          AutoGroups: '[]',
        }}
      />
    )
    expect(
      screen.getByText('No groups yet. Add a group to get started.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    expect(
      screen.getByText('Base group ratios apply until you add an override.')
    ).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    expect(screen.getByText('No auto groups configured')).toBeVisible()
  })

  it('creates a category and assigns it to a group before saving', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(
      async (_values: typeof defaults, _renames?: Record<string, string>) => {}
    )
    render(
      <Fixture
        onSave={onSave}
        initial={{
          GroupCategories: JSON.stringify({
            categories: [{ id: 'openai', name: 'OpenAI', icon: 'OpenAI' }],
            assignments: {},
          }),
        }}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Manage categories' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Manage group categories',
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Add category' })
    )
    const nameInputs = within(dialog).getAllByRole('textbox', {
      name: 'Category name',
    })
    await user.type(nameInputs[nameInputs.length - 1], '混合国模')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))

    const categorySelects = screen.getAllByLabelText('Category')
    await user.click(categorySelects[0])
    await user.click(await screen.findByRole('option', { name: '混合国模' }))

    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = JSON.parse(onSave.mock.calls[0][0].GroupCategories)
    expect(saved.categories).toContainEqual({
      id: expect.any(String),
      name: '混合国模',
    })
    const newCategory = saved.categories.find(
      (category: { name: string }) => category.name === '混合国模'
    )
    expect(saved.assignments.default).toBe(newCategory.id)
  })

  it('offers the full built-in provider icon library when adding a category', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(
      async (_values: typeof defaults, _renames?: Record<string, string>) => {}
    )
    render(
      <Fixture
        onSave={onSave}
        initial={{
          GroupCategories: JSON.stringify({
            categories: [{ id: 'openai', name: 'OpenAI', icon: 'OpenAI' }],
            assignments: {},
          }),
        }}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Manage categories' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Manage group categories',
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Add category' })
    )
    const nameInputs = within(dialog).getAllByRole('textbox', {
      name: 'Category name',
    })
    await user.type(nameInputs[nameInputs.length - 1], 'Perplexity')
    // A new category starts with the folder fallback until an icon is chosen.
    expect(dialog.querySelector('svg.lucide-folder')).not.toBeNull()

    const iconInputs = within(dialog).getAllByRole('combobox', {
      name: 'Category icon',
    })
    await user.type(iconInputs[iconInputs.length - 1], 'Perplexity')
    // Perplexity is outside the old hand-picked icon shortlist, so finding it
    // confirms the complete @lobehub/icons provider library is available.
    await user.click(
      await screen.findByRole('option', { name: /Perplexity\.Color/ })
    )
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await user.click(
      screen.getByRole('button', { name: 'Save group settings' })
    )
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = JSON.parse(onSave.mock.calls[0][0].GroupCategories)
    expect(saved.categories).toContainEqual({
      id: expect.any(String),
      name: 'Perplexity',
      icon: 'Perplexity.Color',
    })
  })

  it('preserves pricing edits when switching between visual and JSON editors', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.clear(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    )
    await user.type(
      screen.getAllByRole('textbox', { name: 'Group description' })[1],
      'Updated description'
    )
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
    expect(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    ).toHaveValue('Updated description')
  })
})
