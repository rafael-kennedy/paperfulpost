// A second pass over the graph a bundler sees: type-only imports are
// erased (tsPreCompilationDeps off), because dependency-cruiser cannot
// filter a reachable rule by dependency type. Config files use the tool's
// required CommonJS shape.
module.exports = {
  forbidden: [
    {
      name: 'other-workers-never-bundle-the-api',
      comment: 'Only the API Worker bundles src/api/ (its shell), src/dashboard-api/ (the dashboard shell it mounts) and src/api-kit/ (what route files build from). The vault, pdf, files, webhooks and dev intake Workers reach none of them, so a change to the API cannot change what they run.',
      severity: 'error',
      from: { path: '^src/(?!api/)[^/]+/[^/]+-worker\\.ts$' },
      to: { path: '^src/(api|api-kit|dashboard-api)/', reachable: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: false,
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default', 'types'] },
  },
};
