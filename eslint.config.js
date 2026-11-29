import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import prettier from 'eslint-config-prettier'
import sonarjs from 'eslint-plugin-sonarjs'
import globals from 'globals'

const ALLOWED_BODY_COMMENT = /^(\*|\s*(eslint-|@ts-expect-error|@ts-ignore|TODO|FIXME))/

const noFunctionBodyComments = {
  meta: { type: 'suggestion', messages: { found: 'No comments inside function bodies.' } },
  create(context) {
    const bodies = []
    const collect = (node) => {
      if (node.body.type === 'BlockStatement') bodies.push(node.body.range)
    }
    return {
      FunctionDeclaration: collect,
      FunctionExpression: collect,
      ArrowFunctionExpression: collect,
      'Program:exit'() {
        for (const comment of context.sourceCode.getAllComments()) {
          const [start, end] = comment.range
          const inBody = bodies.some(([from, to]) => start > from && end < to)
          if (inBody && !ALLOWED_BODY_COMMENT.test(comment.value)) {
            context.report({ loc: comment.loc, messageId: 'found' })
          }
        }
      }
    }
  }
}

export default tseslint.config(
  { ignores: ['**/node_modules/', '**/out/', '**/dist/', '**/.turbo/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: globals.node },
    plugins: { sonarjs, local: { rules: { 'no-function-body-comments': noFunctionBodyComments } } },
    rules: {
      complexity: ['error', 10],
      'sonarjs/cognitive-complexity': ['error', 15],
      'max-lines-per-function': ['error', { max: 65, skipBlankLines: true, skipComments: true }],
      'local/no-function-body-comments': 'error'
    }
  },
  {
    files: ['**/*.test.{ts,tsx}', 'e2e/**', '**/src/testing/**'],
    rules: { 'max-lines-per-function': 'off' }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node }
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'warn'
    }
  },
  prettier
)
