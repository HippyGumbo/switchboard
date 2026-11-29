import {
  EVENTS_PATH,
  HEALTH_PATH,
  HealthSchema,
  INBOX_PATH,
  InboxResponseSchema,
  WireEventSchema,
  type Health,
  type InboxResponse,
  type WireEvent
} from '@sb/api-contract'

export interface ApiClient {
  getHealth(): Promise<Health>
  getInbox(): Promise<InboxResponse>
  subscribe(onEvent: (e: WireEvent) => void, onClose?: () => void): () => void
}

/**
 * Creates a client for the engine's localhost API. Responses and events are validated with the
 * contract schemas; events that fail validation are dropped. `onClose` fires only when the socket
 * closes without the returned unsubscribe having been called.
 */
export function createApiClient(conn: { port: number; token: string }): ApiClient {
  const host = `127.0.0.1:${conn.port}`
  return {
    async getHealth() {
      const res = await fetch(`http://${host}${HEALTH_PATH}`, {
        headers: { Authorization: `Bearer ${conn.token}` }
      })
      if (!res.ok) throw new Error(`GET ${HEALTH_PATH} failed with ${res.status}`)
      return HealthSchema.parse(await res.json())
    },
    async getInbox() {
      const res = await fetch(`http://${host}${INBOX_PATH}`, {
        headers: { Authorization: `Bearer ${conn.token}` }
      })
      if (!res.ok) throw new Error(`GET ${INBOX_PATH} failed with ${res.status}`)
      return InboxResponseSchema.parse(await res.json())
    },
    subscribe(onEvent, onClose) {
      const ws = new WebSocket(`ws://${host}${EVENTS_PATH}?token=${encodeURIComponent(conn.token)}`)
      let unsubscribed = false
      ws.onmessage = (m) => {
        const parsed = WireEventSchema.safeParse(JSON.parse(String(m.data)))
        if (parsed.success) onEvent(parsed.data)
      }
      ws.onclose = () => {
        if (!unsubscribed) onClose?.()
      }
      return () => {
        unsubscribed = true
        ws.close()
      }
    }
  }
}
