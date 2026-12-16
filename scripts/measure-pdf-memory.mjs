// pnpm measure:pdf (plan 0002, Revision: streaming upload and incremental
// stamping): measures the memory and CPU the Workers spend on one large
// PDF, through the local stack (pnpm dev: the api, vault and pdf Workers
// in one workerd session, the files Worker in another, local R2). For a
// generated 20 MB and 100 MB synthetic PDF of 30 image pages it times
// three steps through the public API: the streaming upload (POST
// /v1/files), the create on that file (POST /v1/signature_requests, which
// stamps the tail), and the download of pdf_url (original then tail). For
// each step it samples the summed resident memory and CPU ticks of every
// workerd process, as the spike did, and prints how far the step raised
// it, its peak above a warmed baseline, and the CPU spent. It starts the stack if nothing answers
// on port 8787 (after pnpm setup:local and pnpm db:seed), and stops what
// it started. Not part of pnpm test: it takes about a minute and needs
// wrangler. The PDFs are generated: random gray images, no real data.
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

// Summed resident bytes and CPU ticks of every workerd process.
function sample() {
  let rss = 0;
  let ticks = 0;
  for (const pid of listWorkerd()) {
    try {
      rss += Number(/VmRSS:\s+(\d+) kB/u.exec(readFileSync(`/proc/${pid}/status`, 'latin1'))?.[1] ?? 0) * 1024;
      const fields = readFileSync(`/proc/${pid}/stat`, 'latin1').split(') ')[1]?.split(' ') ?? [];
      ticks += Number(fields[11] ?? 0) + Number(fields[12] ?? 0);
    } catch {
      // The process ended between listing and reading.
    }
  }
  return { rss, ticks };
}

// The summed RSS once the Workers are warm; every peak is reported above
// it. workerd keeps memory it has grown into, so a step's peak above this
// baseline is also the most any earlier step reached.
const warmed = { rss: 0 };

async function measure(name, step) {
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const start = sample();
  let peak = start.rss;
  const timer = setInterval(() => {
    peak = Math.max(peak, sample().rss);
  }, 20);
  const began = performance.now();
  const result = await step();
  const wall = performance.now() - began;
  clearInterval(timer);
  const end = sample();
  peak = Math.max(peak, end.rss);
  return { name, result, stepMB: (peak - start.rss) / (1024 * 1024), peakMB: (peak - warmed.rss) / (1024 * 1024), cpuSeconds: (end.ticks - start.ticks) / TICKS_PER_SECOND, wallSeconds: wall / 1000 };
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

async function runSize(megabytes, key) {
  const pdf = makeImagePDF(megabytes);
  const headers = { authorization: `Bearer ${key}` };
  const upload = await measure('upload', async () => {
    const form = new FormData();
    form.set('file', new Blob([pdf], { type: 'application/pdf' }), 'synthetic.pdf');
    return call('/v1/files', { method: 'POST', headers, body: form });
  });
  const create = await measure('create', async () => call('/v1/signature_requests', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ file: upload.result.id, signer: { name: 'Synthetic Signer' } }),
  }));
  const download = await measure('download', async () => {
    const response = await fetch(create.result.pdf_url);
    const served = Buffer.from(await response.arrayBuffer());
    if (!served.subarray(0, pdf.length).equals(pdf)) fail('the download does not start with the original');
    return { tailBytes: served.length - pdf.length };
  });
  return { megabytes, fileBytes: pdf.length, steps: [upload, create, download] };
}

started = await startStack();
try {
  const { testKey } = JSON.parse(readFileSync('tmp/local-seed.json', 'utf8'));
  // A first, unreported run warms the Workers, so the numbers are above a
  // warmed baseline.
  await runSize(5, testKey);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  warmed.rss = sample().rss;
  const runs = [];
  for (const megabytes of SIZES_MB) runs.push(await runSize(megabytes, testKey));
  for (const run of runs) {
    console.log(`${run.megabytes} MB file (${run.fileBytes} bytes, ${PAGES} pages):`);
    for (const step of run.steps) {
      const extra = step.name === 'download' ? `, tail ${step.result.tailBytes} bytes` : '';
      console.log(`  ${step.name.padEnd(8)} +${step.stepMB.toFixed(0)} MB over the step's start, peak +${step.peakMB.toFixed(0)} MB over the warmed baseline, CPU ${step.cpuSeconds.toFixed(2)} s, wall ${step.wallSeconds.toFixed(2)} s${extra}`);
    }
  }
} finally {
  stopStarted();
}
