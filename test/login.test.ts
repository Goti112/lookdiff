import { mkdtempSync, rmSync, statSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type * as Logins from '../src/login.ts';
import { capture, open } from '../src/capture.ts';
import { check, html, site } from './helpers.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'lookdiff-login-')); let browser: Browser, lib: typeof Logins;
beforeAll(async () => { process.env.XDG_CACHE_HOME = ROOT; lib = await import('../src/login.ts'); browser = await open(); }); afterAll(async () => { await browser.close(); rmSync(ROOT, { recursive: true, force: true }); });

/** Sends you to /login until you have the cookie; the page also shows what is in the storage of the browser. */
const app = (color = 'black'): RequestListener => (q, r) => {
  if (q.url === '/enter') return void r.writeHead(302, { 'set-cookie': 'session=ann; Path=/; HttpOnly', location: '/' }).end();
  if (q.url === '/login') return void r.writeHead(200, { 'content-type': 'text/html' }).end(html('<h1>Log in</h1>'));
  if (!/session=ann/.test(q.headers.cookie ?? '')) return void r.writeHead(302, { location: '/login' }).end();
  r.writeHead(200, { 'content-type': 'text/html' }).end(html(`<h1 style="color:${color}">Hello Ann</h1><p id=t></p><script>t.textContent='Token '+localStorage.token</script>`));
};
/** What a person does in the window. */
const enter = async () => {
  const s = await site(app()), context = await browser.newContext(), page = await context.newPage();
  try { await page.goto(s.url + '/enter'); await page.evaluate(() => { localStorage.token = 'abc'; }); await context.addCookies([{ name: 'other', value: 'x', domain: 'accounts.example.com', path: '/' }]); return lib.own(await context.storageState({ indexedDB: true })); } finally { await context.close(); s.close(); }
};

test('sees what is behind the login, at another address than where you logged in', { timeout: 30_000 }, async () => {
  const login = await enter(), s = await site(app()); try { const shot = await capture(browser, s.url + '/', 'desktop', new Date(), new Map(), login); expect([shot.path, ...shot.els.map(e => e.text).filter(Boolean)]).toEqual(['/', 'Hello Ann', 'Token abc']); } finally { s.close(); }
});
test('compares both versions logged in', { timeout: 60_000 }, async () => {
  const login = await enter(), without = await check(browser, app(), app('red'), {}); expect([without.pages, without.entries]).toEqual([['/login'], []]);
  const r = await check(browser, app(), app('red'), { login }); expect([r.pages, r.entries.map(e => e.title)]).toEqual([['/'], ['“Hello Ann” heading changed color']]);
});
test('keeps only what belongs to the app, where only you can read it, until you log out', async () => {
  const login = await enter(); expect(login.cookies.map(c => c.name)).toEqual(['session']); expect(lib.recall('/my/app')).toBeUndefined();
  lib.remember('/my/app', login); expect(lib.recall('/my/app')).toEqual(login); expect(lib.recall('/my/other')).toBeUndefined(); expect(statSync(lib.fileOf('/my/app')).mode & 0o777).toBe(0o600);
  expect(lib.forget('/my/app')).toBe(true); expect(lib.recall('/my/app')).toBeUndefined(); expect(lib.forget('/my/app')).toBe(false);
});
test('tells whether there is anything in it', async () => { expect(lib.empty(lib.own({ cookies: [], origins: [] }))).toBe(true); expect(lib.empty(await enter())).toBe(false); });
