import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { capture, open } from '../src/capture.ts';
import { compare, group } from '../src/compare.ts';
import type { El, Shot } from '../src/snapshot.ts';
import { BREAKS, build, type Case, HARMLESS } from './cases.ts';

const html = readFileSync(new URL('site.html', import.meta.url), 'utf8'), all = [...BREAKS, ...HARMLESS], t0 = performance.now();
const server = createServer((q, r) => { const n = /^\/(\d+)$/.exec(q.url ?? '')?.[1]; if (n === undefined) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': 'text/html' }).end(build(html, all[+n - 1])); }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`, browser = await open(), now = new Date();
/** Enough of CSS for the cases: "tag", ".class" and one space. */
const is = (els: El[], i: number, sel: string): boolean => { const parts = sel.split(' '), one = (e: El, s: string) => s.startsWith('.') ? e.cls.includes(s.slice(1)) : e.tag === s; if (!els[i] || !one(els[i], parts.pop()!)) return false; if (!parts.length) return true; for (let p = els[i].parent; p >= 0; p = els[p].parent) if (one(els[p], parts[0])) return true; return false; };
const views = ['desktop', 'mobile'] as const, shots = new Map<string, Shot>(), queue = all.flatMap((_, i) => views.map(v => [i + 1, v] as const)); queue.unshift(...views.map(v => [0, v] as const));
await Promise.all(Array.from({ length: 8 }, async () => { for (let j; (j = queue.shift());) shots.set(j.join(), await capture(browser, base + j[0], j[1], now)); })); await browser.close(); server.close();
let caught = 0, extra = 0, alarms = 0, useless = 0;
all.forEach((c: Case, i) => {
  const harmless = i >= BREAKS.length, results = views.map(view => ({ page: '/', view, findings: compare(shots.get('0,' + view)!, shots.get(`${i + 1},${view}`)!) })), list = group(results);
  if (!harmless && views.every(v => Buffer.compare(shots.get('0,' + v)!.pixels.data, shots.get(`${i + 1},${v}`)!.pixels.data) === 0) && c.name !== 'invisible layer blocks the form') { useless++; console.log(`! ${c.name}: this case changes nothing on screen`); }
  const right = list.filter(e => e.where.some(({ view, finding: f }) => f.kind === c.kind && (!c.view || c.view === view) && (is(shots.get(`${i + 1},${view}`)!.els, f.at.b, c.at!) || is(shots.get('0,' + view)!.els, f.at.a, c.at!)))), ok = harmless ? !list.length : right.length > 0, spare = harmless ? 0 : list.length - Math.min(1, right.length);
  if (harmless) alarms += list.length; else { extra += spare; if (ok) caught++; }
  console.log(`${ok ? '✓' : '✗'} ${harmless ? '(harmless) ' : ''}${c.name}${ok ? '' : `, wants ${c.kind} at ${c.at}`}`); if (!harmless || !ok) for (const e of list) console.log(`    ${right.includes(e) ? '→' : '·'} ${e.says}  [${e.kind}, ${[...new Set(e.where.map(w => w.view))].join('+')}]`);
});
console.log(`\ncaught ${caught}/${BREAKS.length} · extra entries ${extra} · false alarms ${alarms} in ${HARMLESS.length} harmless · ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exitCode = caught >= 18 && !alarms && !useless ? 0 : 1;
