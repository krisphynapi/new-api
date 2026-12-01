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

import { Badge } from '@/components/ui/badge'

import type { TicketStatus } from '../api'

const STATUS_STYLES: Record<TicketStatus, string> = {
  open: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  processing: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
  resolved: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  closed: 'bg-muted text-muted-foreground',
}

const STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Pending',
  processing: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
}

export function TicketStatusBadge(props: { status: TicketStatus }) {
  const { t } = useTranslation()
  return (
    <Badge
      variant='secondary'
      className={STATUS_STYLES[props.status] ?? STATUS_STYLES.closed}
    >
      {t(STATUS_LABELS[props.status] ?? STATUS_LABELS.closed)}
    </Badge>
  )
}
