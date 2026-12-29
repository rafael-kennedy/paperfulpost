// The signature_request and quote routes (api.md, Resources). Actions are
// POST sub-resources; only metadata changes after create.
import { createRoute, z } from '@hono/zod-openapi';
import { createAppError, createParamError } from '@/errors/app-error';
import { advanceSignatureRequest } from '@/requests/advance-signature-request';
import type { WalkTarget } from '@/requests/plan-advance-walk';
import { readStatusDetails, REQUEST_OUTCOMES, REQUEST_STATUSES, type RequestStatus } from '@/requests/requests-shared';
import { readPDFUploadBody, runWithUpload } from '@/uploads/uploads-contract';
import { RATE_LIMIT_RULES, enforceRateLimit } from '@/rate-limits/rate-limits-contract';
import { cancelSignatureRequest } from '@/requests/cancel-signature-request';
import { createQuote } from '@/requests/create-quote';
import { createSignatureRequest } from '@/requests/create-signature-request';
import { deleteRequestData } from '@/requests/delete-request-data';
import { listSignatureRequests, readMetadataFilters, retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { rotateSignerLinks } from '@/requests/rotate-signer-links';
import {
  createRequestBodySchema, extendOriginalBodySchema, listRequestsQuerySchema, metadataBodySchema, quoteBodySchema, quoteSchema, releaseOriginalBodySchema,
  signatureRequestSchema,
} from '@/requests/signature-request-schemas';
import { extendOriginal } from '@/requests/extend-original';
import { requestOriginalRelease } from '@/requests/release-original';
import { updateRequestMetadata } from '@/requests/update-request-metadata';
import { readPrincipal, runAccountTransaction, type APIContext, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, paginationQuerySchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { runIdempotentRoute } from '@/api-kit/run-idempotent-route';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { readRequestSealing } from '@/requests/requests-contract';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { SealingContext } from '@/vault/vault-contract';

const TAG = ['Signature requests'];
const requestParams = idParamsSchema('sr');

// Not marked required: the JSON validator would then refuse every
// multipart body. readUploadBody checks the body either way.
function uploadBody(name: string, schema: z.ZodType) {
  return {
    content: {
      'application/json': { schema },
      'multipart/form-data': { schema: { $ref: `#/components/schemas/${name}` } },
    },
  };
}

const createRequestRoute = createRoute({
  method: 'post', path: '/v1/signature_requests', tags: TAG, operationId: 'createSignatureRequest', summary: 'Create a signature request',
  description: 'Send file as a file_ ID, an https URL, or (multipart) the PDF itself: at most 100 MB (15 MB for a file with scripts, attachments, a signature or a damaged structure) and 30 pages. Charged at create from the page count.',
  request: { body: uploadBody('SignatureRequestCreate', createRequestBodySchema) },
  responses: { 201: jsonResponse('The signature request, with signer_url and pdf_url this once.', signatureRequestSchema), ...ERROR_RESPONSES },
});

const listRequestsRoute = createRoute({
  method: 'get', path: '/v1/signature_requests', tags: TAG, operationId: 'listSignatureRequests', summary: 'List signature requests',
  description: 'Newest first. Filter on top-level string metadata with metadata[key]=value.',
  request: { query: paginationQuerySchema.extend(listRequestsQuerySchema.shape) },
  responses: { 200: jsonResponse('A page of signature requests.', listSchema(signatureRequestSchema)), ...ERROR_RESPONSES },
});

const retrieveRequestRoute = createRoute({
  method: 'get', path: '/v1/signature_requests/{id}', tags: TAG, operationId: 'retrieveSignatureRequest', summary: 'Retrieve a signature request',
  request: { params: requestParams },
  responses: { 200: jsonResponse('The signature request.', signatureRequestSchema), ...ERROR_RESPONSES },
});

function actionRoute(action: string, docs: { readonly operationId: string; readonly summary: string; readonly description: string }) {
  return createRoute({
    method: 'post', path: `/v1/signature_requests/{id}/${action}`, tags: TAG, ...docs,
    request: { params: requestParams },
    responses: { 200: jsonResponse('The signature request.', signatureRequestSchema), ...ERROR_RESPONSES },
  });
}

const cancelRoute = actionRoute('cancel', { operationId: 'cancelSignatureRequest', summary: 'Cancel a signature request', description: 'Revokes the signer and PDF links and refunds every line not yet settled, except the creation fee, which settles. Only while awaiting the signer or requiring action; a mailed request at status_detail printing only once the printer has accepted its letter (until then cancel answers request_not_cancelable; retry in a few minutes). A request that expires with nothing returned is refunded the same way.' });
const signerLinkRoute = actionRoute('signer_link', { operationId: 'createSignerLink', summary: 'Issue new signer links', description: 'Returns new signer_url and pdf_url and revokes the previous ones.' });
const deleteDataRoute = actionRoute('delete_data', { operationId: 'deleteSignatureRequestData', summary: 'Delete a request\'s data', description: 'Deletes documents, signer fields and every copy of metadata. 409 request_open while the request is open, and 409 legal_hold while it is under legal hold. The custody record stays.' });
function bodyActionRoute(action: string, docs: { readonly operationId: string; readonly summary: string; readonly description: string; readonly body: z.ZodType }) {
  return createRoute({
    method: 'post', path: `/v1/signature_requests/{id}/${action}`, tags: TAG, operationId: docs.operationId, summary: docs.summary, description: docs.description,
    request: { params: requestParams, body: { required: true, content: { 'application/json': { schema: docs.body } } } },
    responses: { 200: jsonResponse('The signature request.', signatureRequestSchema), ...ERROR_RESPONSES },
  });
}

const extendOriginalRoute = bodyActionRoute('extend_original', {
  operationId: 'extendOriginal', summary: 'Extend the hold on the original', body: extendOriginalBodySchema,
  description: 'Moves result.original.held_until later by hold_days, before it passes, for a held original. Charged as a hold_extension line, by the year begun at the further-year price; each hold and each extension is priced by the years it begins. The whole hold from receipt stays within 2555 days.',
});
const releaseOriginalRoute = bodyActionRoute('release_original', {
  operationId: 'releaseOriginal', summary: 'Release the original by mail', body: releaseOriginalBodySchema,
  description: 'Asks for a held original to be mailed to a US address by USPS Priority Mail with tracking. The release waits in result.original.release until the account user confirms it in the dashboard (with a fresh password or authenticator check), which charges the release fee and its postage. A new request replaces one not yet confirmed.',
});

const metadataRoute = createRoute({
  method: 'post', path: '/v1/signature_requests/{id}/metadata', tags: TAG, operationId: 'updateSignatureRequestMetadata', summary: 'Update metadata',
  request: { params: requestParams, body: { required: true, content: { 'application/json': { schema: metadataBodySchema } } } },
  responses: { 200: jsonResponse('The signature request.', signatureRequestSchema), ...ERROR_RESPONSES },
});

const ADVANCE_DEFAULT_DETAILS: Partial<Record<RequestStatus, string>> = { processing: 'received', canceled: 'by_staff' };

const advanceBodySchema = z.object({
  status: z.enum(REQUEST_STATUSES),
  status_detail: z.string().max(40).optional(),
  outcome: z.enum(REQUEST_OUTCOMES).optional(),
}).openapi('SignatureRequestAdvance', {
  description: 'A later status. completed takes an outcome (default signed); processing defaults to received and canceled to by_staff; awaiting_signer and requires_action need a status_detail.',
});

const advanceRoute = createRoute({
  method: 'post', path: '/v1/test_helpers/signature_requests/{id}/advance', tags: ['Test helpers'], operationId: 'advanceTestSignatureRequest', summary: 'Advance a test signature request',
  description: 'Test mode only (live keys get 404). Moves the request to the given status through every step the real path cannot skip, firing the same events, and fills result with a synthetic scan on completed.',
  request: { params: requestParams, body: { required: true, content: { 'application/json': { schema: advanceBodySchema } } } },
  responses: { 200: jsonResponse('The signature request.', signatureRequestSchema), ...ERROR_RESPONSES },
});

// The detail given, or the status's default; refused when the status
// takes none, or does not take this one.
function readAdvanceDetail(status: RequestStatus, given: string | undefined): string | null {
  const details = readStatusDetails(status);
  const statusDetail = given ?? ADVANCE_DEFAULT_DETAILS[status] ?? null;
  if (details.length === 0) {
    if (statusDetail !== null) throw createParamError('ERR_INVALID_REQUEST', 'status_detail');
    return null;
  }
  if (statusDetail === null) throw createParamError('ERR_PARAMETER_MISSING', 'status_detail');
  if (!details.includes(statusDetail)) throw createParamError('ERR_INVALID_REQUEST', 'status_detail');
  return statusDetail;
}

function readAdvanceTarget(body: z.infer<typeof advanceBodySchema>): WalkTarget {
  if (body.outcome !== undefined && body.status !== 'completed') throw createParamError('ERR_INVALID_REQUEST', 'outcome');
  const statusDetail = readAdvanceDetail(body.status, body.status_detail);
  return { status: body.status, statusDetail, outcome: body.status === 'completed' ? body.outcome ?? 'signed' : null };
}

const quoteRoute = createRoute({
  method: 'post', path: '/v1/quotes', tags: ['Quotes'], operationId: 'createQuote', summary: 'Price a signature request',
  description: 'The same body as a create, or page_count in place of file. No side effects.',
  request: { body: uploadBody('QuoteCreate', quoteBodySchema) },
  responses: { 200: jsonResponse('The quote.', quoteSchema), ...ERROR_RESPONSES },
});

// The request as it is now, without links, sealed under its own key: what
// a replay shows when the saved response is missing or deleted.
async function renderRequest(c: APIContext, requestID: string): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const body = await retrieveSignatureRequest(readAccountScope(c), requestID);
  const sealing = await runAccountTransaction(readAccountScope(c), async (tx) => readRequestSealing(tx, requestID));
  return { body, savedBody: body, sealing };
}

// The key a request's saved response is sealed under.
async function readSavedSealing(c: APIContext, requestID: string): Promise<SealingContext> {
  const sealing = await runAccountTransaction(readAccountScope(c), async (tx) => readRequestSealing(tx, requestID));
  if (sealing === null) throw createAppError('ERR_INTERNAL');
  return sealing;
}

// Every action on one request shares this: a replay returns the saved
// response, and a request whose data was deleted is shown as it is now.
async function runRequestAction(c: APIContext, requestID: string, action: (bind: BindClaim) => Promise<IdempotentOutcome<SignatureRequestObject>>): Promise<SignatureRequestObject> {
  return runIdempotentRoute(c, {
    body: { requestID }, responseSchema: signatureRequestSchema, status: 200, renderCurrent: async (id) => renderRequest(c, id), readSealing: async (id) => readSavedSealing(c, id),
  }, action);
}

// An action with a body: the body is part of what a replay must match.
async function runRequestBodyAction(c: APIContext, action: { readonly requestID: string; readonly body: object }, work: (bind: BindClaim) => Promise<SealingContext | null>): Promise<SignatureRequestObject> {
  const { requestID } = action;
  return runIdempotentRoute(c, {
    body: { requestID, ...action.body }, responseSchema: signatureRequestSchema, status: 200, renderCurrent: async (id) => renderRequest(c, id), readSealing: async (id) => readSavedSealing(c, id),
  }, async (bind) => {
    const sealing = await work(bind);
    const view = await retrieveSignatureRequest(readAccountScope(c), requestID);
    return { body: view, savedBody: view, sealing };
  });
}

export function createRequestsRoutes() {
  const app = createRouteApp();
  app.openapi(createRequestRoute, async (c) => {
    const body = await readPDFUploadBody(c, { schema: createRequestBodySchema, store: true });
    const created = await runWithUpload(c.var.deps, body.upload, async (claim) => runIdempotentRoute(c, {
      body: body.input, uploadSHA256: body.upload?.sha256 ?? null,
      responseSchema: signatureRequestSchema, status: 201, renderCurrent: async (id) => renderRequest(c, id), readSealing: async (id) => readSavedSealing(c, id),
    }, async (bind) => {
      claim();
      return createSignatureRequest(readAccountScope(c), body, bind);
    }));
    return c.json(created, 201);
  });
  app.openapi(listRequestsRoute, async (c) => {
    await enforceRateLimit(c.var.deps.rateLimiter, RATE_LIMIT_RULES.RL_API_POLLING, readPrincipal(c).accountID);
    const query = c.req.valid('query');
    const listed = await listSignatureRequests(readAccountScope(c), { page: query, filters: query, metadata: readMetadataFilters(c.req.queries()) });
    return c.json({ object: 'list' as const, ...listed }, 200);
  });
  app.openapi(retrieveRequestRoute, async (c) => c.json(await retrieveSignatureRequest(readAccountScope(c), c.req.valid('param').id), 200));
  app.openapi(cancelRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await runRequestAction(c, id, async (bind) => cancelSignatureRequest(readAccountScope(c), id, bind)), 200);
  });
  app.openapi(signerLinkRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await runRequestAction(c, id, async (bind) => rotateSignerLinks(readAccountScope(c), id, bind)), 200);
  });
  // Not bound: delete_data commits before it removes the stored objects, and
  // a retry must run it again to finish a failed remove. Running it
  // twice is harmless.
  app.openapi(deleteDataRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await runRequestAction(c, id, async () => deleteRequestData(readAccountScope(c), id)), 200);
  });
  app.openapi(metadataRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { metadata } = c.req.valid('json');
    return c.json(await runIdempotentRoute(c, {
      body: { requestID: id, metadata }, responseSchema: signatureRequestSchema, status: 200, renderCurrent: async (requestID) => renderRequest(c, requestID), readSealing: async (requestID) => readSavedSealing(c, requestID),
    }, async () => updateRequestMetadata(readAccountScope(c), id, metadata)), 200);
  });
  app.openapi(extendOriginalRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = extendOriginalBodySchema.parse(c.req.valid('json'));
    return c.json(await runRequestBodyAction(c, { requestID: id, body },
      async (bind) => extendOriginal(readAccountScope(c), { requestID: id, days: body.hold_days }, bind)), 200);
  });
  app.openapi(releaseOriginalRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = releaseOriginalBodySchema.parse(c.req.valid('json'));
    return c.json(await runRequestBodyAction(c, { requestID: id, body },
      async (bind) => requestOriginalRelease(readAccountScope(c), { requestID: id, to: body.to }, bind)), 200);
  });
  app.openapi(advanceRoute, async (c) => {
    const target = readAdvanceTarget(c.req.valid('json'));
    return c.json(await advanceSignatureRequest(readAccountScope(c), c.req.valid('param').id, target), 200);
  });
  app.openapi(quoteRoute, async (c) => {
    const body = await readPDFUploadBody(c, { schema: quoteBodySchema, store: false });
    return c.json(await createQuote(readAccountScope(c), body), 200);
  });
  return app;
}
