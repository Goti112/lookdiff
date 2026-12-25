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
});
