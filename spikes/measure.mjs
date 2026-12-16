// Usage: node measure.mjs <path> <file|-> [label]. Samples workerd CPU ticks and RSS around one request.
import { readFileSync, readdirSync } from 'node:fs';
const [, , path, file, label = path] = process.argv;
const pids = () => readdirSync('/proc').filter((d) => /^\d+$/.test(d)).filter((d) => { try { return readFileSync(`/proc/${d}/cmdline`, 'latin1').includes('workerd'); } catch { return false; } });
const cpu = () => pids().reduce((sum, p) => { try { const f = readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return sum + Number(f[11]) + Number(f[12]); } catch { return sum; } }, 0) * 10; // ms
const rss = () => pids().reduce((sum, p) => { try { return sum + Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))[1]); } catch { return sum; } }, 0) / 1024; // MB
const body = file === '-' ? undefined : readFileSync(file);
const baseRss = rss(); let peak = baseRss; const cpu0 = cpu(); const start = Date.now();
const timer = setInterval(() => { peak = Math.max(peak, rss()); }, 5);
const res = await fetch(`http://localhost:8791${path}`, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(300000) }).catch((e) => ({ status: 'FETCH_ERROR ' + e.message, text: async () => '' }));
const text = await res.text(); clearInterval(timer); peak = Math.max(peak, rss());
console.log(JSON.stringify({ label, status: res.status, wallMs: Date.now() - start, cpuMs: cpu() - cpu0, baselineRssMB: Math.round(baseRss), peakRssMB: Math.round(peak), deltaRssMB: Math.round(peak - baseRss) }));
console.log(text.slice(0, 1500));
