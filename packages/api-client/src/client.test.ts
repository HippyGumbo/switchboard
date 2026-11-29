import { afterEach, describe, expect, it } from 'vitest'
import type { Health, InboxResponse, WireEvent } from '@sb/api-contract'
import { startHttpApi, type HttpApi } from '@sb/http-api'
import type { Logger } from '@sb/kernel'
import { createApiClient } from './index'

const token = 'secret-token'

const health: Health = {
  version: '1.0.0',
  db: { status: 'ok', schemaVersion: 1 },
  github: { login: 'octocat' },
  lastCatchUpAt: null
}

const inbox: InboxResponse = {
  pullRequests: [],
  sync: { lastSyncedAt: null, running: false, failure: null }
}

const logger: Logger = { info: () => {}, warn: () => {}, error: () => {} }

let api: HttpApi | undefined

afterEach(async () => {
  await api?.close()
  api = undefined
})

const start = async () => {
  api = await startHttpApi({ token, getHealth: () => health, getInbox: () => inbox, logger })
  return api
}

describe('createApiClient', () => {
  it('getHealth returns parsed health', async () => {
    const { port } = await start()
    await expect(createApiClient({ port, token }).getHealth()).resolves.toEqual(health)
  })

  it('subscribe receives broadcast events', async () => {
    const server = await start()
    const event: WireEvent = { type: 'engine.health', health }
    const received = new Promise<WireEvent>((resolve) => {
      const unsubscribe = createApiClient({ port: server.port, token }).subscribe((e) => {
        unsubscribe()
        resolve(e)
      })
    })
    const timer = setInterval(() => server.broadcast(event), 20)
    try {
      await expect(received).resolves.toEqual(event)
    } finally {
      clearInterval(timer)
    }
  })

  it('getHealth rejects on 401 with a wrong token', async () => {
    const { port } = await start()
    await expect(createApiClient({ port, token: 'wrong' }).getHealth()).rejects.toThrow('401')
  })

  it('getInbox returns the parsed inbox', async () => {
    const { port } = await start()
    await expect(createApiClient({ port, token }).getInbox()).resolves.toEqual(inbox)
  })

  it('getInbox rejects on 401 with a wrong token', async () => {
    const { port } = await start()
    await expect(createApiClient({ port, token: 'wrong' }).getInbox()).rejects.toThrow('401')
  })
})
