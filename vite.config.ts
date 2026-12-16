import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Vite builds one entry, the signer page (unit 3 adds its index.html), and
// in development proxies the API Worker routes to wrangler dev on port 8787
// (see scripts/run-dev.mjs). The Host header is kept, so the API Worker sees
// the origin its CSRF guard expects.
export const viteConfig = defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/v1': { target: 'http://localhost:8787', changeOrigin: false },
      '/signer': { target: 'http://localhost:8787', changeOrigin: false },
    },
  },
  build: { outDir: 'dist' },
});

// Vite reads the default export (rule 5 waiver).
export default viteConfig;
