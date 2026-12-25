import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { open } from '../src/capture.ts';
import type * as Logins from '../src/login.ts';
import { html, site } from './helpers.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'lookdiff-window-')), never = new Promise(() => {}); let lib: typeof Logins;
beforeAll(async () => { process.env.XDG_CACHE_HOME = join(ROOT, 'other'); lib = await import('../src/login.ts'); }); afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Logs in by itself, but only in the window: the pictures are taken without one. */
const APP = `#!/usr/bin/env node
const fs=require('fs');require('http').createServer((q,r)=>{const inside=/session=ann/.test(q.headers.cookie||''),window=!/Headless/.test(q.headers['user-agent']||''),send=b=>r.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta name=viewport content="width=device-width"><style>'+fs.readFileSync('style.css')+'</style>'+b);
if(q.url==='/login')return send('<h1>Log in</h1>'+(window?'<script>document.cookie="session=ann;path=/";location="/"</script>':''));if(q.url!=='/')return r.writeHead(404).end();if(!inside)return r.writeHead(302,{location:'/login'}).end();if(window)fs.writeFileSync(process.env.INSIDE,'');send('<h1>Hello Ann</h1>')}).listen(+process.argv[process.argv.indexOf('--port')+1],'localhost')`;

// They open windows, so on your own computer they only run if you ask for it: WINDOW=1 npm test
describe.skipIf(!process.env.CI && !process.env.WINDOW)('the window to log in', { timeout: 90_000 }, () => {
  test('from logging in to the private page compared', async () => {
    const dir = join(ROOT, 'app'), inside = join(ROOT, 'inside'), cache = join(ROOT, 'cache'), put = (f: string, text: string) => writeFileSync(join(dir, f), text), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
    mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true }); put('node_modules/.bin/vite', APP); chmodSync(join(dir, 'node_modules/.bin/vite'), 0o755); put('package.json', '{"name":"app","devDependencies":{"vite":"1"}}'); put('.gitignore', 'node_modules'); put('style.css', 'h1{color:#000}'); git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x'); put('style.css', 'h1{color:red}');
    // Python gives it a real terminal, which --login asks for.
    const kid = spawn('python3', ['-c', 'import pty,sys;pty.spawn(sys.argv[1:])', process.execPath, new URL('../src/cli.ts', import.meta.url).pathname, '--login', '--no-open'], { cwd: dir, env: { ...process.env, XDG_CACHE_HOME: cache, INSIDE: inside, NO_COLOR: '1' } }), end = new Promise(r => kid.on('exit', r)); let out = '', pressed = false; kid.stdout.on('data', d => { out += d; });
    try {
      for (const t = Date.now(); !out.includes('Report at') && Date.now() - t < 80_000 && kid.exitCode === null; await new Promise(r => setTimeout(r, 100))) if (!pressed && existsSync(inside)) { pressed = true; kid.stdin.write('\n'); }
      expect(out).toContain('Logged in.'); expect(out).toContain('“Hello Ann” heading changed color'); expect(readdirSync(join(cache, 'lookdiff')).filter(f => f.startsWith('login-'))).toHaveLength(1);
    } finally { kid.stdin.write('\x03'); await Promise.race([end, new Promise(r => setTimeout(r, 5000))]); kid.kill('SIGKILL'); }
  });
});

describe('closing that window', { timeout: 40_000 }, () => {
  const closes = async (loads: number) => {
    const s = await site((_, r) => { r.writeHead(200, { 'content-type': 'text/html' }).write(html('<h1>Log in</h1>')); setTimeout(() => r.end(), loads); }), browser = await open();
    try { const asked = lib.ask(s.url, never, async () => browser), late = new Promise((_, no) => setTimeout(() => no(new Error('still waiting')), 15_000)); setTimeout(() => void browser.contexts()[0].pages()[0].close(), 1500); await expect(Promise.race([asked, late])).rejects.toThrow('The window was closed'); } finally { s.close(); await browser.close(); }
  };
  test('before saying that you are in', () => closes(0));
  test('while the page is still loading', () => closes(6000));
});
