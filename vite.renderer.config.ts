import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

// The intake's sandboxed renderer, built as one document with its script
// and wasm inside it, beside the console in dist-staff/. It runs on an
// opaque origin, which sends no Cloudflare Access cookie, so in production
// any file it asked for would be refused. Only the document itself is
// fetched, by the console's frame, with the cookie.
function inlineScript(): Plugin {
  return {
    name: 'pfp-inline-renderer-script',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files = Object.values(bundle);
      const page = files.find((file) => file.type === 'asset' && file.fileName.endsWith('.html'));
      const scripts = files.filter((file) => file.type === 'chunk');
      const script = scripts[0];
      if (page?.type !== 'asset' || script === undefined || files.length !== 2) {
        this.error(`the renderer must build to one page and one script, got ${files.map((file) => file.fileName).join(', ')}`);
      }
      // Inside a string, a closing script tag or comment opener would end or
      // change the inline script, and the HTML parser rewrites NUL and CR,
      // so the script the browser hashes would not be the one served.
      const code = script.code.replace(/<\/script/giu, String.raw`<\/script`).replaceAll('<!--', String.raw`\x3C!--`)
        .replaceAll('\0', String.raw`\x00`).replace(/\r\n?/gu, '\n');
      const tag = new RegExp(`<script[^>]*src="/${script.fileName}"[^>]*></script>`, 'u');
      const html = String(page.source);
      if (!tag.test(html)) this.error('the renderer page has no script tag to inline');
      // The script holds "$" sequences, so it is given as a function.
      page.source = html.replace(tag, '').replace('</body>', () => `<script type="module">${code}</script></body>`);
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- the bundler's own API for dropping an output file
      delete bundle[script.fileName];
    },
  };
}

// Vite reads the default export (rule 5 waiver).
export default defineConfig({
  plugins: [inlineScript()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist-staff',
    // The console's build empties dist-staff/ first.
    emptyOutDir: false,
    modulePreload: { polyfill: false },
    // pdfjs and zxing make one large script; only staff load it.
    chunkSizeWarningLimit: 8192,
    rolldownOptions: { input: ['intake-renderer.html'], output: { codeSplitting: false } },
  },
});
