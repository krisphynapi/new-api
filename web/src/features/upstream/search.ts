import z from 'zod'

export const upstreamTabValues = [
  'overview',
  'keys',
  'models',
  'groups',
  'usage',
  'changes',
] as const

export const upstreamPeriodValues = ['today', '7d', '30d'] as const

export const upstreamAccountsSearchSchema = z.object({
  account: z.coerce.number().int().positive().optional().catch(undefined),
  tab: z.enum(upstreamTabValues).optional().catch(undefined),
  period: z.enum(upstreamPeriodValues).optional().catch(undefined),
  model: z.string().optional().catch(''),
  token: z.string().optional().catch(''),
  group: z.string().optional().catch(''),
  type: z.string().optional().catch(''),
  page: z.coerce.number().int().positive().optional().catch(undefined),
  q: z.string().optional().catch(''),
})

export type UpstreamAccountsSearch = z.infer<typeof upstreamAccountsSearchSchema>
export type UpstreamTabKey = (typeof upstreamTabValues)[number]
export type UpstreamPeriod = (typeof upstreamPeriodValues)[number]