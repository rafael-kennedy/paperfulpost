import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Vite builds the signer page (signer.html) and the dashboard
// (dashboard.html) into dist/, which the API Worker serves through its assets binding on the app origin
// (scripts/run-dev.mjs builds it before wrangler dev starts). The Vite dev
// server on 5173 is a stand-in embedder for local testing: it serves
// e2e/embed-example.html, which frames the signer page from 8787.
// Vite reads the default export (rule 5 waiver).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    // IPv4 loopback by address: the browser tests open this server as both
    // localhost and 127.0.0.1 (two origins), and "localhost" alone binds
    // only ::1 where the machine resolves it to IPv6 first.
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: { outDir: 'dist', emptyOutDir: true, rolldownOptions: { input: ['signer.html', 'dashboard.html'] } },
});

