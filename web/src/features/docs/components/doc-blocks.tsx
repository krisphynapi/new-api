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
import {
  AlertTriangle,
  BadgeCheck,
  CircleAlert,
  Info,
  Lightbulb,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import { docBlockKey } from '../lib/block-key'
import type { CalloutTone, DocBlock } from '../types'

const calloutStyles: Record<
  CalloutTone,
  { icon: typeof Info; wrapper: string; iconClass: string }
> = {
  info: {
    icon: Info,
    wrapper:
      'border-sky-200/70 bg-sky-50/60 dark:border-sky-500/25 dark:bg-sky-500/10',
    iconClass: 'text-sky-600 dark:text-sky-300',
  },
  tip: {
    icon: Lightbulb,
    wrapper:
      'border-emerald-200/70 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-emerald-500/10',
    iconClass: 'text-emerald-600 dark:text-emerald-300',
  },
  warn: {
    icon: AlertTriangle,
    wrapper:
      'border-amber-200/70 bg-amber-50/60 dark:border-amber-500/25 dark:bg-amber-500/10',
    iconClass: 'text-amber-600 dark:text-amber-300',
  },
  danger: {
    icon: CircleAlert,
    wrapper:
      'border-rose-200/70 bg-rose-50/60 dark:border-rose-500/25 dark:bg-rose-500/10',
    iconClass: 'text-rose-600 dark:text-rose-300',
  },
}

function Callout(props: { tone: CalloutTone; title: string; text?: string }) {
  const style = calloutStyles[props.tone]
  const Icon = style.icon
  return (
    <Alert className={cn('items-start gap-x-2.5 border', style.wrapper)}>
      <Icon className={cn('mt-0.5 size-4', style.iconClass)} />
      <AlertTitle className='text-sm font-semibold'>{props.title}</AlertTitle>
      {props.text ? (
        <AlertDescription className='col-start-2 text-xs leading-relaxed'>
          {props.text}
        </AlertDescription>
      ) : null}
    </Alert>
  )
}

function ParamsTable(props: {
  rows: Array<{
    name: string
    type: string
    required?: boolean
    description: string
  }>
  caption?: string
}) {
  const { t } = useTranslation()
  return (
    <div className='space-y-2'>
      {props.caption ? (
        <p className='text-muted-foreground text-xs font-medium'>
          {props.caption}
        </p>
      ) : null}
      <div className='border-border/60 overflow-hidden rounded-lg border'>
        <Table>
          <TableHeader>
            <TableRow className='bg-muted/40 hover:bg-muted/40'>
              <TableHead className='w-[34%] text-xs'>
                {t('Parameter')}
              </TableHead>
              <TableHead className='w-[16%] text-xs'>{t('Type')}</TableHead>
              <TableHead className='text-xs'>{t('Description')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.rows.map((row) => (
              <TableRow key={row.name} className='align-top'>
                <TableCell className='py-2'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <code className='bg-muted/70 rounded px-1.5 py-0.5 font-mono text-[11px] font-medium'>
                      {row.name}
                    </code>
                    {row.required ? (
                      <Badge
                        variant='outline'
                        className='border-rose-300/70 px-1 py-0 text-[10px] text-rose-600 dark:border-rose-500/40 dark:text-rose-300'
                      >
                        {t('Required')}
                      </Badge>
                    ) : (
                      <Badge
                        variant='outline'
                        className='text-muted-foreground px-1 py-0 text-[10px]'
                      >
                        {t('Optional')}
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className='text-muted-foreground py-2 font-mono text-[11px]'>
                  {row.type}
                </TableCell>
                <TableCell className='text-muted-foreground py-2 text-xs leading-relaxed'>
                  {row.description}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function PlainTable(props: {
  columns: string[]
  rows: string[][]
  caption?: string
}) {
  return (
    <div className='space-y-2'>
      {props.caption ? (
        <p className='text-muted-foreground text-xs font-medium'>
          {props.caption}
        </p>
      ) : null}
      <div className='border-border/60 overflow-x-auto rounded-lg border'>
        <Table>
          <TableHeader>
            <TableRow className='bg-muted/40 hover:bg-muted/40'>
              {props.columns.map((column) => (
                <TableHead key={column} className='text-xs whitespace-nowrap'>
                  {column}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.rows.map((row) => (
              <TableRow key={row.join('|')} className='align-top'>
                {props.columns.map((column, columnIndex) => (
                  <TableCell
                    key={column}
                    className={cn(
                      'py-2 text-xs leading-relaxed',
                      columnIndex === 0
                        ? 'text-foreground font-medium'
                        : 'text-muted-foreground'
                    )}
                  >
                    {row[columnIndex] ?? ''}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function Steps(props: {
  items: Array<{ title: string; text?: string; blocks?: DocBlock[] }>
}) {
  return (
    <ol className='relative space-y-4 border-l border-dashed pl-6'>
      {props.items.map((item, index) => (
        <li key={item.title} className='relative'>
          <span className='bg-primary/10 text-primary ring-background absolute -left-[1.72rem] flex size-6 items-center justify-center rounded-full text-[11px] font-semibold ring-4'>
            {index + 1}
          </span>
          <p className='text-sm font-medium'>{item.title}</p>
          {item.text ? (
            <p className='text-muted-foreground mt-1 text-xs leading-relaxed'>
              {item.text}
            </p>
          ) : null}
          {item.blocks?.length ? (
            <div className='mt-2 space-y-2'>
              {item.blocks.map((block) => (
                <DocBlockRenderer key={docBlockKey(block)} block={block} />
              ))}
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

export function DocBlockRenderer(props: { block: DocBlock }) {
  const block = props.block
  switch (block.kind) {
    case 'text':
      return (
        <p className='text-muted-foreground text-sm leading-relaxed'>
          {block.text}
        </p>
      )
    case 'list':
      return (
        <ul className='space-y-1.5'>
          {block.items.map((item) => (
            <li key={item} className='flex gap-2 text-sm leading-relaxed'>
              <BadgeCheck className='text-primary/70 mt-0.5 size-3.5 shrink-0' />
              <span className='text-muted-foreground'>{item}</span>
            </li>
          ))}
        </ul>
      )
    case 'code':
      return (
        <CodeBlock
          code={block.code}
          filename={block.filename}
          language={block.language}
          showLineNumbers
          showToolbar
          title={block.filename ?? block.language}
        >
          <CodeBlockCopyButton />
        </CodeBlock>
      )
    case 'callout':
      return <Callout tone={block.tone} title={block.title} text={block.text} />
    case 'table':
      return (
        <PlainTable
          caption={block.caption}
          columns={block.columns}
          rows={block.rows}
        />
      )
    case 'params':
      return <ParamsTable caption={block.caption} rows={block.rows} />
    case 'steps':
      return <Steps items={block.items} />
    case 'faq':
      return (
        <Accordion className='border-border/60 rounded-lg border px-3'>
          {block.items.map((item, index) => (
            <AccordionItem
              key={item.question}
              value={`faq-${index}`}
              className={index === block.items.length - 1 ? 'border-b-0' : ''}
            >
              <AccordionTrigger className='py-2.5 text-left text-sm font-medium hover:no-underline'>
                {item.question}
              </AccordionTrigger>
              <AccordionContent className='text-muted-foreground pb-3 text-xs leading-relaxed'>
                {item.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )
    case 'tabs':
      return (
        <Tabs defaultValue={block.tabs[0]?.id}>
          <div className='border-border/60 -mx-1 overflow-x-auto px-1 pb-1'>
            <TabsList variant='line' className='gap-1'>
              {block.tabs.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id} className='px-2'>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {block.tabs.map((tab) => (
            <TabsContent key={tab.id} value={tab.id} className='pt-3'>
              <div className='space-y-3'>
                {tab.hint ? (
                  <p className='text-muted-foreground text-xs'>{tab.hint}</p>
                ) : null}
                {tab.blocks.map((inner) => (
                  <DocBlockRenderer key={docBlockKey(inner)} block={inner} />
                ))}
              </div>
            </TabsContent>
          ))}
        </Tabs>
      )
    default:
      return null
  }
}
