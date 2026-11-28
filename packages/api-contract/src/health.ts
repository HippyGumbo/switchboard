import { z } from 'zod'

export const HEALTH_PATH = '/health'

export const HealthSchema = z.object({
  version: z.string(),
  db: z.object({ status: z.literal('ok'), schemaVersion: z.number().int().nonnegative() }),
  github: z.object({ login: z.string() }),
  lastCatchUpAt: z.iso.datetime().nullable()
})

export type Health = z.infer<typeof HealthSchema>
