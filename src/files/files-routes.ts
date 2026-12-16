// POST /v1/files and GET /v1/files/{id} (api.md: a PDF up to the cap,
// kept until its request is closed). Upload as multipart file, or send a
// JSON url we fetch once through the fetch guard.
import { createRoute, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { filesTable } from '@/files/files-schema';
import { MAX_PDF_BYTES } from '@/files/files-shared';
import { insertStoredFile, preparePDF, readPDFSource, removeStoredObjects, sealAndStorePDF } from '@/files/files-contract';
import { readAPIKey, runAccountTransaction, type APIContext } from '@/server/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, toISO } from '@/server/api-schemas';
import { createRouteApp } from '@/server/create-route-app';
import { readUploadBody } from '@/server/read-upload-body';
import { runIdempotentRoute } from '@/server/run-idempotent-route';

const TAG = ['Files'];

const fileBodySchema = z.object({
  file: z.string().max(2048).optional().openapi({ description: 'An https URL we fetch once; or send the PDF itself as multipart file.' }),
  purpose: z.literal('document').default('document'),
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
}).openapi('File');

type FileObject = z.infer<typeof fileSchema>;

const createFileRoute = createRoute({
  method: 'post', path: '/v1/files', tags: TAG, summary: 'Upload a PDF',
  request: { body: { content: { 'application/json': { schema: fileBodySchema }, 'multipart/form-data': { schema: { $ref: '#/components/schemas/FileCreate' } } } } },
  responses: { 201: jsonResponse('The file.', fileSchema), ...ERROR_RESPONSES },
});

const retrieveFileRoute = createRoute({
  method: 'get', path: '/v1/files/{id}', tags: TAG, summary: 'Retrieve a file',
  request: { params: idParamsSchema('file') },
  responses: { 200: jsonResponse('The file.', fileSchema), ...ERROR_RESPONSES },
});

const purposeSchema = z.enum(['document', 'scan']);

async function retrieveFile(c: APIContext, fileID: string): Promise<FileObject> {
  const row = (await runAccountTransaction(c, async (tx) => tx.select({
    id: filesTable.id, mode: filesTable.mode, createdAt: filesTable.createdAt, purpose: filesTable.purpose, byteSize: filesTable.byteSize,
    pageCount: filesTable.pageCount, deletedAt: filesTable.deletedAt,
  }).from(filesTable).where(eq(filesTable.id, fileID))))[0];
  if (row === undefined) throw createAppError('ERR_NOT_FOUND');
  return {
    id: row.id, object: 'file', livemode: row.mode === 'live', created: toISO(row.createdAt), purpose: purposeSchema.parse(row.purpose),
    size: row.byteSize, page_count: row.pageCount, deleted: row.deletedAt !== null,
  };
}

async function createFile(c: APIContext, body: { readonly input: z.infer<typeof fileBodySchema>; readonly upload: Uint8Array | null }): Promise<FileObject> {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const source = readPDFSource(body.input.file, body.upload, 'file');
  if ('fileID' in source) throw createAppError('ERR_INVALID_REQUEST');
  const stored = await sealAndStorePDF(deps, key, await preparePDF(deps, source, 'file'));
  try {
    await runAccountTransaction(c, async (tx) => insertStoredFile(tx, stored, { accountID: key.accountID, mode: key.mode, now: deps.clock.now() }));
  } catch (error) {
    await removeStoredObjects(deps, [stored.objectKey]);
    throw error;
  }
  return retrieveFile(c, stored.fileID);
}

export function createFilesRoutes() {
  const app = createRouteApp();
  app.openapi(createFileRoute, async (c) => {
    const body = await readUploadBody(c, { schema: fileBodySchema, maxUploadBytes: MAX_PDF_BYTES });
    const created = await runIdempotentRoute(c, {
      body: body.input, uploadSHA256: body.upload === null ? null : await computeSHA256Hex(body.upload), responseSchema: fileSchema, status: 201,
    }, async () => {
      const file = await createFile(c, body);
      return { body: file, savedBody: file, sealing: null };
    });
    return c.json(created, 201);
  });
  app.openapi(retrieveFileRoute, async (c) => c.json(await retrieveFile(c, c.req.valid('param').id), 200));
  return app;
}
