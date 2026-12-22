// What the auth pages and the auth Worker share: the paths, the request
// and answer shapes, and the statuses. The Worker answers the same status
// whether or not an email is registered, so nothing here can tell.
import { z } from 'zod';

// The auth Worker serves its pages under /auth/ and its calls under
// /auth/api/, both through the API Worker on the app origin.
export const AUTH_PAGE_PATH = '/auth';
export const AUTH_API_PATH = '/auth/api';
export const AUTH_PAGES = ['sign-up', 'complete-sign-up', 'sign-in', 'forgot-password', 'reset-password', 'confirm-email-change'] as const;
export type AuthPage = (typeof AUTH_PAGES)[number];
// Where a signed in browser goes: the dashboard, which C3 serves.
export const AFTER_SIGN_IN_PATH = '/';

export const AUTH_STATUS_CHECK_EMAIL = 'AUTH_STATUS_CHECK_EMAIL';
export const AUTH_STATUS_SIGNED_IN = 'AUTH_STATUS_SIGNED_IN';
export const AUTH_STATUS_SECOND_FACTOR = 'AUTH_STATUS_SECOND_FACTOR';

const emailSchema = z.email().max(254).transform((value) => value.trim().toLowerCase());
// NIST SP 800-63B: at least 12 characters, no composition rules.
const passwordSchema = z.string().min(12).max(200);
const botTokenSchema = z.string().max(4096).nullable();
const linkTokenSchema = z.string().min(20).max(4096);
const totpCodeSchema = z.string().regex(/^\d{6}$/u);
const recoveryCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z2-9]{10}$/u);

export const signUpRequestSchema = z.object({ email: emailSchema, botToken: botTokenSchema });
// The terms, DPA and AUP are accepted together; the box must be ticked.
export const completeSignUpRequestSchema = z.object({ token: linkTokenSchema, password: passwordSchema, acceptLegalDocuments: z.literal(true) });
export const signInRequestSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200), botToken: botTokenSchema });
export const secondFactorRequestSchema = z.union([z.object({ code: totpCodeSchema }), z.object({ recoveryCode: recoveryCodeSchema })]);
export const stepUpRequestSchema = z.union([z.object({ password: z.string().min(1).max(200) }), z.object({ code: totpCodeSchema })]);
export const resetRequestSchema = z.object({ email: emailSchema, botToken: botTokenSchema });
export const resetCompleteRequestSchema = z.object({ token: linkTokenSchema, password: passwordSchema });
export const linkRequestSchema = z.object({ token: linkTokenSchema });
export const changePasswordRequestSchema = z.object({ password: passwordSchema });
export const changeEmailRequestSchema = z.object({ email: emailSchema });
export const totpConfirmRequestSchema = z.object({ code: totpCodeSchema });

export const authStatusSchema = z.object({ status: z.enum([AUTH_STATUS_CHECK_EMAIL, AUTH_STATUS_SIGNED_IN, AUTH_STATUS_SECOND_FACTOR]) });
export type AuthStatus = z.infer<typeof authStatusSchema>['status'];

const legalDocumentLinkSchema = z.object({ kind: z.enum(['terms', 'dpa', 'aup']), url: z.url() });

// What the pages need before any call: the Turnstile site key (null
// locally, where the fake check takes LOCAL_BOT_PASS_TOKEN) and whether
// sign up is open, with the documents it accepts.
export const authConfigSchema = z.object({
  turnstileSiteKey: z.string().nullable(),
  signUpOpen: z.boolean(),
  legalDocuments: z.array(legalDocumentLinkSchema),
});
export type AuthConfig = z.infer<typeof authConfigSchema>;

// The welcome screen shows the test key once.
export const signUpCompleteSchema = z.object({ status: z.literal(AUTH_STATUS_SIGNED_IN), testKey: z.string() });

export const sessionSchema = z.object({ email: z.string(), mfaEnabled: z.boolean(), stepUpFresh: z.boolean() });

export const mfaBeginSchema = z.object({ secret: z.string(), otpauthURL: z.string() });
export const recoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });

// A 204 answer, whose body the client reads as null.
export const noContentSchema = z.null();

export const authErrorSchema = z.object({ error: z.string() });

const signUpLinkSchema = z.object({ email: z.email(), expiresAt: z.number() });

// The opened sign up link's JSON, or null.
export function readSignUpLink(text: string): z.infer<typeof signUpLinkSchema> | null {
  try {
    const parsed = signUpLinkSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
