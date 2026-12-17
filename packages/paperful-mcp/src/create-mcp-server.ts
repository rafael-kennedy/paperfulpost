// The paperfulpost MCP server: three tools an agent needs to hand a
// document to a human signer and follow it. Test keys only, like the CLI.
// A local PDF is passed by path and streamed from disk, never read whole
// or sent through the model.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PaperfulError } from 'paperful/errors';
import type { CreateQuoteParams, CreateSignatureRequestParams, Paperful } from 'paperful';
import { uploadFromPath } from 'paperful/node';

const signerSchema = z.object({
  name: z.string().min(1).max(200).describe('The signer\'s name, as it should appear.'),
  address: z.object({
    line1: z.string().min(1).max(200), line2: z.string().max(200).optional(), city: z.string().min(1).max(100),
    state: z.string().regex(/^[A-Z]{2}$/u).describe('Two-letter state code.'), postal_code: z.string().regex(/^\d{5}(-\d{4})?$/u),
  }).optional().describe('Needed only for mail delivery. Test mode: postal_code 00000 returns address_undeliverable.'),
  email: z.email().max(254).optional(),
});

const documentShape = {
  file: z.string().max(2048).optional().describe('A file_ ID from an earlier upload, or an https URL of the PDF. Give this or file_path.'),
  file_path: z.string().max(4096).optional().describe('Path of a PDF on the machine running this server (at most 100 MB, 30 pages). It is streamed from disk.'),
  signer: signerSchema,
  delivery: z.enum(['link', 'mail', 'mail_with_return_envelope', 'email']).optional().describe('Default link: the response has a signer_url to give the signer.'),
  branding: z.enum(['standard', 'unbranded']).optional(),
  metadata: z.record(z.string(), z.string()).optional().describe('Your own references, up to 4 KB. No personal data.'),
};

const quoteShape = { ...documentShape, page_count: z.number().int().min(1).max(30).optional().describe('Price by page count instead of a file.') };

type ToolResult = { readonly content: { readonly type: 'text'; readonly text: string }[]; readonly isError?: boolean };

function asText(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function asFailure(error: unknown): ToolResult {
  const text = error instanceof PaperfulError ? `${error.code}${error.param === null ? '' : ` (${error.param})`}: ${error.message} See ${error.docURL ?? 'the API errors page'}.` : 'The request failed before the API answered.';
  return { content: [{ type: 'text', text }], isError: true };
}

// Exactly one of file and file_path.
function pickFile(input: { readonly file?: string | undefined; readonly file_path?: string | undefined }, allowNone: boolean): { readonly file?: string | ReturnType<typeof uploadFromPath> } | string {
  if (input.file !== undefined && input.file_path !== undefined) return 'Give file or file_path, not both.';
  if (input.file_path !== undefined) return { file: uploadFromPath(input.file_path) };
  if (input.file !== undefined) return { file: input.file };
  return allowNone ? {} : 'Give file (a file_ ID or https URL) or file_path.';
}

// Zod types an absent optional as "| undefined" at every depth; the SDK's
// types (with exactOptionalPropertyTypes) want the key left out. A JSON
// round trip drops them all.
function dropUndefined(input: object): unknown {
  return JSON.parse(JSON.stringify(input));
}

export function createMCPServer(client: Paperful): McpServer {
  const server = new McpServer({ name: 'paperful', version: '0.1.0' });

  server.registerTool('create_quote', {
    title: 'Price a signature request',
    description: 'Prices a wet-ink signature request without creating one or charging anything. Give a file, a file_path, or a page_count.',
    inputSchema: quoteShape,
  }, async ({ file, file_path: filePath, ...fields }) => {
    const picked = pickFile({ file, file_path: filePath }, true);
    if (typeof picked === 'string') return { content: [{ type: 'text', text: picked }], isError: true };
    try {
      const params: CreateQuoteParams = { ...(dropUndefined(fields) as Omit<CreateQuoteParams, 'file'>), ...picked };
      return asText(await client.quotes.create(params));
    } catch (error) {
      return asFailure(error);
    }
  });

  server.registerTool('create_signature_request', {
    title: 'Create a signature request',
    description: 'Creates a signature request for a human to sign on paper. In test mode nothing is mailed or charged. With the default delivery the response carries signer_url (the signer opens it) and pdf_url, each shown once: hand signer_url to the person. Poll get_signature_request for the outcome.',
    inputSchema: documentShape,
  }, async ({ file, file_path: filePath, ...fields }) => {
    const picked = pickFile({ file, file_path: filePath }, false);
    if (typeof picked === 'string') return { content: [{ type: 'text', text: picked }], isError: true };
    try {
      const params: CreateSignatureRequestParams = { ...(dropUndefined(fields) as Omit<CreateSignatureRequestParams, 'file'>), ...picked };
      return asText(await client.signatureRequests.create(params));
    } catch (error) {
      return asFailure(error);
    }
  });

  server.registerTool('get_signature_request', {
    title: 'Get a signature request',
    description: 'Returns the request\'s status, status_detail, price and, once completed, its result (outcome signed, refused or rejected). Statuses: awaiting_signer, processing, requires_action, completed, canceled, expired.',
    inputSchema: { id: z.string().regex(/^sr_[A-Za-z0-9]{1,64}$/u).describe('A signature request ID, sr_...') },
  }, async ({ id }) => {
    try {
      return asText(await client.signatureRequests.retrieve(id));
    } catch (error) {
      return asFailure(error);
    }
  });

  return server;
}
