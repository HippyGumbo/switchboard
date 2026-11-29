/**
 * Claude Code PostToolUse hook: lints the .ts/.tsx file an Edit or Write touched and exits 2 with
 * the errors on stderr, which Claude reads and fixes.
 */
import { isAbsolute, relative } from 'node:path'
import { ESLint } from 'eslint'

const cwd = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
let input = ''
for await (const chunk of process.stdin) input += chunk
const file = JSON.parse(input).tool_input?.file_path ?? ''
const fromRoot = relative(cwd, file)
const inProject = !fromRoot.startsWith('..') && !isAbsolute(fromRoot)
if (!/\.tsx?$/.test(file) || !inProject) process.exit(0)

const eslint = new ESLint({ cwd })
const errors = ESLint.getErrorResults(await eslint.lintFiles([file]))
if (errors.length === 0) process.exit(0)

const formatter = await eslint.loadFormatter('stylish')
process.stderr.write(await formatter.format(errors))
process.exit(2)
