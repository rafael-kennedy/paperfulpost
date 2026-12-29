// paperfulpost events resend evt_...: sends an event again to every endpoint
// that would receive it now (POST /v1/events/{id}/resend).
import { parseArgs } from 'node:util';
import { CONNECTION_OPTIONS, guardAPI, isFailure, resolveClient } from './cli-client.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';

export async function runEventsResend(args: readonly string[], environment: CLIEnvironment): Promise<CLIFailure | null> {
  const { values, positionals } = parseArgs({ args: [...args], allowPositionals: true, options: { ...CONNECTION_OPTIONS } });
  const [eventID] = positionals;
  if (eventID === undefined || !eventID.startsWith('evt_')) return { kind: 'usage', message: 'events resend needs an event ID, for example evt_2MqT8wY4hFz.' };
  const connection = await resolveClient(environment, values);
  if (isFailure(connection)) return connection;
  return guardAPI(async () => {
    const event = await connection.client.events.resend(eventID);
    environment.out(`Queued ${event.type} [${event.id}] for delivery.`);
  });
}
