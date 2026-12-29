import type { Mode } from '@/accounts/accounts-shared';
import type { PriceOptions } from '@/billing/billing-contract';
import { isMailedDelivery } from '@/requests/requests-shared';
import type { CreateRequestInput } from '@/requests/signature-request-schemas';

type PricedInput = Pick<CreateRequestInput, 'branding' | 'attestation' | 'original' | 'delivery'>;

// What a create or a quote body asks for that has a price, so both price
// the same lines.
export function readPriceOptions(input: PricedInput, priced: { readonly mode: Mode; readonly pageCount: number }): PriceOptions {
  return {
    mode: priced.mode,
    pageCount: priced.pageCount,
    branding: input.branding,
    attestation: input.attestation,
    holdDays: input.original.disposition === 'hold' ? input.original.hold_days : null,
    mail: isMailedDelivery(input.delivery),
  };
}
