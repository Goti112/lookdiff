import { type Browser, chromium, type LaunchOptions } from 'playwright-core';
import { PNG } from 'pngjs';
import { Problem } from './project.ts';
import { type Shot, snapshot } from './snapshot.ts';

export type View = 'desktop' | 'mobile' | 'dark';
export const VIEWS = { desktop: { viewport: { width: 1280, height: 800 } }, mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } } as const;
const STILL = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}nextjs-portal,vite-error-overlay{display:none!important}::-webkit-scrollbar{display:none}', TALLEST = 16_000;

export async function open(): Promise<Browser> {
  const args = process.platform === 'linux' ? ['--enable-gpu', '--use-angle=gl', '--ignore-gpu-blocklist'] : [], tries: LaunchOptions[] = [{ channel: 'chrome' }, { channel: 'msedge' }, {}];
  for (const t of tries) try { return await chromium.launch({ ...t, args, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }); } catch { /* try the next one */ }
  throw new Problem('lookdiff needs Chrome, and could not find it.', 'Install Google Chrome, or run: npx playwright install chromium');
}

/** Files from other sites, fetched once and given to every page alike. */
export type Outside = Map<string, Promise<{ status: number; headers: Record<string, string>; body: Buffer; /** The app that asked for it first. */ home: string }>>;

const EMPTY = PNG.sync.write(new PNG({ width: 1, height: 1 }));
/** What the framework's own error screen says, if it is up. Runs inside the page. */
function overlay(): string {
  const next = document.querySelector('nextjs-portal')?.shadowRoot, vite = document.querySelector('vite-error-overlay')?.shadowRoot, text = (e?: Element | null) => (e as HTMLElement | null)?.textContent?.trim() ?? '';
  if (vite) return [text(vite.querySelector('.message')) || text(vite.querySelector('.message-body')), text(vite.querySelector('.file')), text(vite.querySelector('.frame'))].filter(Boolean).join('\n') || 'Vite could not build this page';
  if (!next?.querySelector('[data-nextjs-dialog]')) return ''; const all = text(next.querySelector('[data-nextjs-dialog]')), where = /(?:\.\/)?[\w@./[\]()-]+\.\w+ \(\d+:\d+\)/.exec(all)?.[0].replace(/^[)\]]+/, '') ?? '';
  return [text(next.querySelector('#nextjs__container_errors_desc')) || all.slice(0, 300), where, [...next.querySelectorAll('[data-nextjs-codeframe-line]')].map(l => l.textContent?.trimEnd()).join('\n') || text(next.querySelector('[data-nextjs-codeframe]'))].filter((t, i, l) => t && l.indexOf(t) === i).join('\n');
}
// eslint-disable-next-line no-control-regex
const tidy = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:file:\/\/)?\/[^\s:]*?\/lookdiff\/run-\d+\/(?:before|after)\//g, '').replace(/\n\s*(at |Import trace|Parsing )[\s\S]*$/, '').trim().split('\n').slice(0, 14).join('\n');

/** The same page always gives the same picture: the clock stands still, chance is fixed and nothing moves. */
export async function capture(browser: Browser, url: string, view: 'desktop' | 'mobile', now = new Date(), outside: Outside = new Map()): Promise<Shot> {
  const size = VIEWS[view], context = await browser.newContext({ ...size, locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce', colorScheme: 'light', serviceWorkers: 'block' }), errors: string[] = []; let partial = false;
  try {
    const home = new URL(url).origin;
    // Nothing is sent to the app, but for Next asking itself which file an error is in.
    await context.route('**/*', async r => {
      const u = r.request().url(); if (r.request().method() !== 'GET' && !u.startsWith(home + '/__nextjs_original-stack-frame')) return r.abort(); if (!/^https?:/.test(u) || new URL(u).origin === home) return r.fallback();
      if (!outside.has(u)) { const got = r.fetch().then(async a => ({ status: a.status(), headers: a.headers(), body: await a.body(), home })); outside.set(u, got); got.catch(() => outside.delete(u)); } // what failed is tried again
      // Permission given to one version by its address is given to the other too.
      const allow = 'access-control-allow-origin'; await outside.get(u)!.then(a => r.fulfill({ status: a.status, body: a.body, headers: a.headers[allow] === a.home ? { ...a.headers, [allow]: home } : a.headers }), () => { partial = true; return r.abort(); }).catch(() => {});
    });
    await context.addInitScript(() => { let s = 7; Math.random = () => { s = Math.imul(s ^ s >>> 15, 1 | s) + 0x6D2B79F5 | 0; return ((s ^ s >>> 14) >>> 0) / 4294967296; }; });
    // What lookdiff does not let through fails in the page, and that is not a mistake of the app.
    await context.addInitScript(() => {
      const ours = new WeakSet<object>(), real = window.fetch, blocked = (e: unknown): boolean => { for (let n = 0; n < 9 && e && typeof e === 'object'; n++, e = (e as Error).cause) { const { code, config } = e as { code?: string; config?: { method?: string } }; if (ours.has(e) || code === 'ERR_NETWORK' && !/^get$/i.test(config?.method ?? 'get')) return true; } return false; };
      window.fetch = function (this: unknown, input, init) { const answer = Reflect.apply(real, this ?? window, [input, init]) as Promise<Response>, method = init?.method ?? (input instanceof Request ? input.method : 'GET'); return /^get$/i.test(method) ? answer : answer.catch(e => { if (e && typeof e === 'object') ours.add(e); throw e; }); };
      addEventListener('unhandledrejection', e => { if (blocked(e.reason)) { e.preventDefault(); e.stopImmediatePropagation(); } });
    });
    const page = await context.newPage(), vw = size.viewport.width; page.on('pageerror', e => { if (e.message) errors.push(e.message); }); 
    // It starts an hour early: on a busy computer time goes by before it can be stopped, and it cannot go back.
    await page.clock.install({ time: new Date(+now - 3_600_000) }); await page.clock.pauseAt(now);
    const answer = await page.goto(url, { waitUntil: 'load', timeout: 60_000 }), status = answer?.status() ?? 0, cdp = await context.newCDPSession(page);
    const shot = (png: Uint8Array, rest: Partial<Shot>): Shot => { let pixels: Shot['pixels'] | undefined; return { els: [], width: vw, height: size.viewport.height, long: false, status, path: new URL(page.url()).pathname, links: [], png, partial, ...rest, get pixels() { if (!pixels) { const { data, width: w, height: h } = PNG.sync.read(Buffer.from(png)); pixels = { w, h, data }; } return pixels; }, drop() { pixels = undefined; } }; };
    const picture = async (height: number) => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: height > size.viewport.height, clip: { x: 0, y: 0, width: vw, height, scale: 1 } })).data, 'base64');
    const wrong = async (): Promise<Shot | undefined> => {
      let text = await page.evaluate(overlay).catch(() => ''); // Next finds out the real file a moment later.
      for (let n = 0; n < 8 && text && !/[\w\])-]\.(tsx?|jsx?|mjs|css|vue|svelte|mdx?|astro)\b[ :(]*\d*/.test(text.replace(/\S*[_.]{2}\S*\.js/g, '')); n++) { await new Promise(r => setTimeout(r, 250)); await page.clock.runFor(50).catch(() => {}); text = await page.evaluate(overlay).catch(() => '') || text; }
      text ||= errors[0]; return text ? shot(await picture(size.viewport.height).catch(() => EMPTY), { error: tidy(text) }) : undefined; };
    try {
      const quiet = (timeout: number) => page.waitForLoadState('networkidle', { timeout }).catch(() => {});
      await page.addStyleTag({ content: STILL }).catch(() => {}); await quiet(8000); await page.clock.fastForward(1500); await page.clock.runFor(100);
      await page.evaluate(async max => { for (let y = 0; y < document.body.scrollHeight && y < max; y += innerHeight) scrollTo(0, y); scrollTo(0, 0); await document.fonts.ready; }, TALLEST);
      // The page's own clock stands still, so the limit is counted out here.
      const pictures = page.evaluate(() => Promise.all([...document.images].map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); })).then(() => {})).catch(() => {}); await Promise.race([pictures, new Promise(r => setTimeout(r, 10_000).unref())]);
      await quiet(5000); await page.clock.runFor(100); const bad = await wrong(); if (bad) return bad;
      const full = await page.evaluate(() => document.documentElement.scrollHeight), height = Math.min(TALLEST, full), long = full > TALLEST;
      // The capture is as tall as the page, so a bar fixed to the bottom of the screen goes to the bottom of the page.
      if (height > size.viewport.height) await page.evaluate(tall => { const vh = innerHeight, down = tall - vh; for (const e of document.querySelectorAll<HTMLElement>('body *')) if (getComputedStyle(e).position === 'fixed') { const r = e.getBoundingClientRect(); if (r.height && r.top > vh / 2 && r.bottom <= vh + 1) { const was = e.computedStyleMap().get('translate')?.toString() ?? 'none', [x = '0px', y = '0px'] = was === 'none' ? [] : was.match(/(?:[^\s(]|\((?:[^()]|\([^()]*\))*\))+/g) ?? []; e.style.translate = `${x} calc(${y} + ${down}px)`; e.setAttribute('data-lookdiff-bar', was); } } }, height);
      const links = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(a => a.origin === location.origin && !a.hasAttribute('download')).map(a => a.pathname)), png = await picture(height), main = shot(png, { els: await page.evaluate(snapshot, vw), height, long, links });
      if (view === 'desktop') { await page.emulateMedia({ colorScheme: 'dark' }); await page.clock.runFor(100); const night = await picture(height); if (Buffer.compare(night, png)) main.dark = shot(night, { els: await page.evaluate(snapshot, vw), height, long }); }
      return main;
    } catch (e) { // Moving the page's clock runs its timers, and what they throw comes out here.
      const thrown = /^clock\.\w+: (?!Target|Execution context|Protocol|Timeout)([\s\S]+)/.exec((e as Error).message)?.[1]; if (thrown) errors.push(thrown); const bad = await wrong().catch(() => undefined); if (bad) return bad; throw e; }
  } finally { await context.close(); }
}
