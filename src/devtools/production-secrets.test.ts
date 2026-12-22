// The production secrets script against a fake wrangler. Breaks when a
// rerun puts over a value a Worker already holds, when a shared secret is
// generated more than once (so Workers disagree), when a Worker missing a
// shared secret gets a fresh value instead of the escrowed one, or when a
// failed secret list is read as "nothing held" (which would put fresh
// KEKs over the real ones).
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_SECRETS, putProductionSecrets } from '@scripts/production-secrets';
import type { CommandRunner, Question } from '@scripts/production-terminal';
import { receiptKeySetsSchema, receiptPrivateKeySchema } from '@/receipts/receipts-shared';

type Put = { readonly folder: string; readonly name: string; readonly value: string };

function createFakeWrangler(held: Record<string, Record<string, string>>, options: { failList?: string } = {}) {
  const puts: Put[] = [];
  const run: CommandRunner = async (command, args, runOptions) => {
    expect([command, ...args.slice(0, 2)]).toEqual(['pnpm', 'exec', 'wrangler']);
    expect(args).toEqual(expect.arrayContaining(['--env', 'production']));
    const folder = /^workers\/(\w+)\/wrangler\.jsonc$/u.exec(args[args.indexOf('--config') + 1] ?? '')?.[1] ?? '';
    if (args[3] === 'list') {
      if (options.failList === folder) return { code: 1, stdout: '', stderr: 'Authentication error [code: 10000]' };
      if (held[folder] === undefined) return { code: 1, stdout: '', stderr: 'This Worker does not exist on your account. [code: 10007]' };
      return { code: 0, stdout: JSON.stringify(Object.keys(held[folder]).map((name) => ({ name, type: 'secret_text' }))), stderr: '' };
    }
    const name = args[4] ?? '';
    puts.push({ folder, name, value: runOptions?.input ?? '' });
    held[folder] = { ...held[folder], [name]: runOptions?.input ?? '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  return { run, puts, held };
}

async function makeRepoRoot(): Promise<URL> {
  const root = await mkdtemp(join(tmpdir(), 'pfp-secrets-'));
  await mkdir(join(root, 'src/receipts'), { recursive: true });
  await writeFile(join(root, 'src/receipts/receipt-public-keys.json'), JSON.stringify({ live: [], test: [] }));
  return pathToFileURL(`${root}/`);
}

// Answers "saved" to every show-once confirmation, the given value to an
// escrow question, and blank to every vendor or operator question.
function createAsker(answers: { escrowed?: string } = {}) {
  const questions: Question[] = [];
  const ask = async (question: Question) => {
    questions.push(question);
    if (question.text.startsWith('Type "saved"')) return 'saved';
    if (question.text.includes('Paste the value from your password manager')) return answers.escrowed ?? '';
    return '';
  };
  return { ask, questions };
}

function holdEverything(): Record<string, Record<string, string>> {
  const held: Record<string, Record<string, string>> = {};
  for (const secret of PRODUCTION_SECRETS) {
    for (const folder of secret.workers) held[folder] = { ...held[folder], [secret.name]: 'kept' };
  }
  return held;
}

describe('putProductionSecrets', () => {
  it('on a fresh account, puts one value of each generated name to every Worker that needs it and publishes the receipt public keys', async () => {
    const wrangler = createFakeWrangler({});
    const repoRoot = await makeRepoRoot();
    const printed: string[] = [];
    await putProductionSecrets({ run: wrangler.run, ask: createAsker().ask, print: (line) => printed.push(line), repoRoot });

    const generated = PRODUCTION_SECRETS.filter((secret) => secret.source === 'generated' || secret.source === 'receipt_key');
    for (const secret of generated) {
      const puts = wrangler.puts.filter((put) => put.name === secret.name);
      expect(puts.map((put) => put.folder).sort(), secret.name).toEqual([...secret.workers].sort());
      expect(new Set(puts.map((put) => put.value)).size, secret.name).toBe(1);
      expect(printed.filter((line) => line.includes(puts[0]?.value ?? '?')), secret.name).toHaveLength(1);
    }
    const vendorNames = new Set(PRODUCTION_SECRETS.filter((secret) => secret.source === 'vendor' || secret.source === 'operator').map((secret) => secret.name));
    expect(wrangler.puts.filter((put) => vendorNames.has(put.name))).toEqual([]);

    const keySets = receiptKeySetsSchema.parse(JSON.parse(await readFile(new URL('src/receipts/receipt-public-keys.json', repoRoot), 'utf8')));
    const livePrivate = receiptPrivateKeySchema.parse(JSON.parse(wrangler.held['vault']?.['RECEIPT_KEY_LIVE'] ?? ''));
    const testPrivate = receiptPrivateKeySchema.parse(JSON.parse(wrangler.held['vault']?.['RECEIPT_KEY_TEST'] ?? ''));
    expect([keySets.live.map((key) => key.x), keySets.test.map((key) => key.x)]).toEqual([[livePrivate.x], [testPrivate.x]]);
  });

  it('puts nothing and asks nothing on a rerun where every Worker holds every name', async () => {
    const wrangler = createFakeWrangler(holdEverything());
    const asker = createAsker();
    await putProductionSecrets({ run: wrangler.run, ask: asker.ask, print: () => undefined, repoRoot: await makeRepoRoot() });
    expect([wrangler.puts, asker.questions]).toEqual([[], []]);
  });

  it('asks for the escrowed PAGE_CODE_PEPPER when the api Worker holds it and the staff Worker does not, and puts it on staff only', async () => {
    const held = holdEverything();
    held['staff'] = Object.fromEntries(Object.entries(held['staff'] ?? {}).filter(([name]) => name !== 'PAGE_CODE_PEPPER'));
    const escrowed = 'E'.repeat(43);
    const wrangler = createFakeWrangler(held);
    const printed: string[] = [];
    await putProductionSecrets({ run: wrangler.run, ask: createAsker({ escrowed }).ask, print: (line) => printed.push(line), repoRoot: await makeRepoRoot() });
    expect(wrangler.puts).toEqual([{ folder: 'staff', name: 'PAGE_CODE_PEPPER', value: escrowed }]);
    expect(printed.join('\n')).not.toContain('shown once');
  });

  it('stops, naming the secret and the Worker, when the escrowed value of a shared name is left blank', async () => {
    const held = holdEverything();
    held['staff'] = Object.fromEntries(Object.entries(held['staff'] ?? {}).filter(([name]) => name !== 'PAGE_CODE_PEPPER'));
    const wrangler = createFakeWrangler(held);
    await expect(putProductionSecrets({ run: wrangler.run, ask: createAsker().ask, print: () => undefined, repoRoot: await makeRepoRoot() }))
      .rejects.toMatchObject({ cause: expect.stringMatching(/PAGE_CODE_PEPPER is missing on staff/u) });
    expect(wrangler.puts).toEqual([]);
  });

  it('stops before any put when a Worker\'s secret list fails for a reason other than the Worker not existing yet', async () => {
    const wrangler = createFakeWrangler({}, { failList: 'vault' });
    await expect(putProductionSecrets({ run: wrangler.run, ask: createAsker().ask, print: () => undefined, repoRoot: await makeRepoRoot() }))
      .rejects.toMatchObject({ cause: expect.stringMatching(/vault Worker's secrets failed/u) });
    expect(wrangler.puts).toEqual([]);
  });
});
