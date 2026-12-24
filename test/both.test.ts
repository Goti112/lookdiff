import { createServer } from 'node:http';
import { expect, test } from 'vitest';
import { open } from '../src/capture.ts';
import type { Copy } from '../src/project.ts';
import { Session } from '../src/session.ts';

test('a page that fails in both versions is never "the same"', async () => {
  const server = createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(q.url === '/bad' ? '<!doctype html><p>x</p><script>throw new Error("no database")</script>' : '<!doctype html><p>Fine</p>')).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const browser = await open(), side = { url: `http://127.0.0.1:${(server.address() as { port: number }).port}` } as Copy; try { const r = await new Session({ browsers: [browser], before: side, after: side, pages: ['/', '/bad'], max: 5, say: () => {} }).check(); expect(r.entries).toEqual([]); expect(r.failed.map(f => `${f.page} ${f.view}`)).toEqual(['/bad desktop', '/bad mobile']); expect(r.failed[0].why).toContain('no database'); } finally { await browser.close(); server.close(); }
});
