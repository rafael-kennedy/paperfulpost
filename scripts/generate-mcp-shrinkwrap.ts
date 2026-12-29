// `pnpm mcp:shrinkwrap`: run after any change to the MCP package's locked
// dependencies or to the package version.
import { writeFileSync } from 'node:fs';
import { renderMCPShrinkwrap, SHRINKWRAP_PATH } from './render-mcp-shrinkwrap.ts';

writeFileSync(SHRINKWRAP_PATH, renderMCPShrinkwrap());
