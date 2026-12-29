// The files origin: the
// stamped PDF as a download, never shown on the app origin. Two doors:
// - GET /p/{token}.pdf, the pdf_url returned at create: the token in the
//   path (a PDF fetch cannot carry a fragment), resolved through
//   pdf_resolve as pfp_public, with the same lifetime as the signer link.
// - GET /d/{link}, the signer page's 5-minute download link, signed with
//   FILES_LINK_SIGNING_KEY: a changed signature or object, or a past
//   expiry, is 403; a link whose request is no longer live, or that was
//   minted before the signer link was rotated, is 404. The signer page
//   fetches it from the app origin, so its answers, and
//   only its answers, allow that one origin to read them.
// - GET /s/{link}, the staff console's 5-minute view of one page of the
//   intake a staff member holds, signed with STAFF_FILES_LINK_KEY: the
//   object is re-derived from the intake and page rows and the claim
//   re-checked (files_resolve_staff_link); any mismatch is 404. Only the
//   staff origin may read its answers.
// - GET /r/{link}, the dashboard's 5-minute download of a request's
//   returned scan, signed with FILES_LINK_SIGNING_KEY and re-checked
//   against the request (files_resolve_result_scan).
// The object is opened through the vault. Log lines carry the path with
// its token or link redacted, and the Worker's own invocation logs are
// off (workers/files/wrangler.jsonc), since they record the URL.
import { sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import type { BlobStore } from '@/blobs/blobs-contract';
import type { Clock } from '@/clock/clock-contract';
import { computeHMAC } from '@/crypto/crypto-contract';
import { queryRows, runInTransaction, type AppDatabase } from '@/database/database-contract';
import { createAppError, toAppError } from '@/errors/app-error';
import { PUBLIC_ERROR_CODES } from '@/errors/errors-shared';
import { openOriginalPDF, openStampedPDF, readDownloadPath, readResultScanPath, readStaffLinkPath } from '@/files/files-contract';
import { enforceRateLimit, RATE_LIMIT_RULES, type RateLimiter } from '@/rate-limits/rate-limits-contract';
import { securityHeaders } from '@/http/http-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import type { VaultClient } from '@/vault/vault-contract';

export type FilesDeps = {
  // As pfp_public: only the resolvers.
  readonly database: AppDatabase;
  readonly vault: VaultClient;
  readonly blobs: BlobStore;
  readonly clock: Clock;
  readonly rateLimiter: RateLimiter;
  readonly secrets: { readonly signerLinkPepper: string; readonly filesLinkSigningKey: string; readonly staffFilesLinkKey: string };
  // The signer page's origin, the only one that may read a /d/ answer.
  readonly appOrigin: string;
  // The staff console's origin, the only one that may read a /s/ answer.
  readonly staffOrigin: string;
};

type FilesHonoEnv = { Variables: { deps: FilesDeps } };

const PDF_PATH = /^([A-Za-z0-9_-]{43})\.pdf$/u;

const fileRowSchema = z.object({
  request_id: z.string(), account_id: z.string(), mode: z.enum(MODES), stamped_object_key: z.string(), data_key_wrapped: z.string(), key_version: z.number().int(),
  stamped_layout: z.enum(['whole', 'incremental']), file_id: z.string().nullable(), file_object_key: z.string().nullable(),
  file_data_key_wrapped: z.string().nullable(), file_key_version: z.number().int().nullable(),
});
type FileRow = z.infer<typeof fileRowSchema>;

// The path as logged: the token or link replaced.
function redactFilesPath(path: string): string {
  return path.replace(/^\/(p|d|r|s)\/.*$/u, '/$1/[redacted]');
}

async function resolveRows(deps: FilesDeps, query: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  return runInTransaction(deps.database, { role: 'pfp_public', apiKeyHMAC: null, clockOverride: deps.clock.override() }, async (tx) => queryRows(tx, query));
}

async function resolveRow(deps: FilesDeps, query: ReturnType<typeof sql>): Promise<FileRow | null> {
  const rows = await resolveRows(deps, query);
  return rows.length === 1 ? fileRowSchema.parse(rows[0]) : null;
}

const staffRowSchema = z.object({
  account_id: z.string(), mode: z.enum([...MODES, 'none']), subject_id: z.string(), data_key_wrapped: z.string(), key_version: z.number().int(),
  document_kind: z.enum(['intake_scan', 'result_scan', 'stamped']), document_id: z.string(), request_id: z.string().nullable(),
  stamped_layout: z.enum(['whole', 'incremental']).nullable(), file_id: z.string().nullable(), file_object_key: z.string().nullable(),
  file_data_key_wrapped: z.string().nullable(), file_key_version: z.number().int().nullable(),
});

const scanRowSchema = z.object({ account_id: z.string(), mode: z.enum(MODES), object_key: z.string(), data_key_wrapped: z.string(), key_version: z.number().int() });

async function serveResultScan(deps: FilesDeps, link: { readonly requestID: string; readonly fileID: string }): Promise<Response> {
  const rows = await resolveRows(deps, sql`select * from files_resolve_result_scan(${link.requestID}, ${link.fileID})`);
  if (rows.length !== 1) throw createAppError('ERR_NOT_FOUND');
  const row = scanRowSchema.parse(rows[0]);
  const sealed = await deps.blobs.getStream(row.object_key);
  if (sealed === null) throw createAppError('ERR_NOT_FOUND');
  const body = await deps.vault.openDocument({
    accountID: row.account_id, mode: row.mode, subjectID: link.fileID, dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version,
    document: { kind: 'result_scan', objectID: link.fileID },
  }, sealed);
  return new Response(body, { status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="scan.pdf"' } });
}

// A staff view's object: a stamped PDF as the signer's download opens it,
// anything else (an upload, the envelope image, a derived scan) under the
// key and binding the resolver named.
async function openStaffView(deps: FilesDeps, row: z.infer<typeof staffRowSchema>, objectKey: string): Promise<ReadableStream<Uint8Array>> {
  if (row.document_kind === 'stamped') {
    if (row.mode === 'none' || row.request_id === null || row.stamped_layout === null) throw createAppError('ERR_NOT_FOUND');
    return openRequestPDF(deps, { ...row, mode: row.mode, request_id: row.request_id, stamped_layout: row.stamped_layout, stamped_object_key: objectKey });
  }
  const sealed = await deps.blobs.getStream(objectKey);
  if (sealed === null) throw createAppError('ERR_NOT_FOUND');
  return deps.vault.openDocument({
    accountID: row.account_id, mode: row.mode, subjectID: row.subject_id, dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version,
    document: { kind: row.document_kind, objectID: row.document_id },
  }, sealed);
}

// The first stream to its end, then the second, opened only then, so the
// download holds no more than a chunk of either.
function concatStreams(first: ReadableStream<Uint8Array>, openSecond: () => Promise<ReadableStream<Uint8Array>>): ReadableStream<Uint8Array> {
  let reader = first.getReader();
  let onSecond = false;
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      for (;;) {
        const next = await reader.read();
        if (!next.done) {
          controller.enqueue(next.value);
          return;
        }
        if (onSecond) {
          controller.close();
          return;
        }
        onSecond = true;
        reader = (await openSecond()).getReader();
      }
    },
    cancel: async (reason) => reader.cancel(reason),
  });
}

// An incremental request is served as its file's original, opened under the
// file's key, followed by the tail, opened under the request's.
async function openRequestPDF(deps: FilesDeps, row: FileRow): Promise<ReadableStream<Uint8Array>> {
  const context = { accountID: row.account_id, mode: row.mode, subjectID: row.request_id, dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version };
  if (row.stamped_layout === 'whole') return openStampedPDF(deps, context, row.stamped_object_key);
  if (row.file_id === null || row.file_object_key === null || row.file_data_key_wrapped === null || row.file_key_version === null) throw createAppError('ERR_NOT_FOUND');
  const fileContext = { ...context, subjectID: row.file_id, dataKeyWrapped: row.file_data_key_wrapped, keyVersion: row.file_key_version };
  return concatStreams(await openOriginalPDF(deps, fileContext, row.file_object_key), async () => openStampedPDF(deps, context, row.stamped_object_key));
}

async function servePDF(deps: FilesDeps, row: FileRow | null): Promise<Response> {
  if (row === null) throw createAppError('ERR_NOT_FOUND');
  const body = await openRequestPDF(deps, row);
  return new Response(body, { status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="document.pdf"' } });
}

function respondToFilesError(error: unknown, c: Context): Response {
  const appError = toAppError(error);
  if (appError.status >= 500) {
    logEvent({ level: 'error', code: appError.code, path: redactFilesPath(c.req.path) });
    logDebugCause(error);
  }
  return new Response(JSON.stringify({ error: { code: PUBLIC_ERROR_CODES[appError.code].code } }), { status: appError.status, headers: { 'content-type': 'application/json' } });
}

export function createFilesApp(options: { readonly resolveDeps: (c: Context<FilesHonoEnv>) => FilesDeps }) {
  const app = new Hono<FilesHonoEnv>();
  app.use(async (c, next) => {
    c.set('deps', options.resolveDeps(c));
    await next();
  });
  app.use(securityHeaders({ noReferrer: true }));
  app.use(async (c, next) => {
    await enforceRateLimit(c.var.deps.rateLimiter, RATE_LIMIT_RULES.RL_FILES_CONNECTION, c.req.header('cf-connecting-ip') ?? 'unknown');
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
  });

  app.get('/p/:file', async (c) => {
    const deps = c.var.deps;
    const token = PDF_PATH.exec(c.req.param('file'))?.[1];
    if (token === undefined) throw createAppError('ERR_NOT_FOUND');
    const tokenHMAC = await computeHMAC(deps.secrets.signerLinkPepper, token);
    return servePDF(deps, await resolveRow(deps, sql`select * from pdf_resolve(${tokenHMAC})`));
  });

  app.use('/d/*', async (c, next) => {
    await next();
    c.header('Access-Control-Allow-Origin', c.var.deps.appOrigin);
  });

  app.get('/d/:link', async (c) => {
    const deps = c.var.deps;
    const link = await readDownloadPath(deps.secrets.filesLinkSigningKey, c.req.param('link'), deps.clock.now());
    if (link === null) throw createAppError('ERR_FILE_LINK_INVALID');
    return servePDF(deps, await resolveRow(deps, sql`select * from files_resolve_download(${link.requestID}, ${link.objectKey}, ${link.generation})`));
  });

  app.get('/r/:link', async (c) => {
    const deps = c.var.deps;
    const link = await readResultScanPath(deps.secrets.filesLinkSigningKey, c.req.param('link'), deps.clock.now());
    if (link === null) throw createAppError('ERR_FILE_LINK_INVALID');
    return serveResultScan(deps, link);
  });

  app.use('/s/*', async (c, next) => {
    await next();
    c.header('Access-Control-Allow-Origin', c.var.deps.staffOrigin);
  });

  app.get('/s/:link', async (c) => {
    const deps = c.var.deps;
    const link = await readStaffLinkPath(deps.secrets.staffFilesLinkKey, c.req.param('link'), deps.clock.now());
    if (link === null) throw createAppError('ERR_FILE_LINK_INVALID');
    const rows = await resolveRows(deps, sql`select * from files_resolve_staff_link(${link.intakeID}, ${link.scanPage}, ${link.staffID}, ${link.objectKey}, ${link.kind})`);
    if (rows.length !== 1) throw createAppError('ERR_NOT_FOUND');
    const body = await openStaffView(deps, staffRowSchema.parse(rows[0]), link.objectKey);
    return new Response(body, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' } });
  });

  app.notFound(() => {
    throw createAppError('ERR_NOT_FOUND');
  });
  app.onError((error, c) => respondToFilesError(error, c));
  return app;
}
