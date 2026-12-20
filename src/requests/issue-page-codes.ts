// Page codes for a stamped request (plan 0001, page codes; unit 3). Each
// page the signer returns gets a random 128-bit code printed in its QR
// code; an unbranded request gets one reference for its return sheet
// instead, stored as the code of the page after the last. Like the links,
// the codes leave this Worker only in the stamped PDF: the database holds
// keyed HMACs of each code and of its 8-character hint with its page, for
// intake (unit 5p, plan B), under PAGE_CODE_PEPPER (unit 5p gave page
// codes their own key, so the intake never holds the signer link pepper).
import type { Mode } from '@/accounts/accounts-shared';
import { createPageCode } from '@/crypto/crypto-contract';
import { hashPageCode, hashPageHint } from '@/requests/requests-contract';
import type { pageCodesTable } from '@/requests/requests-schema';
import type { APIDeps } from '@/api-kit/api-context';

export type IssuedPageCodes = {
  // Printed, one per returned page; empty when unbranded.
  readonly codes: string[];
  readonly reference: string | null;
  readonly rows: (typeof pageCodesTable.$inferInsert)[];
};

export async function issuePageCodes(
  deps: Pick<APIDeps, 'secrets' | 'clock'>,
  request: { readonly requestID: string; readonly accountID: string; readonly mode: Mode; readonly branding: 'standard' | 'unbranded'; readonly returnedPages: number },
): Promise<IssuedPageCodes> {
  const branded = request.branding === 'standard';
  const printed = branded ? Array.from({ length: request.returnedPages }, () => createPageCode()) : [createPageCode()];
  const now = deps.clock.now();
  const rows = await Promise.all(printed.map(async (code, index) => {
    const page = branded ? index + 1 : request.returnedPages + 1;
    return {
      codeHMAC: await hashPageCode(deps.secrets.pageCodePepper, code),
      hintHMAC: await hashPageHint(deps.secrets.pageCodePepper, { hint: code.slice(0, 8), page }),
      requestID: request.requestID, accountID: request.accountID, mode: request.mode, page, createdAt: now,
    };
  }));
  return { codes: branded ? printed : [], reference: branded ? null : (printed[0] ?? null), rows };
}
