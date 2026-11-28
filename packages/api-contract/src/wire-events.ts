import { z } from 'zod'
import { HealthSchema } from './health'

export const EVENTS_PATH = '/events'

export const WireEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('engine.health'), health: HealthSchema })
])

export type WireEvent = z.infer<typeof WireEventSchema>
