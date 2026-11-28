import { cpSync } from 'node:fs'
import { argv } from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import * as esbuild from 'esbuild'

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url))

const options = {
  entryPoints: [path('src/main.ts')],
  outfile: path('dist/main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['better-sqlite3'],
  define: { 'import.meta.url': 'importMetaUrl' },
  banner: { js: "const importMetaUrl = require('node:url').pathToFileURL(__filename).href" }
}

cpSync(path('../../packages/adapters/driven/sqlite/drizzle'), path('dist/migrations'), {
  recursive: true
})

if (argv.includes('--watch')) {
  const context = await esbuild.context(options)
  await context.watch()
} else {
  await esbuild.build(options)
}
