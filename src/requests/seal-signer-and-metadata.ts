// The signer's name and address and the metadata are stored only sealed
// under the request's data key; list filters and matching use keyed HMACs
// the vault computes with the account's index key. Name and
// address never come back in plain text (api.md: signer HMACs only).
import type { Mode } from '@/accounts/accounts-shared';
import { createParamError } from '@/errors/app-error';
import { checkMailAddressFits } from '@/mail/mail-contract';
import type { CreateRequestInput } from '@/requests/signature-request-schemas';
import type { AccountIndexKey, IndexLabel, SealingContext, VaultClient } from '@/vault/vault-contract';
import { isMailedDelivery } from '@/requests/requests-shared';

// Magic test address: USPS "cannot deliver" to postal_code 00000.
// 00001 creates normally and becomes undeliverable when advanced
// (advance-signature-request.ts).
const UNDELIVERABLE_TEST_POSTAL_CODE = '00000';

function checkEmailDelivery(input: Pick<CreateRequestInput, 'delivery' | 'signer'>, features: readonly string[]): void {
  if (input.delivery !== 'email') return;
  if (!features.includes('email_delivery')) throw createParamError('ERR_FEATURE_UNAVAILABLE', 'delivery');
  if (input.signer.email === undefined) throw createParamError('ERR_PARAMETER_MISSING', 'signer.email');
}

export function checkRequestOptions(input: Pick<CreateRequestInput, 'delivery' | 'signer'>, account: { readonly mode: Mode; readonly features: readonly string[] }): void {
  if (isMailedDelivery(input.delivery)) {
    if (input.signer.name === undefined) throw createParamError('ERR_PARAMETER_MISSING', 'signer.name');
    if (input.signer.address === undefined) throw createParamError('ERR_PARAMETER_MISSING', 'signer.address');
  }
  checkEmailDelivery(input, account.features);
  checkMailAddressFits({ delivery: input.delivery, address: input.signer.address });
  if (account.mode === 'test' && input.signer.address?.postal_code.startsWith(UNDELIVERABLE_TEST_POSTAL_CODE) === true) {
    throw createParamError('ERR_ADDRESS_UNDELIVERABLE', 'signer.address.postal_code');
  }
}

type Address = NonNullable<CreateRequestInput['signer']['address']>;

export type SignerPlace = { readonly signerCity: string | null; readonly signerState: string | null };

// The plain city and state kept for franchise planning: live
// requests only, since test signers are fake, and only from the postal
// address, never from coordinates. delete_data nulls both.
export function readSignerPlace(signer: CreateRequestInput['signer'], mode: Mode): SignerPlace {
  if (mode !== 'live' || signer.address === undefined) return { signerCity: null, signerState: null };
  return { signerCity: signer.address.city.trim(), signerState: signer.address.state };
}

// One fixed key order, so the same address always has the same HMAC.
function canonicalAddress(address: Address): string {
  return JSON.stringify([address.line1, address.line2 ?? '', address.city, address.state, address.postal_code]);
}

function metadataLabels(metadata: Readonly<Record<string, unknown>>): IndexLabel[] {
  return Object.entries(metadata).flatMap(([key, value]): IndexLabel[] => (typeof value === 'string' ? [['metadata', key, value]] : []));
}

export type SealedMetadata = { readonly metadataSealed: string | null; readonly metadataHMACs: readonly string[] };

export type SealedSigner = {
  readonly columns: {
    readonly signerNameSealed: string | null; readonly signerAddressSealed: string | null;
    readonly nameHMAC: string | null; readonly addressHMAC: string | null; readonly metadataSealed: string | null;
  };
  readonly metadataHMACs: readonly string[];
};

type Keys = { readonly sealing: SealingContext; readonly indexKey: AccountIndexKey };

// Metadata alone, for POST .../metadata. An empty object is stored as none.
export async function sealMetadata(vault: VaultClient, keys: Keys, metadata: Readonly<Record<string, unknown>>): Promise<SealedMetadata> {
  if (Object.keys(metadata).length === 0) return { metadataSealed: null, metadataHMACs: [] };
  const sealed = await vault.sealFields(keys.sealing, { metadata: JSON.stringify(metadata) });
  const labels = metadataLabels(metadata);
  const metadataHMACs = labels.length === 0 ? [] : await vault.computeIndexHMACs(keys.indexKey, labels);
  return { metadataSealed: sealed['metadata'] ?? null, metadataHMACs };
}

export async function sealSignerAndMetadata(vault: VaultClient, keys: Keys, input: Pick<CreateRequestInput, 'signer' | 'metadata'>): Promise<SealedSigner> {
  // Only what was sent is sealed and indexed.
  const labels: IndexLabel[] = [];
  if (input.signer.name !== undefined) labels.push(['name', input.signer.name]);
  if (input.signer.address !== undefined) labels.push(['address', canonicalAddress(input.signer.address)]);
  const sealed = labels.length === 0 ? {} : await vault.sealFields(keys.sealing, Object.fromEntries(labels.map(([kind, value]) => [`signer_${kind}`, value])));
  const hmacs = labels.length === 0 ? [] : await vault.computeIndexHMACs(keys.indexKey, labels);
  const findHMAC = (kind: 'name' | 'address'): string | null => hmacs[labels.findIndex((label) => label[0] === kind)] ?? null;
  const metadata = await sealMetadata(vault, keys, input.metadata ?? {});
  return {
    columns: {
      signerNameSealed: sealed['signer_name'] ?? null, signerAddressSealed: sealed['signer_address'] ?? null,
      nameHMAC: findHMAC('name'), addressHMAC: findHMAC('address'), metadataSealed: metadata.metadataSealed,
    },
    metadataHMACs: metadata.metadataHMACs,
  };
}

export async function computeMetadataFilterHMACs(vault: VaultClient, indexKey: AccountIndexKey, filters: Readonly<Record<string, string>>): Promise<string[]> {
  const labels = metadataLabels(filters);
  return labels.length === 0 ? [] : vault.computeIndexHMACs(indexKey, labels);
}
