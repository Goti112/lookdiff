import { request } from 'node:http';
import { expect, test } from 'vitest';
import { open } from '../src/capture.ts';
import type { Project } from '../src/project.ts';
import { serve } from '../src/report.ts';
import type { Report } from '../src/session.ts';

const project = { name: 'app', short: 'abc', warnings: [] } as unknown as Project, report: Report = { pages: ['/'], notes: [], entries: [], shots: new Map(), failed: [], more: 0, seconds: 1 };
const ask = (url: string, path: string) => new Promise<{ code: number; body: string }>((ok, no) => { const { port } = new URL(url); request({ host: '127.0.0.1', port, path, headers: { host: `localhost:${port}` } }, r => { let body = ''; r.on('data', d => { body += d; }).on('end', () => ok({ code: r.statusCode!, body })); }).on('error', no).end(); });

test('an odd address gets an answer and nothing else happens', async () => { const s = await serve(project, 'HEAD', () => {}); s.show(report, project); expect((await ask(s.url, '//')).code).toBe(400); expect((await ask(s.url, '/data.json')).code).toBe(200); });
test('a check that fails is told in the page, until the next one', { timeout: 30_000 }, async () => {
  const s = await serve(project, 'HEAD', () => {}); s.show(report, project); const browser = await open();
  try { const page = await browser.newPage(); await page.goto(s.url); const note = page.locator('#note'); await page.locator('#none h1').waitFor(); s.working(true); s.trouble('The app does not start.'); await expect.poll(() => note.textContent()).toContain('The app does not start.'); expect(await note.textContent()).toContain('earlier'); expect(await page.locator('#again').isEnabled()).toBe(true); await page.reload(); await expect.poll(() => note.textContent()).toContain('does not start'); s.working(true); await expect.poll(() => note.textContent()).toBe(''); } finally { await browser.close(); }
});
test('a page left open from another run knows that this is a new one', async () => { const turn = async () => { const s = await serve(project, 'HEAD', () => {}); s.show(report, project); return JSON.parse((await ask(s.url, '/data.json')).body).turn; }, first = await turn(); await new Promise(r => setTimeout(r, 20)); expect(await turn()).not.toBe(first); });
