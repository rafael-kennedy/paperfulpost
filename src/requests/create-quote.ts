// POST /v1/quotes: the same body as a create, or a page_count in place of
// the file, priced with no side effects. Nothing is
// stored: a quote ID names the answer, not a row.
import { toISO } from '@/clock/clock-contract';
import type { z } from 'zod';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { priceRequest, readPriceList } from '@/billing/billing-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { createParamError } from '@/errors/app-error';
import { findAttachableFile } from '@/files/files-contract';
import { checkReturnEnvelopeFits } from '@/mail/mail-contract';
import { readPDFSource, receivePDFFromURL, type ReceivedPDF, type UploadDeps } from '@/uploads/uploads-contract';
import { checkRequestOptions } from '@/requests/seal-signer-and-metadata';
import { toPriceObject } from '@/requests/serialize-signature-request';
import { readPriceOptions } from '@/requests/read-price-options';
import type { quoteBodySchema, quoteSchema } from '@/requests/signature-request-schemas';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof UploadDeps>;

type QuoteInput = z.infer<typeof quoteBodySchema>;

async function countQuotedPages(scope: Scope, body: { readonly input: QuoteInput; readonly upload: ReceivedPDF | null }): Promise<number | null> {
  const { input } = body;
  if (input.page_count !== undefined) {
    if (input.file !== undefined || body.upload !== null) throw createParamError('ERR_INVALID_REQUEST', 'page_count');
    return input.page_count;
  }
  const source = readPDFSource(input.file, body.upload, 'file');
  if ('fileID' in source) return null;
  const deps = scope.deps;
  const { document } = 'received' in source ? source.received : await receivePDFFromURL(deps, source.url, { owner: null, param: 'file' });
  return document.kind === 'incremental' ? document.pageCount : (await deps.pdf.inspectPDF(document.bytes, 'file')).pageCount;
}

export async function createQuote(scope: Scope, body: { readonly input: QuoteInput; readonly upload: ReceivedPDF | null }): Promise<z.infer<typeof quoteSchema>> {
  const key = scope.principal;
  const counted = await countQuotedPages(scope, body);
  const priced = await runAccountTransaction(scope, async (tx) => {
    const profile = await readAccountProfile(tx, key.accountID);
    const pageCount = counted ?? (await findAttachableFile(tx, body.input.file ?? '', 'file')).pageCount;
    return { profile, pageCount, priceList: await readPriceList(tx) };
  });
  checkRequestOptions(body.input, { mode: key.mode, features: priced.profile.features });
  // A quote does not place signature fields, so it checks the fewest sheets.
  checkReturnEnvelopeFits({ delivery: body.input.delivery, branding: body.input.branding, documentPages: priced.pageCount });
  return {
    id: createPublicID('qt'),
    object: 'quote',
    livemode: key.mode === 'live',
    created: toISO(scope.deps.clock.now()),
    page_count: priced.pageCount,
    price: toPriceObject(priceRequest(priced.priceList, readPriceOptions(body.input, { mode: key.mode, pageCount: priced.pageCount }))),
    metadata: body.input.metadata ?? {},
  };
}
