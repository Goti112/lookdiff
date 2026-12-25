import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, type BrowserContext, chromium } from 'playwright-core';
import { HOME, Problem } from './project.ts';

/** What the browser keeps when you are logged in: cookies and storage, never your password. */
export type Login = Awaited<ReturnType<BrowserContext['storageState']>>;

const LOCAL = /^(localhost|127\.0\.0\.1|\[?::1\]?)$/;
/** Only what belongs to the app: the way there may go through Google or others. */
export const own = (s: Login): Login => ({ cookies: s.cookies.filter(c => LOCAL.test(c.domain.replace(/^\./, ''))), origins: s.origins.filter(o => LOCAL.test(new URL(o.origin).hostname)) });
export const empty = (s: Login) => !s.cookies.length && !s.origins.length;
/** The same login at another address: each version of the app has a port of its own. The last place it was used counts. */
export const at = (s: Login, home: string): Login => ({ cookies: s.cookies.map(c => ({ ...c, domain: new URL(home).hostname })), origins: s.origins.slice(-1).map(o => ({ ...o, origin: home })) });

export const fileOf = (dir: string) => join(HOME, `login-${createHash('sha256').update(dir).digest('hex').slice(0, 16)}.json`);
export function remember(dir: string, s: Login) { forget(dir); mkdirSync(HOME, { recursive: true, mode: 0o700 }); writeFileSync(fileOf(dir), JSON.stringify(s), { mode: 0o600 }); }
export function recall(dir: string): Login | undefined { try { return JSON.parse(readFileSync(fileOf(dir), 'utf8')); } catch { return undefined; } }
/** Says whether there was one. */
export function forget(dir: string): boolean { try { rmSync(fileOf(dir)); return true; } catch { return false; } }

async function visible(): Promise<Browser> {
  for (const channel of ['chrome', 'msedge', undefined]) try { return await chromium.launch({ channel, headless: false, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }); } catch { /* try the next one */ }
  throw new Problem('The window to log in could not be opened.', 'It needs Google Chrome and a desktop.');
}
/** Opens the app in a window and waits until the person says that they are in. */
export async function ask(url: string, ready: Promise<unknown>, start = visible): Promise<Login> {
  const browser = await start();
  try {
    const context = await browser.newContext({ viewport: null, ignoreHTTPSErrors: true }), page = await context.newPage();
    const shut = new Promise<never>((_, no) => { const gone = () => no(new Problem('The window was closed before you said you were in.', 'Leave it open, log in, and press Enter here.')); browser.on('disconnected', gone); context.on('page', p => p.on('close', () => { if (!context.pages().length) gone(); })); page.on('close', () => { if (!context.pages().length) gone(); }); });
    // It may be closed before the page has loaded.
    shut.catch(() => {}); await Promise.race([page.goto(url, { timeout: 60_000 }).catch(() => {}), shut]); await Promise.race([ready, shut]); return own(await context.storageState({ indexedDB: true }));
  } finally { await browser.close().catch(() => {}); }
}
