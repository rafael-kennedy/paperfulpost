import type { Mode } from '@/accounts/accounts-shared';
import type { PriceOptions } from '@/billing/billing-contract';
import type { CreateRequestInput } from '@/requests/signature-request-schemas';

type PricedInput = Pick<CreateRequestInput, 'branding' | 'attestation' | 'original' | 'delivery'>;

function readMail(delivery: CreateRequestInput['delivery']): PriceOptions['mail'] {
  switch (delivery) {
    case 'mail':
      return 'letter';
    case 'mail_with_return_envelope':
      return 'letter_with_return_envelope';
    case 'link':
    case 'email':
      return 'none';
  }
}

// What a create or a quote body asks for that has a price, so both price
// the same lines.
export function readPriceOptions(input: PricedInput, priced: { readonly mode: Mode; readonly pageCount: number }): PriceOptions {
  return {
    mode: priced.mode,
    pageCount: priced.pageCount,
    branding: input.branding,
    attestation: input.attestation,
    holdDays: input.original.disposition === 'hold' ? input.original.hold_days : null,
    mail: readMail(input.delivery),
  };
}
