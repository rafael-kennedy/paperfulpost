import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// The staff console page, built into dist-staff/, which only the staff
// Worker serves (workers/staff/wrangler.jsonc), behind Cloudflare Access.
// The API Worker's dist/ never holds it.
// Vite reads the default export (rule 5 waiver).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist-staff',
    emptyOutDir: true,
    rolldownOptions: { input: ['staff.html'] },
  },
});
