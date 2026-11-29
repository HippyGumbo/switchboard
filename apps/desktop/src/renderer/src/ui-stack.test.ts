import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')

describe('renderer UI stack', () => {
  it('renderer uses Tailwind v4, TanStack Query and TanStack Table', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies).toHaveProperty('@tanstack/react-query')
    expect(pkg.dependencies).toHaveProperty('@tanstack/react-table')
    expect(pkg.dependencies.tailwindcss).toMatch(/^\D*4\./)
    expect(readFileSync(resolve(root, 'src/renderer/src/index.css'), 'utf8')).toContain(
      "@import 'tailwindcss'"
    )
  })
})
