// The paperfulpost MCP server: the tools an agent needs to get a test key,
// hand a document to a human signer and follow it. Test keys only, like the
// CLI.
// A local PDF is passed by path and streamed from disk, never read whole
// or sent through the model; the path is confined to one directory
// (open-confined-pdf.ts).
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PaperfulError } from 'paperfulpost/errors';
import type { CreateQuoteParams, CreateSignatureRequestParams, Paperful } from 'paperfulpost';
import type { KeyAnswer, KeySession } from './key-session.ts';
import { openConfinedPDF, type ConfinedPDF } from './open-confined-pdf.ts';

const signerSchema = z.object({
  name: z.string().min(1).max(200).optional().describe('The name on the letter. Needed only for mail delivery.'),
  address: z.object({
    line1: z.string().min(1).max(200), line2: z.string().max(200).optional(), city: z.string().min(1).max(100),
    state: z.string().regex(/^[A-Z]{2}$/u).describe('Two-letter state code.'), postal_code: z.string().regex(/^\d{5}(-\d{4})?$/u),
  }).optional().describe('Needed only for mail delivery. Test mode: postal_code 00000 returns address_undeliverable.'),
  coordinates: z.object({
    latitude: z.number().min(-90).max(90).describe('Decimal degrees, -90 to 90.'),
    longitude: z.number().min(-180).max(180).describe('Decimal degrees, -180 to 180.'),
  }).optional().describe('Where the signer is, for routing the signed original to a nearby return box later. Does not replace address for mail delivery. Not stored yet: checked and discarded. Send only coordinates you already have; never ask the signer for their device location.'),
  email: z.email().max(254).optional(),
});

const documentShape = {
  file: z.string().max(2048).optional().describe('A file_ ID from an earlier upload, or an https URL of the PDF. Give this or file_path.'),
  file_path: z.string().max(4096).optional().describe('Path of a PDF inside the directory this server is allowed to read (PAPERFUL_MCP_FILES_DIR; refused when that is not set), relative to it or absolute. A regular file of at most 100 MB and 30 pages, starting with %PDF-. It is streamed from disk.'),
  signer: signerSchema.optional(),
  delivery: z.enum(['link', 'mail', 'mail_with_return_envelope', 'email']).optional().describe('Default link: the response has a signer_url to give the signer.'),
  branding: z.enum(['standard', 'unbranded']).optional(),
  metadata: z.record(z.string(), z.string()).optional().describe('Your own references, up to 4 KB. No personal data.'),
};

const quoteShape = { ...documentShape, page_count: z.number().int().min(1).max(30).optional().describe('Price by page count instead of a file.') };

type ToolResult = { readonly content: { readonly type: 'text'; readonly text: string }[]; readonly isError?: boolean };

function asText(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function asRefusal(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

const NO_KEY = 'There is no API key yet. Call create_api_key, give the link to the person, then call get_api_key.';

function asFailure(error: unknown): ToolResult {
  const text = error instanceof PaperfulError ? `${error.code}${error.param === null ? '' : ` (${error.param})`}: ${error.message} See ${error.docURL ?? 'the API errors page'}.` : 'The request failed before the API answered.';
  return asRefusal(text);
}

function describeUse(answer: Extract<KeyAnswer, { status: 'active' }>): string {
  if (!answer.inUse) return 'This server keeps using the PAPERFUL_KEY it was started with, not this key.';
  if (answer.savedTo === null) return 'This server now uses the key, but could not save it: after a restart, set PAPERFUL_KEY to it.';
  return 'This server now uses the key.';
}

function describeKey(answer: KeyAnswer): ToolResult {
  switch (answer.status) {
    case 'none':
      return asRefusal('No key was asked for since this server started. Call create_api_key first.');
    case 'expired':
      return asRefusal('The link expired before it was approved. Call create_api_key for a new one.');
    case 'pending':
      return asText({ status: 'pending', next: 'Not approved yet. Check that the person has the link, then call get_api_key again.' });
    case 'active':
      return asText({ status: 'active', key: answer.key, saved_to: answer.savedTo, next: describeUse(answer) });
  }
}

type PickedFile = { readonly fields: { readonly file?: string | ConfinedPDF['file'] }; readonly close: () => Promise<void> };

const NOTHING_TO_CLOSE = async (): Promise<void> => undefined;

// Exactly one of file and file_path. A refusal is a string for the model.
async function pickFile(input: { readonly file?: string | undefined; readonly file_path?: string | undefined }, options: { readonly allowNone: boolean; readonly filesDirectory: string | undefined }): Promise<PickedFile | string> {
  if (input.file !== undefined && input.file_path !== undefined) return 'Give file or file_path, not both.';
  if (input.file_path !== undefined) {
    const opened = await openConfinedPDF(options.filesDirectory, input.file_path);
    return typeof opened === 'string' ? opened : { fields: { file: opened.file }, close: opened.close };
  }
  if (input.file !== undefined) return { fields: { file: input.file }, close: NOTHING_TO_CLOSE };
  return options.allowNone ? { fields: {}, close: NOTHING_TO_CLOSE } : 'Give file (a file_ ID or https URL) or file_path.';
}

// Zod types an absent optional as "| undefined" at every depth; the SDK's
// types (with exactOptionalPropertyTypes) want the key left out. A JSON
// round trip drops them all.
function dropUndefined(input: object): unknown {
  return JSON.parse(JSON.stringify(input));
}

export type MCPServerOptions = {
  // The one directory file_path may name a file in. Undefined (the
  // variable unset) turns file_path off; the other tools still work.
  readonly filesDirectory: string | undefined;
};

// PAPERFUL_MCP_FILES_DIR from the environment, with no default: unset or
// empty is undefined, which turns file_path off. A
// default such as the working directory would let a client that starts
// the server in a project folder hand that folder to the model.
export function readFilesDirectory(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const directory = env['PAPERFUL_MCP_FILES_DIR'];
  return directory === undefined || directory === '' ? undefined : directory;
}

export function createMCPServer(keys: KeySession, options: MCPServerOptions): McpServer {
  const server = new McpServer({ name: 'paperfulpost-mcp', version: '0.1.0' });

  // Both creates take the PDF the same three ways (file, file_path, or a
  // quote's page_count) and close what they opened.
  type FileFields = { readonly file?: string | undefined; readonly file_path?: string | undefined };
  const createWithFile = (allowNone: boolean, send: (client: Paperful, fields: unknown, file: PickedFile['fields']) => Promise<unknown>) => async ({ file, file_path: filePath, ...fields }: FileFields) => {
    const client = keys.readClient();
    if (client === null) return asRefusal(NO_KEY);
    const picked = await pickFile({ file, file_path: filePath }, { allowNone, filesDirectory: options.filesDirectory });
    if (typeof picked === 'string') return asRefusal(picked);
    try {
      return asText(await send(client, dropUndefined(fields), picked.fields));
    } catch (error) {
      return asFailure(error);
    } finally {
      await picked.close();
    }
  };

  server.registerTool('create_api_key', {
    title: 'Create an API key',
    description: 'Asks for a new paperfulpost test key (pfp_test_...). Returns approval_url: give it to the person, who opens it in a browser, signs in or signs up, and approves. The key works only after that. Then call get_api_key. A second call replaces the first, so ask again only if the link expired. Test keys never print, mail or charge.',
    inputSchema: { name: z.string().trim().min(1).max(80).describe('What the key is for, as the person will see it in their dashboard, such as the project name.') },
  }, async ({ name }) => {
    try {
      const { approvalURL, hint, expires } = await keys.requestKey(name);
      return asText({ approval_url: approvalURL, key_ends_in: hint, expires, next: 'Give approval_url to the person exactly as it is, with key_ends_in. Then call get_api_key.' });
    } catch (error) {
      return asFailure(error);
    }
  });

  server.registerTool('get_api_key', {
    title: 'Get the new API key',
    description: 'Waits up to 40 seconds for the person to approve the link from create_api_key, then returns the key, or status pending (call it again). Once approved, this server saves the key and uses it, unless PAPERFUL_KEY is set. Put the key in the project as the PAPERFUL_KEY environment variable, never in code or a commit.',
    inputSchema: {},
  }, async () => {
    try {
      return describeKey(await keys.awaitKey());
    } catch (error) {
      return asFailure(error);
    }
  });

  server.registerTool('create_quote', {
    title: 'Price a signature request',
    description: 'Prices a wet-ink signature request without creating one or charging anything. Give a file, a file_path, or a page_count.',
    inputSchema: quoteShape,
  }, createWithFile(true, async (client, fields, file) => client.quotes.create({ ...(fields as Omit<CreateQuoteParams, 'file'>), ...file })));

  server.registerTool('create_signature_request', {
    title: 'Create a signature request',
    description: 'Creates a signature request for a human to sign on paper. In test mode nothing is mailed or charged. With the default delivery the response carries signer_url (the signer opens it) and pdf_url, each shown once: hand signer_url to the person. Poll get_signature_request for the outcome.',
    inputSchema: documentShape,
  }, createWithFile(false, async (client, fields, file) => client.signatureRequests.create({ ...(fields as Omit<CreateSignatureRequestParams, 'file'>), ...file })));

  server.registerTool('get_signature_request', {
    title: 'Get a signature request',
    description: 'Returns the request\'s status, status_detail, price and, once completed, its result (outcome signed, refused or rejected). Statuses: awaiting_signer, processing, requires_action, completed, canceled, expired.',
    inputSchema: { id: z.string().regex(/^sr_[A-Za-z0-9]{1,64}$/u).describe('A signature request ID, sr_...') },
  }, async ({ id }) => {
    const client = keys.readClient();
    if (client === null) return asRefusal(NO_KEY);
    try {
      return asText(await client.signatureRequests.retrieve(id));
    } catch (error) {
      return asFailure(error);
    }
  });

  return server;
}
