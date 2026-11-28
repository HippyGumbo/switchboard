/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'kernel-is-pure',
      comment: 'The kernel imports no core modules and nothing outside packages/kernel.',
      severity: 'error',
      from: { path: '(^|/)packages/kernel/', pathNot: '\\.test\\.tsx?$' },
      to: { pathNot: '(^|/)packages/kernel/' }
    },
    {
      name: 'domain-only-kernel',
      comment: 'A domain imports only the kernel and its own domain folder.',
      severity: 'error',
      from: { path: '(^|/)packages/contexts/([^/]+)/src/domain/', pathNot: '\\.test\\.tsx?$' },
      to: { pathNot: '(^|/)packages/kernel/|(^|/)packages/contexts/$2/src/domain/' }
    },
    {
      name: 'no-cross-context',
      comment: 'Contexts never import each other.',
      severity: 'error',
      from: { path: '(^|/)packages/contexts/([^/]+)/' },
      to: { path: '(^|/)packages/contexts/(?!$2/)' }
    },
    {
      name: 'application-boundary',
      comment:
        'An application layer imports only its own domain, application and ports, and the kernel.',
      severity: 'error',
      from: {
        path: '(^|/)packages/contexts/([^/]+)/src/application/',
        pathNot: '\\.test\\.tsx?$'
      },
      to: {
        pathNot: '(^|/)packages/contexts/$2/src/(domain|application|ports)/|(^|/)packages/kernel/'
      }
    },
    {
      name: 'adapter-isolation',
      comment: 'An adapter never imports another adapter.',
      severity: 'error',
      from: { path: '(^|/)packages/adapters/(driving|driven)/([^/]+)/' },
      to: { path: '(^|/)packages/adapters/', pathNot: '(^|/)packages/adapters/$2/$3/' }
    },
    {
      name: 'adapter-no-context-internals',
      comment:
        'Adapters use context ports and public index.ts, never domain or application internals.',
      severity: 'error',
      from: { path: '(^|/)packages/adapters/' },
      to: { path: '(^|/)packages/contexts/[^/]+/src/(domain|application)/' }
    },
    {
      name: 'nothing-imports-engine',
      comment: 'apps/engine is the composition root; nothing imports it.',
      severity: 'error',
      from: { pathNot: '(^|/)apps/engine/' },
      to: { path: '(^|/)apps/engine/' }
    },
    {
      name: 'renderer-only-client',
      comment:
        'The renderer imports from packages only the API client and contract, and nothing from apps.',
      severity: 'error',
      from: { path: '(^|/)apps/desktop/src/renderer/' },
      to: {
        path: '(^|/)(packages|apps)/',
        pathNot: '(^|/)packages/(api-client|api-contract)/|(^|/)apps/desktop/src/renderer/'
      }
    },
    {
      name: 'only-sqlite-touches-db',
      comment: 'Only the SQLite adapter imports the database libraries.',
      severity: 'error',
      from: { pathNot: '(^|/)packages/adapters/driven/sqlite/' },
      to: { path: '(^|/)(drizzle-orm|better-sqlite3)(/|$)' }
    }
  ],
  options: {
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    // Workspace packages export `./src/index.ts` through `exports`; without these, `@sb/*` imports
    // don't resolve and the path rules never see them.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'default']
    }
  }
}
