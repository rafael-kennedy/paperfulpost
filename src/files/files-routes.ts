// POST /v1/files and GET /v1/files/{id} (api.md: a PDF up to the cap,
// kept until its request is closed). The PDF streams through the upload
// pipeline (receivePDF in files-contract.ts) as it arrives. Upload as multipart file, or send a
// JSON url we fetch once through the fetch guard. metadata (V3-6) is
// sealed under the file's own key, and so is a saved idempotent response
// that holds it; delete_data drops that key, and replays then show the
// file as it is now.
import { toISO } from '@/clock/clock-contract';
import { createRoute, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { MODES } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { filesTable } from '@/files/files-schema';
import { insertStoredFile, removeStoredObjects } from '@/files/files-contract';
import { listUploadObjects, readPDFSource, readPDFUploadBody, receivePDFFromURL, runWithUpload, toStoredFile, type ReceivedPDF } from '@/uploads/uploads-contract';
import { readAPIKey, runAccountTransaction, type APIContext, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, metadataSchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { runIdempotentRoute } from '@/api-kit/run-idempotent-route';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { openMetadataField, sealMetadataField, type SealingContext } from '@/vault/vault-contract';

const TAG = ['Files'];

const fileBodySchema = z.object({
  file: z.string().max(2048).optional().openapi({ description: 'An https URL we fetch once; or send the PDF itself as multipart file.' }),
  purpose: z.literal('document').default('document'),
  metadata: metadataSchema.optional(),
}).openapi('FileCreate');

const fileSchema = z.object({
  id: z.string(),
  object: z.literal('file'),
  livemode: z.boolean(),
  created: z.string(),
  purpose: z.enum(['document', 'scan']),
  size: z.number().int(),
  page_count: z.number().int(),
  deleted: z.boolean(),
  metadata: metadataSchema,
}).openapi('File');

type FileObject = z.infer<typeof fileSchema>;

const createFileRoute = createRoute({
  method: 'post', path: '/v1/files', tags: TAG, operationId: 'createFile', summary: 'Upload a PDF',
  request: { body: { content: { 'application/json': { schema: fileBodySchema }, 'multipart/form-data': { schema: { $ref: '#/components/schemas/FileCreate' } } } } },
  responses: { 201: jsonResponse('The file.', fileSchema), ...ERROR_RESPONSES },
});

const retrieveFileRoute = createRoute({
  method: 'get', path: '/v1/files/{id}', tags: TAG, operationId: 'retrieveFile', summary: 'Retrieve a file',
  request: { params: idParamsSchema('file') },
  responses: { 200: jsonResponse('The file.', fileSchema), ...ERROR_RESPONSES },
});

const purposeSchema = z.enum(['document', 'scan']);
const modeSchema = z.enum(MODES);

type FileRecord = {
  readonly id: string; readonly accountID: string; readonly mode: string; readonly dataKeyWrapped: string | null; readonly keyVersion: number;
};

// null once delete_data has dropped the key.
function toFileSealing(row: FileRecord): SealingContext | null {
  if (row.dataKeyWrapped === null) return null;
  return { accountID: row.accountID, mode: modeSchema.parse(row.mode), subjectID: row.id, dataKeyWrapped: row.dataKeyWrapped, keyVersion: row.keyVersion };
}

async function readFileRow(c: APIContext, fileID: string) {
  const row = (await runAccountTransaction(readAccountScope(c), async (tx) => tx.select({
    id: filesTable.id, accountID: filesTable.accountID, mode: filesTable.mode, createdAt: filesTable.createdAt, purpose: filesTable.purpose,
    byteSize: filesTable.byteSize, pageCount: filesTable.pageCount, deletedAt: filesTable.deletedAt, dataKeyWrapped: filesTable.dataKeyWrapped,
    keyVersion: filesTable.keyVersion, metadataSealed: filesTable.metadataSealed,
  }).from(filesTable).where(eq(filesTable.id, fileID))))[0];
  if (row === undefined) throw createAppError('ERR_NOT_FOUND');
  return row;
}

async function retrieveFile(c: APIContext, fileID: string): Promise<FileObject> {
  const row = await readFileRow(c, fileID);
  const sealing = toFileSealing(row);
  return {
    id: row.id, object: 'file', livemode: row.mode === 'live', created: toISO(row.createdAt), purpose: purposeSchema.parse(row.purpose),
    size: row.byteSize, page_count: row.pageCount, deleted: row.deletedAt !== null,
    metadata: sealing === null ? {} : await openMetadataField(c.var.deps.vault, sealing, row.metadataSealed),
  };
}

// The file as it is now, for a replay whose saved response is missing
// (V4-1) or was removed by delete_data. Sealed only when it holds metadata.
async function renderFile(c: APIContext, fileID: string): Promise<IdempotentOutcome<FileObject>> {
  const row = await readFileRow(c, fileID);
  const file = await retrieveFile(c, fileID);
  return { body: file, savedBody: file, sealing: Object.keys(file.metadata).length === 0 ? null : toFileSealing(row) };
}

async function readFileSealing(c: APIContext, fileID: string): Promise<SealingContext> {
  const sealing = toFileSealing(await readFileRow(c, fileID));
  if (sealing === null) throw createAppError('ERR_INTERNAL');
  return sealing;
}

type FileBody = { readonly input: z.infer<typeof fileBodySchema>; readonly upload: ReceivedPDF | null };

// bind ties the Idempotency-Key claim to the file in the insert's
// transaction (V4-1). The stored object is removed only when that
// transaction, or the sealing before it, failed (V4-2).
async function createFile(c: APIContext, body: FileBody, bind: BindClaim): Promise<{ file: FileObject; sealing: SealingContext | null }> {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const source = readPDFSource(body.input.file, body.upload, 'file');
  if ('fileID' in source) throw createAppError('ERR_INVALID_REQUEST');
  const received = 'received' in source ? source.received : await receivePDFFromURL(deps, source.url, { owner: key, param: 'file' });
  let stored;
  try {
    stored = await toStoredFile(deps, received, 'file');
  } catch (error) {
    await removeStoredObjects(deps, listUploadObjects(received.stored));
    throw error;
  }
  const sealing: SealingContext = { accountID: key.accountID, mode: key.mode, subjectID: stored.fileID, dataKeyWrapped: stored.dataKeyWrapped, keyVersion: stored.keyVersion };
  try {
    const metadataSealed = await sealMetadataField(deps.vault, sealing, body.input.metadata ?? {});
    await runAccountTransaction(readAccountScope(c), async (tx) => {
      await bind(tx, stored.fileID);
      await insertStoredFile(tx, { ...stored, metadataSealed }, { accountID: key.accountID, mode: key.mode, now: deps.clock.now() });
    });
  } catch (error) {
    await removeStoredObjects(deps, listUploadObjects(received.stored));
    throw error;
  }
  return { file: await retrieveFile(c, stored.fileID), sealing: Object.keys(body.input.metadata ?? {}).length === 0 ? null : sealing };
}

export function createFilesRoutes() {
  const app = createRouteApp();
  app.openapi(createFileRoute, async (c) => {
    const body = await readPDFUploadBody(c, { schema: fileBodySchema, store: true });
    const created = await runWithUpload(c.var.deps, body.upload, async (claim) => runIdempotentRoute(c, {
      body: body.input, uploadSHA256: body.upload?.sha256 ?? null, responseSchema: fileSchema, status: 201,
      readSealing: async (fileID) => readFileSealing(c, fileID), renderCurrent: async (fileID) => renderFile(c, fileID),
    }, async (bind) => {
      claim();
      const { file, sealing } = await createFile(c, body, bind);
      return { body: file, savedBody: file, sealing };
    }));
    return c.json(created, 201);
  });
  app.openapi(retrieveFileRoute, async (c) => c.json(await retrieveFile(c, c.req.valid('param').id), 200));
  return app;
}
