/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { Plug } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

import { getWildMonkeyConnection } from '../api'

/**
 * WildMonkeyConnectionCard 连接信息卡。
 *
 * 目标：用户**看一眼就能抄走** —— 本站 base_url + 该渠道的完整调用密钥 +
 * 一段可直接跑的 cURL。不需要用户自己拼路径、猜该填哪个 key。
 */
export function WildMonkeyConnectionCard() {
  const { t } = useTranslation()

  const connectionQuery = useQuery({
    queryKey: ['wild-monkey-connection'],
    queryFn: getWildMonkeyConnection,
  })

  const channels = connectionQuery.data?.channels ?? []
  const baseUrl = connectionQuery.data?.base_url ?? ''

  if (connectionQuery.isLoading) {
    return null
  }

  if (channels.length === 0) {
    return (
      <Card size='sm'>
        <CardHeader>
          <CardTitle className='text-base'>{t('Connection details')}</CardTitle>
          <CardDescription>
            {t('Add a channel first — then your base URL and key appear here.')}
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return (
    <Card size='sm'>
      <CardHeader>
        <CardTitle className='text-base'>
          {t('Connection details')}
        </CardTitle>
        <CardDescription>
          {t(
            'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.'
          )}
        </CardDescription>
        <CardDescription className='text-xs'>
          {t(
            'Same address as the main site — a Injection Center key simply works here instead of a regular API key.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-3'>
        <div className='space-y-1.5'>
          <div className='text-muted-foreground text-xs font-medium'>
            {t('Base URL')}
          </div>
          <div className='bg-muted/40 flex items-center gap-2 rounded-md px-2 py-1.5'>
            <code className='min-w-0 flex-1 break-all font-mono text-xs'>
              {baseUrl}
            </code>
            <CopyButton
              value={baseUrl}
              size='icon'
              variant='ghost'
              tooltip={t('Copy base URL')}
            />
          </div>
        </div>

        {channels.map((channel) => (
          <div key={channel.id} className='space-y-1.5'>
            <div className='text-muted-foreground text-xs font-medium'>
              {t('Access key')} — {channel.name}
            </div>
            <div className='bg-muted/40 flex items-center gap-2 rounded-md px-2 py-1.5'>
              <code className='min-w-0 flex-1 break-all font-mono text-xs'>
                {channel.access_key}
              </code>
              <CopyButton
                value={channel.access_key}
                size='icon'
                variant='ghost'
                tooltip={t('Copy access key')}
              />
            </div>
            <details className='group'>
              <summary className='text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 text-xs'>
                <Plug className='size-3' aria-hidden='true' />
                {t('Show cURL example')}
              </summary>
              <div className='mt-1.5 flex items-start gap-2'>
                <pre className='bg-muted/40 min-w-0 flex-1 overflow-x-auto rounded-md p-2 font-mono text-[11px] leading-relaxed'>
                  {channel.curl.openai}
                </pre>
                <CopyButton
                  value={channel.curl.openai}
                  size='icon'
                  variant='ghost'
                  tooltip={t('Copy cURL example')}
                />
              </div>
            </details>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
