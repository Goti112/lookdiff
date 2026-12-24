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
