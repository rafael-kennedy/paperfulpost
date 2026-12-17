#!/usr/bin/env node
// The `paperful-mcp` binary: an MCP server on stdio. PAPERFUL_KEY (a test
// key) is required; PAPERFUL_API_URL points it at a local API;
// PAPERFUL_MCP_FILES_DIR is the one directory file_path may read from.
// It has no default: unset, file_path is refused with a tool error naming
// it, and the file_id, URL and get tools still work (verify-34, V34-1).
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createPaperful } from 'paperful';
import { createMCPServer, readFilesDirectory } from './create-mcp-server.ts';

const apiKey = process.env['PAPERFUL_KEY'] ?? '';
if (!apiKey.startsWith('pfp_test_')) {
  process.stderr.write('Set PAPERFUL_KEY to a test key (pfp_test_...). Live keys are not supported yet.\n');
  process.exit(2);
}
const baseURL = process.env['PAPERFUL_API_URL'];
const client = createPaperful(apiKey, baseURL === undefined ? {} : { baseURL });
const filesDirectory = readFilesDirectory(process.env);
await createMCPServer(client, { filesDirectory }).connect(new StdioServerTransport());
