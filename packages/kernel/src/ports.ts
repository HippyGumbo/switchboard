export interface Clock {
  now(): Date
}

export interface IdGenerator {
  next(): string
}

export interface Logger {
  info(msg: string, data?: object): void
  warn(msg: string, data?: object): void
  error(msg: string, data?: object): void
}

export const systemClock: Clock = { now: () => new Date() }

export const uuidGenerator: IdGenerator = { next: () => globalThis.crypto.randomUUID() }
