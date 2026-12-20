// GET /v1/signature_requests/{id} and the list (api.md: filters status,
// created[gte], created[lte], updated[gte] and metadata[key]). Every read
// runs as pfp_app under the caller's key, so another account's or mode's
// request is simply not found.
import { and, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { metadataIndexTable, requestsTable } from '@/requests/requests-schema';
import { computeMetadataFilterHMACs } from '@/requests/seal-signer-and-metadata';
import {
  readRequestChildren, selectRequestRecords, serializeSignatureRequest, serializeSignatureRequests, type IssuedLinks,
} from '@/requests/serialize-signature-request';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { RequestStatus } from '@/requests/requests-shared';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { isReservedMetadataKey } from '@/api-kit/api-schemas';
import { fetchPage, type PageQuery } from '@/api-kit/fetch-page';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<'vault'>;

export async function retrieveSignatureRequest(scope: Scope, requestID: string, links: IssuedLinks | null = null): Promise<SignatureRequestObject> {
  const loaded = await runAccountTransaction(scope, async (tx) => {
    const records = await selectRequestRecords(tx, { where: eq(requestsTable.id, requestID) });
    return { records, children: await readRequestChildren(tx, records.map((record) => record.id)) };
  });
  const record = loaded.records[0];
  if (record === undefined) throw createAppError('ERR_NOT_FOUND');
  return serializeSignatureRequest(scope.deps.vault, record, { children: loaded.children, links });
}

export type ListRequestsFilters = {
  readonly status?: RequestStatus | undefined;
  readonly 'created[gte]'?: string | undefined;
  readonly 'created[lte]'?: string | undefined;
  readonly 'updated[gte]'?: string | undefined;
};

// metadata[key]=value pairs from the query string; values are matched by
// HMAC through metadata_index, never against ciphertext.
// A key given twice is refused rather than guessed at, and so is a key
// that names an object's prototype (V3-1): it could never be stored.
export function readMetadataFilters(query: Readonly<Record<string, readonly string[] | undefined>>): Record<string, string> {
  const filters = new Map<string, string>();
  for (const [name, values] of Object.entries(query)) {
    const match = /^metadata\[([^\]]{1,40})\]$/u.exec(name);
    if (match?.[1] === undefined) continue;
    if (values?.length !== 1 || values[0] === undefined || isReservedMetadataKey(match[1])) throw createParamError('ERR_INVALID_REQUEST', name);
    filters.set(match[1], values[0]);
  }
  return Object.fromEntries(filters);
}

function buildConditions(filters: ListRequestsFilters, metadataHMACs: readonly string[]): SQL[] {
  const conditions: SQL[] = [];
  if (filters.status !== undefined) conditions.push(eq(requestsTable.status, filters.status));
  if (filters['created[gte]'] !== undefined) conditions.push(gte(requestsTable.createdAt, new Date(filters['created[gte]'])));
  if (filters['created[lte]'] !== undefined) conditions.push(lte(requestsTable.createdAt, new Date(filters['created[lte]'])));
  if (filters['updated[gte]'] !== undefined) conditions.push(gte(requestsTable.updatedAt, new Date(filters['updated[gte]'])));
  for (const entryHMAC of metadataHMACs) {
    conditions.push(inArray(requestsTable.id, sql`(select ${metadataIndexTable.requestID} from ${metadataIndexTable} where ${metadataIndexTable.entryHMAC} = ${entryHMAC})`));
  }
  return conditions;
}

export async function listSignatureRequests(scope: Scope, query: { readonly page: PageQuery; readonly filters: ListRequestsFilters; readonly metadata: Readonly<Record<string, string>> }): Promise<{ data: SignatureRequestObject[]; has_more: boolean }> {
  const key = scope.key;
  const vault = scope.deps.vault;
  const loaded = await runAccountTransaction(scope, async (tx) => {
    const metadataHMACs = Object.keys(query.metadata).length === 0 ? [] : await computeMetadataFilterHMACs(vault, (await readAccountProfile(tx, key.accountID)).indexKey, query.metadata);
    const conditions = buildConditions(query.filters, metadataHMACs);
    const page = await fetchPage(query.page, {
      direction: 'desc',
      table: requestsTable,
      columns: { position: [requestsTable.createdAt], id: requestsTable.id },
      cursorExists: async (id) => (await tx.select({ id: requestsTable.id }).from(requestsTable).where(eq(requestsTable.id, id))).length > 0,
      select: async (cursor, orderBy, limit) => selectRequestRecords(tx, { where: and(...conditions, cursor), orderBy, limit }),
    });
    return { page, children: await readRequestChildren(tx, page.rows.map((record) => record.id)) };
  });
  return { data: await serializeSignatureRequests(vault, loaded.page.rows, loaded.children), has_more: loaded.page.hasMore };
}
