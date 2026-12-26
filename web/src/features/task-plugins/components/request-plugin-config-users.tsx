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
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { getUser, searchUsers } from '@/features/users/api'
import type { User } from '@/features/users/types'
import { useDebounce } from '@/hooks/use-debounce'
import { createServerError } from '@/lib/server-error-message'

type RequestPluginConfigUsersProps = {
  id: string
  value: string[]
  ariaLabel?: string
  maxItems?: number
  disabled?: boolean
  invalid?: boolean
  onChange: (value: string[]) => void
}

const USER_ID = /^[1-9][0-9]{0,15}$/

function userLabel(id: string, users: Map<string, User>) {
  const user = users.get(id)
  return user ? `${user.username} (#${id})` : `#${id}`
}

/**
 * A list of user IDs edited as chips. The search asks the gateway for users
 * by username or ID; a typed decimal ID not found can still be added as is.
 */
export function RequestPluginConfigUsers(props: RequestPluginConfigUsersProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const chipsAnchor = useComboboxAnchor()
  const [open, setOpen] = useState(false)
  const [inputValue, setInputValue] = useState('')
  const keyword = useDebounce(inputValue.trim(), 250)
  const search = useQuery({
    queryKey: ['request-plugin-users', keyword],
    queryFn: async () => {
      const response = await searchUsers({ keyword, p: 1, page_size: 20 })
      if (!response.success) throw createServerError(response)
      return response.data?.items ?? []
    },
    enabled: open,
    retry: false,
    staleTime: 30_000,
    meta: { errorToast: false },
  })
  const selected = useQueries({
    queries: props.value.map((id) => ({
      queryKey: ['request-plugin-user', id],
      queryFn: async () => {
        const response = await getUser(Number(id))
        if (!response.success || !response.data) {
          throw createServerError(response)
        }
        return response.data
      },
      enabled: USER_ID.test(id),
      retry: false,
      staleTime: 5 * 60_000,
      meta: { errorToast: false },
    })),
  })

  const users = new Map<string, User>()
  for (const user of search.data ?? []) users.set(String(user.id), user)
  for (const result of selected) {
    if (result.data) users.set(String(result.data.id), result.data)
  }

  const typed = inputValue.trim()
  const results = search.data ?? []
  const canAddId =
    USER_ID.test(typed) &&
    !props.value.includes(typed) &&
    !results.some((user) => String(user.id) === typed)
  const items = [
    ...new Set([
      ...props.value,
      ...results.map((user) => String(user.id)),
      ...(canAddId ? [typed] : []),
    ]),
  ]

  const choose = (next: string[]) => {
    if (props.maxItems !== undefined && next.length > props.maxItems) return
    for (const id of next) {
      if (props.value.includes(id)) continue
      const user = users.get(id)
      if (user) queryClient.setQueryData(['request-plugin-user', id], user)
    }
    props.onChange(next)
    setInputValue('')
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || !canAddId) return
    const popup = document.querySelector<HTMLElement>(
      '[data-slot="combobox-content"][data-open]'
    )
    if (popup?.querySelector('[data-highlighted]')) return
    event.preventDefault()
    choose([...props.value, typed])
  }

  return (
    <Combobox
      multiple
      items={items}
      value={props.value}
      onValueChange={choose}
      inputValue={inputValue}
      onInputValueChange={setInputValue}
      open={open}
      onOpenChange={setOpen}
      disabled={props.disabled}
      filter={null}
    >
      <ComboboxChips ref={chipsAnchor} className='w-full'>
        <ComboboxValue>
          {(values: string[]) => (
            <>
              {values.map((id) => (
                <ComboboxChip key={id}>{userLabel(id, users)}</ComboboxChip>
              ))}
            </>
          )}
        </ComboboxValue>
        <ComboboxChipsInput
          id={props.id}
          aria-label={props.ariaLabel ?? t('Users')}
          aria-invalid={props.invalid ? true : undefined}
          placeholder={
            props.value.length === 0
              ? t('Search by username, ID or email')
              : undefined
          }
          onKeyDown={handleKeyDown}
        />
      </ComboboxChips>
      <ComboboxContent anchor={chipsAnchor}>
        <ComboboxList>
          <ComboboxCollection>
            {(item: string) => {
              const isNewId = canAddId && item === typed
              if (isNewId) {
                return (
                  <ComboboxItem key={item} value={item}>
                    <Plus aria-hidden='true' className='size-4' />
                    <span className='truncate'>
                      {t('Add user ID "{{value}}"', { value: item })}
                    </span>
                  </ComboboxItem>
                )
              }
              const user = users.get(item)
              return (
                <ComboboxItem key={item} value={item}>
                  <span className='min-w-0 flex-1 truncate'>
                    {userLabel(item, users)}
                  </span>
                  {user?.display_name && (
                    <span className='text-muted-foreground max-w-32 shrink-0 truncate text-xs'>
                      {user.display_name}
                    </span>
                  )}
                  {user?.group && (
                    <span className='text-muted-foreground max-w-24 shrink-0 truncate text-xs'>
                      {user.group}
                    </span>
                  )}
                </ComboboxItem>
              )
            }}
          </ComboboxCollection>
        </ComboboxList>
        <ComboboxEmpty>
          {search.isFetching ? t('Loading...') : t('No matching items')}
        </ComboboxEmpty>
      </ComboboxContent>
    </Combobox>
  )
}
