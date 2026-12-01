import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { WildMonkeyWorkspace } from '../workspace'

const permissions = vi.hoisted(() => ({ allowed: false }))
vi.mock('@/lib/admin-permissions', () => ({
  hasPermission: () => permissions.allowed,
}))
vi.mock('@/stores/auth-store', () => ({ useAuthStore: () => ({ id: 7 }) }))
vi.mock('../index', () => ({ WildMonkey: () => <div>Personal workspace</div> }))
vi.mock('../ops-board', () => ({
  WildMonkeyOpsBoard: () => <div>Operations workspace</div>,
}))

describe('wild monkey unified workspace', () => {
  beforeEach(() => {
    permissions.allowed = false
  })
  it('keeps the operations board unavailable to ordinary users', () => {
    render(<WildMonkeyWorkspace />)
    expect(screen.getByText('Personal workspace')).toBeVisible()
    expect(screen.queryByText('Operations workspace')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  })
  it('lets authorized administrators switch both features in one workspace', () => {
    permissions.allowed = true
    render(<WildMonkeyWorkspace initialView='operations' />)
    expect(screen.getByText('Operations workspace')).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Injection Center' }))
    expect(screen.getByText('Personal workspace')).toBeVisible()
  })
})
