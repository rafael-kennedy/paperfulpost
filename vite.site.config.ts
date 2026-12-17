import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The marketing site build (plan 0003): an SSR bundle of the build entry,
// which pnpm site:build then runs with node to write the static site.
export const siteViteConfig = defineConfig({
  plugins: [tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    ssr: 'scripts/build-site.ts',
    outDir: 'tmp/site-build',
    emptyOutDir: true,
    target: 'node22',
  },
});

// Vite reads the default export (rule 5 waiver).
export default siteViteConfig;
