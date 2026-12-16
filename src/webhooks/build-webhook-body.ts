// The two webhook bodies (api.md, Three ways to hear about changes). Rich:
// the event object, the same one GET /v1/events returns, with the
// request's snapshot (metadata inside it). Doorbell: type, id, object_id,
// created and metadata, nothing else. Both carry metadata; neither carries
// plain-text personal data, since snapshots hold HMACs and IDs only. A
// snapshot removed by delete_data leaves data.object null and metadata {}.
import { z } from 'zod';

export const PAYLOAD_STYLES = ['rich', 'doorbell'] as const;
export type PayloadStyle = (typeof PAYLOAD_STYLES)[number];

export type ClaimedEvent = {
  readonly eventID: string;
  readonly type: string;
  readonly livemode: boolean;
  readonly objectID: string;
  readonly apiVersion: string;
  readonly createdAt: Date;
};

const metadataSchema = z.record(z.string(), z.unknown());

function readMetadata(snapshot: Readonly<Record<string, unknown>> | null): Record<string, unknown> {
  const parsed = metadataSchema.safeParse(snapshot?.['metadata']);
  return parsed.success ? parsed.data : {};
}

export function buildWebhookBody(style: PayloadStyle, event: ClaimedEvent, snapshot: Readonly<Record<string, unknown>> | null): string {
  const created = event.createdAt.toISOString();
  if (style === 'doorbell') {
    return JSON.stringify({ type: event.type, id: event.eventID, object_id: event.objectID, created, metadata: readMetadata(snapshot) });
  }
  return JSON.stringify({
    id: event.eventID, object: 'event', type: event.type, livemode: event.livemode, created, api_version: event.apiVersion,
    data: { object: snapshot },
  });
}
