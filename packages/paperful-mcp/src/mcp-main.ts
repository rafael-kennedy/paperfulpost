#!/usr/bin/env node
// The `paperfulpost-mcp` binary: an MCP server on stdio. PAPERFUL_KEY is
// optional and must be a test key; without it the server uses the saved key,
// or the agent asks for one with create_api_key. PAPERFUL_API_URL points it
// at a local API; PAPERFUL_MCP_FILES_DIR is the one directory file_path may
// read from. It has no default: unset, file_path is refused with a tool
// error naming it, and the file_id, URL and get tools still work.
import { setTimeout as sleep } from 'node:timers/promises';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { checkAPIURL } from 'paperfulpost/cli-config';
import { createMCPServer, readFilesDirectory } from './create-mcp-server.ts';
import { openKeySession } from './key-session.ts';

const environmentKey = process.env['PAPERFUL_KEY'] ?? '';
if (environmentKey !== '' && !environmentKey.startsWith('pfp_test_')) {
  process.stderr.write('PAPERFUL_KEY must be a test key (pfp_test_...). Live keys are not supported yet. Leave it unset to create a key from your agent.\n');
  process.exit(2);
}
const apiURL = process.env['PAPERFUL_API_URL'] ?? '';
const urlRefusal = apiURL === '' ? null : checkAPIURL(apiURL);
if (urlRefusal !== null) {
  process.stderr.write(`PAPERFUL_API_URL: ${urlRefusal.message}\n`);
  process.exit(2);
}
const keys = await openKeySession({ env: process.env, fetch, sleep: async (milliseconds) => sleep(milliseconds), now: Date.now });
await createMCPServer(keys, { filesDirectory: readFilesDirectory(process.env) }).connect(new StdioServerTransport());
