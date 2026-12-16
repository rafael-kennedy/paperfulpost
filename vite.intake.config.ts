import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The dev intake's page and sandboxed renderer (plan 0002, unit 5p, R4-1),
// built into dist-intake/, which only the local intake-dev Worker serves
// (workers/intake-dev/wrangler.jsonc); the API Worker's dist/ never holds
// them. scripts/run-dev.mjs builds it before wrangler dev starts.
export const intakeViteConfig = defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist-intake',
    emptyOutDir: true,
    // The zxing wasm stays a file the renderer fetches, never inlined.
    assetsInlineLimit: 0,
    // pdfjs and zxing make one large renderer chunk; it is never deployed.
    chunkSizeWarningLimit: 4096,
    rolldownOptions: { input: ['intake.html', 'intake-renderer.html'] },
  },
});

// Vite reads the default export (rule 5 waiver).
export default intakeViteConfig;
