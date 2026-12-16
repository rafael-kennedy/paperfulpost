// Spike vault Worker: AES-GCM seal and open, no route besides the service binding.
const key = () => crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), 'AES-GCM', false, ['encrypt', 'decrypt']);
export default {
  async fetch(request) {
    const url = new URL(request.url); const body = new Uint8Array(await request.arrayBuffer());
    if (url.pathname === '/seal') {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('acct|test|req') }, await key(), body));
      const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return new Response(out);
    }
    if (url.pathname === '/open') {
      return new Response(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: body.slice(0, 12), additionalData: new TextEncoder().encode('acct|test|req') }, await key(), body.slice(12)));
    }
    return new Response('no', { status: 404 });
  },
};
