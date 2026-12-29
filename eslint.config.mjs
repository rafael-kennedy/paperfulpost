// The Enforcement table of docs/architecture/conventions.md. Each custom
// message names the fix and links the rule. Config files need a default
// export (rule 5 waiver: the tool requires it).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import importX from 'eslint-plugin-import-x';
import checkFile from 'eslint-plugin-check-file';
import vitest from '@vitest/eslint-plugin';
import react from 'eslint-plugin-react';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';

const RULES = 'docs/architecture/conventions.md';

// An operation names the dependencies it uses: Pick<APIDeps, ...> or
// AccountScope<...>, never the whole bag. Only the API's own shell, which
// builds and hands out the bag, is exempt (the last blocks of this file).
const wholeBagSyntax = [
  { selector: "TSTypeAnnotation > TSTypeReference[typeName.name='APIDeps']", message: 'Take only the dependencies you use: Pick<APIDeps, ...>, or AccountScope<...> when acting for a key (src/api-kit/api-context.ts). A signature that lists what it touches is what lets a fix stay local.' },
  { selector: "TSTypeReference[typeName.name='AccountScope'] > TSTypeParameterInstantiation > TSTypeOperator[operator='keyof'] > TSTypeReference[typeName.name='APIDeps']", message: 'Name the dependencies this operation uses in AccountScope<...>; keyof APIDeps is the whole bag again.' },
];
// An authenticated key is made only by authenticateAPIKey, from the
// database's answer.
const forgedKeySyntax = [
  { selector: ":matches(TSAsExpression, TSTypeAssertion) > TSTypeReference[typeName.name='AuthenticatedKey']", message: 'Only authenticateAPIKey (src/api-kit/authenticate-api-key.ts) makes an AuthenticatedKey. Get one through the app.' },
];
// An authenticated dashboard session is made only by authenticateSession,
// from the database's answer.
const forgedSessionSyntax = [
  { selector: ":matches(TSAsExpression, TSTypeAssertion) > TSTypeReference[typeName.name='AuthenticatedSession']", message: 'Only authenticateSession (src/api-kit/authenticate-session.ts) makes an AuthenticatedSession. Get one through the dashboard API.' },
];

// A verified staff login is made only by src/staff/verify-access-jwt.ts,
// from a checked Access JWT or the local stand-in.
const forgedStaffLoginSyntax = [
  { selector: ":matches(TSAsExpression, TSTypeAssertion) > TSTypeReference[typeName.name='VerifiedStaffLogin']", message: 'Only src/staff/verify-access-jwt.ts makes a VerifiedStaffLogin. Get one from verifyAccessJWT or readDevStaffLogin.' },
];

const restrictedSyntax = [
  { selector: 'ImportExpression', message: `No dynamic import(); import statically so grep finds the caller. See ${RULES}#greppability rule 6.` },
  { selector: 'MemberExpression[computed=true] > TemplateLiteral.property', message: `No string-built keys; use a literal registry keyed by a closed union. See ${RULES}#greppability rule 6.` },
  { selector: 'ExportAllDeclaration', message: `No barrel re-exports; import from the defining file. See ${RULES}#greppability rule 7.` },
  { selector: 'ExportNamedDeclaration[source]', message: `No re-exports; import from the defining file. See ${RULES}#greppability rule 7.` },
  { selector: 'VariableDeclarator > Identifier.id[name=/^(data|info|item|handle|process|manager|temp)$/], :function > Identifier.params[name=/^(data|info|item|handle|process|manager|temp)$/]', message: `Vague name; say what it holds. See ${RULES}#naming rule 3.` },
  { selector: 'Decorator', message: `No decorators. See ${RULES}#code rule 19.` },
  { selector: 'ClassDeclaration', message: `Classes only for error subtypes in src/errors/. Use functions and plain data. See ${RULES}#code rule 19.` },
  { selector: "ThrowStatement > NewExpression[callee.name='Error']", message: `Throw createAppError(CODE) from @/errors/app-error. See ${RULES}#code rule 22.` },
  { selector: "CallExpression[callee.object.name='JSON'][callee.property.name='parse']", message: `JSON.parse only in boundary modules, followed by a schema. See ${RULES}#code rule 17.` },
  { selector: "TSAsExpression:not([typeAnnotation.type='TSTypeReference'][typeAnnotation.typeName.name='const'])", message: `\`as\` only inside boundary validators (files named *-shared.ts, *-contract.ts, env, database). Narrow with a schema instead. See ${RULES}#code rule 20.` },
  ...wholeBagSyntax,
  ...forgedKeySyntax,
  ...forgedSessionSyntax,
  ...forgedStaffLoginSyntax,
];

// Boundary code (validators, tests, tooling): `as` and JSON.parse allowed.
const boundarySyntax = restrictedSyntax.filter((rule) => !rule.selector.startsWith('TSAsExpression') && !rule.selector.includes("'parse'"));

// Package code is boundary code, and an error thrown is a PaperfulError
// subtype, not createAppError.
const packageSyntax = boundarySyntax.filter((rule) => !rule.selector.startsWith('ThrowStatement'));

export default tseslint.config(
  { ignores: ['.dependency-cruiser.cjs', '.dependency-cruiser.runtime.cjs', 'scripts/*.cjs', 'dist/**', 'dist-staff/**', 'dist-auth/**', 'drizzle/**', 'node_modules/**', 'tmp/**', '.wrangler/**', 'workers/**', 'eslint.config.mjs', 'packages/*/src/generated/**', 'packages/*/dist/**', 'packages/python/**', 'dist-site/**', 'dist-site-preview/**', 'docs-site/.vitepress/**', 'docs-site/reference/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { 'import-x': importX, 'check-file': checkFile, '@eslint-community/eslint-comments': eslintComments, react },
    settings: { react: { version: 'detect' } },
    rules: {
      'import-x/no-default-export': 'error',
      'no-restricted-syntax': ['error', ...restrictedSyntax],
      'no-eval': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-globals': ['error',
        { name: 'Proxy', message: `No Proxy. See ${RULES}#greppability rule 6.` },
        { name: 'Reflect', message: `No Reflect. See ${RULES}#greppability rule 6.` }],
      'no-restricted-imports': ['error', { patterns: [{ group: ['../*', './*'], message: `Import with the @/ alias so the import string equals the path. See ${RULES}#greppability rule 8.` }] }],
      'check-file/filename-naming-convention': ['error', { '**/*.{ts,tsx,mjs}': 'KEBAB_CASE' }, { ignoreMiddleExtensions: true }],
      'check-file/filename-blocklist': ['error', {
        '**/utils.*': '**/*-*.*', '**/helpers.*': '**/*-*.*', '**/common.*': '**/*-*.*',
        '**/misc.*': '**/*-*.*', '**/shared.*': '**/*-shared.ts', '**/lib.*': '**/*-*.*',
        '**/types.*': '**/*-*.*', '**/index.*': '**/*-*.*',
      }],
      complexity: ['error', 10],
      'max-depth': ['error', 3],
      'max-params': ['error', 3],
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@eslint-community/eslint-comments/require-description': 'error',
      // Fakes implement async interfaces without awaiting anything.
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      'no-else-return': ['error', { allowElseIf: false }],
      'no-nested-ternary': 'error',
      // Glossary banned synonyms (docs/glossary.md, rule 4). "caller" is allowed in prose only.
      'id-denylist': ['error', 'customer', 'customers', 'caller', 'callers', 'tenant', 'tenants', 'recipient', 'recipients',
        'job', 'jobs', 'order', 'orders', 'hook', 'hooks', 'subscription', 'subscriptions',
        'signatureBlock', 'signatureBlocks', 'signature_block', 'signature_blocks', 'geo', 'latlng', 'latLng'],
    },
  },
  {
    // Browser screens build from the paper library (rules 26, 27, 30).
    files: ['src/**/*.tsx'],
    ignores: ['src/ui/**'],
    rules: {
      'react/forbid-elements': ['error', { forbid: ['button', 'input', 'select', 'textarea', 'table', 'dialog'].map((element) => ({ element, message: `Use the src/ui/ component instead of a raw <${element}>. See ${RULES}#ui rule 30.` })) }],
      'no-restricted-syntax': ['error', ...restrictedSyntax,
        { selector: 'Literal[value=/#[0-9a-fA-F]{3,8}\\b|\\b(rgb|rgba|hsl|hsla|oklch)\\(/]', message: `No color literals outside src/ui/tokens.css; use a token class. See ${RULES}#ui rule 27.` },
        { selector: 'JSXAttribute[name.name=/^(className|class)$/] Literal[value=/[a-z]-\\[/]', message: `No Tailwind arbitrary values outside src/ui/; add a token or a ui variant. See ${RULES}#ui rule 27.` }],
    },
  },
  {
    // Boundary modules: the one place `as` and JSON.parse may appear.
    files: ['src/**/*-shared.ts', 'src/**/*-contract.ts', 'src/**/*-worker.ts', 'src/env/**', 'src/database/**', 'src/signer/signer-api-client.ts', 'scripts/**', 'packages/tools/**', 'e2e/**', 'src/**/*.test.ts', 'src/test-utils/**', 'src/seed/**'],
    rules: { 'no-restricted-syntax': ['error', ...boundarySyntax] },
  },
  {
    // The published SDK, CLI and MCP server.
    // A package is compiled by plain tsc and shipped, so it cannot lean on
    // the repo's @/ alias: ./ imports with the .ts extension are allowed
    // (rewritten at build), ../ stays banned. Everything in it talks to the
    // network, a file or the terminal, so it is boundary code (rules 17 and
    // 20). Classes stay banned except in paperful-error.ts (below), and the
    // console stays banned in library code, which ships to integrators and
    // holds keys and webhook secrets, and so do
    // process.stdout and process.stderr: the CLI writes
    // through its CLIEnvironment, which only cli-main.ts and mcp-main.ts
    // wire to the process.
    files: ['packages/*/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['../*'], message: `Import from the same folder with ./name.ts, or from another package by its name. See ${RULES}#greppability rule 8.` }] }],
      'no-restricted-syntax': ['error', ...packageSyntax],
      'no-restricted-properties': ['error', ...['log', 'error', 'warn', 'info', 'debug', 'trace', 'dir', 'table'].map((property) => ({
        object: 'console', property,
        message: 'No console in the SDK library: it ships to integrators and holds keys and webhook secrets. The CLI writes through CLIEnvironment.out and err.',
      })), ...['stdout', 'stderr'].map((property) => ({
        object: 'process', property,
        message: 'No process.stdout or process.stderr in the SDK library: it ships to integrators and holds keys and webhook secrets. The CLI writes through CLIEnvironment.out and err.',
      }))],
    },
  },
  {
    // The error module of the SDK, the one package file with classes (for
    // instanceof checks in integrators' code).
    files: ['packages/paperful/src/paperful-error.ts'],
    rules: { 'no-restricted-syntax': ['error', ...packageSyntax.filter((rule) => rule.selector !== 'ClassDeclaration')] },
  },
  {
    // The two binaries own the process.
    files: ['packages/paperful/src/cli-main.ts', 'packages/paperful-mcp/src/mcp-main.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    // The error module is the one place classes are allowed.
    files: ['src/errors/**'],
    rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax.filter((rule) => rule.selector !== 'ClassDeclaration')] },
  },
  {
    // Worker and Vite entries and tool configs need a default export.
    files: ['src/**/*-worker.ts', '*.config.ts', 'sdk-repo/*.config.ts'],
    rules: { 'import-x/no-default-export': 'off' },
  },
  {
    // Tests, in src and in packages.
    files: ['**/*.test.ts', '**/*.test.tsx'],
    plugins: { vitest },
    rules: { 'vitest/no-focused-tests': 'error', 'vitest/no-disabled-tests': 'error',
      'no-restricted-syntax': ['error', ...boundarySyntax,
        { selector: "CallExpression[callee.name='setupApp']", message: `Use useTestApp() so each test gets a fresh app. See docs/process/testing.md.` }], 'max-params': 'off', complexity: 'off', '@typescript-eslint/no-unsafe-assignment': 'off' },
  },
  {
    // Local tooling runs in Node, owns the process, and reads pg's untyped rows.
    files: ['scripts/**'],
    rules: { 'no-restricted-imports': 'off', '@typescript-eslint/no-unsafe-return': 'off' },
  },
  {
    // The public SDK repository's release scripts and their tests. They are
    // copied there as they are, so like a package they import from the
    // same folder with ./name.ts and throw plain errors; they read
    // registries and run tools, so they are boundary code.
    files: ['sdk-repo/scripts/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['../*', '@/*', '@scripts/*'], message: 'The release scripts are copied to the public SDK repository: import from the same folder with ./name.ts.' }] }],
      'no-restricted-syntax': ['error', ...packageSyntax],
    },
  },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/logging/logging-contract.ts', 'src/database/apply-database.ts', 'src/**/*.test.ts', 'src/**/*.test.tsx', 'src/test-utils/**'],
    rules: {
      'no-restricted-properties': ['error', ...['log', 'error', 'warn', 'info', 'debug'].map((property) => ({
        object: 'console', property,
        message: 'Log through logEvent in src/logging/logging-contract.ts, which takes codes and counts only (Security and privacy: one typed logger).',
      }))],
    },
  },
  {
    files: ['**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { ...tseslint.configs.disableTypeChecked.languageOptions, globals: { URL: 'readonly', fetch: 'readonly', process: 'readonly', console: 'readonly', setTimeout: 'readonly' } },
  },
  {
    // Hono's request context stays in route files, app factories and the
    // API kit. Everything else takes plain values, so it can be read,
    // called and tested without a web framework. The two named files: the
    // upload contract reads an HTTP body, and the request schemas use the
    // OpenAPI-aware schema library, not a context.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/**/*-routes.ts', 'src/**/create-*-app.ts', 'src/api-kit/**', 'src/api/**', 'src/http/**', 'src/**/*.test.ts', 'src/**/*.test.tsx', 'src/test-utils/**',
      'src/uploads/uploads-contract.ts', 'src/requests/signature-request-schemas.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: [
          ...['hono', '@hono/zod-openapi', '@hono/zod-validator'].map((name) => ({ name, message: 'Only *-routes.ts, create-*-app.ts and src/api-kit/ import the web framework. Take an AccountScope or plain values instead.' })),
          { name: '@/api-kit/api-context', importNames: ['APIContext', 'APIHonoEnv', 'readAPIKey', 'readAccountScope'], message: 'The request context stays in *-routes.ts. Take an AccountScope<...> naming the dependencies you use.' },
        ],
        patterns: [{ group: ['hono/*', '@hono/*'], message: 'Only *-routes.ts, create-*-app.ts and src/api-kit/ import the web framework.' }],
      }],
    },
  },
  {
    // The API's shell defines the dependency bag and hands it out.
    files: ['src/api-kit/api-context.ts', 'src/api/create-api-app.ts'],
    rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax.filter((rule) => !wholeBagSyntax.includes(rule))] },
  },
  {
    files: ['src/api/api-worker.ts'],
    rules: { 'no-restricted-syntax': ['error', ...boundarySyntax.filter((rule) => !wholeBagSyntax.includes(rule))] },
  },
  {
    // The boundary validator of the database's identity answer, and the
    // one maker of an AuthenticatedKey.
    files: ['src/api-kit/authenticate-api-key.ts'],
    rules: { 'no-restricted-syntax': ['error', ...boundarySyntax.filter((rule) => !forgedKeySyntax.includes(rule))] },
  },
  {
    // The same for a dashboard session.
    files: ['src/api-kit/authenticate-session.ts'],
    rules: { 'no-restricted-syntax': ['error', ...boundarySyntax.filter((rule) => !forgedSessionSyntax.includes(rule))] },
  },
  {
    // The Access JWT parser, and the one maker of a VerifiedStaffLogin.
    files: ['src/staff/verify-access-jwt.ts'],
    rules: { 'no-restricted-syntax': ['error', ...boundarySyntax.filter((rule) => !forgedStaffLoginSyntax.includes(rule))] },
  },
);
