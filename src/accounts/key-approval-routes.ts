// Test keys an agent asks for without having one. The start call
// needs no key and stores nothing: it answers a new raw key that does not
// work yet, and a link holding that key's HMAC, signed. A signed-in person
// approves the link in the dashboard, which adds the key to their account.
// The link never holds the raw key, and the account is always the
// session's.
import { Hono, type Context } from 'hono';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { API_KEY_PREFIXES, buildKeyApprovalPath, KEY_APPROVAL_MINUTES, KEY_APPROVAL_SHAPE, type keyApprovalViewSchema } from '@/accounts/accounts-shared';
import { readAccountScope, readPrincipal, runAccountTransaction, type APIHonoEnv } from '@/api-kit/api-context';
import { throwValidationError } from '@/api-kit/respond-to-api-error';
import { toISO } from '@/clock/clock-contract';
import { computeHMAC, createSignedValue, generateRandomToken, readSignedValue } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';

// The name sits beside the Approve button, so nothing in it may be invisible
// or reorder the text around it.
const NAME_SHAPE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u;
const startSchema = z.object({ name: z.string().trim().min(1).max(80).regex(NAME_SHAPE) });
const linkSchema = z.object({ approval: z.string().regex(KEY_APPROVAL_SHAPE) });

const approvalSchema = z.object({
  purpose: z.literal('key_approval'), keyHMAC: z.string(), hint: z.string(), name: z.string(), expiresAt: z.number(),
});
type KeyApproval = z.infer<typeof approvalSchema>;

async function readBody<T>(c: Context<APIHonoEnv>, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return throwValidationError(parsed.error);
  return parsed.data;
}

// Mounted before key auth, outside the OpenAPI document.
export function createKeyApprovalStartRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.post('/v1/api_key_approvals', async (c) => {
    const deps = c.var.deps;
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_API_CONNECTION, c.req.header('cf-connecting-ip') ?? 'unknown');
    const { name } = await readBody(c, startSchema);
    const key = `${API_KEY_PREFIXES.test}${generateRandomToken()}`;
    const hint = key.slice(-4);
    const expiresAt = deps.clock.now().getTime() + KEY_APPROVAL_MINUTES * 60_000;
    const approval: KeyApproval = { purpose: 'key_approval', keyHMAC: await computeHMAC(deps.secrets.apiKeyPepper, key), hint, name, expiresAt };
    const signed = await createSignedValue(deps.secrets.apiKeyPepper, approval);
    c.header('Cache-Control', 'no-store');
    return c.json({
      object: 'api_key_approval', key, hint, approval_url: `${deps.origins.app}${buildKeyApprovalPath(signed)}`, expires: toISO(new Date(expiresAt)),
    }, 201);
  });
  return app;
}

async function openApproval(c: Context<APIHonoEnv>): Promise<KeyApproval> {
  if (readPrincipal(c).mode !== 'test') throw createAppError('ERR_ROUTE_NOT_FOUND');
  const { approval: signed } = await readBody(c, linkSchema);
  const approval = await readSignedValue(c.var.deps.secrets.apiKeyPepper, signed, (raw) => approvalSchema.safeParse(raw).data ?? null);
  if (approval === null || approval.expiresAt <= c.var.deps.clock.now().getTime()) throw createAppError('ERR_LINK_INVALID');
  return approval;
}

// Mounted only by the dashboard API, so the caller is a session.
export function createKeyApprovalRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.post('/api_key_approvals/read', async (c) => {
    const { name, hint } = await openApproval(c);
    return c.json({ name, hint } satisfies z.infer<typeof keyApprovalViewSchema>, 200);
  });
  app.post('/api_key_approvals/approve', async (c) => {
    const { name, hint, keyHMAC } = await openApproval(c);
    await runAccountTransaction(readAccountScope(c), async (tx) => tx.execute(sql`select api_key_create(${name}, ${keyHMAC}, ${hint})`));
    return c.json({ name, hint } satisfies z.infer<typeof keyApprovalViewSchema>, 200);
  });
  return app;
}
