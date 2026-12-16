import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Vite builds one entry, the signer page (signer.html), into dist/, which
// the API Worker serves through its assets binding on the app origin
// (scripts/run-dev.mjs builds it before wrangler dev starts). The Vite dev
// server on 5173 is a stand-in embedder for local testing: it serves
// e2e/embed-example.html, which frames the signer page from 8787.
export const viteConfig = defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: { outDir: 'dist', emptyOutDir: true, rolldownOptions: { input: 'signer.html' } },
});

// Vite reads the default export (rule 5 waiver).
export default viteConfig;
