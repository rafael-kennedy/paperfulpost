import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The auth pages, built into dist-auth/, which only the auth Worker serves
// (workers/auth/wrangler.jsonc) under /auth/, so only these documents carry
// the Turnstile CSP. The API Worker's dist/ never holds them.
// Vite reads the default export (rule 5 waiver).
export default defineConfig({
  base: '/auth/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist-auth',
    emptyOutDir: true,
    rolldownOptions: { input: ['auth.html'] },
  },
});
