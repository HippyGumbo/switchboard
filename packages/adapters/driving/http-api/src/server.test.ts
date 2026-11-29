import { request } from 'node:http'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { HealthSchema, type Health, type InboxResponse, type WireEvent } from '@sb/api-contract'
import type { Logger } from '@sb/kernel'
import { startHttpApi, type HttpApi } from './index'

const token = 'secret-token'

const health: Health = {
  version: '1.0.0',
  db: { status: 'ok', schemaVersion: 3 },
  github: { login: 'octocat' },
  lastCatchUpAt: null
}

const inbox: InboxResponse = {
  pullRequests: [],
  sync: { lastSyncedAt: null, running: false, failure: null }
}

const logger: Logger = { info: () => {}, warn: () => {}, error: () => {} }

const started: HttpApi[] = []

const start = async () => {
  const api = await startHttpApi({ token, getHealth: () => health, getInbox: () => inbox, logger })
  started.push(api)
  return api
}

afterEach(async () => {
  await Promise.all(started.splice(0).map((api) => api.close()))
})

const rawStatus = (
  port: number,
  path: string,
  headers: Record<string, string>,
  method = 'GET'
): Promise<number> =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers })
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('upgrade', (res, socket) => {
      socket.destroy()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })

const upgradeHeaders = {
  Connection: 'Upgrade',
  Upgrade: 'websocket',
  'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
  'Sec-WebSocket-Version': '13'
}

describe('startHttpApi', () => {
  it('binds to 127.0.0.1 on an OS-chosen port', async () => {
    const a = await start()
    const b = await start()
    expect(a.port).toBeGreaterThan(0)
    expect(b.port).toBeGreaterThan(0)
    expect(a.port).not.toBe(b.port)
    const res = await fetch(`http://127.0.0.1:${a.port}/health`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(200)
  })

  const lanAddress = Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.family === 'IPv4' && !i.internal)?.address

  it.skipIf(!lanAddress)('refuses connections on a non-loopback address', async () => {
    const api = await start()
    const error = await new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
      const socket = connect({ host: lanAddress, port: api.port })
      socket.on('connect', () => {
        socket.destroy()
        resolve(undefined)
      })
      socket.on('error', resolve)
    })
    expect(error?.code).toBe('ECONNREFUSED')
  })

  it('GET /health without token → 401', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/health`)
    expect(res.status).toBe(401)
  })

  it('GET /health with wrong token → 401', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/health`, {
      headers: { Authorization: 'Bearer wrong' }
    })
    expect(res.status).toBe(401)
  })

  it('GET /health with token in query → 401', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/health?token=${token}`)
    expect(res.status).toBe(401)
  })

  it('WebSocket upgrade without token → 401', async () => {
    const api = await start()
    expect(await rawStatus(api.port, '/events', upgradeHeaders)).toBe(401)
  })

  it('correct token with Host evil.com:<port> → 403 over HTTP', async () => {
    const api = await start()
    const status = await rawStatus(api.port, '/health', {
      Host: `evil.com:${api.port}`,
      Authorization: `Bearer ${token}`
    })
    expect(status).toBe(403)
  })

  it('correct token with Host evil.com:<port> → 403 on the upgrade', async () => {
    const api = await start()
    const status = await rawStatus(api.port, `/events?token=${token}`, {
      ...upgradeHeaders,
      Host: `evil.com:${api.port}`
    })
    expect(status).toBe(403)
  })

  it('accepts Host localhost:<port>', async () => {
    const api = await start()
    const status = await rawStatus(api.port, '/health', {
      Host: `localhost:${api.port}`,
      Authorization: `Bearer ${token}`
    })
    expect(status).toBe(200)
  })

  it('GET /health returns version, db status and login', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/health`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(200)
    expect(HealthSchema.parse(await res.json())).toEqual(health)
  })

  it('GET /inbox returns getInbox() with the token', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/inbox`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(inbox)
  })

  it('GET /inbox without the token → 401', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/inbox`)
    expect(res.status).toBe(401)
  })

  it('GET /inbox with a non-localhost Host → 403', async () => {
    const api = await start()
    const status = await rawStatus(api.port, '/inbox', {
      Host: `evil.com:${api.port}`,
      Authorization: `Bearer ${token}`
    })
    expect(status).toBe(403)
  })

  it('OPTIONS preflight without token → 204 with CORS headers', async () => {
    const api = await start()
    const res = await fetch(`http://127.0.0.1:${api.port}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'null',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization'
      }
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-headers')).toMatch(/authorization/i)
  })

  it('connected client receives broadcast events', async () => {
    const api = await start()
    const ws = new WebSocket(`ws://127.0.0.1:${api.port}/events?token=${token}`)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve)
      ws.addEventListener('error', reject)
    })
    const received = new Promise<unknown>((resolve) =>
      ws.addEventListener('message', (e) => resolve(JSON.parse(String(e.data))))
    )
    const event: WireEvent = { type: 'engine.health', health }
    api.broadcast(event)
    expect(await received).toEqual(event)
    ws.close()
  })

  it('broadcast rejects events that do not match the contract', async () => {
    const api = await start()
    const bad = { type: 'engine.health', health: { version: '1.0.0' } } as unknown as WireEvent
    expect(() => api.broadcast(bad)).toThrow()
  })
})
