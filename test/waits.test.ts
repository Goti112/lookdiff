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
  test('and is still there for the picture in dark mode', async () => { const s = await only(html(low + watch(`e.target.style.opacity=e.isIntersecting?1:0`), '.x{opacity:0}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}')); expect(find(s, 'x').seen).toBe(true); expect(find(s.dark!, 'x').seen).toBe(true); });
  test('what goes with the scroll is as if it did not, in every picture', async () => {
    const page = html(low.replace('</p>', '</p><b class=y>Next</b>'), '@keyframes r{from{opacity:0;translate:0 40px}}@keyframes s{from{opacity:0}50%{opacity:1}to{opacity:0}}.x,.y{display:block;animation:r linear both;animation-timeline:view()}.y{animation-name:s}'), all = await Promise.all(Array.from({ length: 6 }, () => only(page)));
    for (const s of all) for (const t of [s, s.dark]) if (t) for (const c of ['x', 'y']) expect([find(t, c).styles.opacity, find(t, c).seen]).toEqual(['1', true]); expect(all.filter(s => s.dark)).toEqual([]);
  });
  // The dev server does this when it has compiled another page.
  test.each([['in the light', '(prefers-color-scheme:light)'], ['in dark mode', '(prefers-color-scheme:dark)']])('what comes into sight is there too when the page loads again %s', async (_, scheme) => {
    let loads = 0; const page = html(low + watch(`e.target.style.opacity=e.isIntersecting?1:0`) + `<script>const again=()=>{if(LOADS===1)location.reload()};if(matchMedia('${scheme}').matches&&${scheme.includes('light')})addEventListener('scroll',()=>{if(scrollY===0)again()});else matchMedia('${scheme}').addEventListener('change',e=>{if(e.matches)again()})</script>`, '.x{opacity:0}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}');
    const s = await look((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(q.url === '/' ? page.replace('LOADS', String(++loads)) : ''); }); expect(loads).toBeGreaterThan(1); expect(find(s, 'x').seen).toBe(true); expect(find(s.dark!, 'x').seen).toBe(true);
  });
  test('a page that loads itself again all the time is still seen', async () => { const s = await only(html('<p class=x>Live</p><script>setTimeout(()=>location.reload(),2000)</script>')); expect(find(s, 'x').seen).toBe(true); });
  test('what fades in from code', async () => { const s = await only(html(low + watch(`if(e.isIntersecting)e.target.animate([{opacity:0},{opacity:1}],{duration:5000,fill:'both'})`), '.x{opacity:0}')); expect(find(s, 'x').styles.opacity).toBe('1'); });
  test('what moves in frame by frame', async () => { const s = await only(html(low + watch(`if(e.isIntersecting){let n=0;const f=()=>{e.target.style.opacity=++n/40;if(n<40)requestAnimationFrame(f)};f()}`), '.x{opacity:0}')); expect(find(s, 'x').styles.opacity).toBe('1'); });
  test('a header that changes when the page is scrolled is as at the top', async () => { const s = await only(html(`<i class=top>Top</i><h1 class=h>Head</h1>${low}<script>new IntersectionObserver(l=>{document.querySelector('.h').textContent=l.at(-1).isIntersecting?'Head':'Small'}).observe(document.querySelector('.top'))</script>`)); expect(find(s, 'h').text).toBe('Head'); });
  test('what fades in from CSS', async () => { const s = await only(html('<p class=x>Hi</p><i class=y>Spin</i>', '@keyframes f{to{opacity:1}}@keyframes s{to{opacity:.2}}.x{opacity:0;animation:f 5s 1s forwards}.y{animation:s 1s infinite alternate}')); expect(find(s, 'x').styles.opacity).toBe('1'); expect(find(s, 'y').styles.opacity).toBe('1'); });
  test('a box that scrolls in place of the page is seen whole', async () => {
    const page = (n: number) => html(`<div class=app><nav class=nav>Menu</nav><main class=main><div style="height:${n}px">Start</div><h2 class=x>Far down</h2></main></div>`, 'body{margin:0}.app{position:fixed;inset:0;display:flex}.nav{width:100px}.main{flex:1;overflow-y:auto}'), [a, b] = await Promise.all([only(page(1500)), only(page(1700))]);
    const x = find(a, 'x'); expect(x.seen).toBe(true); expect(x.rect[1] + x.rect[3]).toBeLessThanOrEqual(a.height); expect(a.height).toBeLessThan(1700); expect(find(a, 'main').styles['overflow-y']).toBe('auto'); expect(find(a, 'main').styles.height).toBe(find(b, 'main').styles.height);
  });
  test('a page not made for phones is measured as it is in the picture', async () => { const s = await capture(browser, 'data:text/html,' + encodeURIComponent('<!doctype html><style>body{margin:0}.app{display:flex;height:100vh}main{flex:1;overflow-y:auto}</style><div class=app><nav>Menu</nav><main><div style="height:1600px"></div><p class=x>Down</p></main></div>'), 'mobile'); expect(find(s, 'x').seen).toBe(true); expect(s.height).toBeLessThan(1700); });
  test('what the AOS library hides again on the way up', async () => { const s = await only(html(low.replace('class=x', 'class=x data-aos="fade-up"') + '<script>addEventListener("scroll",()=>{const e=document.querySelector(".x");e.classList.toggle("aos-animate",e.getBoundingClientRect().top<innerHeight)})</script>', '[data-aos^=fade]{opacity:0;transform:translate3d(0,100px,0)}[data-aos].aos-animate{opacity:1;transform:none}')); expect(find(s, 'x').seen).toBe(true); expect(find(s, 'x').styles.transform).toBe('none'); });
  test('data asked for while scrolling', async () => { const s = await look((q, r) => { if (q.url === '/slow') return void setTimeout(() => r.end('ready'), 700); r.writeHead(200, { 'content-type': 'text/html' }).end(html(`<p class=y>loading</p>${low}<script>addEventListener('scroll',()=>fetch('/slow').then(r=>r.text()).then(t=>{document.querySelector('.y').textContent=t}),{once:true})</script>`)); }); expect(find(s, 'y').text).toBe('ready'); });
  test('a connection that stays open does not hold it up for long', async () => { const t = performance.now(), s = await look((q, r) => { if (q.url === '/events') { r.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n'); return; } r.writeHead(200, { 'content-type': 'text/html' }).end(html('<p class=y>Hi</p><script>new EventSource("/events")</script>')); }); expect(find(s, 'y').text).toBe('Hi'); expect(performance.now() - t).toBeLessThan(8000); });
  test('pictures of dark mode', async () => {
    const svg = (c: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="${c}"/></svg>`, s = await look((q, r) => { if (q.url?.endsWith('.svg')) return void setTimeout(() => r.writeHead(200, { 'content-type': 'image/svg+xml' }).end(svg(q.url === '/dark.svg' ? 'red' : 'blue')), 400); r.writeHead(200, { 'content-type': 'text/html' }).end(html('<picture><source media="(prefers-color-scheme:dark)" srcset="/dark.svg"><img src="/day.svg" width=100 height=100></picture>', 'body{margin:0}')); });
    expect(s.dark).toBeDefined(); const p = s.dark!.pixels, at = (50 * p.w + 50) * 4; expect([...p.data.slice(at, at + 3)]).toEqual([255, 0, 0]);
  });
});
