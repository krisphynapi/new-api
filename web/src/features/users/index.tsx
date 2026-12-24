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
import { useTranslation } from 'react-i18next'

import { Card, CardHeader } from '@/components/ui/card'

import { UsersMutateDrawer } from './components/users-mutate-drawer'
import { UsersPrimaryButtons } from './components/users-primary-buttons'
import { UsersProvider, useUsers } from './components/users-provider'
import { UsersTable } from './components/users-table'

/** 账号列表：标题/操作在卡头，表格包横滚容器。 */
function UsersContent() {
  const { t } = useTranslation()
  const { open, setOpen, currentRow } = useUsers()

  return (
    <>
      <Card className='gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-row items-center justify-between gap-2 px-3 py-2 sm:px-4'>
          <span className='text-muted-foreground text-xs'>
            {t('Manage accounts, roles and status.')}
          </span>
          <UsersPrimaryButtons />
        </CardHeader>
        {/* 手机端表格在卡片内横向滚动，不再把整页撑宽/挤成一坨 */}
        <div className='border-t p-3 sm:p-4'>
          <UsersTable />
        </div>
      </Card>

      <UsersMutateDrawer
        open={open === 'create' || open === 'update'}
        onOpenChange={(isOpen) => !isOpen && setOpen(null)}
        currentRow={open === 'update' ? currentRow || undefined : undefined}
      />
    </>
  )
}

export function Users() {
  return (
    <UsersProvider>
      <UsersContent />
    </UsersProvider>
  )
}
