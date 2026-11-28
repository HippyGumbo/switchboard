import { z } from 'zod'

export const GhAuthFailureReasonSchema = z.enum([
  'gh not installed',
  'gh not logged in',
  'token rejected'
])

export type GhAuthFailureReason = z.infer<typeof GhAuthFailureReasonSchema>

export const EngineToMainSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    port: z.number().int(),
    token: z.string(),
    login: z.string()
  }),
  z.object({ type: z.literal('waiting-for-github'), nextRetryInMs: z.number().int() }),
  z.object({ type: z.literal('gh-auth-failed'), reason: GhAuthFailureReasonSchema })
])

export type EngineToMain = z.infer<typeof EngineToMainSchema>

export const MainToEngineSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('retry-now') })
])

export type MainToEngine = z.infer<typeof MainToEngineSchema>
