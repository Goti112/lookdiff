import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { capture, open } from '../src/capture.ts';
import { compare } from '../src/compare.ts';
import { html } from './helpers.ts';

// Changes anyone would see, which must never end in "Everything looks the same".
let browser: Browser; const now = new Date('2026-01-15T12:00:00Z');
beforeAll(async () => { browser = await open(); }); afterAll(() => browser.close());
const shot = (page: string) => capture(browser, 'data:text/html;charset=utf-8,' + encodeURIComponent(page), 'desktop', now);
const says = async (a: string, b: string) => { const [x, y] = await Promise.all([shot(a), shot(b)]); return compare(x, y).map(f => `${f.kind}: ${f.says}`); };

describe.concurrent('styles', { timeout: 30_000 }, () => {
  const p = '<p>Before it</p><p class=x>Some words here</p><p>After it</p>';
  for (const css of ['rotate:3deg', 'scale:1.5', 'translate:30px 0', 'outline:4px solid red', 'text-shadow:0 0 6px red', 'clip-path:inset(0 90% 0 0)', 'text-indent:40px', 'word-spacing:20px', 'box-shadow:0 0 0 4px red'])
    test(css, async () => expect(await says(html(p, '.x{width:300px}'), html(p, `.x{width:300px;${css}}`))).toEqual([expect.stringMatching(/^style: “Some words here”/)]));
  for (const [css, more] of [['background-size:10px 10px', 'background-image:linear-gradient(red,blue)'], ['background-position:20px 9px', 'background-image:linear-gradient(red,blue);background-size:40px 18px'], ['text-decoration-color:red', 'text-decoration:underline 4px blue']])
    test(css, async () => expect(await says(html(p, `.x{${more}}`), html(p, `.x{${more};${css}}`))).toEqual([expect.stringMatching(/^style: “Some words here”/)]));
  test('something lookdiff has no name for is still told', async () => expect(await says(html('<ul><li>One</li><li>Two</li></ul>'), html('<ul><li>One</li><li>Two</li></ul>', 'li::marker{color:red;font-size:40px;line-height:0}'))).not.toEqual([]));
  test('the background of the whole page', async () => expect(await says(html('<p>Hello</p>', 'html{background:#fff}'), html('<p>Hello</p>', 'html{background:#f00}'))).toEqual([expect.stringMatching(/^style: .*changed color/)]));
  test('the background around a body that has its own', async () => expect(await says(html('<p>Hello</p>', 'html{background:#fff}body{background:#eee}'), html('<p>Hello</p>', 'html{background:#f00}body{background:#eee}'))).toHaveLength(1));
  test('a centred bar at the bottom stays centred, and does not count as changed when the page grows', async () => {
    const page = (h: number) => html(`<p class=t style="height:${h}px">Long</p><nav style="position:fixed;bottom:0;left:50%;translate:-50% 0;width:200px;height:40px;background:#fff">Home</nav>`), [a, b] = await Promise.all([shot(page(1500)), shot(page(1700))]);
    expect(a.els.find(e => e.tag === 'nav')!.rect[0]).toBe(540); expect(compare(a, b).map(f => f.name)).toEqual(['“Long”']);
  });
});
describe.concurrent('form fields', { timeout: 30_000 }, () => {
  test('a placeholder', async () => expect(await says(html('<input placeholder="Your email">'), html('<input placeholder="Your name">'))).toEqual([expect.stringMatching(/^text: /)]));
  test('a placeholder that lost its value is broken', async () => expect(await says(html('<input placeholder="Your email">'), html('<input placeholder="undefined">'))).toEqual([expect.stringMatching(/^junk: /)]));
  test('a value', async () => expect(await says(html('<input type=submit value="Buy it">'), html('<input type=submit value="Sell">'))).not.toEqual([]));
  test('the chosen option', async () => expect(await says(html('<select><option selected>One<option>Two</select>'), html('<select><option>One<option selected>Two</select>'))).toEqual([expect.stringMatching(/^text: /)]));
  test('a ticked box', async () => expect(await says(html('<input type=checkbox>'), html('<input type=checkbox checked>'))).toHaveLength(1));
  test('what a frame shows', async () => expect(await says(html('<iframe srcdoc="<body bgcolor=red>"></iframe>'), html('<iframe srcdoc="<body bgcolor=blue>"></iframe>'))).toEqual([expect.stringMatching(/^picture: /)]));
});
describe.concurrent('told for what it is', { timeout: 30_000 }, () => {
  const layer = (css: string, inside = '') => `<p class=t>Hello</p><div class=over style="position:absolute;top:0;left:0;width:300px;height:200px;pointer-events:none;${css}">${inside}</div>`;
  test('a slightly darker card', async () => expect(await says(html('<div class=c>Card</div>', '.c{height:300px;background:#fff}'), html('<div class=c>Card</div>', '.c{height:300px;background:#f3f4f6}'))).toEqual([expect.stringMatching(/^style: .*changed color/)]));
  test('a slightly darker border', async () => expect(await says(html('<div class=c>Card</div>', '.c{border:4px solid #e5e7eb}'), html('<div class=c>Card</div>', '.c{border:4px solid #d1d5db}'))).toEqual([expect.stringMatching(/^style: .*changed color/)]));
  test('a layer that hides text but lets clicks through', async () => expect(await says(html('<p class=t>Hello</p>'), html(layer('background:#080')))).toEqual([expect.stringMatching(/^covered: /)]));
  for (const css of ['background:linear-gradient(transparent,#0001)', 'background:#080;opacity:.1']) test(`a layer one can see through covers nothing: ${css}`, async () => expect((await says(html('<p class=t>Hello</p>'), html(layer(css)))).filter(s => s.startsWith('covered'))).toEqual([]));
  test('what is inside a closed question cannot be seen', async () => {
    const faq = (open = '') => `<details ${open}><summary>One?</summary><p>Yes, it is</p></details><details><summary>Two?</summary><p>No</p></details>`; const s = await shot(html(faq())); expect(s.els.filter(e => e.tag === 'p').map(e => e.seen)).toEqual([false, false]);
    expect((await shot(html(faq('open')))).els.filter(e => e.tag === 'p').map(e => e.seen)).toEqual([true, false]); expect(await says(html('<h1>Questions</h1>'), html('<h1>Questions</h1>' + faq()))).not.toContainEqual(expect.stringMatching(/^overlap/));
  });
  test('a border color counts only where there is a border', async () => { const p = '<h1>Title</h1><div class=card>Card</div>', css = (c: string) => `*{border-color:${c}}.card{border:2px solid ${c}}`; expect(await says(html(p, css('#dadfe3')), html(p, css('#b0b6bb')))).toEqual([expect.stringMatching(/^style: “Card” changed color/)]); });
  for (const [css, words] of [['letter-spacing:3px', 'has more space between letters'], ['line-height:3', 'has more space between lines']]) test(css, async () => expect(await says(html('<p class=x>Some words</p>', '.x{line-height:1.2}'), html('<p class=x>Some words</p>', `.x{line-height:1.2;${css}}`))).toEqual([expect.stringContaining(words)]));
  test('pictures without color', async () => { const img = `<p>Hi</p><img width=90 height=90 src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"><rect width="90" height="90" fill="red"/></svg>'>`; expect(await says(html(img), html(img, 'img{filter:grayscale(1)}'))).toEqual([expect.stringMatching(/^style: image/)]); });
  test('the color of a placeholder', async () => expect(await says(html('<input placeholder=Email>'), html('<input placeholder=Email>', 'input::placeholder{color:red}'))).toEqual([expect.stringMatching(/^style: “Email” field changed color/)]));
  test('the color of a placeholder that is not on show', async () => expect(await says(html('<h1>A</h1><input placeholder=Email value=me>'), html('<h1>B</h1><input placeholder=Email value=me>', 'input::placeholder{color:red}'))).toHaveLength(1));
  test('the bullets of a list', async () => expect(await says(html('<ul><li>One</li></ul>'), html('<ul><li>One</li></ul>', 'li::marker{color:red}'))).toEqual([expect.stringMatching(/^style: “One” changed color/)]));
  test('a list that gets its bullets', async () => expect(await says(html('<ul><li>One</li><li>Two</li></ul>', 'ul{list-style:none}'), html('<ul><li>One</li><li>Two</li></ul>'))).toEqual([expect.stringMatching(/^style: .*other marks/)]));
  test('the end of a very long text', async () => { const p = (end: string, h: string) => html(`<h1>${h}</h1><p>${'word '.repeat(1200)}${end}</p>`); expect(await says(p('old tail', 'A'), p('new words', 'B'))).toHaveLength(2); });
  test('the size of what CSS adds', async () => { const p = (w: number) => html('<p>Words</p><div class=c>Card</div>', `.c::before{content:"";display:block;width:${w}px;height:20px;background:red}`); expect(await says(p(50), p(90))).toEqual([expect.stringMatching(/^style: “Card”/)]); });
  test('what CSS adds is not told when only its box grows', async () => { const p = (w: number) => html('<div class=o><div class=c>Card</div></div>', `.o{width:${w}px}.c::before{content:"";display:block;height:20px;background:red}`), [a, b] = await Promise.all([shot(p(300)), shot(p(400))]); expect(compare(a, b).map(f => f.changes.map(c => c.prop).join())).toEqual(['width']); });
  const wide = `<img width=200 height=50 src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><rect width="200" height="50" fill="navy"/></svg>'>`;
  for (const css of ['padding:30px', 'padding:30px;box-sizing:content-box;border:9px solid', 'transform:rotate(90deg);margin:90px 0']) test(`an image is not stretched by ${css}`, async () => expect((await says(html(wide), html(wide, `img{${css}}`))).filter(s => s.startsWith('stretched'))).toEqual([]));
  test('an image that is stretched', async () => expect(await says(html(wide), html(wide, 'img{height:150px}'))).toEqual([expect.stringMatching(/^stretched/)]));
});
describe.concurrent('more than one thing at once', { timeout: 30_000 }, () => {
  test('other words in another color are both told', async () => { const p = (t: string) => `<p>Alpha</p><p>Beta</p><p>Price ${t}</p>`, r = await says(html(p('10')), html(p('99'), 'p{color:red}')); expect(r).toHaveLength(2); expect(r).toContainEqual(expect.stringMatching(/^text: “Price 99”/)); expect(r).toContainEqual(expect.stringMatching(/^style: .*color/)); });
  test('a picture at the very end of the page', async () => { const p = (c: string) => html(`<p>Words</p><div style="height:1000.3px"></div><svg width=200 height=200 style="display:block"><rect width=200 height=200 fill=${c} /></svg>`, `body{margin:0}p{color:${c}}`); expect(await says(p('red'), p('blue'))).toContainEqual(expect.stringMatching(/image/)); });
});
describe.concurrent('in a small box that scrolls, out of sight', { timeout: 30_000 }, () => {
  const rows = (l: string[]) => `<h1>Title</h1><div class=box>${l.map(t => `<div class="row r${t}">Row ${t}</div>`).join('')}</div><p>After</p>`, css = '.box{height:100px;width:300px;overflow:auto}.row{height:40px}', ten = [...'abcdefghij'];
  test('a style', async () => expect(await says(html(rows(ten), css), html(rows(ten), css + '.rj{color:red}'))).toEqual([expect.stringMatching(/^style: “Row j” changed color/)]));
  test('a text', async () => expect(await says(html(rows(ten), css), html(rows(ten).replace('>Row j', '>Line j'), css))).toEqual([expect.stringMatching(/^text: “Line j”/)]));
  test('one more', async () => expect(await says(html(rows(ten), css), html(rows([...ten, 'k']), css))).toEqual([expect.stringMatching(/^added: “Row k”/)]));
  test('one less', async () => expect(await says(html(rows(ten), css), html(rows(ten.slice(0, 9)), css))).toEqual([expect.stringMatching(/^removed: “Row j”/)]));
  test('at the side', async () => { const c = '.box{display:flex;width:300px;overflow-x:auto}.row{flex:0 0 200px}'; expect(await says(html(rows(ten), c), html(rows(ten), c + '.rj{background:red}'))).toEqual([expect.stringMatching(/^style: “Row j” changed color/)]); });
  test('the report points at the box', async () => { const [a, b] = await Promise.all([shot(html(rows(ten), css)), shot(html(rows(ten), css + '.rj{color:red}'))]), [f] = compare(a, b), box = b.els.find(e => e.cls.includes('box'))!.rect; expect(f.spots[0].after).toEqual(box); });
  test('nothing changed, only pushed', async () => expect(await says(html(rows(ten), css + 'h1{margin:0 0 10px}'), html(rows(ten), css + 'h1{margin:0 0 50px}'))).toEqual([expect.stringMatching(/^style: “Title”/)]));
});
describe.concurrent('web components', { timeout: 30_000 }, () => {
  const card = (inside: string, light = '') => html(`<x-card>${light}</x-card><script>customElements.define('x-card',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'}).innerHTML=${JSON.stringify(inside)}}})</script>`);
  test('their text', async () => expect(await says(card('<p>Shadow red</p>'), card('<p>Shadow blue</p>'))).toEqual([expect.stringMatching(/^text: “Shadow blue”/)]));
  test('their styles', async () => expect(await says(card('<style>p{color:red}</style><p>Shadow</p>'), card('<style>p{color:blue}</style><p>Shadow</p>'))).toEqual([expect.stringMatching(/^style: “Shadow” changed color/)]));
  test('text that can no longer be read', async () => expect(await says(card('<p>Shadow</p>'), card('<style>p{color:#fff}</style><p>Shadow</p>'))).toEqual([expect.stringMatching(/^unreadable: /)]));
  test('a button with something on top', async () => { const top = '<div style="position:absolute;inset:0;height:300px;background:#080"></div>'; expect(await says(card('<button>Buy</button>'), card('<button>Buy</button>' + top))).toEqual([expect.stringMatching(/^covered: /)]); });
  test('light words on a dark card of theirs can be read', async () => { const [s] = [await shot(card('<div style="background:#000"><slot></slot></div>', '<b style="color:#fff">One</b>'))]; expect(s.els.find(e => e.tag === 'b')!.contrast).toBeGreaterThan(20); expect(s.els.find(e => e.tag === 'b')!.under).toBeUndefined(); });
  test('what is put into them is told once', async () => expect(await says(card('<div><slot></slot></div>', '<b>One</b>'), card('<div><slot></slot></div>', '<b>Two</b>'))).toEqual([expect.stringMatching(/^text: “Two”/)]));
});
