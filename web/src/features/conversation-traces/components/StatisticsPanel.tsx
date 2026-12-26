import type { ReactNode } from 'react'

export type StatisticsMetric = {
  label: string
  value: string
}

export type StatisticsSection = {
  title: string
  metrics: StatisticsMetric[]
  note?: string
}

export function StatisticsPanel(props: {
  sections: StatisticsSection[]
  footer?: ReactNode
  columnsClassName?: string
}) {
  return (
    <div className='bg-muted/30 divide-y rounded-lg border'>
      {props.sections.map((section) => (
        <section
          key={section.title}
          aria-label={section.title}
          className='grid gap-2 p-3 lg:grid-cols-[1fr_6fr] lg:items-center'
        >
          <div className='font-medium'>{section.title}</div>
          <dl
            className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${props.columnsClassName ?? 'lg:grid-cols-6'}`}
          >
            {section.metrics.map((metric) => (
              <div key={metric.label} className='min-w-0 wrap-anywhere'>
                <dt className='text-muted-foreground text-xs'>
                  {metric.label}
                </dt>
                <dd className='text-foreground text-base font-semibold tabular-nums'>
                  {metric.value}
                </dd>
              </div>
            ))}
          </dl>
          {section.note && (
            <p className='text-muted-foreground text-xs lg:col-span-2'>
              {section.note}
            </p>
          )}
        </section>
      ))}
      {props.footer && <div className='px-3 py-2'>{props.footer}</div>}
    </div>
  )
}
