import { FileJson } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { TraceList } from './components/TraceList'
import { TraceSettings } from './components/TraceSettings'

export function ConversationTracesPage() {
  const { t } = useTranslation()

  return (
    <main className='mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 md:px-8'>
      <header className='flex flex-wrap items-start justify-between gap-4'>
        <div className='space-y-2'>
          <p className='text-muted-foreground text-sm font-medium'>
            {t('Administration')}
          </p>
          <h1 className='text-3xl font-semibold tracking-tight'>
            {t('Conversation traces')}
          </h1>
          <p className='text-muted-foreground max-w-3xl text-sm'>
            {t(
              'Collect complete conversation history, including tool calls and results, as JSON files.'
            )}
          </p>
        </div>
        <div className='bg-muted text-muted-foreground flex items-center gap-2 rounded-full px-3 py-1.5 text-xs'>
          <FileJson className='size-4' aria-hidden='true' />
          {t('Stored as JSON files')}
        </div>
      </header>
      <TraceSettings />
      <TraceList />
    </main>
  )
}
