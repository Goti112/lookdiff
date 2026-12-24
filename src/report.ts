import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { Project } from './project.ts';
import { key, type Report } from './session.ts';

const HTML = new URL('../report/index.html', import.meta.url);

/** What the page needs to know; the pictures travel apart. */
export const summary = (p: Project, base: string, r: Report, turn: number) => ({
  app: p.name, base: base === 'HEAD' ? 'the last commit' : base, commit: p.short, pages: r.pages, failed: r.failed, notes: [...p.warnings, ...r.notes, ...(r.more ? [`${r.more} more ${r.more === 1 ? 'page' : 'pages'} not checked. Use --max or --pages to choose.`] : [])], turn,
  shots: Object.fromEntries([...r.shots].map(([k, s]) => [k, { w: s.after.width, ha: s.before.height, hb: s.after.height }])),
  entries: r.entries.map(e => ({ kind: e.kind, broken: e.broken, title: e.title, hits: e.hits, where: e.where.map(({ page, view, finding: f }) => ({ page, view, kind: f.kind, says: f.says, name: f.name, detail: f.detail, changes: f.changes, count: f.count, spots: f.spots })) })),
});

/** The report lives in memory and only this computer can open it. */
export async function serve(p: Project, base: string, again: () => void) {
  let report: Report | undefined, turn = Date.now() /* never the same as in another run */, busy = false, problem = ''; const live = new Set<ServerResponse>(), state = () => `data: ${JSON.stringify({ busy, turn, problem })}\n\n`, tell = () => { for (const r of live) r.write(state()); };
  const server = createServer((q, r) => {
    const { port } = server.address() as { port: number }, send = (code: number, type: string, body: string | Uint8Array = '') => { r.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }).end(body); };
    if (q.headers.host !== `localhost:${port}` && q.headers.host !== `127.0.0.1:${port}`) return send(403, 'text/plain');
    let url: URL; try { url = new URL(q.url ?? '/', 'http://localhost'); } catch { return send(400, 'text/plain'); }
    if (q.method === 'POST' && url.pathname === '/again' && q.headers['x-lookdiff']) { if (!busy) again(); return send(204, 'text/plain'); } if (q.method !== 'GET') return send(405, 'text/plain');
    if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', readFileSync(HTML)); if (url.pathname === '/data.json' && report) return send(200, 'application/json', JSON.stringify(summary(p, base, report, turn)));
    if (url.pathname === '/live') { r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); live.add(r); q.on('close', () => live.delete(r)); r.write(state()); return; }
    if (url.pathname === '/shot') { const s = report?.shots.get(key(url.searchParams.get('page') ?? '', url.searchParams.get('view') as 'desktop')); if (s) return send(200, 'image/png', s[url.searchParams.get('side') === 'before' ? 'before' : 'after'].png); }
    send(404, 'text/plain');
  });
  await new Promise<void>((ok, no) => { server.once('error', e => { if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') return no(e); server.listen(0, '127.0.0.1', ok); }); server.listen(4977, '127.0.0.1', ok); });
  return { url: `http://localhost:${(server.address() as { port: number }).port}`, show(r: Report, now: Project) { report = r; p = now; turn++; busy = false; problem = ''; tell(); }, working(on: boolean) { busy = on; if (on) problem = ''; tell(); }, /** The last check could not be done: the page still shows the one before. */ trouble(text: string) { busy = false; problem = text; tell(); } };
}
