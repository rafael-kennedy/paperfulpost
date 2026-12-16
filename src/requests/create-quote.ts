// POST /v1/quotes: the same body as a create, or a page_count in place of
// the file, priced with no side effects (plan 0006, API). Nothing is
// stored: a quote ID names the answer, not a row.
import type { z } from 'zod';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { priceRequest, readPriceList } from '@/billing/billing-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { createParamError } from '@/errors/app-error';
import { findAttachableFile, preparePDF, readPDFSource } from '@/files/files-contract';
import { checkRequestOptions } from '@/requests/seal-signer-and-metadata';
import { toPriceObject } from '@/requests/serialize-signature-request';
import type { quoteBodySchema, quoteSchema } from '@/requests/signature-request-schemas';
import { readAPIKey, runAccountTransaction, type APIContext } from '@/server/api-context';
import { toISO } from '@/server/api-schemas';

type QuoteInput = z.infer<typeof quoteBodySchema>;

async function countQuotedPages(c: APIContext, body: { readonly input: QuoteInput; readonly upload: Uint8Array | null }): Promise<number | null> {
  const { input } = body;
  if (input.page_count !== undefined) {
    if (input.file !== undefined || body.upload !== null) throw createParamError('ERR_INVALID_REQUEST', 'page_count');
    return input.page_count;
  }
  const source = readPDFSource(input.file, body.upload, 'file');
  if ('fileID' in source) return null;
  return (await preparePDF(c.var.deps, source, 'file')).inspected.pageCount;
}

export async function createQuote(c: APIContext, body: { readonly input: QuoteInput; readonly upload: Uint8Array | null }): Promise<z.infer<typeof quoteSchema>> {
  const key = readAPIKey(c);
  const counted = await countQuotedPages(c, body);
  const priced = await runAccountTransaction(c, async (tx) => {
    const profile = await readAccountProfile(tx, key.accountID);
    const pageCount = counted ?? (await findAttachableFile(tx, body.input.file ?? '', 'file')).pageCount;
    return { profile, pageCount, priceList: await readPriceList(tx) };
  });
  checkRequestOptions(body.input, { mode: key.mode, features: priced.profile.features });
  return {
    id: createPublicID('qt'),
    object: 'quote',
    livemode: key.mode === 'live',
    created: toISO(c.var.deps.clock.now()),
    page_count: priced.pageCount,
    price: toPriceObject(priceRequest(priced.priceList, { pageCount: priced.pageCount, branding: body.input.branding })),
    metadata: body.input.metadata ?? {},
  };
}
