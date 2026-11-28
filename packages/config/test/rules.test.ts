import { createRequire } from 'node:module'
import { join } from 'node:path'
import { cruise, type ICruiseResult } from 'dependency-cruiser'
import { describe, expect, it } from 'vitest'

const config = createRequire(import.meta.url)('../dependency-cruiser.cjs')

/** Cruises one fixture tree with the shared rule set and returns the names of violated rules. */
async function violations(fixture: string): Promise<string[]> {
  const { output } = await cruise(['.'], {
    ...config.options,
    baseDir: join(import.meta.dirname, 'fixtures', fixture),
    validate: true,
    ruleSet: config
  })
  return (output as ICruiseResult).summary.violations.map((v) => v.rule.name)
}

describe('architecture rules', () => {
  it('domain importing node built-in → domain-only-kernel', async () => {
    expect(await violations('domain-imports-node')).toContain('domain-only-kernel')
  })

  it('domain importing zod → domain-only-kernel', async () => {
    expect(await violations('domain-imports-zod')).toContain('domain-only-kernel')
  })

  it('domain importing another context → no-cross-context', async () => {
    expect(await violations('domain-imports-context')).toContain('no-cross-context')
  })

  it('application importing outside its context → application-boundary', async () => {
    expect(await violations('application-outside-context')).toContain('application-boundary')
  })

  it('adapter importing another adapter → adapter-isolation', async () => {
    expect(await violations('adapter-imports-adapter')).toContain('adapter-isolation')
  })

  it('adapter importing context domain internals → adapter-no-context-internals', async () => {
    expect(await violations('adapter-imports-domain')).toContain('adapter-no-context-internals')
  })

  it('package importing apps/engine → nothing-imports-engine', async () => {
    expect(await violations('package-imports-engine')).toContain('nothing-imports-engine')
  })

  it('renderer importing kernel → renderer-only-client', async () => {
    expect(await violations('renderer-imports-kernel')).toContain('renderer-only-client')
  })

  it('kernel importing node built-in → kernel-is-pure', async () => {
    expect(await violations('kernel-imports-node')).toContain('kernel-is-pure')
  })

  it('non-sqlite package importing drizzle-orm → only-sqlite-touches-db', async () => {
    expect(await violations('package-imports-drizzle')).toContain('only-sqlite-touches-db')
  })

  it('allowed: renderer importing api-client has no violations', async () => {
    expect(await violations('renderer-imports-api-client')).toEqual([])
  })

  it('resolves every @sb/* import in the workspace, so the path rules apply to them', async () => {
    const { output } = await cruise(['apps', 'packages'], {
      ...config.options,
      baseDir: join(import.meta.dirname, '../../..'),
      exclude: { path: '^(apps|packages)/.*/(fixtures|dist|out)/' }
    })
    const unresolved = (output as ICruiseResult).modules
      .flatMap((m) => m.dependencies)
      .filter((d) => d.module.startsWith('@sb/') && d.couldNotResolve)
      .map((d) => d.module)
    expect(unresolved).toEqual([])
  })
})
