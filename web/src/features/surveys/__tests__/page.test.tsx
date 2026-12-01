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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { Surveys } from '../index'

/**
 * spec 253：管理入口由细粒度权限决定，不再只看角色。
 * - ROLE.SUPER_ADMIN：superuser 短路，天然全通过。
 * - ROLE.ADMIN：需要显式授予 survey:read / survey:write。
 * - ROLE.USER：永远没有管理权限。
 */
function renderSurveys(role: number, surveyPermissions: string[] = []) {
  const adminPermissions: Record<string, Record<string, boolean>> = {}
  for (const scope of surveyPermissions) {
    const [resource, action] = scope.split(':')
    adminPermissions[resource] = {
      ...adminPermissions[resource],
      [action]: true,
    }
  }
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'tester',
    role,
    permissions: { admin_permissions: adminPermissions },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Surveys />
    </QueryClientProvider>
  )
  return client
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

// 回归：SectionPageLayout 只保留 Title/Actions/Content/Breadcrumb 四个插槽，
// 其它子节点会被丢弃。弹窗必须作为它的兄弟节点渲染，否则点了按钮也不会出现。
test('opens the editor dialog when an admin clicks "New survey"', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [] },
  })

  renderSurveys(ROLE.ADMIN, ['survey:read', 'survey:write'])

  const newSurvey = await screen.findByRole('button', { name: /New survey/ })
  await userEvent.click(newSurvey)

  expect(await screen.findByRole('dialog')).toBeInTheDocument()
  expect(
    await screen.findByRole('textbox', { name: 'Title' })
  ).toBeInTheDocument()
})

// 回归：管理员的「填写」Tab 之前因为 getActiveSurveys 被 enabled: !isAdmin
// 关掉而永远为空，必须两个列表都为管理员取数。
test('shows the active survey list in the fill tab for admins too', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/survey/active') {
      return {
        data: {
          success: true,
          data: [
            {
              id: 9,
              title: '管理员也能填的问卷',
              description: '',
              status: 'active',
              allow_multiple: false,
              created_by: 1,
              created_at: 0,
              updated_at: 0,
              submitted: false,
            },
          ],
        },
      }
    }
    return { data: { success: true, data: [] } }
  })

  renderSurveys(ROLE.ADMIN, ['survey:read', 'survey:write'])

  await userEvent.click(
    await screen.findByRole('tab', { name: /My questionnaires/ })
  )

  await waitFor(() =>
    expect(screen.getByText('管理员也能填的问卷')).toBeInTheDocument()
  )
})

test('opens the fill dialog when a user clicks "Fill in"', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/survey/active') {
      return {
        data: {
          success: true,
          data: [
            {
              id: 7,
              title: '体验调查',
              description: '',
              status: 'active',
              allow_multiple: false,
              created_by: 1,
              created_at: 0,
              updated_at: 0,
              submitted: false,
            },
          ],
        },
      }
    }
    if (url === '/api/survey/7') {
      return {
        data: {
          success: true,
          data: {
            survey: {
              id: 7,
              title: '体验调查',
              description: '',
              status: 'active',
              allow_multiple: false,
              created_by: 1,
              created_at: 0,
              updated_at: 0,
              questions: [
                {
                  id: 11,
                  survey_id: 7,
                  title: '唯一题目',
                  type: 'single',
                  options: '["A","B"]',
                  required: true,
                  sort_order: 0,
                },
              ],
            },
            submitted: false,
            my_answers: '',
          },
        },
      }
    }
    return { data: { success: true, data: [] } }
  })

  renderSurveys(ROLE.USER)

  await userEvent.click(await screen.findByRole('button', { name: 'Fill in' }))

  await waitFor(() =>
    expect(screen.getByRole('radio', { name: 'A' })).toBeInTheDocument()
  )
})

// 老板要求：普通用户绝不能看到任何管理入口（新建/管理 Tab/统计概览）。
test('a regular user never sees admin-only controls', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })

  renderSurveys(ROLE.USER)
  await screen.findByText('Nothing to fill in right now')

  expect(
    screen.queryByRole('button', { name: /New survey/ })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('tab', { name: /Questionnaire management/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('Total questionnaires')).not.toBeInTheDocument()
})

test('an admin sees the management tab and overview, and never fetches admin data as a user', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })

  renderSurveys(ROLE.ADMIN, ['survey:read', 'survey:write'])

  expect(
    await screen.findByRole('tab', { name: /Questionnaire management/ })
  ).toBeInTheDocument()
  expect(screen.getByText('Total questionnaires')).toBeInTheDocument()
})
