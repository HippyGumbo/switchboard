import { timingSafeEqual } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import { createNodeWebSocket } from '@hono/node-ws'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import {
  EVENTS_PATH,
  HEALTH_PATH,
  INBOX_PATH,
  WireEventSchema,
  type Health,
  type InboxResponse,
  type WireEvent
} from '@sb/api-contract'
import type { Logger } from '@sb/kernel'

export interface HttpApi {
  readonly port: number
  broadcast(event: WireEvent): void
  close(): Promise<void>
}

/** Compares a presented credential with the expected one in constant time. */
function matches(value: string | undefined, expected: string): boolean {
  if (value === undefined) return false
  const a = Buffer.from(value)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Starts the engine's localhost API on 127.0.0.1 with an OS-chosen port. Every request except a
 * CORS preflight needs the bearer token (or `?token=` on the events socket) and a loopback Host.
 */
export async function startHttpApi(opts: {
  token: string
  getHealth: () => Health
  getInbox: () => InboxResponse
  logger: Logger
}): Promise<HttpApi> {
  let port = 0
  const app = new Hono()
  const { injectWebSocket, upgradeWebSocket, wss } = createNodeWebSocket({ app })

  app.use(cors({ origin: '*', allowHeaders: ['Authorization'] }))
  app.use(async (c, next) => {
    const bearer = c.req.header('Authorization')
    const query = c.req.path === EVENTS_PATH ? c.req.query('token') : undefined
    if (!matches(bearer, `Bearer ${opts.token}`) && !matches(query, opts.token))
      return c.text('Unauthorized', 401)
    const host = c.req.header('Host')
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
      return c.text('Forbidden', 403)
    await next()
  })
  app.get(HEALTH_PATH, (c) => c.json(opts.getHealth()))
  app.get(INBOX_PATH, (c) => c.json(opts.getInbox()))
  app.get(
    EVENTS_PATH,
    upgradeWebSocket(() => ({}))
  )

  const server = await new Promise<Server>((resolve) => {
    const s = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, () =>
      resolve(s as Server)
    )
  })
  injectWebSocket(server)
  port = (server.address() as AddressInfo).port
  opts.logger.info('http api listening', { port })

  return {
    port,
    broadcast(event) {
      const data = JSON.stringify(WireEventSchema.parse(event))
      for (const client of wss.clients) {
        if (client.readyState === client.OPEN) client.send(data)
      }
    },
    close() {
      for (const client of wss.clients) client.terminate()
      server.closeAllConnections()
      return new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      )
    }
  }
}
