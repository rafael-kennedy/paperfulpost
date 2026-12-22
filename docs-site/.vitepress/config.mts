// The docs site (vitepress). Built by pnpm docs:build into dist-docs/ for
// /docs; until the docs have a domain of their own they are served from R2
// behind the API Worker, which the first deploy sets up.
import { defineConfig } from 'vitepress';

// Rule 5 waiver: vitepress requires a default export.
export default defineConfig({
  title: 'paperfulpost docs',
  description: 'Developer reference for the paperfulpost API.',
  base: '/docs/',
  srcDir: '.',
  outDir: '../dist-docs',
  cleanUrls: true,
  srcExclude: ['README.md'],
  markdown: {
    // Inline code may hold double braces ({{sign}}, the text tag); Vue
    // would read them as an expression, so each inline code is v-pre.
    config: (md) => {
      const original = md.renderer.rules.code_inline;
      md.renderer.rules.code_inline = (tokens, index, options, env, self) => (original?.(tokens, index, options, env, self) ?? '').replace('<code', '<code v-pre');
    },
  },
  themeConfig: {
    sidebar: [
      { text: 'Start', items: [{ text: 'Quickstart', link: '/quickstart' }] },
      {
        text: 'Guides',
        items: [
          { text: 'Conventions', link: '/guides/conventions' },
          { text: 'Webhooks', link: '/guides/webhooks' },
          { text: 'Verify a receipt', link: '/guides/verify-receipt' },
          { text: 'SDKs', link: '/guides/sdks' },
          { text: 'CLI', link: '/guides/cli' },
          { text: 'MCP server', link: '/guides/mcp' },
        ],
      },
      {
        text: 'API reference',
        items: [
          { text: 'Signature requests', link: '/reference/signature-requests' },
          { text: 'Quotes', link: '/reference/quotes' },
          { text: 'Files', link: '/reference/files' },
          { text: 'Webhook endpoints', link: '/reference/webhook-endpoints' },
          { text: 'Events', link: '/reference/events' },
          { text: 'Balance', link: '/reference/balance' },
          { text: 'Request logs', link: '/reference/request-logs' },
          { text: 'Test helpers', link: '/reference/test-helpers' },
          { text: 'Errors', link: '/errors' },
        ],
      },
    ],
  },
});
