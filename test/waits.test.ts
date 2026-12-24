import type { RequestListener } from 'node:http';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { capture, open } from '../src/capture.ts';
import type { Shot } from '../src/snapshot.ts';
import { html, site } from './helpers.ts';

let browser: Browser; beforeAll(async () => { browser = await open(); }); afterAll(() => browser.close());
const look = async (page: RequestListener): Promise<Shot> => { const s = await site(page); try { return await capture(browser, s.url + '/', 'desktop'); } finally { s.close(); } };
const only = (page: string) => look((_, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(page); }), find = (s: Shot, cls: string) => s.els.find(e => e.cls.includes(cls))!;
const watch = (js: string) => `<script>new IntersectionObserver(l=>{for(const e of l){${js}}}).observe(document.querySelector('.x'))</script>`, low = '<div style="height:3000px"></div><p class=x>Down here</p><div style="height:1500px"></div>';

describe.concurrent('takes the picture when the page is ready', { timeout: 60_000 }, () => {
  test('what appears once it is scrolled to', async () => { const s = await only(html(low + watch(`if(e.isIntersecting)e.target.style.opacity=1`), '.x{opacity:0}')); expect(find(s, 'x').seen).toBe(true); });
  test('what would hide again on the way back', async () => { const s = await only(html(low + watch(`e.target.style.opacity=e.isIntersecting?1:0`), '.x{opacity:0}')); expect(find(s, 'x').seen).toBe(true); });
  test('what fades in from code', async () => { const s = await only(html(low + watch(`if(e.isIntersecting)e.target.animate([{opacity:0},{opacity:1}],{duration:5000,fill:'both'})`), '.x{opacity:0}')); expect(find(s, 'x').styles.opacity).toBe('1'); });
  test('what moves in frame by frame', async () => { const s = await only(html(low + watch(`if(e.isIntersecting){let n=0;const f=()=>{e.target.style.opacity=++n/40;if(n<40)requestAnimationFrame(f)};f()}`), '.x{opacity:0}')); expect(find(s, 'x').styles.opacity).toBe('1'); });
  test('a header that changes when the page is scrolled is as at the top', async () => { const s = await only(html(`<i class=top>Top</i><h1 class=h>Head</h1>${low}<script>new IntersectionObserver(l=>{document.querySelector('.h').textContent=l.at(-1).isIntersecting?'Head':'Small'}).observe(document.querySelector('.top'))</script>`)); expect(find(s, 'h').text).toBe('Head'); });
  test('what fades in from CSS', async () => { const s = await only(html('<p class=x>Hi</p><i class=y>Spin</i>', '@keyframes f{to{opacity:1}}@keyframes s{to{opacity:.2}}.x{opacity:0;animation:f 5s 1s forwards}.y{animation:s 1s infinite alternate}')); expect(find(s, 'x').styles.opacity).toBe('1'); expect(find(s, 'y').styles.opacity).toBe('1'); });
  test('a box that scrolls in place of the page is seen whole', async () => {
    const page = (n: number) => html(`<div class=app><nav class=nav>Menu</nav><main class=main><div style="height:${n}px">Start</div><h2 class=x>Far down</h2></main></div>`, 'body{margin:0}.app{position:fixed;inset:0;display:flex}.nav{width:100px}.main{flex:1;overflow-y:auto}'), [a, b] = await Promise.all([only(page(1500)), only(page(1700))]);
    const x = find(a, 'x'); expect(x.seen).toBe(true); expect(x.rect[1] + x.rect[3]).toBeLessThanOrEqual(a.height); expect(a.height).toBeLessThan(1700); expect(find(a, 'main').styles['overflow-y']).toBe('auto'); expect(find(a, 'main').styles.height).toBe(find(b, 'main').styles.height);
  });
  test('a page not made for phones is measured as it is in the picture', async () => { const s = await capture(browser, 'data:text/html,' + encodeURIComponent('<!doctype html><style>body{margin:0}.app{display:flex;height:100vh}main{flex:1;overflow-y:auto}</style><div class=app><nav>Menu</nav><main><div style="height:1600px"></div><p class=x>Down</p></main></div>'), 'mobile'); expect(find(s, 'x').seen).toBe(true); expect(s.height).toBeLessThan(1700); });
  test('data asked for while scrolling', async () => { const s = await look((q, r) => { if (q.url === '/slow') return void setTimeout(() => r.end('ready'), 700); r.writeHead(200, { 'content-type': 'text/html' }).end(html(`<p class=y>loading</p>${low}<script>addEventListener('scroll',()=>fetch('/slow').then(r=>r.text()).then(t=>{document.querySelector('.y').textContent=t}),{once:true})</script>`)); }); expect(find(s, 'y').text).toBe('ready'); });
  test('a connection that stays open does not hold it up for long', async () => { const t = performance.now(), s = await look((q, r) => { if (q.url === '/events') { r.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n'); return; } r.writeHead(200, { 'content-type': 'text/html' }).end(html('<p class=y>Hi</p><script>new EventSource("/events")</script>')); }); expect(find(s, 'y').text).toBe('Hi'); expect(performance.now() - t).toBeLessThan(8000); });
  test('pictures of dark mode', async () => {
    const svg = (c: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="${c}"/></svg>`, s = await look((q, r) => { if (q.url?.endsWith('.svg')) return void setTimeout(() => r.writeHead(200, { 'content-type': 'image/svg+xml' }).end(svg(q.url === '/dark.svg' ? 'red' : 'blue')), 400); r.writeHead(200, { 'content-type': 'text/html' }).end(html('<picture><source media="(prefers-color-scheme:dark)" srcset="/dark.svg"><img src="/day.svg" width=100 height=100></picture>', 'body{margin:0}')); });
    expect(s.dark).toBeDefined(); const p = s.dark!.pixels, at = (50 * p.w + 50) * 4; expect([...p.data.slice(at, at + 3)]).toEqual([255, 0, 0]);
  });
});
