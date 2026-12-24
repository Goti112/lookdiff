import { createServer } from 'node:http';
import { expect, test } from 'vitest';
import { capture, open } from '../src/capture.ts';

test('waits for pictures that only load when scrolled to', async () => {
  const server = createServer((q, r) => { if (q.url === '/slow.svg') setTimeout(() => r.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="red"/></svg>'), 900); else r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><body style="margin:0"><div style="height:5000px"></div><img loading=lazy decoding=async width=100 height=100 src=/slow.svg>'); }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const browser = await open(); try { const s = await capture(browser, `http://127.0.0.1:${(server.address() as { port: number }).port}/`, 'desktop'), at = (5050 * s.pixels.w + 50) * 4; expect([...s.pixels.data.slice(at, at + 3)]).toEqual([255, 0, 0]); } finally { await browser.close(); server.close(); }
});

test('looks at the app afresh every time, and sends nothing to it', async () => {
  let n = 0; const sent: string[] = [], server = createServer((q, r) => { if (q.method !== 'GET') { sent.push(q.url!); r.end(); } else r.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><p>Visit ${++n}</p><script>fetch('/save',{method:'POST'}).catch(()=>{});navigator.sendBeacon('/track','x')</script>`); }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const browser = await open(), url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`, outside = new Map(), now = new Date(); try { const a = await capture(browser, url, 'desktop', now, outside), b = await capture(browser, url, 'desktop', now, outside); expect(a.els.map(e => e.text).join()).not.toBe(b.els.map(e => e.text).join()); expect(outside.size).toBe(0); expect(sent).toEqual([]); } finally { await browser.close(); server.close(); }
});
test('says where an error of Next is, apart from what it says', async () => {
  const browser = await open(), dialog = '<div data-nextjs-dialog><p id="nextjs__container_errors_desc">broken on purpose</p><div><span>src/app/search/page.tsx</span> <span>(69:32)</span></div></div>'; try { const s = await capture(browser, 'data:text/html,' + encodeURIComponent(`<!doctype html><p>x</p><nextjs-portal></nextjs-portal><script>document.querySelector('nextjs-portal').attachShadow({mode:'open'}).innerHTML=${JSON.stringify(dialog)}</script>`), 'desktop'); expect(s.error).toBe('broken on purpose\nsrc/app/search/page.tsx (69:32)'); } finally { await browser.close(); }
});
