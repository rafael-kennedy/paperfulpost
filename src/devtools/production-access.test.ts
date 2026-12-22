// The Access check the deploy runs before anything reaches production.
// Breaks when an application that lets in a one-time PIN, everyone, a
// second organization, a session past a day, a path only, or another
// application's AUD would still pass.
import { describe, expect, it } from 'vitest';
import { createCloudflareAPI, type AccessApplication } from '@scripts/production-apis';
import { checkStaffAccess, parseAccessDuration } from '@scripts/production-access';

const GITHUB = { id: 'idp-github', type: 'github', name: 'GitHub' };
const PIN = { id: 'idp-pin', type: 'onetimepin', name: 'One-time PIN' };
const AUD = 'a'.repeat(64);
const organization = (name: string) => ({ 'github-organization': { name, identity_provider_id: GITHUB.id } });

const passing: AccessApplication = {
  id: 'app-staff', name: 'Staff console', type: 'self_hosted', domain: 'staff.paperfulpost.com', aud: AUD,
  allowed_idps: [GITHUB.id], session_duration: '24h',
  policies: [{ decision: 'allow', include: [organization('paperfulpost-staff')], exclude: [], require: [] }],
};

function createCloudflare(applications: readonly AccessApplication[]) {
  return createCloudflareAPI({
    accountID: 'acct-test', token: 'token-test',
    fetcher: async (url) => Response.json({ success: true, errors: [], result: url.endsWith('/access/apps') ? applications : [GITHUB, PIN] }),
  });
}

describe('checkStaffAccess', () => {
  it('passes GitHub alone, one organization, a day at most, the whole host and the staff Worker\'s AUD', async () => {
    expect(await checkStaffAccess(createCloudflare([passing]), AUD)).toEqual({ problems: [], organization: 'paperfulpost-staff' });
  });

  it.each([
    { change: 'one-time PIN allowed too', application: { ...passing, allowed_idps: [GITHUB.id, PIN.id] } },
    { change: 'every login method (none listed)', application: { ...passing, allowed_idps: [] } },
    { change: 'everyone included', application: { ...passing, policies: [{ decision: 'allow', include: [{ everyone: {} }], exclude: [], require: [] }] } },
    { change: 'a second organization', application: { ...passing, policies: [{ decision: 'allow', include: [organization('paperfulpost-staff'), organization('other')], exclude: [], require: [] }] } },
    { change: 'a bypass policy', application: { ...passing, policies: [...passing.policies, { decision: 'bypass', include: [organization('paperfulpost-staff')], exclude: [], require: [] }] } },
    { change: 'a 30 day session', application: { ...passing, session_duration: '720h' } },
    { change: 'one path only', application: { ...passing, domain: 'staff.paperfulpost.com/intake' } },
    { change: 'another AUD', application: { ...passing, aud: 'b'.repeat(64) } },
  ])('fails with $change', async ({ application }) => {
    expect((await checkStaffAccess(createCloudflare([application]), AUD)).problems).toHaveLength(1);
  });

  it('fails when no application covers the staff host', async () => {
    expect((await checkStaffAccess(createCloudflare([{ ...passing, domain: 'app.paperfulpost.com' }]), AUD)).problems).toHaveLength(1);
  });

  it('reads Access durations', () => {
    expect(['24h', '1h30m', '30m0s', '15m', '24h0m1s', 'a day'].map(parseAccessDuration)).toEqual([86400, 5400, 1800, 900, 86401, null]);
  });
});
