// pnpm measure:pdf (plan 0002, Revision: streaming upload and incremental
// stamping): measures the memory and CPU the Workers spend on one large
// PDF, through the local stack (pnpm dev: the api, vault and pdf Workers
// in one workerd session, the files Worker in another, local R2). For a
// generated 20 MB and 100 MB synthetic PDF of 30 image pages it times
// three steps through the public API: the streaming upload (POST
// /v1/files), the create on that file (POST /v1/signature_requests, which
// stamps the tail), and the download of pdf_url (original then tail).
// Each step runs more than once (uploads and creates twice, downloads
// three times), so a high-water mark workerd keeps after the first run is
// not read as memory each request holds (verify-21, V21-10). For each run
// it samples the resident memory and CPU ticks of every workerd process,
// summed and split by wrangler session, and prints how far the run raised
// it, its peak above a warmed baseline, and the CPU spent. The split is
// as far as processes go: local R2 (miniflare's simulator) runs inside
// each session's workerd, so the files session's numbers include its R2
// reads; verify-21's diagnosis found the download's growth there. It
// starts the stack if nothing answers on port 8787 (after pnpm
// setup:local and pnpm db:seed), and stops what it started. Not part of
// pnpm test: it takes a few minutes and needs wrangler. The PDFs are
// generated: random gray images, no real data.
import { readdirSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import { clearInterval, setInterval, setTimeout } from 'node:timers';

const { Blob, FormData } = globalThis;

// The stack this script started, if any, stopped on the way out.
let started = null;
function stopStarted() {
  if (started !== null) process.kill(-started.pid, 'SIGINT');
  started = null;
}

// A script stops with its message; it has no API error to throw.
function fail(message) {
  console.error(`measure:pdf: ${message}`);
  stopStarted();
  process.exit(1);
}

const API = 'http://localhost:8787';
const SIZES_MB = [20, 100];
const PAGES = 30;
const TICKS_PER_SECOND = 100;
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

function listWorkerd() {
  return readdirSync('/proc').filter((name) => /^\d+$/u.test(name)).filter((pid) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'latin1').includes('workerd');
    } catch {
      return false;
    }
  });
}

// The wrangler session a workerd process belongs to, by the first
// workers/<name>/wrangler.jsonc on its ancestors' command lines.
const SESSIONS = { api: 'api+vault+pdf', files: 'files+vault+R2 reads', webhooks: 'webhooks' };
const sessionOf = new Map();
function readProc(pid, file) {
  try {
    return readFileSync(`/proc/${pid}/${file}`, 'latin1');
  } catch {
    return '';
  }
}

function findSession(pid) {
  const known = sessionOf.get(pid);
  if (known !== undefined) return known;
  let label = 'other';
  for (let current = pid, hops = 0; current !== '0' && hops < 12; hops += 1) {
    const name = /workers\/([a-z-]+)\/wrangler\.jsonc/u.exec(readProc(current, 'cmdline').replaceAll('\0', ' '))?.[1];
    if (name !== undefined) {
      label = SESSIONS[name] ?? name;
      break;
    }
    current = /PPid:\s+(\d+)/u.exec(readProc(current, 'status'))?.[1] ?? '0';
  }
  sessionOf.set(pid, label);
  return label;
}

// Resident bytes and CPU ticks of every workerd process, summed and by
// session.
function sample() {
  const total = { rss: 0, ticks: 0 };
  const sessions = {};
  for (const pid of listWorkerd()) {
    try {
      const rss = Number(/VmRSS:\s+(\d+) kB/u.exec(readFileSync(`/proc/${pid}/status`, 'latin1'))?.[1] ?? 0) * 1024;
      const fields = readFileSync(`/proc/${pid}/stat`, 'latin1').split(') ')[1]?.split(' ') ?? [];
      const ticks = Number(fields[11] ?? 0) + Number(fields[12] ?? 0);
      const session = (sessions[findSession(pid)] ??= { rss: 0, ticks: 0 });
      session.rss += rss;
      session.ticks += ticks;
      total.rss += rss;
      total.ticks += ticks;
    } catch {
      // The process ended between listing and reading.
    }
  }
  return { ...total, sessions };
}

// The summed RSS once the Workers are warm; every peak is reported above
// it. workerd keeps memory it has grown into, so a step's peak above this
// baseline is also the most any earlier step reached.
const warmed = { rss: 0 };
const MB = 1024 * 1024;

async function measure(name, step) {
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const start = sample();
  let peak = start.rss;
  const peaks = Object.fromEntries(Object.entries(start.sessions).map(([label, session]) => [label, session.rss]));
  const track = (now) => {
    peak = Math.max(peak, now.rss);
    for (const [label, session] of Object.entries(now.sessions)) peaks[label] = Math.max(peaks[label] ?? 0, session.rss);
  };
  const timer = setInterval(() => track(sample()), 20);
  const began = performance.now();
  const result = await step();
  const wall = performance.now() - began;
  clearInterval(timer);
  const end = sample();
  track(end);
  const sessions = Object.fromEntries(Object.entries(peaks).map(([label, top]) => [label, {
    stepMB: (top - (start.sessions[label]?.rss ?? 0)) / MB,
    cpuSeconds: ((end.sessions[label]?.ticks ?? 0) - (start.sessions[label]?.ticks ?? 0)) / TICKS_PER_SECOND,
  }]));
  return { name, result, stepMB: (peak - start.rss) / MB, peakMB: (peak - warmed.rss) / MB, cpuSeconds: (end.ticks - start.ticks) / TICKS_PER_SECOND, wallSeconds: wall / 1000, sessions };
}

// A PDF of 30 pages, each drawing one uncompressed gray image, sized so
// the file is about the given size.
function makeImagePDF(megabytes) {
  const side = Math.floor(Math.sqrt((megabytes * 1024 * 1024) / PAGES));
  const parts = [];
  let length = 0;
  const offsets = [];
  const push = (part) => {
    const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (number, body) => {
    offsets[number] = length;
    push(`${number} 0 obj\n`);
    for (const part of body) push(part);
    push('\nendobj\n');
  };
  push('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
  const kids = Array.from({ length: PAGES }, (_, index) => `${3 + index * 3} 0 R`).join(' ');
  object(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  object(2, [`<< /Type /Pages /Kids [${kids}] /Count ${PAGES} >>`]);
  for (let page = 0; page < PAGES; page += 1) {
    const first = 3 + page * 3;
    const content = `q 500 0 0 500 56 146 cm /Im0 Do Q BT /F1 12 Tf 72 720 Td (Synthetic page ${page + 1}) Tj ET`;
    object(first, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${first + 2} 0 R >> /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${first + 1} 0 R >>`]);
    object(first + 1, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
    object(first + 2, [`<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${side * side} >>\nstream\n`, randomBytes(side * side), '\nendstream']);
  }
  const count = 3 + PAGES * 3;
  const xref = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

async function answers(origin) {
  try {
    await fetch(origin);
    return true;
  } catch {
    return false;
  }
}

async function startStack() {
  if (await answers(`${API}/`)) return null;
  for (const script of ['setup:local', 'db:seed']) {
    if (spawnSync('pnpm', ['-s', script], { stdio: 'inherit', env }).status !== 0) fail(`pnpm ${script} failed`);
  }
  const child = spawn('pnpm', ['dev'], { stdio: 'ignore', env, detached: true });
  const deadline = Date.now() + 180_000;
  while (!(await answers('http://localhost:5173/')) || !(await answers('http://localhost:8789/'))) {
    if (Date.now() > deadline) fail('the local stack did not start within 3 minutes');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return child;
}

async function call(path, init) {
  const response = await fetch(`${API}${path}`, init);
  const body = await response.json();
  if (!response.ok) fail(`${path}: ${response.status} ${JSON.stringify(body)}`);
  return body;
}

async function uploadAndCreate(pdf, headers, round) {
  const upload = await measure(`upload ${round}`, async () => {
    const form = new FormData();
    form.set('file', new Blob([pdf], { type: 'application/pdf' }), 'synthetic.pdf');
    return call('/v1/files', { method: 'POST', headers, body: form });
  });
  const create = await measure(`create ${round}`, async () => call('/v1/signature_requests', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ file: upload.result.id, signer: { name: 'Synthetic Signer' } }),
  }));
  return [upload, create];
}

async function runSize(megabytes, key, rounds) {
  const pdf = makeImagePDF(megabytes);
  const headers = { authorization: `Bearer ${key}` };
  const steps = [];
  for (let round = 1; round <= rounds.uploads; round += 1) steps.push(...(await uploadAndCreate(pdf, headers, round)));
  const pdfURL = steps[1].result.pdf_url;
  for (let round = 1; round <= rounds.downloads; round += 1) {
    steps.push(await measure(`download ${round}`, async () => {
      const response = await fetch(pdfURL);
      const served = Buffer.from(await response.arrayBuffer());
      if (!served.subarray(0, pdf.length).equals(pdf)) fail('the download does not start with the original');
      return { tailBytes: served.length - pdf.length };
    }));
  }
  return { megabytes, fileBytes: pdf.length, steps };
}

function formatSessions(sessions) {
  return Object.entries(sessions).filter(([label]) => label !== 'other' || sessions[label].stepMB > 0)
    .map(([label, session]) => `${label} +${session.stepMB.toFixed(0)} MB / ${session.cpuSeconds.toFixed(2)} s`).join('; ');
}

started = await startStack();
try {
  const { testKey } = JSON.parse(readFileSync('tmp/local-seed.json', 'utf8'));
  // A first, unreported run warms the Workers, so the numbers are above a
  // warmed baseline.
  await runSize(5, testKey, { uploads: 1, downloads: 1 });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  warmed.rss = sample().rss;
  const runs = [];
  for (const megabytes of SIZES_MB) runs.push(await runSize(megabytes, testKey, { uploads: 2, downloads: 3 }));
  for (const run of runs) {
    console.log(`${run.megabytes} MB file (${run.fileBytes} bytes, ${PAGES} pages):`);
    for (const step of run.steps) {
      const extra = step.name.startsWith('download') ? `, tail ${step.result.tailBytes} bytes` : '';
      console.log(`  ${step.name.padEnd(10)} +${step.stepMB.toFixed(0)} MB over the step's start, peak +${step.peakMB.toFixed(0)} MB over the warmed baseline, CPU ${step.cpuSeconds.toFixed(2)} s, wall ${step.wallSeconds.toFixed(2)} s${extra}`);
      console.log(`  ${''.padEnd(10)} by session: ${formatSessions(step.sessions)}`);
    }
  }
} finally {
  stopStarted();
}
