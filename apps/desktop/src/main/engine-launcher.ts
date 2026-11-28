import { EngineToMainSchema } from '@sb/api-contract'
import { fork } from 'node:child_process'
import { utilityProcess } from 'electron'
import type { EngineHandle } from './supervisor'

/**
 * Starts the engine bundle at `entry`: under Electron's utilityProcess when packaged, under plain
 * Node in development. Incoming messages that fail EngineToMainSchema are dropped. A dev spawn
 * failure is reported as exit code 1; other process errors (such as a send after disconnect) are
 * ignored.
 */
export function launchEngine(opts: {
  entry: string
  env: Record<string, string>
  packaged: boolean
}): EngineHandle {
  const accept = (cb: Parameters<EngineHandle['onMessage']>[0]) => (raw: unknown) => {
    const parsed = EngineToMainSchema.safeParse(raw)
    if (parsed.success) cb(parsed.data)
  }

  if (opts.packaged) {
    const child = utilityProcess.fork(opts.entry, [], {
      env: opts.env,
      serviceName: 'Switchboard Engine'
    })
    child.on('error', () => {})
    return {
      onMessage: (cb) => child.on('message', accept(cb)),
      onExit: (cb) => child.on('exit', cb),
      send: (m) => child.postMessage(m),
      kill: () => child.kill()
    }
  }

  const child = fork(opts.entry, [], { env: opts.env, execPath: 'node', stdio: 'inherit' })
  child.on('error', () => {})
  return {
    onMessage: (cb) => child.on('message', accept(cb)),
    onExit: (cb) => {
      let exited = false
      const exit = (code: number) => {
        if (exited) return
        exited = true
        cb(code)
      }
      child.on('exit', (code) => exit(code ?? 1))
      child.on('error', () => {
        if (child.pid === undefined) exit(1)
      })
    },
    send: (m) => child.send(m, () => {}),
    kill: () => child.kill()
  }
}
