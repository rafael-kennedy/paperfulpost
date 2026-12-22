import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The staff console, the intake page and its sandboxed renderer, built
// into dist-staff/, which only the staff Worker serves
// (workers/staff/wrangler.jsonc), behind Cloudflare Access. The API
// Worker's dist/ never holds them.
// Vite reads the default export (rule 5 waiver).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist-staff',
    emptyOutDir: true,
    // The zxing wasm stays a file the renderer fetches, never inlined.
    assetsInlineLimit: 0,
    // pdfjs and zxing make one large renderer chunk; only staff load it.
    chunkSizeWarningLimit: 4096,
    rolldownOptions: { input: ['staff.html', 'intake.html', 'intake-renderer.html'] },
  },
});
