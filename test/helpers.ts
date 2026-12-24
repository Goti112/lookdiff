import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser } from 'playwright-core';
import type { Login } from '../src/login.ts';
import type { Copy } from '../src/project.ts';
import { type Report, Session } from '../src/session.ts';

export type Pages = Record<string, string> | RequestListener;
export const html = (body: string, css = '') => `<!doctype html><meta name=viewport content="width=device-width"><style>body{font:16px Arial;margin:20px}${css}</style><body>${body}`;

/** A small site: a list of pages, or whatever the function answers. */
export async function site(pages: Pages) {
  const server = createServer(typeof pages === 'function' ? pages : (q, r) => { const page = pages[q.url!]; r.writeHead(page === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(page ?? 'Not found'); });
  server.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** What lookdiff finds between two sites. */
export async function check(browser: Browser, before: Pages, after: Pages, o: { pages?: string[]; max?: number; login?: Login } = { pages: ['/'] }): Promise<Report> {
  const [a, b] = await Promise.all([site(before), site(after)]);
  try { return await new Session({ browsers: [browser], before: a as unknown as Copy, after: b as unknown as Copy, pages: o.pages, max: o.max ?? 20, login: o.login, say: () => {} }).check(); } finally { a.close(); b.close(); }
}
export const titles = (r: Report) => r.entries.map(e => `${e.kind}: ${e.title}`);
