// paperfulpost trigger EVENT: makes a test signature request (or uses
// --request sr_...) and moves it so that the API fires EVENT, with the
// same test helper a test suite would call. Events with no test helper
// (original.disposed, balance.low, account.suspended,
// signature_request.corrected) cannot be triggered yet.
import { parseArgs } from 'node:util';
import type { Paperful } from './paperful-client.ts';
import { CONNECTION_OPTIONS, guardAPI, isFailure, resolveClient } from './cli-client.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';
import { makeSamplePDF } from './make-sample-pdf.ts';

type Step = (client: Paperful, id: string, outcome: 'signed' | 'refused' | 'rejected') => Promise<unknown>;

const TRIGGERS: Readonly<Record<string, Step>> = {
  'signature_request.created': async () => Promise.resolve(null),
  'signature_request.updated': async (client, id) => client.testHelpers.signatureRequests.advance(id, { status: 'processing', status_detail: 'received' }),
  'signature_request.requires_action': async (client, id) => client.testHelpers.signatureRequests.advance(id, { status: 'requires_action', status_detail: 'content_mismatch' }),
  'signature_request.completed': async (client, id, outcome) => client.testHelpers.signatureRequests.advance(id, { status: 'completed', outcome }),
  'signature_request.canceled': async (client, id) => client.signatureRequests.cancel(id),
  'signature_request.expired': async (client, id) => client.testHelpers.signatureRequests.advance(id, { status: 'expired' }),
};

type TriggerPlan = { readonly eventType: string; readonly step: Step; readonly outcome: 'signed' | 'refused' | 'rejected'; readonly request: string | undefined };

function planTrigger(values: { readonly request?: string | undefined; readonly outcome?: string | undefined }, positionals: readonly string[]): TriggerPlan | CLIFailure {
  const [eventType] = positionals;
  const step = eventType === undefined ? undefined : TRIGGERS[eventType];
  if (eventType === undefined || step === undefined) return { kind: 'usage', message: `trigger needs an event type: ${Object.keys(TRIGGERS).join(', ')}.` };
  const outcome = values.outcome ?? 'signed';
  if (outcome !== 'signed' && outcome !== 'refused' && outcome !== 'rejected') return { kind: 'usage', message: '--outcome is signed, refused or rejected.' };
  return { eventType, step, outcome, request: values.request };
}

export async function runTrigger(args: readonly string[], environment: CLIEnvironment): Promise<CLIFailure | null> {
  const { values, positionals } = parseArgs({
    args: [...args], allowPositionals: true,
    options: { ...CONNECTION_OPTIONS, request: { type: 'string' }, outcome: { type: 'string' } },
  });
  const plan = planTrigger(values, positionals);
  if ('kind' in plan) return plan;
  const connection = await resolveClient(environment, values);
  if (isFailure(connection)) return connection;
  const { client } = connection;
  return guardAPI(async () => {
    const id = plan.request ?? (await client.signatureRequests.create({
      file: makeSamplePDF(), signer: { name: 'Example Signer' }, metadata: { source: 'paperful-cli-trigger' },
    })).id;
    await plan.step(client, id, plan.outcome);
    environment.out(`Triggered ${plan.eventType} on ${id}.`);
  });
}
