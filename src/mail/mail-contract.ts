// Outbound mail (plan 0002, unit 5p, R4-6). One door for sending a
// request's letter: the stamped PDF with its cover sheet. Plan A has only
// the fake provider, used by every test-mode mailed request; plan C adds
// Lob behind this same contract for live mode. The fake provider sends
// nothing: it keeps the letter it would have sent, sealed under the
// request key as kind letter and bound to its object key, and answers with
// a fake tracking ID. Stored letters are read only by the dev intake
// Worker, and delete_data removes them with the request's other objects.
import type { BlobStore } from '@/blobs/blobs-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import type { SealingContext, VaultClient } from '@/vault/vault-contract';

export type SentLetter = { readonly objectKey: string; readonly trackingID: string };

export type MailProvider = {
  // The caller records the answer in its own transaction and removes the
  // object (removeLetter) if that transaction fails.
  readonly sendLetter: (letter: { readonly sealing: SealingContext; readonly bytes: Uint8Array }) => Promise<SentLetter>;
  readonly removeLetter: (objectKey: string) => Promise<void>;
};

type MailDeps = { readonly vault: VaultClient; readonly blobs: BlobStore };

function letterObjectKey(sealing: SealingContext): string {
  return `documents/${sealing.mode}/${sealing.accountID}/${sealing.subjectID}/letter`;
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function createFakeMailProvider(deps: MailDeps): MailProvider {
  return {
    sendLetter: async ({ sealing, bytes }) => {
      if (sealing.mode !== 'test') throw createAppError('ERR_LIVE_MODE_UNAVAILABLE');
      const objectKey = letterObjectKey(sealing);
      const body = new Response(new Uint8Array(bytes)).body ?? new ReadableStream();
      const sealed = await collectStream(await deps.vault.sealDocument({ ...sealing, document: { kind: 'letter', objectID: objectKey } }, body));
      await deps.blobs.put(objectKey, sealed, 'application/octet-stream');
      return { objectKey, trackingID: createPublicID('trk_test') };
    },
    removeLetter: async (objectKey) => deps.blobs.remove(objectKey),
  };
}

// A stored letter's PDF, opened through the vault (the dev intake's
// letters page). The vault refuses one sealed for another request or key.
export async function openLetter(deps: MailDeps, sealing: SealingContext, objectKey: string): Promise<Uint8Array> {
  const stored = await deps.blobs.get(objectKey);
  if (stored === null) throw createAppError('ERR_NOT_FOUND');
  const sealed = new Response(new Uint8Array(stored.bytes)).body ?? new ReadableStream();
  return collectStream(await deps.vault.openDocument({ ...sealing, document: { kind: 'letter', objectID: objectKey } }, sealed));
}
