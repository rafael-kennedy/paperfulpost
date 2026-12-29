#!/usr/bin/env node
// Packs every published package into a directory and fails on anything that
// must not ship, or is missing. The files checked here are the files that are
// published: CI, the release build and the first publish by hand all run it.
//
//   node packages/tools/check-packages.mjs <empty directory> [--allow-dirty]
//
// It needs `pnpm install --frozen-lockfile` to have run, and pnpm, tar, uv and
// cargo. It writes <directory>/npm/*.tgz, python/ (wheel and sdist) and
// rust/*.crate. --allow-dirty lets cargo package uncommitted files, for a
// working tree; never use it to publish.
//
// Dependency-free: it is copied to the public SDK repository as it is.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const problems = [];

// Never shipped by any package, wherever it sits.
const FORBIDDEN = /(^|\/)(\.env[^/]*|tmp|tests?|target|codegen|node_modules|__pycache__)(\/|$)|\.test\.|\.pyc$/u;

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    const reason = result.error?.message ?? `${result.stdout}${result.stderr}`;
    console.error(`check-packages: ${command} ${args.join(' ')} failed:\n${reason}`);
    process.exit(1);
  }
  return result.stdout;
}

const lines = (text) => text.split('\n').filter((line) => line !== '');
const readText = (path) => readFileSync(join(root, path), 'utf8');
const readJSON = (path) => JSON.parse(readFileSync(path, 'utf8'));

function listFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

// Every file of an artifact is allowed, and every required one is there.
function checkFiles(artifact, files, { allowed, required }) {
  for (const file of files) {
    if (FORBIDDEN.test(file) || !allowed.test(file)) problems.push(`${artifact}: ships ${file}`);
  }
  for (const file of required) {
    if (!files.includes(file)) problems.push(`${artifact}: ${file} is missing`);
  }
}

// name@version of everything pnpm-lock.yaml locks.
function readLocked() {
  const section = readText('pnpm-lock.yaml').split('\npackages:\n')[1]?.split('\nsnapshots:\n')[0] ?? '';
  return new Set([...section.matchAll(/^ {2}'?([^ '][^'\n]*?)'?:$/gmu)].map((match) => match[1]));
}

function checkShrinkwrap(artifact, path, sdkVersion) {
  const locked = readLocked();
  for (const [at, entry] of Object.entries(readJSON(path).packages)) {
    if (at === '') continue;
    const name = at.slice(at.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const isLocked = name === 'paperfulpost' ? entry.version === sdkVersion : locked.has(`${name}@${entry.version}`);
    if (!isLocked) problems.push(`${artifact}: npm-shrinkwrap.json has ${name}@${entry.version}, which pnpm-lock.yaml does not`);
  }
}

// The files package.json points a user at.
function listEntryPoints(manifest) {
  const walk = (value) => (typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(walk));
  return [...walk(manifest.exports), ...walk(manifest.bin)].map((path) => path.replace(/^\.\//u, ''));
}

function checkManifest(artifact, directory, sdkVersion) {
  const manifest = readJSON(join(directory, 'package.json'));
  if (manifest.private !== undefined) problems.push(`${artifact}: package.json has "private"`);
  for (const [name, range] of Object.entries({ ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies })) {
    if (range.startsWith('workspace:')) problems.push(`${artifact}: dependency ${name} is still ${range}`);
    if (name === 'paperfulpost' && range !== sdkVersion) problems.push(`${artifact}: depends on paperfulpost ${range}, not ${sdkVersion}`);
  }
  for (const path of Object.values(manifest.bin ?? {})) {
    const file = join(directory, path);
    if (listFiles(directory).includes(path.replace(/^\.\//u, '')) && !readFileSync(file, 'utf8').startsWith('#!/usr/bin/env node\n')) {
      problems.push(`${artifact}: bin ${path} has no "#!/usr/bin/env node" line`);
    }
  }
  return manifest;
}

function packNPM(folder, out, { shrinkwrap, sdkVersion }) {
  const directory = join(root, 'packages', folder);
  // tsc leaves the output of a deleted source file behind.
  rmSync(join(directory, 'dist'), { recursive: true, force: true });
  run('pnpm', ['run', 'build'], directory);
  run('pnpm', ['pack', '--pack-destination', out], directory);
  const { name, version } = readJSON(join(directory, 'package.json'));
  const artifact = `${name}-${version}.tgz`;
  const work = mkdtempSync(join(tmpdir(), 'check-packages-'));
  run('tar', ['-xzf', join(out, artifact), '-C', work]);
  const unpacked = join(work, 'package');
  const files = listFiles(unpacked);
  const manifest = checkManifest(artifact, unpacked, sdkVersion);
  const extra = shrinkwrap ? ['npm-shrinkwrap.json'] : [];
  checkFiles(artifact, files, {
    allowed: new RegExp(`^(package\\.json|README\\.md|LICENSE|dist/.+\\.(js|d\\.ts)${shrinkwrap ? '|npm-shrinkwrap\\.json' : ''})$`, 'u'),
    required: ['package.json', 'README.md', 'LICENSE', ...extra, ...listEntryPoints(manifest)],
  });
  if (shrinkwrap && files.includes('npm-shrinkwrap.json')) checkShrinkwrap(artifact, join(unpacked, 'npm-shrinkwrap.json'), sdkVersion);
  rmSync(work, { recursive: true, force: true });
}

// The source files on disk, which each must be in the artifact.
function listSources(folder) {
  return listFiles(join(root, folder)).filter((file) => !FORBIDDEN.test(file));
}

function buildPython(out) {
  run('uv', ['build', '--build-constraint', 'build-constraints.txt', '--require-hashes', '--out-dir', out], join(root, 'packages/python'));
  rmSync(join(out, '.gitignore'), { force: true });
  const version = /^version = "([^"]+)"$/mu.exec(readText('packages/python/pyproject.toml'))?.[1];
  const sources = listSources('packages/python/src/paperfulpost').map((file) => `paperfulpost/${file}`);
  const needed = ['paperfulpost/__init__.py', 'paperfulpost/py.typed', 'paperfulpost/_generated/__init__.py', ...sources];

  const wheel = `paperfulpost-${version}-py3-none-any.whl`;
  const listWheel = 'import sys, zipfile; print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))';
  const wheelFiles = lines(run('uv', ['run', '--no-project', 'python', '-I', '-c', listWheel, join(out, wheel)]).replaceAll('\r', ''));
  checkFiles(wheel, wheelFiles, { allowed: new RegExp(`^(paperfulpost/|paperfulpost-${version}\\.dist-info/)`, 'u'), required: needed });

  const sdist = `paperfulpost-${version}.tar.gz`;
  const prefix = `paperfulpost-${version}/`;
  const sdistFiles = lines(run('tar', ['-tzf', join(out, sdist)])).map((file) => (file.startsWith(prefix) ? file.slice(prefix.length) : `outside ${prefix}: ${file}`));
  checkFiles(sdist, sdistFiles, {
    allowed: /^(PKG-INFO|pyproject\.toml|README\.md|LICENSE|\.gitignore|src\/paperfulpost\/.+)$/u,
    required: ['pyproject.toml', 'README.md', 'LICENSE', ...needed.map((file) => `src/${file}`)],
  });
}

function packRust(out, allowDirty) {
  const manifest = ['--manifest-path', 'packages/rust/Cargo.toml'];
  const flags = ['--locked', ...manifest, ...(allowDirty ? ['--allow-dirty'] : [])];
  const version = /^version = "([^"]+)"$/mu.exec(readText('packages/rust/Cargo.toml'))?.[1];
  const crate = `paperfulpost-${version}.crate`;
  const sources = listSources('packages/rust/src').map((file) => `src/${file}`);
  checkFiles(crate, lines(run('cargo', ['package', '--list', ...flags])), {
    allowed: /^(Cargo\.toml|Cargo\.toml\.orig|Cargo\.lock|\.cargo_vcs_info\.json|README\.md|LICENSE|src\/.+)$/u,
    required: ['Cargo.toml', 'README.md', 'LICENSE', 'src/lib.rs', 'src/generated/api_types.rs', ...sources],
  });
  // Compiles the crate as unpacked from the archive, so it builds alone.
  run('cargo', ['package', ...flags]);
  const metadata = JSON.parse(run('cargo', ['metadata', '--no-deps', '--format-version', '1', '--locked', ...manifest]));
  copyFileSync(join(metadata.target_directory, 'package', crate), join(out, crate));
}

function main(args) {
  const allowDirty = args.includes('--allow-dirty');
  const [directory, ...rest] = args.filter((arg) => arg !== '--allow-dirty');
  if (directory === undefined || directory.startsWith('-') || rest.length > 0) {
    console.error('Usage: node packages/tools/check-packages.mjs <empty directory> [--allow-dirty]');
    process.exit(2);
  }
  const out = resolve(directory);
  const [npm, python, rust] = ['npm', 'python', 'rust'].map((name) => join(out, name));
  mkdirSync(out, { recursive: true });
  // A leftover file could be published with the new ones.
  if (readdirSync(out).length > 0) {
    console.error(`check-packages: ${out} is not empty.`);
    process.exit(2);
  }
  for (const folder of [npm, python, rust]) mkdirSync(folder);

  const sdkVersion = readJSON(join(root, 'packages/paperful/package.json')).version;
  // The SDK first: the MCP package compiles against its dist/.
  packNPM('paperful', npm, { shrinkwrap: false, sdkVersion });
  packNPM('paperful-mcp', npm, { shrinkwrap: true, sdkVersion });
  buildPython(python);
  packRust(rust, allowDirty);

  if (problems.length > 0) {
    console.error(`check-packages: do not publish these.\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(`check-packages: npm, PyPI and crates.io packages are in ${out}.`);
}

main(process.argv.slice(2));
