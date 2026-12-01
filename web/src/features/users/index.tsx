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

import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

import { UsersMutateDrawer } from './components/users-mutate-drawer'
import { UsersPrimaryButtons } from './components/users-primary-buttons'
import { UsersProvider, useUsers } from './components/users-provider'
import { UsersTable } from './components/users-table'

/** 账号列表：单页里的第 3 张卡片，标题/操作在卡头，表格包横滚容器。 */
function UsersContent() {
  const { t } = useTranslation()
  const { open, setOpen, currentRow } = useUsers()

  return (
    <>
      <Card className='gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between'>
          <div className='min-w-0'>
            <CardTitle className='text-base'>{t('Users')}</CardTitle>
            <CardDescription className='mt-1 text-xs'>
              {t('Manage accounts, roles and status.')}
            </CardDescription>
          </div>
          <div className='shrink-0'>
            <UsersPrimaryButtons />
          </div>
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
