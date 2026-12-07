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
import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { createChannel, updateChannel } from '../api'
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import {
  transformFormDataToCreatePayload,
  transformFormDataToUpdatePayload,
  type ChannelFormValues,
} from '../lib'
import type { Channel } from '../types'

type UseChannelMutateFormParams = {
  currentRow?: Channel | null
  isEditing: boolean
  isMultiKeyChannel: boolean
  onSuccess: () => void
}

// spec 074：按「密钥 / 上游地址 / 覆盖与高级设置」三组分别过滤 ——
// 只有拿到对应权限的字段才会上送，防止细粒度授权时误改别的字段。
const KEY_UPDATE_FIELDS = ['key'] satisfies (keyof Channel)[]
const BASE_URL_UPDATE_FIELDS = ['base_url'] satisfies (keyof Channel)[]
const OVERRIDE_UPDATE_FIELDS = [
  'openai_organization',
  'param_override',
  'header_override',
  'setting',
  'settings',
  'other',
] satisfies (keyof Channel)[]

export function useChannelMutateForm(props: UseChannelMutateFormParams) {
  const { t } = useTranslation()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canEditKey = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.KEY_WRITE
  )
  const canEditBaseURL = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.BASE_URL_WRITE
  )
  const canEditOverride = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.OVERRIDE_WRITE
  )

  return useMutation({
    mutationFn: async (
      data: ChannelFormValues
    ): Promise<{ messageKey: string; channelId?: number }> => {
      if (props.isEditing && props.currentRow) {
        const payload = transformFormDataToUpdatePayload(
          data,
          props.currentRow.id
        )
        if (!data.key?.trim()) {
          delete payload.key
        }
        const fieldGroups: Array<[(keyof Channel)[], boolean]> = [
          [KEY_UPDATE_FIELDS, canEditKey],
          [BASE_URL_UPDATE_FIELDS, canEditBaseURL],
          [OVERRIDE_UPDATE_FIELDS, canEditOverride],
        ]
        for (const [fields, allowed] of fieldGroups) {
          if (allowed) continue
          for (const field of fields) {
            delete payload[field]
          }
        }
        const payloadWithKeyMode =
          canEditKey && data.key?.trim() && data.key_mode
            ? {
                ...payload,
                key_mode: data.key_mode,
              }
            : payload

        const response = await updateChannel(props.currentRow.id, {
          ...payloadWithKeyMode,
          ...(canEditKey
            ? { multi_key_mode: data.multi_key_type }
            : {}),
        })
        if (!response.success) {
          throw createServerError(response, t(ERROR_MESSAGES.UPDATE_FAILED))
        }
        return { messageKey: SUCCESS_MESSAGES.UPDATED }
      }

      const payload = transformFormDataToCreatePayload(data)
      const response = await createChannel(payload)
      if (!response.success) {
        throw createServerError(response, t(ERROR_MESSAGES.CREATE_FAILED))
      }
      // A login plugin opens its login dialog on the new channel.
      return {
        messageKey: SUCCESS_MESSAGES.CREATED,
        channelId: response.data?.ids?.[0],
      }
    },
    onSuccess: (result) => {
      toast.success(t(result.messageKey))
      props.onSuccess()
    },
    onError: (error: unknown) => {
      handleServerError(error, t(ERROR_MESSAGES.CREATE_FAILED))
    },
  })
}
