import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..')
const glossary = resolve(root, '../../../docs/glossary.md')

describe('tracking package', () => {
  it('has the standard context shape', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { name: string }
    expect(pkg.name).toBe('@sb/tracking')
    for (const dir of ['domain', 'application', 'ports']) {
      expect(statSync(resolve(root, 'src', dir)).isDirectory()).toBe(true)
    }
    expect(existsSync(resolve(root, 'src/index.ts'))).toBe(true)
    expect(existsSync(resolve(root, 'README.md'))).toBe(true)
    expect(readFileSync(resolve(root, 'CLAUDE.md'), 'utf8').trim()).toBe('@./README.md')
  })

  it('glossary defines the new terms', () => {
    const text = readFileSync(glossary, 'utf8').toLowerCase()
    for (const term of ['pullrequest', 'pr role', 'stack position', 'jira link']) {
      expect(text).toMatch(new RegExp(`^\\| ${term}\\s*\\|`, 'm'))
    }
  })
})
