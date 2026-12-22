// Node-only. Checks the Cloudflare Access application in front of the
// staff console: the only login is GitHub (so no one-time PIN by email),
// the only people let in are one GitHub organization's members, a login
// lasts at most a day, and the application covers the whole staff host
// with the AUD tag the staff Worker checks.
import type { AccessApplication, CloudflareAPI, IdentityProvider } from './production-apis.ts';
import { PENDING_PREFIX, type WorkerConfig } from './production-config.ts';
import type { Printer } from './production-database.ts';

export const STAFF_HOST = 'staff.paperfulpost.com';
const MAX_SESSION_SECONDS = 24 * 60 * 60;
const GITHUB_ORGANIZATION_RULE = 'github-organization';

const DURATION_UNITS: Readonly<Record<string, number>> = { h: 3600, m: 60, s: 1, ms: 0.001, us: 0.000001, 'µs': 0.000001, ns: 0.000000001 };

// Access writes durations the Go way ("24h", "1h30m", "30m0s"). null when
// the text is not one.
export function parseAccessDuration(text: string): number | null {
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|us|µs|ns|h|m|s)/gu)];
  if (parts.length === 0 || parts.map((part) => part[0]).join('') !== text) return null;
  return parts.reduce((total, part) => total + Number(part[1]) * (DURATION_UNITS[part[2] ?? ''] ?? Number.NaN), 0);
}

function checkLoginMethods(application: AccessApplication, providers: readonly IdentityProvider[]): string[] {
  const allowed = application.allowed_idps ?? [];
  const types = allowed.map((id) => providers.find((provider) => provider.id === id)?.type ?? 'unknown');
  if (types.length === 1 && types[0] === 'github') return [];
  return [`Its login methods must be GitHub alone (one-time PIN off); they are ${types.length === 0 ? 'every method the account has' : types.join(', ')}.`];
}

function readOrganizationName(rule: Readonly<Record<string, unknown>>): string | null {
  const keys = Object.keys(rule);
  if (keys.length !== 1 || keys[0] !== GITHUB_ORGANIZATION_RULE) return null;
  const value = rule[GITHUB_ORGANIZATION_RULE];
  if (typeof value !== 'object' || value === null || !('name' in value) || typeof value.name !== 'string') return null;
  return value.name;
}

function checkPolicies(application: AccessApplication): { problems: string[]; organization: string | null } {
  if (application.policies.length === 0) return { problems: ['It has no policy, so it lets no one in or everyone in.'], organization: null };
  const problems = application.policies.flatMap((policy) => (policy.decision === 'allow' ? [] : [`It has a "${policy.decision}" policy; only allow policies are expected.`]));
  const rules = application.policies.flatMap((policy) => policy.include);
  const names = rules.map(readOrganizationName);
  if (rules.length === 0 || names.some((name) => name === null)) problems.push('Its include rules must all be "GitHub organization" rules.');
  const organizations = [...new Set(names.filter((name) => name !== null))];
  if (organizations.length > 1) problems.push(`Its include rules name ${String(organizations.length)} GitHub organizations; expected the one staff organization.`);
  return { problems, organization: organizations.length === 1 ? (organizations[0] ?? null) : null };
}

function checkSession(application: AccessApplication): string[] {
  if (application.session_duration === undefined) return [];
  const seconds = parseAccessDuration(application.session_duration);
  if (seconds !== null && seconds <= MAX_SESSION_SECONDS) return [];
  return [`Its session duration is ${application.session_duration}; it must be 24 hours or less.`];
}

export type AccessCheck = { readonly problems: readonly string[]; readonly organization: string | null };

// expectedAUD is the staff Worker's ACCESS_AUD, or null while it is pending.
export async function checkStaffAccess(cloudflare: CloudflareAPI, expectedAUD: string | null): Promise<AccessCheck> {
  const applications = (await cloudflare.listAccessApplications())
    .filter((application) => application.domain === STAFF_HOST || application.domain?.startsWith(`${STAFF_HOST}/`) === true);
  const [application] = applications;
  if (application === undefined || applications.length > 1) {
    return { problems: [`Expected one Access application for ${STAFF_HOST}; found ${String(applications.length)}.`], organization: null };
  }
  const policies = checkPolicies(application);
  const problems = [
    ...(application.domain === STAFF_HOST ? [] : [`It covers ${String(application.domain)}; it must cover the whole host ${STAFF_HOST}.`]),
    ...(application.type === 'self_hosted' ? [] : [`It is a ${application.type} application; expected self_hosted.`]),
    ...checkLoginMethods(application, await cloudflare.listIdentityProviders()),
    ...policies.problems,
    ...checkSession(application),
    ...(expectedAUD === null || application.aud === expectedAUD ? [] : ['Its AUD tag is not the staff Worker\'s ACCESS_AUD.']),
  ];
  return { problems, organization: policies.organization };
}

// Prints the check and answers whether it passed. The AUD comes from the
// staff Worker's production block once it is no longer pending.
export async function reportStaffAccess(cloudflare: CloudflareAPI, configs: readonly WorkerConfig[], print: Printer): Promise<boolean> {
  const audience = configs.find((config) => config.folder === 'staff')?.production?.vars['ACCESS_AUD'] ?? null;
  const check = await checkStaffAccess(cloudflare, audience === null || audience.startsWith(PENDING_PREFIX) ? null : audience);
  if (check.problems.length === 0) {
    print(`Access on ${STAFF_HOST} is GitHub only, for the ${String(check.organization)} organization, sessions at most 24 hours.`);
    return true;
  }
  print(`The Access application for ${STAFF_HOST} needs fixing (docs/runbooks/first-deploy.md, Access):`);
  for (const problem of check.problems) print(`  - ${problem}`);
  return false;
}
