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
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DataTablePage } from '@/components/data-table/layout/data-table-page'

import { SectionPageLayout } from '../components/section-page-layout'

function forceMobileViewport() {
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    ...original(query),
    matches: query === '(max-width: 640px)',
  }))
}

function renderSectionPage(fixedContent: boolean) {
  return render(
    <SectionPageLayout fixedContent={fixedContent}>
      <SectionPageLayout.Title>Usage Logs</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div data-testid='page-root' className='flex h-full min-h-0 flex-col' />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function renderMobileList() {
  function Fixture() {
    const columns = [{ accessorKey: 'name', header: 'Name' }]
    const table = useReactTable({
      data: [],
      columns,
      getCoreRowModel: getCoreRowModel(),
    })
    return (
      <DataTablePage
        table={table}
        columns={columns}
        showPagination={false}
        mobile={<div data-testid='mobile-content' />}
      />
    )
  }
  return render(<Fixture />)
}

describe('mobile page scrolling contract', () => {
  it('scrolls the page region on phones instead of clipping the content area', () => {
    renderSectionPage(true)

    expect(screen.getByRole('main')).toHaveClass('max-sm:overflow-y-auto')
    expect(screen.getByTestId('page-root').parentElement).toHaveClass(
      'max-sm:overflow-visible',
      'max-sm:h-auto',
      'max-sm:flex-none'
    )
  })

  it('keeps the desktop content area filling and clipping inside its own box', () => {
    renderSectionPage(true)

    const contentArea = screen.getByTestId('page-root').parentElement
    expect(contentArea).toHaveClass('flex-1', 'min-h-0', 'overflow-hidden')
  })

  it('keeps the scrollable content area on desktop for non fixed-height pages', () => {
    renderSectionPage(false)

    const contentArea = screen.getByTestId('page-root').parentElement
    expect(contentArea).toHaveClass('flex-1', 'overflow-auto')
  })

  it('does not nest a second scroll container inside the mobile list', () => {
    forceMobileViewport()
    renderMobileList()

    const listWrapper = screen.getByTestId('mobile-content').parentElement
    expect(listWrapper).toHaveClass('max-sm:overflow-visible', 'sm:flex-1')
  })
})
