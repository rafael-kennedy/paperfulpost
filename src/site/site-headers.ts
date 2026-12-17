// Response headers for the marketing site and docs (plan 0003). The API's
// src/server/http-security.ts is Hono middleware bound to per-request
// context; the site Worker is a plain fetch handler, so its headers are
// built here. Marketing pages run no script at all; the docs (VitePress)
// hydrate and inline two theme scripts and code styles, so /docs/ allows
// inline. Both are static files built from the repo: no user input reaches
// either page.

const SITE_CSP = [
  "default-src 'self'",
  "script-src 'none'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function isDocsPath(pathname: string): boolean {
  return pathname === '/docs' || pathname.startsWith('/docs/');
}

// Headers every page response gets, HTML, Markdown or 404 alike.
export function buildSiteHeaders(pathname: string): Readonly<Record<string, string>> {
  return {
    'Content-Security-Policy': isDocsPath(pathname) ? DOCS_CSP : SITE_CSP,
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    // The same URL answers HTML or Markdown by Accept, so caches key on it.
    Vary: 'Accept',
  };
}
