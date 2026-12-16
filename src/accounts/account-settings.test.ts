// Account settings are checked at write (R1-8, R2-12): an embed origin
// ends up in a frame-ancestors header and a support contact in a link on
// the signer page. The admin command parses each value; the admin
// functions and table checks refuse the same values again.
import { describe, expect, it } from 'vitest';
import { parseEmbedOrigin, parseSupportContact } from '@/accounts/accounts-shared';
import { seedAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const REFUSED_ORIGINS = [
  ['a semicolon', 'https://a.caller-fixture.net; script-src *'],
  ['a space', 'https://a.caller-fixture.net https://b.caller-fixture.net'],
  ['a path', 'https://a.caller-fixture.net/embed'],
  ['a wildcard', 'https://*.caller-fixture.net'],
  ['a bare wildcard', '*'],
  ['a bare scheme', 'https:'],
  ['a scheme with no host', 'https://'],
  ['credentials', 'https://user@a.caller-fixture.net'],
  ['a query', 'https://a.caller-fixture.net?x=1'],
  ['plain http off localhost', 'http://a.caller-fixture.net'],
  ['a port above 65535', 'https://a.caller-fixture.net:65536'],
  ['port 0', 'https://a.caller-fixture.net:0'],
  ['a port with a leading zero', 'https://a.caller-fixture.net:0443'],
] as const;

const REFUSED_CONTACTS = ['javascript:alert(1)', 'data:text/html,<b>hi</b>', 'http://help.caller-fixture.net', 'mailto:a b@caller-fixture.net', 'https://help.caller-fixture.net/"onload'];

async function addOrigin(accountID: string, mode: string, origin: string) {
  return app.callAs({ role: 'pfp_admin_dev_login', text: 'select admin_add_embed_origin($1, $2, $3)', params: [accountID, mode, origin] });
}

describe('embed origins', () => {
  it.each(REFUSED_ORIGINS)('refuses an origin with %s, in the parser and the database', async (_name, origin) => {
    const account = await seedAccount(startScenario(app, 101));
    expect(parseEmbedOrigin(origin, 'test')).toBeNull();
    expect((await addOrigin(account.accountID, 'test', origin)).code).toBe('ERR_SETTING_INVALID');
  });

  it('allows http://localhost in test mode only', async () => {
    const account = await seedAccount(startScenario(app, 102));
    expect(parseEmbedOrigin('http://localhost:5173', 'test')).toBe('http://localhost:5173');
    expect(parseEmbedOrigin('http://localhost:5173', 'live')).toBeNull();
    expect((await addOrigin(account.accountID, 'test', 'http://localhost:5173')).code).toBeNull();
    expect((await addOrigin(account.accountID, 'live', 'http://localhost:5173')).code).toBe('ERR_SETTING_INVALID');
  });

  it('stores a valid https origin, and at most 10 per mode', async () => {
    const account = await seedAccount(startScenario(app, 103));
    expect(parseEmbedOrigin('HTTPS://App.Caller-Fixture.net:8443', 'live')).toBe('https://app.caller-fixture.net:8443');
    expect(parseEmbedOrigin('https://app.caller-fixture.net:65535', 'live')).toBe('https://app.caller-fixture.net:65535');
    // A default port is dropped, as the browser drops it from the origin a
    // postMessage carries; the table refuses the unnormalized form.
    expect(parseEmbedOrigin('https://app.caller-fixture.net:443', 'live')).toBe('https://app.caller-fixture.net');
    expect(parseEmbedOrigin('http://localhost:80', 'test')).toBe('http://localhost');
    expect((await addOrigin(account.accountID, 'test', 'https://app.caller-fixture.net:443')).code).toBe('ERR_SETTING_INVALID');
    expect((await addOrigin(account.accountID, 'test', 'http://localhost:80')).code).toBe('ERR_SETTING_INVALID');
    for (let index = 0; index < 10; index += 1) {
      const outcome = await app.callAs({ role: 'pfp_admin_dev_login', commit: true, text: 'select admin_add_embed_origin($1, $2, $3)', params: [account.accountID, 'test', `https://app${String(index)}.caller-fixture.net`] });
      expect(outcome.code).toBeNull();
    }
    expect((await addOrigin(account.accountID, 'test', 'https://app10.caller-fixture.net')).code).toBe('ERR_EMBED_ORIGIN_LIMIT_REACHED');
    expect((await addOrigin(account.accountID, 'live', 'https://app10.caller-fixture.net')).code).toBeNull();
  });
});

describe('support contact', () => {
  it.each(REFUSED_CONTACTS)('refuses %s, in the parser and the database', async (contact) => {
    const account = await seedAccount(startScenario(app, 104));
    expect(parseSupportContact(contact)).toBeNull();
    const outcome = await app.callAs({ role: 'pfp_admin_dev_login', text: 'select admin_set_support_contact($1, $2)', params: [account.accountID, contact] });
    expect(outcome.code).toBe('ERR_SETTING_INVALID');
  });

  it('stores a mailto: or https: contact, and null clears it', async () => {
    const account = await seedAccount(startScenario(app, 105));
    for (const contact of ['mailto:help@caller-fixture.net', 'https://help.caller-fixture.net/support', null]) {
      if (contact !== null) expect(parseSupportContact(contact)).toBe(contact);
      const outcome = await app.callAs({ role: 'pfp_admin_dev_login', commit: true, text: 'select admin_set_support_contact($1, $2)', params: [account.accountID, contact] });
      expect(outcome.code).toBeNull();
      expect(await app.sql('select support_contact from accounts where id = $1', [account.accountID])).toEqual([{ support_contact: contact }]);
    }
  });
});
