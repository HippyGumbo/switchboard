import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { err, ok, systemClock, uuidGenerator, type FilePosition, type PrRef } from './index'

describe('kernel', () => {
  it('exports shared types and ports', () => {
    const position: FilePosition = { path: 'a.ts', startLine: 1, endLine: 2, side: 'RIGHT' }
    const pr: PrRef = { repo: 'owner/name', number: 1 }
    expect(position.side).toBe('RIGHT')
    expect(pr.repo).toBe('owner/name')
    expect(ok(1)).toEqual({ ok: true, value: 1 })
    expect(err('x')).toEqual({ ok: false, error: 'x' })
    expect(systemClock.now()).toBeInstanceOf(Date)
    expect(uuidGenerator.next()).not.toBe(uuidGenerator.next())
  })

  it('has no runtime dependencies', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0)
  })
})
