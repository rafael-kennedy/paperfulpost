// AGENTS.md rules 2 and 10: every commit names its plan, and a commit that
// touches a policy path carries Rafael's approval. Checks the commits in
// BASE..HEAD (default origin/main..HEAD).
import { execFileSync } from 'node:child_process';

const POLICY_PATHS = [/^docs\/process\//u, /^docs\/architecture\//u, /^docs\/compliance\//u, /^AGENTS\.md$/u, /^CLAUDE\.md$/u];
const range = process.argv[2] ?? 'origin/main..HEAD';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const failures = [];
for (const commit of git('rev-list', '--no-merges', range).split('\n').filter(Boolean)) {
  const message = git('log', '-1', '--format=%B', commit);
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', commit).split('\n');
  const subject = message.split('\n')[0];
  if (!/^Plan: docs\/plans\/\d{4}[a-z]?-[a-z0-9-]+\/plan\.md$/mu.test(message)) failures.push(`${commit.slice(0, 8)} ${subject}: no Plan: trailer`);
  if (files.some((file) => POLICY_PATHS.some((pattern) => pattern.test(file))) && !/^Approved-by: /mu.test(message)) {
    failures.push(`${commit.slice(0, 8)} ${subject}: touches a policy path without an Approved-by: trailer`);
  }
}
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`check-trailers: commits in ${range} carry their trailers.`);
