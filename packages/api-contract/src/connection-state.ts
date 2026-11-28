import { z } from 'zod'

export const ConnectionStateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('starting') }),
  z.object({
    kind: z.literal('running'),
    port: z.number().int(),
    token: z.string(),
    login: z.string()
  }),
  z.object({ kind: z.literal('waiting') }),
  z.object({ kind: z.literal('error'), reason: z.string() })
])

export type ConnectionState = z.infer<typeof ConnectionStateSchema>
