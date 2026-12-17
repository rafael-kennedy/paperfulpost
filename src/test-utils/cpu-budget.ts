// Time bounds for breakage alarms that hold on a shared 2-vCPU runner.
// Wall time there measures the neighbours as much as the work, so an alarm
// measures the CPU time of its own work (process.cpuUsage, or a child's own
// figure). Its budget is stated in seconds on the machine the bounds were
// set on, about 2x to 3x what the work costs there, and is scaled by how
// much slower this machine runs a fixed reference workload, so a slower
// CPU, or one whose sibling hyperthread is busy, scales the budget with
// the work. The regressions the alarms guard cost several times the
// budget.

// The reference workload's CPU time where the budgets were set (a 4-vCPU
// development container, Node 22): 0.041 to 0.046 s alone, up to 0.087 s
// with every vCPU busy running tests.
const REFERENCE_SECONDS = 0.045;
const REFERENCE_RUNS = 5;

let referenceBytes: Uint8Array | undefined;

// An FNV-1a hash of 4 MiB from a fixed sequence, 8 times over: plain
// integer work, which allocates nothing, so a garbage collector's helper
// threads do not add to its CPU time and its figure tracks the speed of
// the CPU it got, not the load around it.
function runReferenceWorkload(): number {
  if (referenceBytes === undefined) {
    referenceBytes = new Uint8Array(4 * 1024 * 1024);
    for (let index = 0; index < referenceBytes.length; index += 1) referenceBytes[index] = Math.imul(index, 2_654_435_761) >>> 24;
  }
  const bytes = referenceBytes;
  let hash = 2_166_136_261;
  for (let pass = 0; pass < 8; pass += 1) {
    for (let index = 0; index < bytes.length; index += 1) hash = Math.imul(hash ^ (bytes[index] ?? 0), 16_777_619);
  }
  return hash;
}

export function readCPUSeconds(since: NodeJS.CpuUsage): number {
  const used = process.cpuUsage(since);
  return (used.user + used.system) / 1e6;
}

export async function measureCPUSeconds<T>(work: () => Promise<T>): Promise<{ readonly value: T; readonly seconds: number }> {
  const started = process.cpuUsage();
  const value = await work();
  return { value, seconds: readCPUSeconds(started) };
}

let slowdown: number | undefined;

// How many times slower than the reference machine this one runs the
// reference workload now, at least 1. Measured once per process, after a
// warm-up run, as the least of several runs, in this thread's CPU time:
// the process's would count a garbage collector still at work on what
// the test did before.
function readMachineSlowdown(): number {
  if (slowdown === undefined) {
    runReferenceWorkload();
    let least = Number.POSITIVE_INFINITY;
    for (let run = 0; run < REFERENCE_RUNS; run += 1) {
      const started = process.threadCpuUsage();
      runReferenceWorkload();
      const used = process.threadCpuUsage(started);
      least = Math.min(least, (used.user + used.system) / 1e6);
    }
    slowdown = Math.max(1, least / REFERENCE_SECONDS);
  }
  return slowdown;
}

// A budget of seconds on the reference machine, in this machine's CPU
// seconds.
export function cpuBudget(seconds: number): number {
  return seconds * readMachineSlowdown();
}

// true while the CPU time since the start is within the budget (seconds
// on the reference machine), else what it cost, for the test's message.
export function checkCPUBudget(since: NodeJS.CpuUsage, budget: number): true | string {
  const seconds = readCPUSeconds(since);
  return seconds < cpuBudget(budget) || `${seconds.toFixed(2)} s of CPU against ${cpuBudget(budget).toFixed(2)} s`;
}
