import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Logger } from '@sb/kernel'

/** Creates a logger that appends one JSON object per line to the file, creating its folder. */
export function createFileLogger(file: string): Logger {
  mkdirSync(dirname(file), { recursive: true })
  const write = (level: string, msg: string, data?: object): void =>
    appendFileSync(
      file,
      JSON.stringify({ time: new Date().toISOString(), level, msg, ...data }) + '\n'
    )
  return {
    info: (msg, data) => write('info', msg, data),
    warn: (msg, data) => write('warn', msg, data),
    error: (msg, data) => write('error', msg, data)
  }
}
