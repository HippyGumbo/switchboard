import {
  EngineToMainSchema,
  MainToEngineSchema,
  type EngineToMain,
  type MainToEngine
} from '@sb/api-contract'

export interface ParentChannel {
  send(msg: EngineToMain): void
  onMessage(cb: (msg: MainToEngine) => void): void
  /** Stops listening so the process can exit on its own once queued messages are flushed. */
  close(): void
}

interface ParentPort {
  postMessage(msg: unknown): void
  on(event: 'message', cb: (e: { data: unknown }) => void): void
  off(event: 'message', cb: (e: { data: unknown }) => void): void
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
        listen: (cb: (raw: unknown) => void) => {
          const listener = (e: { data: unknown }) => cb(e.data)
          parentPort.on('message', listener)
          return () => parentPort.off('message', listener)
        }
      }
    : process.send
      ? {
          post: (msg: unknown) => process.send!(msg),
          listen: (cb: (raw: unknown) => void) => {
            process.on('message', cb)
            return () => process.off('message', cb)
          }
        }
      : undefined
  const stops: (() => void)[] = []
  return {
    send: (msg) => transport?.post(EngineToMainSchema.parse(msg)),
    onMessage: (cb) => {
      const stop = transport?.listen((raw) => {
        const parsed = MainToEngineSchema.safeParse(raw)
        if (parsed.success) cb(parsed.data)
      })
      if (stop) stops.push(stop)
    },
    close: () => {
      for (const stop of stops.splice(0)) stop()
    }
  }
}
