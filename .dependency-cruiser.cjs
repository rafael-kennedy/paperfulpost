// Rules 11, 12 and 31 of docs/architecture/conventions.md. Config files use
// the tool's required CommonJS shape.
const path = require('node:path');
const { listDeployedWorkerPattern } = require('./scripts/list-deployed-workers.cjs');

const FEATURE = '^src/([^/]+)/';
// Not features (no contract): the browser shell, the API Worker's shell
// that mounts every feature's routes, the dashboard API's shell it mounts,
// the kit route files build from, seed and test utilities.
const NOT_FEATURES = '^src/(ui|web|api|dashboard-api|api-kit|seed|test-utils)/';
// Named exceptions: the one error constructor (rule 22 names it), and Drizzle schemas, which must reference
// each other's tables for foreign keys.
const SHARED_INFRASTRUCTURE = ['^src/errors/app-error\\.ts$', '^src/database/classification\\.ts$'];
// What only the pdf Worker may load, and its one door.
const PDF_PARSERS = 'node_modules/(pdf-lib|@pdf-lib|unpdf|pdfjs-dist|pako)/';
// The signer page's one fetch boundary: browser code, held to the same rule as .tsx files.
const SIGNER_API_CLIENT = '^src/signer/signer-api-client\\.ts$';
// The dev intake page's fetch boundary, the
// second recorded rule 29 exception, held to the same rule.
const INTAKE_API_CLIENT = '^src/intake/intake-api-client\\.ts$';
// The staff console page's fetch boundary, the third recorded rule 29
// exception, held to the same rule.
const STAFF_API_CLIENT = '^src/staff/staff-api-client\\.ts$';
// The auth pages' fetch boundary, the fourth recorded rule 29 exception,
// held to the same rule.
const AUTH_API_CLIENT = '^src/auth/auth-api-client\\.ts$';
// The dev intake's sandboxed renderer: browser code that
// runs pdfjs-dist on a scan inside a sandboxed frame, never in a Worker.
const INTAKE_RENDERER = '^src/intake/render-scan-browser\\.ts$';
// Every deployable Worker entry: the main of each workers/*/wrangler.jsonc
// but the dev intake's, read from the configs so a new Worker is covered
// as soon as it has a config.
const DEPLOYED_WORKERS = listDeployedWorkerPattern(path.join(__dirname, 'workers'), __dirname);
const PDF_WORKER_CONTRACT = '^src/pdf-worker/pdf-worker-contract\\.ts$';

module.exports = {
  forbidden: [
    {
      name: 'no-cycles',
      comment: 'Rule 11: features do not import each other in a loop.',
      severity: 'error',
      from: {},
      to: { circular: true, dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'one-door-per-feature',
      comment: 'Rule 12 and 31: another feature is reached only through its -contract.ts or -shared.ts. src/web composes screens and may import any feature\'s browser code.',
      severity: 'error',
      from: { path: FEATURE, pathNot: [NOT_FEATURES, '\\.test\\.tsx?$', '/generate-[^/]+\\.ts$', '-schema\\.ts$'] },
      to: {
        path: '^src/([^/]+)/',
        pathNot: ['^src/$1/', '-contract\\.ts$', '-shared\\.ts$', NOT_FEATURES, '^src/[^/]+/[^/]+\\.json$', ...SHARED_INFRASTRUCTURE],
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'api-shell-is-a-leaf',
      comment: 'src/api/ is the API Worker: it mounts every feature and nothing builds on it. Type-only imports count.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/api/', '^src/test-utils/', '\\.test\\.tsx?$'] },
      to: { path: '^src/api/' },
    },
    {
      name: 'dashboard-api-shell-is-mounted-only-by-the-api',
      comment: 'src/dashboard-api/ is the dashboard API shell: only the API Worker\'s shell mounts it, and nothing else builds on it. Type-only imports count.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/(api|dashboard-api)/', '^src/test-utils/', '\\.test\\.tsx?$'] },
      to: { path: '^src/dashboard-api/' },
    },
    {
      name: 'api-kit-is-for-the-api',
      comment: 'src/api-kit/ is what route files and the operations behind them build from. Allowed importers are listed, so a new folder is refused until it is added here on purpose. Type-only imports count. .dependency-cruiser.runtime.cjs checks the same boundary on what each Worker bundles.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/(api|dashboard-api|api-kit|requests|uploads|test-utils)/', '-routes\\.ts$', '\\.test\\.tsx?$'] },
      to: { path: '^src/api-kit/' },
    },
    {
      name: 'schemas-reference-schemas',
      comment: 'Drizzle schemas reference other features\' tables for foreign keys, and nothing else.',
      severity: 'error',
      from: { path: '-schema\\.ts$' },
      to: { path: '^src/', pathNot: ['-schema\\.ts$', ...SHARED_INFRASTRUCTURE] },
    },
    {
      name: 'browser-never-reaches-server',
      comment: 'Rule 31: browser code imports server modules only with import type.',
      severity: 'error',
      from: { path: ['\\.tsx$', '-browser\\.ts$', '^src/ui/', '^src/web/', SIGNER_API_CLIENT, INTAKE_API_CLIENT, STAFF_API_CLIENT, AUTH_API_CLIENT] },
      to: {
        path: '^src/',
        pathNot: ['\\.tsx$', '-browser\\.ts$', '^src/ui/', '^src/web/', SIGNER_API_CLIENT, INTAKE_API_CLIENT, STAFF_API_CLIENT, AUTH_API_CLIENT, '-shared\\.ts$', '^src/copy/copy-drafts\\.json$', '^src/errors/app-error\\.ts$'],
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'no-generators-in-production',
      comment: 'Rule 12: only tests, seed and test-utils import generators and test utilities.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['\\.test\\.tsx?$', '^src/seed/', '^src/test-utils/', '/generate-[^/]+\\.ts$'] },
      to: { path: ['/generate-[^/]+\\.ts$', '^src/test-utils/', '^src/seed/'] },
    },
    {
      name: 'pdf-parsers-only-in-pdf-worker',
      comment: 'PDF analysis runs in its own Worker: pdf-lib, unpdf (pdfjs) and pako run only in the pdf Worker, so API code reaches src/pdf-worker/ only through pdf-worker-contract.ts. Tests and test-utils may call the pdf app in process.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/pdf-worker/', '^src/test-utils/', '\\.test\\.tsx?$', INTAKE_RENDERER] },
      to: { path: [PDF_PARSERS, '^src/pdf-worker/'], pathNot: PDF_WORKER_CONTRACT },
    },
    {
      name: 'intake-renderer-parses-in-the-browser-only',
      comment: 'The sandboxed renderer may load pdfjs-dist, and only it; it reaches no pdf Worker module.',
      severity: 'error',
      from: { path: INTAKE_RENDERER },
      to: { path: ['node_modules/(pdf-lib|@pdf-lib|unpdf|pako)/', '^src/pdf-worker/'] },
    },
    {
      name: 'dev-intake-never-deployed',
      comment: 'No module a deployable Worker bundles reaches src/intake/, the local-only dev intake.',
      severity: 'error',
      from: { path: DEPLOYED_WORKERS },
      to: { path: '^src/intake/', reachable: true },
    },
    {
      name: 'pdf-worker-contract-stays-api-code',
      comment: 'The same, for the contract itself: the API bundles it, so it imports no parser and no other pdf Worker module.',
      severity: 'error',
      from: { path: PDF_WORKER_CONTRACT },
      to: { path: [PDF_PARSERS, '^src/pdf-worker/'], pathNot: PDF_WORKER_CONTRACT },
    },
    {
      name: 'pdf-worker-sends-nothing',
      comment: 'The pdf Worker imports no socket or HTTP client module (cloudflare:sockets, or node:net, tls, http, https, http2 or dgram), so the only way out is fetch, which disable-egress.ts disables. Its Worker also runs without nodejs_compat.',
      severity: 'error',
      from: { path: '^src/pdf-worker/' },
      to: { path: '^(cloudflare:sockets|(node:)?(net|tls|http|https|http2|dgram))$' },
    },
    {
      name: 'packages-and-scripts-stay-out-of-src',
      comment: 'The SDK, CLI, MCP server (packages/) and local tooling (scripts/) are Node code that never runs in a Worker. Only the devtools tests in src/devtools/ and test files may import them, through the @sdk, @mcp, @scripts and paperful aliases.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/devtools/', '\\.test\\.tsx?$'] },
      to: { path: ['^packages/', '^scripts/'] },
    },
    {
      name: 'radix-only-in-ui',
      comment: 'Rule 30: Radix is imported only inside src/ui/.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/ui/' },
      to: { path: 'node_modules/(radix-ui|@radix-ui)/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default', 'types'] },
  },
};
