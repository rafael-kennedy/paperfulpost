// What other features need from webhook endpoints: whether a we_ ID names
// one of this key's live (not deleted) endpoints. RLS hides every other
// account's and mode's endpoints.
import { and, eq, isNull } from 'drizzle-orm';
import type { AppTransaction } from '@/database/database-contract';
import { createParamError } from '@/errors/app-error';
import { webhookEndpointsTable } from '@/webhooks/webhooks-schema';

export async function assertEndpointExists(tx: AppTransaction, endpointID: string, param: string): Promise<void> {
  const rows = await tx.select({ id: webhookEndpointsTable.id }).from(webhookEndpointsTable)
    .where(and(eq(webhookEndpointsTable.id, endpointID), isNull(webhookEndpointsTable.deletedAt)));
  if (rows.length === 0) throw createParamError('ERR_NOT_FOUND', param);
}
