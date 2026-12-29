import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The marketing site build (plan 0003): SSR bundles of the build entries,
// which pnpm site:build and pnpm copy:review run with node.
export const siteViteConfig = defineConfig({
  plugins: [tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    ssr: true,
    rolldownOptions: { input: ['scripts/build-site.ts', 'scripts/build-copy-review.ts'] },
    outDir: 'tmp/site-build',
    emptyOutDir: true,
    target: 'node22',
  },
});

// Vite reads the default export (rule 5 waiver).
export default siteViteConfig;
