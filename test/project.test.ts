import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

const ROOT = mkdtempSync(join(tmpdir(), 'lookdiff-test-')); let lib: typeof import('../src/project.ts'), dir = '', n = 0;
const put = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }, git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
/** Stands in for Vite: answers with its settings, the libraries it finds and its page. A plugin that says "bad" stops it. */
const VITE = `#!/usr/bin/env node
const fs=require('fs'),read=f=>{try{return fs.readFileSync(f,'utf8')}catch{return '-'}};if(read('plugin.js')==='bad'){console.error('bad plugin');process.exit(1)}
const env=read('.env.local'),lib=read('node_modules/lib/index.js');require('http').createServer((q,r)=>q.url==='/die'?process.exit(1):r.end([env,lib,read('page.txt')].join('|'))).listen(+process.argv[process.argv.indexOf('--port')+1],'localhost');`;
const ask = async (c: { url: string }) => (await fetch(c.url)).text();

beforeAll(async () => { process.env.XDG_CACHE_HOME = join(ROOT, 'cache'); lib = await import('../src/project.ts'); lib.prepare(); });
afterAll(() => { lib.cleanUp(); rmSync(ROOT, { recursive: true, force: true }); });
beforeEach(() => {
  dir = join(ROOT, `app${n++}`); put('package.json', JSON.stringify({ name: 'app', devDependencies: { vite: '1' } })); put('.gitignore', 'node_modules\n.env.local\n'); put('page.txt', 'old'); put('real/a.txt', 'a'); put('.env.local', 'one');
  put('node_modules/.bin/vite', VITE); chmodSync(join(dir, 'node_modules/.bin/vite'), 0o755); symlinkSync('real', join(dir, 'linked')); git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x'); put('page.txt', 'new');
});
const copies = () => { const p = lib.inspect(dir, 'HEAD'); return { before: new lib.Copy(p, 'before'), after: new lib.Copy(p, 'after') }; };

test('folders that are links are in both copies, as links', () => { const { before, after } = copies(); for (const c of [before, after]) { expect(readFileSync(join(c.dir, 'linked/a.txt'), 'utf8')).toBe('a'); expect(lstatSync(join(c.dir, 'linked')).isSymbolicLink()).toBe(true); } });
test('a link to something outside the app works in both copies', () => {
  mkdirSync(join(ROOT, 'shared'), { recursive: true }); writeFileSync(join(ROOT, 'shared/s.txt'), 's'); symlinkSync('../shared', join(dir, 'out')); symlinkSync('../shared/s.txt', join(dir, 'out.txt')); git('add', '.'); git('commit', '-qm', 'y'); put('page.txt', 'newer');
  const { before, after } = copies(); for (const c of [before, after]) { expect(readFileSync(join(c.dir, 'out/s.txt'), 'utf8')).toBe('s'); expect(readFileSync(join(c.dir, 'out.txt'), 'utf8')).toBe('s'); }
});
test('a link that becomes a file does not write through it', () => { const { after } = copies(); rmSync(join(dir, 'linked')); put('linked', 'now a file'); after.sync(); expect(readFileSync(join(after.dir, 'linked'), 'utf8')).toBe('now a file'); expect(readFileSync(join(after.dir, 'real/a.txt'), 'utf8')).toBe('a'); });
test('dependencies that are a link to another folder are never touched', () => {
  const store = join(ROOT, `store${n}`); mkdirSync(store); execFileSync('mv', [join(dir, 'node_modules'), join(store, 'nm')]); mkdirSync(join(store, 'nm/.vite')); writeFileSync(join(store, 'nm/.vite/x'), 'x'); symlinkSync(join(store, 'nm'), join(dir, 'node_modules'));
  const { before, after } = copies(); expect(existsSync(join(store, 'nm/.vite/x'))).toBe(true); for (const c of [before, after]) { expect(lstatSync(join(c.dir, 'node_modules')).isSymbolicLink()).toBe(false); expect(existsSync(join(c.dir, 'node_modules/.bin/vite'))).toBe(true); expect(existsSync(join(c.dir, 'node_modules/.vite'))).toBe(false); }
});
test('settings that git no longer ignores stay in both copies', () => { const { before, after } = copies(); put('.gitignore', 'node_modules\n'); for (let n = 0; n < 2; n++) { for (const c of [before, after]) { if (c === after) c.sync(); (c as unknown as { configure(): boolean }).configure(); } expect(readFileSync(join(after.dir, '.env.local'), 'utf8')).toBe('one'); expect(readFileSync(join(before.dir, '.env.local'), 'utf8')).toBe('one'); } });
test('a folder that becomes a file, and back', () => { const { after } = copies(), a = join(after.dir, 'real'); rmSync(join(dir, 'real'), { recursive: true }); put('real', 'file'); after.sync(); expect(readFileSync(a, 'utf8')).toBe('file'); rmSync(join(dir, 'real')); put('real/a.txt', 'again'); after.sync(); expect(readFileSync(join(a, 'a.txt'), 'utf8')).toBe('again'); });
test('a folder left by an earlier run is not in the way', () => { const { after } = copies(); put('page.txt', 'x'); lib.prepare(); expect(existsSync(after.dir)).toBe(false); });
test('knows which commit a copy is of', () => { const { before } = copies(), first = lib.inspect(dir, 'HEAD').commit; git('commit', '-qam', 'z'); expect(before.commit).toBe(first); expect(lib.inspect(dir, 'HEAD', true).commit).not.toBe(first); });
test('the flags for https are left out, and nothing else', () => { const flags = (dev: string) => { put('package.json', JSON.stringify({ name: 'app', scripts: { dev }, dependencies: { next: '1' } })); put('node_modules/.bin/next', ''); return lib.inspect(dir, 'HEAD').flags; }; expect(flags('next dev --experimental-https --turbopack')).toEqual(['--turbopack']); expect(flags('next dev --experimental-https web')).toEqual(['web']); expect(flags('next dev --experimental-https-key ./k.pem --experimental-https-cert=./c.pem --experimental-https-ca ./ca.pem --turbopack')).toEqual(['--turbopack']); });
test('dependencies kept outside the app, as pnpm does in a monorepo, are told apart', () => { mkdirSync(join(ROOT, 'store/vite'), { recursive: true }); symlinkSync(join(ROOT, 'store/vite'), join(dir, 'node_modules/vite')); expect(() => lib.inspect(dir, 'HEAD')).toThrow(/monorepo/); });
test('code made again by a tool reaches both versions', { timeout: 60_000 }, async () => {
  put('.gitignore', 'node_modules\n.env.local\ngen\n'); put('gen/deep/client.js', '1'); put('node_modules/.prisma/client/index.js', '1'); const { before, after } = copies(), all = () => [before, after].map(c => readFileSync(join(c.dir, 'gen/deep/client.js'), 'utf8') + readFileSync(join(c.dir, 'node_modules/.prisma/client/index.js'), 'utf8')); await Promise.all([before.start(), after.start()]);
  try { expect(all()).toEqual(['11', '11']); put('gen/deep/client.js', 'two'); expect(await Promise.all([before.refresh(), after.refresh()])).toEqual([true, true]); expect(all()).toEqual(['two1', 'two1']); put('node_modules/.prisma/client/index.js', 'two'); await Promise.all([before.refresh(), after.refresh()]); expect(all()).toEqual(['twotwo', 'twotwo']); expect(await Promise.all([before.refresh(), after.refresh()])).toEqual([false, false]); } finally { before.stop(); after.stop(); }
});
test('settings written in the dev script', () => {
  const read = (dev: string) => { put('package.json', JSON.stringify({ name: 'app', scripts: { dev }, devDependencies: { vite: '1' } })); return lib.inspect(dir, 'HEAD'); };
  expect(read('cross-env VITE_A=http://x:1 VITE_B="two words" vite --mode one')).toMatchObject({ env: { VITE_A: 'http://x:1', VITE_B: 'two words' }, flags: ['--mode', 'one'], warnings: [] });
  expect(read('tsc && A=1 PORT=3000 npx vite').env).toEqual({ A: '1' }); expect(read('vite')).toMatchObject({ env: {}, warnings: [] }); expect(read('dotenv -e .env.dev -- vite').warnings.join()).toContain('dotenv');
});
test('a new dev script is used when checking again', { timeout: 30_000 }, async () => {
  const script = (dev: string) => { put('package.json', JSON.stringify({ name: 'app', scripts: { dev }, devDependencies: { vite: '1' } })); return lib.inspect(dir, 'HEAD'); }; put('node_modules/.bin/vite', `#!/usr/bin/env node\nrequire('http').createServer((q,r)=>r.end(process.env.X+process.argv.slice(2,4).join())).listen(+process.argv[process.argv.indexOf('--port')+1],'localhost')`);
  const c = new lib.Copy(script('X=1 vite --mode one'), 'after'); await c.start(); try { expect(await ask(c)).toBe('1--mode,one'); expect(await c.refresh(script('X=2 vite --mode two'))).toBe(true); expect(await ask(c)).toBe('2--mode,two'); } finally { c.stop(); }
});
test('an app that sends its home page round again with a cookie has started', { timeout: 10_000 }, async () => {
  put('node_modules/.bin/vite', `#!/usr/bin/env node\nrequire('http').createServer((q,r)=>r.writeHead(302,{location:'/'}).end()).listen(+process.argv[process.argv.indexOf('--port')+1],'localhost')`); const { after } = copies(); try { await after.start(); } finally { after.stop(); }
});
test('an app that only answers over https', { timeout: 30_000 }, async () => {
  const key = join(ROOT, 'k.pem'), cert = join(ROOT, 'c.pem'); execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', '/CN=localhost', '-days', '2'], { stdio: 'pipe' });
  put('node_modules/.bin/vite', `#!/usr/bin/env node\nconst fs=require('fs');require('https').createServer({key:fs.readFileSync('${key}'),cert:fs.readFileSync('${cert}')},(q,r)=>r.writeHead(200,{'content-type':'text/html'}).end('<p>Safe</p>')).listen(+process.argv[process.argv.indexOf('--port')+1],'localhost')`);
  const { after } = copies(), { capture, open } = await import('../src/capture.ts'); await after.start(); const browser = await open(); try { expect(after.url).toMatch(/^https:/); expect((await capture(browser, after.url + '/', 'desktop')).els.at(-1)!.text).toBe('Safe'); } finally { after.stop(); await browser.close(); }
});
test('checking again brings over settings and dependencies to both versions, and revives a dead one', { timeout: 60_000 }, async () => {
  const { before, after } = copies(), both = () => Promise.all([ask(before), ask(after)]), refresh = () => Promise.all([before.refresh(), after.refresh()]); await Promise.all([before.start(), after.start()]);
  try {
    expect(await both()).toEqual(['one|-|old', 'one|-|new']);
    put('.env.local', 'two!'); expect(await refresh()).toEqual([true, true]); expect(await both()).toEqual(['two!|-|old', 'two!|-|new']);
    put('node_modules/lib/index.js', 'lib'); put('package.json', JSON.stringify({ name: 'app', dependencies: { lib: '1' }, devDependencies: { vite: '1' } })); expect(await refresh()).toEqual([true, true]); expect(await both()).toEqual(['two!|lib|old', 'two!|lib|new']);
    put('page.txt', 'newest'); expect(await refresh()).toEqual([false, false]); expect(await both()).toEqual(['two!|lib|old', 'two!|lib|newest']);
    await fetch(after.url + '/die').catch(() => {}); await new Promise(r => setTimeout(r, 200)); put('plugin.js', 'bad'); await expect(after.refresh()).rejects.toThrow('does not start'); put('plugin.js', 'good'); expect(await after.refresh()).toBe(true); expect(await ask(after)).toBe('two!|lib|newest');
    rmSync(join(dir, '.env.local')); await refresh(); expect(await both()).toEqual(['-|lib|old', '-|lib|newest']);
  } finally { before.stop(); after.stop(); }
});
