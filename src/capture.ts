import { type Browser, chromium, type LaunchOptions, type Request } from 'playwright-core';
import { PNG } from 'pngjs';
import { at, type Login } from './login.ts';
import { Problem } from './project.ts';
import { type Shot, snapshot } from './snapshot.ts';

export type View = 'desktop' | 'mobile' | 'dark';
export const VIEWS = { desktop: { viewport: { width: 1280, height: 800 } }, mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } } as const;
const STILL = '*,*::before,*::after{transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}[data-aos]{opacity:1!important;transform:none!important}nextjs-portal,vite-error-overlay{display:none!important}::-webkit-scrollbar{display:none}', TALLEST = 16_000;

export async function open(): Promise<Browser> {
  const args = process.platform === 'linux' ? ['--enable-gpu', '--use-angle=gl', '--ignore-gpu-blocklist'] : [], tries: LaunchOptions[] = [{ channel: 'chrome' }, { channel: 'msedge' }, {}];
  for (const t of tries) try { return await chromium.launch({ ...t, args, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }); } catch { /* try the next one */ }
  throw new Problem('lookdiff needs Chrome, and could not find it.', 'Install Google Chrome, or run: npx playwright install chromium');
}

/** Files from other sites, fetched once and given to every page alike. */
export type Outside = Map<string, Promise<{ status: number; headers: Record<string, string>; body: Buffer }>>;

/** What makes an answer from another site differ, besides its address: not who asks, nor numbers made up for each request. */
const question = (url: string, headers: Record<string, string>) => url + JSON.stringify(Object.entries(headers).filter(([h]) => !/^(origin|referer|user-agent|cookie|sec-.*|traceparent|tracestate|baggage|sentry-trace|x-(request|correlation)-id)$/.test(h)).sort());

const EMPTY = PNG.sync.write(new PNG({ width: 1, height: 1 }));
/** What the framework's own error screen says, if it is up. Runs inside the page. */
function overlay(): string {
  const next = document.querySelector('nextjs-portal')?.shadowRoot, vite = document.querySelector('vite-error-overlay')?.shadowRoot, text = (e?: Element | null) => (e as HTMLElement | null)?.textContent?.trim() ?? '';
  if (vite) return [text(vite.querySelector('.message')) || text(vite.querySelector('.message-body')), text(vite.querySelector('.file')), text(vite.querySelector('.frame'))].filter(Boolean).join('\n') || 'Vite could not build this page';
  if (!next?.querySelector('[data-nextjs-dialog]')) return ''; // Its parts go one after the other without a space.
  const parts = document.createTreeWalker(next.querySelector('[data-nextjs-dialog]')!, NodeFilter.SHOW_TEXT), said: string[] = []; while (parts.nextNode()) said.push(parts.currentNode.nodeValue ?? ''); const all = said.join(' ').replace(/\s+/g, ' ').trim(), where = /(?:\.\/)?[\w@./[\]()-]+\.\w+ \(\d+:\d+\)/.exec(all)?.[0].replace(/^[)\]]+/, '') ?? '';
  return [text(next.querySelector('#nextjs__container_errors_desc')) || all.slice(0, 300), where, [...next.querySelectorAll('[data-nextjs-codeframe-line]')].map(l => l.textContent?.trimEnd()).join('\n') || text(next.querySelector('[data-nextjs-codeframe]'))].filter((t, i, l) => t && l.indexOf(t) === i).join('\n');
}
/** In apps where a box scrolls and the page does not, that box and what holds it are let grow, so that all of it is in the picture. Runs inside the page. */
function unroll() {
  if (document.documentElement.scrollHeight > innerHeight + 50) return; let box: HTMLElement | undefined, most = innerWidth * innerHeight * 0.4;
  for (const e of document.querySelectorAll<HTMLElement>('body, body *')) if (e.scrollHeight > e.clientHeight + 20 && e.clientWidth * e.clientHeight > most && /auto|scroll/.test(getComputedStyle(e).overflowY)) { box = e; most = e.clientWidth * e.clientHeight; }
  for (let e: HTMLElement | null | undefined = box; e; e = e.parentElement) {
    const now = getComputedStyle(e), map = e.computedStyleMap(), put: Record<string, string> = { height: 'auto', 'max-height': 'none', 'min-height': `${e.offsetHeight}px`, 'overflow-x': 'visible', 'overflow-y': 'visible', 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' };
    // In a row, only what goes down is let go.
    if (e.parentElement && !/^column/.test(getComputedStyle(e.parentElement).flexDirection)) for (const p of ['flex-grow', 'flex-shrink', 'flex-basis']) delete put[p];
    const was = Object.fromEntries(Object.keys(put).map(p => [p, map.get(p)?.toString() ?? ''])); if (now.position === 'fixed') { put.position = 'absolute'; put.bottom = 'auto'; }
    for (const [p, v] of Object.entries(put)) e.style.setProperty(p, v, 'important'); e.setAttribute('data-lookdiff-box', JSON.stringify(was));
  }
}
// eslint-disable-next-line no-control-regex
const tidy = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:file:\/\/)?\/[^\s:]*?\/lookdiff\/run-\d+\/(?:before|after)\//g, '').replace(/\n\s*(at |Import trace|Parsing )[\s\S]*$/, '').trim().split('\n').slice(0, 14).join('\n');

const AGAIN = 'the page has loaded again', WIDTH = 'the window has changed its width';

/** The same page always gives the same picture: the clock stands still, chance is fixed and nothing moves. */
export async function capture(browser: Browser, url: string, view: 'desktop' | 'mobile', now = new Date(), outside: Outside = new Map(), login?: Login): Promise<Shot> {
  // On a Mac no window is narrower than 500 px, and a Chrome that has just started may go back to that halfway through a phone.
  for (let n = 0; ; n++) try { return await attempt(browser, url, view, now, outside, login, n > 1); } catch (e) { if (n > 1 || !(e as Error).message.includes(WIDTH)) throw e; }
}

async function attempt(browser: Browser, url: string, view: 'desktop' | 'mobile', now: Date, outside: Outside, login: Login | undefined, anyWidth: boolean): Promise<Shot> {
  const size = VIEWS[view], context = await browser.newContext({ ...size, storageState: login && at(login, new URL(url).origin), locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce', ignoreHTTPSErrors: true, colorScheme: 'light', serviceWorkers: 'block' }), errors: string[] = []; let partial = false;
  try {
    const home = new URL(url).origin;
    // Nothing is sent to the app, but for Next asking itself which file an error is in.
    await context.route('**/*', async r => {
      const u = r.request().url(); if (r.request().method() !== 'GET' && !u.startsWith(home + '/__nextjs_original-stack-frame')) return r.abort(); if (!/^https?:/.test(u) || new URL(u).origin === home) return r.fallback();
      const k = question(u, r.request().headers()); if (!outside.has(k)) { const got = r.fetch(/^(stylesheet|script)$/.test(r.request().resourceType()) ? { maxRedirects: 0 } : {}).then(async a => ({ status: a.status(), headers: a.headers(), body: await a.body() })); outside.set(k, got); got.then(a => { if (a.status === 429 || a.status >= 500) outside.delete(k); }, () => outside.delete(k)); } // what failed is tried again; a style sheet that is somewhere else finds its own files from there
      // Other sites may answer only to the usual address of the app, and here it has another one.
      await outside.get(k)!.then(a => { if (a.status === 429 || a.status >= 500) partial = true; return r.fulfill({ status: a.status, body: a.body, headers: { ...a.headers, 'access-control-allow-origin': r.request().headers().origin ?? home, 'access-control-allow-credentials': 'true' } }); }, () => { partial = true; return r.abort(); }).catch(() => {});
    });
    await context.addInitScript(() => { let s = 7; Math.random = () => { s = Math.imul(s ^ s >>> 15, 1 | s) + 0x6D2B79F5 | 0; return ((s ^ s >>> 14) >>> 0) / 4294967296; }; });
    // Sockets open, but nothing goes through them: only the dev server's own, which tells about errors, is a real one.
    await context.routeWebSocket(() => true, w => { const u = new URL(w.url()); if (w.protocols().some(p => /^vite-(hmr|ping)$/.test(p)) || u.host === new URL(home).host && u.pathname.includes('/_next/')) w.connectToServer(); });
    // What lookdiff does not let through fails in the page, and that is not a mistake of the app.
    await context.addInitScript(() => {
      const ours = new WeakSet<object>(), real = window.fetch, blocked = (e: unknown): boolean => { for (let n = 0; n < 9 && e && typeof e === 'object'; n++, e = (e as Error).cause) { const { code, config } = e as { code?: string; config?: { method?: string } }; if (ours.has(e) || code === 'ERR_NETWORK' && !/^get$/i.test(config?.method ?? 'get')) return true; } return false; };
      window.fetch = function (this: unknown, input, init) { const answer = Reflect.apply(real, this ?? window, [input, init]) as Promise<Response>, method = init?.method ?? (input instanceof Request ? input.method : 'GET'); return /^get$/i.test(method) ? answer : answer.catch(e => { if (e && typeof e === 'object') ours.add(e); throw e; }); };
      addEventListener('unhandledrejection', e => { if (blocked(e.reason)) { e.preventDefault(); e.stopImmediatePropagation(); } });
    });
    // From when the page is scrolled through, what was shown is not told that it is out of sight again, so it stays: also after the picture, which makes the window grow and shrink.
    await context.addInitScript(() => { const Real = window.IntersectionObserver; window.IntersectionObserver = class extends Real { constructor(tell: IntersectionObserverCallback, options?: IntersectionObserverInit) { super((all, me) => { const l = 'lookdiffTour' in window ? all.filter(e => e.isIntersecting) : all; if (l.length) tell.call(me, l, me); }, options); } }; });
    const page = await context.newPage(), vw = size.viewport.width; page.on('pageerror', e => { if (e.message) errors.push(e.message); }); 
    const flying = new Set<Request>(), sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms)); let last = performance.now(); page.on('request', r => { if (r.resourceType() !== 'eventsource') flying.add(r); last = performance.now(); }); for (const end of ['requestfinished', 'requestfailed'] as const) page.on(end as 'requestfinished', r => { flying.delete(r); last = performance.now(); });
    /** Waits until nothing has been loading for a while. What is still open at the limit is not waited for again. */
    const quiet = async (limit: number, still: number) => { for (const t = performance.now(); flying.size || performance.now() - last < still; await sleep(20)) if (performance.now() - t > limit) return flying.clear(); };
    // It starts an hour early: on a busy computer time goes by before it can be stopped, and it cannot go back.
    await page.clock.install({ time: new Date(+now - 3_600_000) }); await page.clock.pauseAt(now);
    const answer = await page.goto(url, { waitUntil: 'load', timeout: 60_000 }), status = answer?.status() ?? 0, cdp = await context.newCDPSession(page);
    const shot = (png: Uint8Array, rest: Partial<Shot>): Shot => { let pixels: Shot['pixels'] | undefined; return { els: [], width: vw, height: size.viewport.height, long: false, status, path: new URL(page.url()).pathname, left: new URL(page.url()).origin === home ? undefined : new URL(page.url()).host, links: [], png, partial, ...rest, get pixels() { if (!pixels) { const { data, width: w, height: h } = PNG.sync.read(Buffer.from(png)); pixels = { w, h, data }; } return pixels; }, drop() { pixels = undefined; } }; };
    // When the page loads again while its picture is taken, that picture never comes.
    const picture = async (height: number) => {
      let stop = () => {}, limit: NodeJS.Timeout | undefined; const never = new Promise<never>((_, no) => { stop = () => no(new Error(AGAIN)); limit = setTimeout(() => no(new Error('the picture did not come')), 30_000); }); page.on('domcontentloaded', stop);
      try { return Buffer.from((await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: height > size.viewport.height, clip: { x: 0, y: 0, width: vw, height, scale: 1 } }), never])).data, 'base64'); } finally { clearTimeout(limit); page.off('domcontentloaded', stop); }
    };
    const wrong = async (): Promise<Shot | undefined> => {
      let text = await page.evaluate(overlay).catch(() => ''); // Next finds out the real file a moment later.
      for (let n = 0; n < 8 && text && !/[\w\])-]\.(tsx?|jsx?|mjs|css|vue|svelte|mdx?|astro)\b[ :(]*\d*/.test(text.replace(/\S*[_.]{2}\S*\.js/g, '')); n++) { await new Promise(r => setTimeout(r, 250)); await page.clock.runFor(50).catch(() => {}); text = await page.evaluate(overlay).catch(() => '') || text; }
      text ||= errors[0]; return text ? shot(await picture(size.viewport.height).catch(() => EMPTY), { error: tidy(text) }) : undefined; };
    try {
      /** Scrolls, and waits for the browser to draw it: only then does the page find out what is in sight. */
      const scroll = (to?: number) => Promise.race([page.evaluate(y => { if (y !== undefined) scrollTo({ top: y, behavior: 'instant' }); return new Promise<void>(ok => { const o = new IntersectionObserver(() => { o.disconnect(); ok(); }); o.observe(document.documentElement); }); }, to), sleep(2000)]);
      // The page's own clock stands still, so the limit is counted out here.
      const pictures = () => Promise.race([page.evaluate(() => Promise.all([...document.images].map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); })).then(() => {})).catch(() => {}), sleep(10_000)]);
      /** What moves goes to its end. What never ends, or goes with the scroll, is taken away. */
      const finish = () => page.evaluate(() => { for (const a of document.getAnimations()) try { if (a.timeline !== document.timeline) a.cancel(); else a.finish(); } catch { a.cancel(); } });
      /** Whether it is still the page that was made ready: the dev server loads it again when it has compiled something. */
      let wide: number | undefined = view === 'desktop' ? vw : undefined; // a page not made for phones chooses its own width
      const same = async () => {
        const [here, width, fits] = await page.evaluate(phone => ['lookdiffHere' in window, phone ? document.documentElement.clientWidth : innerWidth, /width\s*=\s*device-width/.test(document.querySelector<HTMLMetaElement>('meta[name=viewport]')?.content ?? '')] as const, view === 'mobile');
        if (here && !anyWidth) { wide ??= fits ? vw : width; if (width !== wide) throw new Error(WIDTH); } return here;
      };
      /** Makes the page ready and takes the picture. */
      const look = async (): Promise<Shot> => {
        await page.evaluate(() => { Object.assign(window, { lookdiffHere: true }); }); await page.addStyleTag({ content: STILL }).catch(() => {});
        // Taking a picture gives a page not made for phones another width, for good: better now than after measuring it.
        if (view === 'mobile' && !await page.locator('meta[name=viewport]').count()) await picture(size.viewport.height + 1).catch(() => {});
        await quiet(8000, 500); await page.clock.fastForward(1500); await page.clock.runFor(100); await page.evaluate(unroll);
        const tall = Math.min(TALLEST, await page.evaluate(() => document.body.scrollHeight)); await page.evaluate(() => { Object.assign(window, { lookdiffTour: true }); }); for (let y = 0; y < tall; y += size.viewport.height) { await scroll(y); await page.clock.runFor(50); }
        await scroll(0); await page.clock.runFor(50); await page.evaluate(() => document.fonts.ready.then(() => {}));
        await pictures(); await quiet(5000, 200); await finish(); await page.clock.runFor(1000); await quiet(3000, 100); await finish(); await page.clock.runFor(100); await finish(); const bad = await wrong(); if (bad) return bad;
        const full = await page.evaluate(() => document.documentElement.scrollHeight), height = Math.min(TALLEST, full), long = full > TALLEST;
        // The capture is as tall as the page, so a bar fixed to the bottom of the screen goes to the bottom of the page.
        if (height > size.viewport.height) await page.evaluate(tall => { const vh = innerHeight, down = tall - vh; for (const e of document.querySelectorAll<HTMLElement>('body *')) if (getComputedStyle(e).position === 'fixed') { const r = e.getBoundingClientRect(); if (r.height && r.top > vh / 2 && r.bottom <= vh + 1) { const was = e.computedStyleMap().get('translate')?.toString() ?? 'none', [x = '0px', y = '0px'] = was === 'none' ? [] : was.match(/(?:[^\s(]|\((?:[^()]|\([^()]*\))*\))+/g) ?? []; e.style.translate = `${x} calc(${y} + ${down}px)`; e.setAttribute('data-lookdiff-bar', was); } } }, height);
        const links = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(a => a.origin === location.origin && !a.hasAttribute('download')).map(a => a.pathname)); if (!await same()) throw new Error(AGAIN);
        return shot(await picture(height), { els: await page.evaluate(snapshot, vw), height, long, links });
      };
      /** The same, once more if the page has loaded again meanwhile. One that does so all the time is not let in the end. */
      const sure = async (first = look): Promise<Shot> => { for (let n = 0; ; n++) try { const s = await (n ? look : first)(); if (s.error || await same()) return s; throw new Error(AGAIN); } catch (e) { if (n > 2 || !(e as Error).message.includes(AGAIN) && !/Execution context was destroyed/.test((e as Error).message)) throw e; await page.waitForLoadState('load'); if (n === 2) await page.route('**/*', r => r.request().isNavigationRequest() && r.request().frame() === page.mainFrame() ? r.abort('aborted') : r.fallback()); } };
      const main = await sure(); if (main.error) return main;
      if (view === 'desktop') {
        await page.emulateMedia({ colorScheme: 'dark' }); last = performance.now(); // what was still before does not count: now it asks for its dark pictures
        const night = await sure(async () => { await scroll(); await quiet(5000, 200); await pictures(); await finish(); await page.clock.runFor(100); await finish(); if (!await same()) throw new Error(AGAIN); return shot(await picture(main.height), { els: await page.evaluate(snapshot, vw), height: main.height, long: main.long }); });
        if (Buffer.compare(night.png, main.png)) main.dark = night;
      }
      return main;
    } catch (e) { // Moving the page's clock runs its timers, and what they throw comes out here.
      const thrown = /^clock\.\w+: (?!Target|Execution context|Protocol|Timeout)([\s\S]+)/.exec((e as Error).message)?.[1]; if (thrown) errors.push(thrown); const bad = await wrong().catch(() => undefined); if (bad) return bad; throw e; }
  } finally { await context.close(); }
}
