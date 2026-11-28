import {
  EngineToMainSchema,
  MainToEngineSchema,
  type EngineToMain,
  type MainToEngine
} from '@sb/api-contract'

export interface ParentChannel {
  send(msg: EngineToMain): void
  onMessage(cb: (msg: MainToEngine) => void): void
}

interface ParentPort {
  postMessage(msg: unknown): void
  on(event: 'message', cb: (e: { data: unknown }) => void): void
}

/**
 * Creates the channel to Electron main: `process.parentPort` under utilityProcess, `process.send`
 * under a plain fork, otherwise a no-op. Outgoing messages are validated; invalid incoming ones
 * are dropped.
 */
export function createParentChannel(): ParentChannel {
  const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
  const transport = parentPort
    ? {
        post: (msg: unknown) => parentPort.postMessage(msg),
        listen: (cb: (raw: unknown) => void) => parentPort.on('message', (e) => cb(e.data))
      }
    : process.send
      ? {
          post: (msg: unknown) => process.send!(msg),
          listen: (cb: (raw: unknown) => void) => process.on('message', cb)
        }
      : undefined
  return {
    send: (msg) => transport?.post(EngineToMainSchema.parse(msg)),
    onMessage: (cb) =>
      transport?.listen((raw) => {
        const parsed = MainToEngineSchema.safeParse(raw)
        if (parsed.success) cb(parsed.data)
      })
  }
}
