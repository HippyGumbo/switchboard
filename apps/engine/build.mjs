import { cpSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { argv } from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import * as esbuild from 'esbuild'

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url))
const outdirIndex = argv.indexOf('--outdir')
const outdir = outdirIndex === -1 ? path('dist') : resolve(argv[outdirIndex + 1])

const options = {
  entryPoints: [path('src/main.ts')],
  outfile: join(outdir, 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['better-sqlite3'],
  define: { 'import.meta.url': 'importMetaUrl' },
  banner: { js: "const importMetaUrl = require('node:url').pathToFileURL(__filename).href" }
}

cpSync(path('../../packages/adapters/driven/sqlite/drizzle'), join(outdir, 'migrations'), {
  recursive: true
})

if (argv.includes('--watch')) {
  const context = await esbuild.context(options)
  await context.watch()
} else {
  await esbuild.build(options)
}
