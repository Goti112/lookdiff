import type { RequestListener } from 'node:http';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { open } from '../src/capture.ts';
import type { Copy } from '../src/project.ts';
import { Session } from '../src/session.ts';
import { check, html, site, titles } from './helpers.ts';

let browser: Browser; beforeAll(async () => { browser = await open(); }); afterAll(() => browser.close());
const says = (code: number, body: string): RequestListener => (_, r) => { r.writeHead(code, { 'content-type': 'text/html' }).end(body); };

describe.concurrent('a whole check', { timeout: 60_000 }, () => {
  test('a page that had an error and works again', async () => expect(titles(await check(browser, { '/': html('<p>Hi</p><script>throw new Error("boom")</script>') }, { '/': html('<p>Hi</p>') }))).toEqual(['added: This page works again']));

  test('one mistake told in two ways is one entry', async () => { const bad = (t: string) => html(`<p>Hi</p><script>throw new Error(${JSON.stringify(t)})</script>`), r = await check(browser, { '/': html('<p>Hi</p>'), '/b': html('<p>Hi</p>') }, { '/': bad('Expression expected\nexpected./app/about/page.js (1:81)'), '/b': bad('Error: ./app/about/page.js:1:81\nExpression expected') }, { pages: ['/', '/b'] }); expect(r.entries).toHaveLength(1); });

  const night = '@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}', p = '<p>Hello</p>';
  test('dark mode taken out', async () => { const r = await check(browser, { '/': html(p, night) }, { '/': html(p) }); expect(r.entries.flatMap(e => e.where.map(w => w.view))).toEqual(['dark']); });
  test('dark mode put in', async () => { const r = await check(browser, { '/': html(p) }, { '/': html(p, night) }); expect(r.entries.flatMap(e => e.where.map(w => w.view))).toEqual(['dark']); });

  test('a change is kept when the second look fails', async () => {
    // The first two visits are the first look, on desktop and on mobile.
    let visits = 0; const after: RequestListener = (_, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(html(p + (++visits > 2 ? '<script>throw new Error("flaky")</script>' : ''), 'p{color:red}')); };
    const r = await check(browser, { '/': html(p) }, after); expect(titles(r)).toEqual(['style: “Hello” changed color']); expect(r.notes.join()).toContain('flaky');
  });

  test('an error only the first time is not an error', async () => {
    let visits = 0; const after: RequestListener = (_, r) => { const first = ++visits <= 2; r.writeHead(first ? 500 : 200, { 'content-type': 'text/html' }).end(html(first ? 'Oops' : p, first ? '' : 'p{color:red}')); };
    const r = await check(browser, { '/': html(p) }, after); expect(titles(r)).toEqual(['style: “Hello” changed color']); expect(r.notes.join()).toContain('only sometimes');
  });
  test('new data between two checks is not a change of the code', async () => {
    let posts = ['One']; const page = (css = ''): RequestListener => (_, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(html(`<h1>Posts</h1>${posts.map(t => `<p>${t}</p>`).join('')}`, css)); }, [a, b] = await Promise.all([site(page()), site(page('h1{color:red}'))]), session = new Session({ browsers: [browser], before: a as unknown as Copy, after: b as unknown as Copy, pages: ['/'], max: 5, say: () => {} });
    try { const one = ['style: “Posts” heading changed color']; expect(titles(await session.check())).toEqual(one); posts = ['Zero', 'One', 'Two']; expect(titles(await session.check())).toEqual(one); expect(titles(await session.check())).toEqual(one); } finally { a.close(); b.close(); }
  });
  test('a page that leads to another site is not followed', async () => {
    const out = await site({ '/signin': html(`${p}<a href=/lost>Lost</a>`) }), pages: RequestListener = (q, r) => { if (q.url === '/login') r.writeHead(302, { location: out.url + '/signin' }).end(); else r.writeHead(q.url === '/' ? 200 : 404, { 'content-type': 'text/html' }).end(html('<a href=/login>Log in</a>')); };
    try { const r = await check(browser, pages, pages, {}); expect(r.pages).toEqual(['/']); expect(r.notes).toEqual([`/login leads to another site (${new URL(out.url).host}), so it was not compared`]); const asked = await check(browser, pages, pages, { pages: ['/', '/login'] }); expect(asked.failed.map(f => f.page)).toEqual(['/login']); } finally { out.close(); }
  });
  test('a page asked for that does not exist was not looked at', async () => { const pages = { '/': html(p) }, r = await check(browser, pages, pages, { pages: ['/', '/princing'] }); expect(r.pages).toEqual(['/']); expect(r.failed.map(f => f.page)).toEqual(['/princing']); });
  for (const [name, headers] of [['the usual address', { 'access-control-allow-origin': 'http://localhost:5173' }], ['no one', {}]] as const) test(`data from another site that allows only ${name}`, async () => {
    const api = await site((_, r) => { r.writeHead(200, headers).end('data'); }), page = { '/': html(`<p>Wait</p><script>fetch('${api.url}/d',{credentials:'include'}).then(r=>r.text()).then(t=>{document.querySelector('p').textContent=t})</script>`) };
    try { const r = await check(browser, page, page); expect(r.failed).toEqual([]); expect(titles(r)).toEqual([]); } finally { api.close(); }
  });

  test('nothing goes out through a socket either', async () => {
    const got: string[] = [], { createServer } = await import('node:net'), server = createServer(s => { got.push('open'); s.on('error', () => {}); s.destroy(); }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
    const page = { '/': html(`<p>Wait</p><script>const w=new WebSocket('ws://127.0.0.1:${(server.address() as { port: number }).port}');w.onopen=()=>w.send('INSERT')</script>`) }; try { const r = await check(browser, page, page); expect(r.failed).toEqual([]); expect(got).toEqual([]); } finally { server.close(); }
  });
  test('a background from the app itself has not changed', async () => {
    const page = (t: string): RequestListener => (q, r) => { if (q.url === '/bg.svg') r.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="teal"/></svg>'); else r.writeHead(200, { 'content-type': 'text/html' }).end(html(`<div class=hero><h1>${t}</h1></div>`, '.hero,.hero::after{background:url(/bg.svg)}.hero::after{content:"x"}')); };
    expect(titles(await check(browser, page('Welcome'), page('Goodbye')))).toEqual(['text: “Goodbye” heading: the text changed']);
  });
  test('what is there only on some visits was not taken out', async () => { let visits = 0; const ad = '<a href="#">Banner ad</a>', after: RequestListener = (_, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(html(p + (++visits > 2 ? ad : ''))); }; expect(titles(await check(browser, { '/': html(p + ad) }, after))).toEqual([]); });
  test('two pictures that the server puts in any order are not a change', async () => {
    const box = (c: string) => `<img width=200 height=200 style="display:block" src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${c}"/></svg>'>`, page = (turns: boolean[]): RequestListener => { let n = 0; return (_, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(html((turns[n++] ?? true) ? box('red') + box('blue') : box('blue') + box('red'))); }; };
    // desktop, mobile, and then the looks that confirm: the first of them happens to agree with what was seen.
    expect(titles(await check(browser, page([true, true]), page([false, false, false, false])))).toEqual([]);
  });
  for (const code of [404, 500]) test(`an error that turns into a ${code} does not work again`, async () => { const r = await check(browser, { '/': html('<p>Hi</p><script>throw new Error("boom")</script>') }, says(code, 'No')); expect(r.entries.map(e => e.broken)).toEqual([true]); });
  test('a link to a download is not a page', async () => {
    const pages: RequestListener = (q, r) => { if (q.url === '/export') r.writeHead(200, { 'content-disposition': 'attachment; filename=x.csv', 'content-type': 'text/csv' }).end('a,b'); else r.writeHead(200, { 'content-type': 'text/html' }).end(html('<a href=/export>Export</a>')); };
    const r = await check(browser, pages, pages, {}); expect(r.pages).toEqual(['/']); expect(r.failed).toEqual([]); expect(r.notes.join()).toContain('/export'); expect((await check(browser, pages, pages, { pages: ['/', '/export'] })).failed.map(f => `${f.page} ${f.view}`)).toEqual(['/export desktop', '/export mobile']); expect((await check(browser, { '/': html(p) }, (_, r) => r.writeHead(200, { 'content-disposition': 'attachment' }).end('x'))).failed.length).toBeGreaterThan(0);
  });
  test('another site is asked again after an error, and once for each kind of question', async () => {
    let up = false; const cdn = await site((q, r) => { if (q.url === '/lib') r.writeHead(302, { location: '/lib@1/a.css' }).end(); else if (q.url === '/lib@1/a.css') r.writeHead(200, { 'content-type': 'text/css' }).end('@import "./b.css";'); else if (q.url === '/lib@1/b.css') r.writeHead(200, { 'content-type': 'text/css' }).end('i{font-size:30px}'); else if (q.url === '/x.css') r.writeHead(up ? 200 : 503, { 'content-type': 'text/css' }).end('p{font-size:40px}'); else r.writeHead(200).end(q.headers.accept); });
    const page = { '/': html(`<link rel=stylesheet href="${cdn.url}/x.css"><link rel=stylesheet href="${cdn.url}/lib"><p>Hello</p><i>i</i><b></b><script>for(const a of ['text/one','text/two'])fetch('${cdn.url}/d',{headers:{accept:a}}).then(r=>r.text()).then(t=>{const u=document.createElement('u');u.textContent=t;document.body.append(u)})</script>`) }, [a, b] = await Promise.all([site(page), site(page)]);
    const session = new Session({ browsers: [browser], before: a as unknown as Copy, after: b as unknown as Copy, pages: ['/'], max: 5, say: () => {} }), els = () => (session as unknown as { old: Map<string, { els: { tag: string; text: string; styles: Record<string, string> }[] }> }).old.get('/ desktop')!.els;
    try { await session.check(); up = true; expect(titles(await session.check())).toEqual([]); expect(els().find(e => e.tag === 'p')!.styles['font-size']).toBe('40px'); expect(els().find(e => e.tag === 'i')!.styles['font-size']).toBe('30px'); expect(els().filter(e => e.tag === 'u').map(e => e.text).sort()).toEqual(['text/one', 'text/two']); } finally { for (const s of [a, b, cdn]) s.close(); }
  });

  for (const code of [500, 401]) test(`a page that answers ${code} in both versions was not looked at`, async () => { const r = await check(browser, says(code, 'No'), says(code, 'No')); expect(r.failed.map(f => f.view)).toEqual(['desktop', 'mobile']); expect(r.failed[0].why).toContain(`${code}`); });

  test('a home page that does not exist says what to do', async () => { await expect(check(browser, {}, {}, {})).rejects.toMatchObject({ message: '/ does not exist.', hint: expect.stringContaining('--pages') }); });

  test('an address with a query is that page', async () => { const r = await check(browser, { '/s?q=1': html(p), '/s': html(p) }, { '/s?q=1': html(p, 'p{color:red}'), '/s': html(p) }, { pages: ['/s?q=1'] }); expect(r.pages).toEqual(['/s?q=1']); expect(r.entries).toHaveLength(1); });
  test('an address with accents is not a redirect', async () => { const pages = { '/caf%C3%A9': html(p) }; expect((await check(browser, pages, pages, { pages: ['/café'] })).pages).toEqual(['/café']); });

  test('says how many pages were left out, wherever their links were', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'], pages = { '/': html(names.map(n => `<a href=/${n}>${n}</a>`).join(' ')), ...Object.fromEntries(names.map(n => [`/${n}`, html(p)])) }, r = await check(browser, pages, pages, { max: 5 }); expect(r.pages).toHaveLength(5); expect(r.more).toBe(3);
  });

  describe('what lookdiff itself blocks is not an error of the app', () => {
    const send = (js: string, css = '') => ({ '/': html(`${p}<script>${js}</script>`, css) });
    for (const js of [`fetch('/t',{method:'POST'})`, `fetch(new Request('/t',{method:'PUT'}))`, `(async()=>{try{await fetch('/t',{method:'POST'})}catch(e){throw new Error('Could not save',{cause:e})}})()`])
      test(js, async () => { const r = await check(browser, send(js), send(js, 'p{color:red}')); expect(r.failed).toEqual([]); expect(titles(r)).toEqual(['style: “Hello” changed color']); });
    test('but another failure is', async () => { const js = `fetch('/t',{method:'POST'});fetch('http://127.0.0.1:1/x')`; expect((await check(browser, send(js), send(js))).failed[0]?.why).toContain('Failed to fetch'); });
  });

  test('data from another site reaches both versions', async () => {
    const api = await site((q, r) => { r.writeHead(200, { 'content-type': 'text/plain', ...(q.headers.origin ? { 'access-control-allow-origin': q.headers.origin } : {}) }).end('data'); }), page = { '/': html(`<p>Wait</p><script>fetch('${api.url}/d').then(r=>r.text()).catch(e=>'Error '+e.message).then(t=>{document.querySelector('p').textContent=t})</script>`) };
    try { const r = await check(browser, page, page); expect(titles(r)).toEqual([]); expect(r.failed).toEqual([]); } finally { api.close(); }
  });

  test('a download that failed once is tried again on the next check, in both versions', async () => {
    let up = false; const cdn = await site((q, r) => { if (!up) q.socket.destroy(); else r.writeHead(200, { 'content-type': 'text/css' }).end('p{color:red;font-size:40px}'); }), page = { '/': html(`<link rel=stylesheet href="${cdn.url}/x.css">${p}`) }, [a, b] = await Promise.all([site(page), site(page)]);
    const got: string[] = [], session = new Session({ browsers: [browser], before: a as unknown as Copy, after: b as unknown as Copy, pages: ['/'], max: 5, say: () => {} });
    try { await session.check(); up = true; got.push(...titles(await session.check())); const old = (session as unknown as { old: Map<string, { els: { tag: string; styles: Record<string, string> }[] }> }).old; expect(old.get('/ desktop')!.els.find(e => e.tag === 'p')!.styles['font-size']).toBe('40px'); expect(got).toEqual([]); } finally { for (const s of [a, b, cdn]) s.close(); }
  });
});
