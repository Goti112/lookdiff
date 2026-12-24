import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { capture, open } from '../src/capture.ts';
import { compare, group, noiseOf, unstable } from '../src/compare.ts';

let browser: Browser; const now = new Date('2026-01-15T12:00:00Z');
beforeAll(async () => { browser = await open(); }); afterAll(() => browser.close());
const shot = (body: string, css = '') => capture(browser, 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta name=viewport content="width=device-width"><style>body{font:16px Arial;margin:20px}${css}</style><body>${body}`), 'desktop', now);
const says = async (a: string, b: string, cssA = '', cssB = cssA) => { const [x, y] = await Promise.all([shot(a, cssA), shot(b, cssB)]); return compare(x, y).map(f => `${f.kind}: ${f.says}`); };
const list = (...items: string[]) => `<ul>${items.map(t => `<li class=item><b>${t}</b><p>Same words</p></li>`).join('')}</ul>`;

describe('lists', () => {
  test('taking one out marks only that one', async () => expect(await says(list('Ann', 'Bob', 'Cid', 'Dan'), list('Ann', 'Cid', 'Dan'))).toEqual([expect.stringMatching(/^removed: /)]));
  test('putting one in marks only that one', async () => expect(await says(list('Ann', 'Cid'), list('Ann', 'Bob', 'Cid'))).toEqual([expect.stringMatching(/^added: /)]));
  test('a changed text is a text change, not one gone and one new', async () => expect(await says(list('Ann', 'Bob'), list('Ann', 'Rob'))).toEqual([expect.stringMatching(/^text: “Rob”/)]));
});
describe('not a problem', () => {
  const page = '<p>First line of the page</p><p>Second line of the page</p>', menu = '<div style="position:absolute;top:0;left:0;width:400px;height:200px;background:#fff"><a href=#>Profile</a></div>';
  test('an opaque menu over text covers it: it is not an overlap', async () => { const r = await says(page, page + menu); expect(r).toHaveLength(1); expect(r[0]).toMatch(/^covered/); });
  test('a menu that was already there says nothing', async () => expect(await says(page + menu, page + menu)).toEqual([]));
  test('colours written as oklch are read well', async () => expect(await says('<p class=x>Hello there</p>', '<p class=x>Hello there</p>', '.x{color:oklch(0.2 0 0)}', '.x{color:oklch(0.3 0.1 250)}')).toEqual([expect.stringMatching(/^style: “Hello there” changed color/)]));
  test('white text over a photo is not unreadable', async () => expect(await says('<div class=h><h1>Hi</h1></div>', '<div class=h><h1>Hi</h1></div>', '.h{background:#222;color:#fff}', '.h{background:url("data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'><rect width=\'999\' height=\'999\' fill=\'black\'/></svg>");color:#fff}').then(r => r.filter(s => s.startsWith('unreadable')))).toEqual([]));
  test('text shortened with an ellipsis on purpose is not cut off', async () => expect((await says('<p class=x>A long sentence that will not fit</p>', '<p class=x>A long sentence that will not fit</p>', '', '.x{width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}')).filter(s => s.startsWith('cut'))).toEqual([]));
});
test('what varies between two pictures of the same page is ignored', async () => {
  const [a, a2, b] = await Promise.all([shot('<p>Served in 12 ms</p><p>Hello</p>'), shot('<p>Served in 34 ms</p><p>Hello</p>'), shot('<p>Served in 56 ms</p><p>Hello</p>')]); expect(compare(a, b)).toHaveLength(1); expect(compare(a, b, { a: unstable(a, a2), b: new Set() })).toEqual([]);
});
test('everything that varies is left out, also when it varies in the same way', async () => {
  const page = list('Ann', 'Bob', 'Cid', 'Dan'), css = 'li{font-size:12px;color:#a00}b{letter-spacing:2px}', [bare, dressed] = await Promise.all([shot(page), shot(page, css)]);
  expect(compare(bare, dressed)).not.toEqual([]); expect(compare(bare, dressed, noiseOf(bare, dressed, dressed, dressed))).toEqual([]); expect(compare(dressed, bare, noiseOf(dressed, bare, dressed, dressed))).toEqual([]);
});
test('no two entries say the same', async () => {
  const [a, b, c, d] = await Promise.all([shot('<p>One</p><p>Uno</p>'), shot('<p>One</p><p>Uno</p>', 'p{color:#fefefe}'), shot('<h2>Two</h2><h2>Dos</h2>', 'h2{color:#111}'), shot('<h2>Two</h2><h2>Dos</h2>', 'h2{color:#fdfdfd}')]);
  const e = group([{ page: '/', view: 'desktop', findings: compare(a, b) }, { page: '/b', view: 'desktop', findings: compare(c, d) }]); expect(e.map(x => x.title)).toEqual(['Text can’t be read']); expect(e[0].hits).toBe(2); expect(e[0].where.map(w => w.page)).toEqual(['/', '/b']);
});
test('the same cause in two pages is one entry', async () => {
  const [a, b] = await Promise.all([shot('<button class=btn>Buy</button>'), shot('<button class=btn>Buy</button>', '.btn{background:#080}')]), findings = compare(a, b); const e = group([{ page: '/', view: 'desktop', findings }, { page: '/cart', view: 'desktop', findings }]); expect(e).toHaveLength(1); expect(e[0].where).toHaveLength(2);
});
describe('pictures', () => {
  const draw = (a: string, b: string) => `<img width=180 height=180 src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90"><rect width="90" height="90" fill="${a}"/>${Array.from({ length: 22 }, (_, i) => `<rect y="${i * 4}" width="90" height="2" fill="${b}"/>`).join('')}</svg>'>`;
  test('one pushed down by half a pixel has not changed', async () => expect(await says(`<p class=x>Hi</p>${draw('navy', 'white')}`, `<p class=x>Hi</p>${draw('navy', 'white')}`, '.x{height:20px}', '.x{height:30.5px}')).toEqual([expect.stringMatching(/^style: “Hi”/)]));
  test('one with other colours has', async () => expect((await says(`<p class=x>Hi</p>${draw('navy', 'white')}`, `<p class=x>Hi</p>${draw('maroon', 'white')}`, '.x{height:20px}', '.x{height:30.5px}')).filter(s => s.startsWith('picture'))).toHaveLength(1));
});
describe('found on real apps', () => {
  const card = (w: (s: string) => string) => list('Ann', 'Bob', 'Cid').replace(/<p>Same words<\/p>/g, w('<p>Same words</p>'));
  test('a box around part of each card says nothing', async () => expect(await says(card(s => s), card(s => `<div class=box>${s}</div>`))).toEqual([]));
  test('a box around several things says nothing', async () => expect(await says(card(s => s + '<i>on</i>'), card(s => `<div class=box>${s}<i>on</i></div>`), 'i{display:block}')).toEqual([]));
  test('a margin that only moves what follows is told, once', async () => expect(await says('<h1>Title</h1><p>One</p><p>Two</p>', '<h1>Title</h1><p>One</p><p>Two</p>', 'h1{margin:0 0 10px}', 'h1{margin:0 0 50px}')).toEqual([expect.stringMatching(/^style: “Title” heading has more space/)]));
  test('a bar that was always fixed may end up over other text', async () => { const bar = '<nav style="position:fixed;top:300px;left:0;right:0">Home Search</nav>', p = '<p class=x>Top</p><p>Hello there</p>'; expect(await says(p + bar, p + bar, '.x{height:100px}', '.x{height:248px}')).toEqual([expect.stringMatching(/^style: “Top”/)]); });
});
test('a picture that passes under a fixed bar, or fades with its card, has not changed itself', async () => {
  const img = `<div class=card><img width=200 height=200 src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="navy"/></svg>'></div>`, page = `<p class=x>Top</p>${img}<nav style="position:fixed;top:300px;left:0;right:0;height:50px;background:#fff">Home</nav>`;
  expect(await says(page, page, '.x{height:300px}', '.x{height:100px}')).toEqual([expect.stringMatching(/^style: “Top”/)]); expect(await says(img, img, '', '.card{opacity:.4}')).toEqual([expect.stringMatching(/see-through/)]);
});
describe('found by a first user', () => {
  const canvas = (c: string, over = '') => `<canvas width=600 height=400></canvas>${over}<script>const x=document.querySelector('canvas').getContext('2d');x.fillStyle='${c}';x.fillRect(0,0,600,400)</script>`, over = '<div style="position:fixed;top:40px;left:40px">Menu</div>';
  test('what is drawn in a canvas, even with things in front', async () => { expect(await says(canvas('teal', over), canvas('sienna', over))).toEqual([expect.stringMatching(/^picture/)]); expect(await says(canvas('teal', over), canvas('teal', over))).toEqual([]); });
  test('two canvases one on top of the other, as games do, are one entry', async () => { const two = (c: string) => canvas(c).replaceAll('<canvas', '<canvas style="position:fixed;inset:0"').replace('<script>', '<canvas width=600 height=400 style="position:fixed;inset:0"></canvas><script>'); expect(await says(two('teal'), two('sienna'))).toHaveLength(1); });
  test('an error thrown later by a timer', async () => expect(await says('<p>One</p>', '<p>One</p><script>setTimeout(() => { throw new Error("late") }, 1200)</script>')).toEqual(['error: Your code has an error']));
  test('an error in the code is told as that, and nothing else', async () => { const r = await says('<p>One</p><p>Two</p>', '<p>One</p><script>throw new Error("boom")</script>'); expect(r).toEqual(['error: Your code has an error']); });
  test('a bar fixed to the bottom that covers the end of the page', async () => { const p = '<p style="height:1500px">Long</p><footer>Made by us</footer><nav style="position:fixed;bottom:0;left:0;right:0;height:60px;background:#fff">Home</nav>'; expect(await says(p, p, 'footer{padding-bottom:80px}', 'footer{padding-bottom:0}')).toEqual([expect.stringMatching(/^covered: “Made by us” is covered by the fixed bar/)]); });
  test('dark mode is looked at too', async () => { const css = (c: string) => `:root{--ink:#111}@media(prefers-color-scheme:dark){:root{--ink:${c}}body{background:#111}}p{color:var(--ink)}`, [a, b] = await Promise.all([shot('<p>Hello</p>', css('#eee')), shot('<p>Hello</p>', css('#222'))]); expect(compare(a, b)).toEqual([]); expect(compare(a.dark!, b.dark!).map(f => f.kind)).toEqual(['unreadable']); });
  test('one colour variable is one entry', async () => expect(await says('<h1>A</h1><p class=x>B</p><b>C</b>', '<h1>A</h1><p class=x>B</p><b>C</b>', 'h1,b{color:#123456}.x{border:2px solid #123456}', 'h1,b{color:#654321}.x{border:2px solid #654321}')).toHaveLength(1));
  test('something far down a long page is seen', async () => { const p = '<p style="height:12000px">Long</p><h2 class=x>End</h2>'; const [a, b] = await Promise.all([shot(p), shot(p, '.x{color:red}')]); const [f] = compare(a, b); expect(f.spots[0].after[1]).toBeLessThan(b.height); });
  test('the title counts only the pages where it is broken', async () => { const [a, b, c, d] = await Promise.all([shot('<h1>Hi</h1>'), shot('<h1>Hi</h1>', 'h1{font-size:90px;white-space:nowrap}'), shot('<h1>A much longer title than the other one</h1>'), shot('<h1>A much longer title than the other one</h1>', 'h1{font-size:90px;white-space:nowrap}')]); const [e, ...more] = group([{ page: '/', view: 'desktop', findings: compare(a, b) }, { page: '/long', view: 'desktop', findings: compare(c, d) }]); expect(more).toEqual([]); expect(e.hits).toBe(1); expect(e.where[0].page).toBe('/long'); expect(e.kind).toBe('sideways'); });
});
describe('where each thing was', () => {
  const spots = async (a: string, b: string, css = '') => { const [x, y] = await Promise.all([shot(a), shot(b, css)]); return compare(x, y); }, page = '<h1>Title</h1><p class=x>Some words here</p><p>The end</p>';
  test('what moves says how far, and its surroundings stay', async () => { const [f] = await spots(page, page, '.x{margin-top:60px}'); expect(f.says).toMatch(/moved 3\d px down$/); expect(f.spots[0].shift).toBe(0); });
  test('what is pushed from above says by how much', async () => { const f = (await spots(page, '<div style="height:100px;background:red">New</div>' + page, '.x{color:red}')).find(f => f.kind === 'style')!; expect(f.spots[0].shift).toBeGreaterThanOrEqual(100); expect(f.spots[0].after[1] - f.spots[0].before[1]).toBeCloseTo(f.spots[0].shift, 0); expect(f.says).toMatch(/changed color$/); });
  test('something new in the flow makes room, a layer on top does not', async () => { expect((await spots(page, page.replace('<p class=x>', '<p>One more</p><p class=x>')))[0].spots[0].pushes).toBe(true); expect((await spots(page, page.replace('<p class=x>', '<p style="position:absolute;top:60px">One more</p><p class=x>')))[0].spots[0].pushes).toBe(false); });
  test('bare text is marked by its words, not by its box', async () => { const [f] = await spots(page, page, '.x{color:red}'); expect(f.spots[0].after[2]).toBeLessThan(200); const [g] = await spots(page, page, '.x{background:red}'); expect(g.spots[0].after[2]).toBeGreaterThan(1000); });
});
test('something new is seen even when it sits outside the box that holds it', async () => {
  const box = (s: string) => `<div style="position:relative;width:200px;height:40px">Box${s}</div><p>After</p>`, tip = '<span style="position:absolute;left:400px;top:200px;background:gold">New here</span>';
  expect(await says(box(''), box(tip))).toEqual([expect.stringMatching(/^added: “New here” is new/)]); expect(await says(box(tip), box(''))).toEqual([expect.stringMatching(/^removed: “New here” is gone/)]);
});
