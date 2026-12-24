import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('stopping it halfway is not "nothing broken"', { timeout: 30_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'lookdiff-cli-')), dir = join(root, 'app'), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true }); writeFileSync(join(dir, 'node_modules/.bin/vite'), '#!/usr/bin/env node\nsetInterval(()=>{},1e3)'); chmodSync(join(dir, 'node_modules/.bin/vite'), 0o755); writeFileSync(join(dir, '.gitignore'), 'node_modules'); writeFileSync(join(dir, 'package.json'), '{"devDependencies":{"vite":"1"}}'); git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x'); writeFileSync(join(dir, 'a.txt'), 'a');
  try { const kid = spawn(process.execPath, [new URL('../src/cli.ts', import.meta.url).pathname, '--no-open'], { cwd: dir, env: { ...process.env, XDG_CACHE_HOME: join(root, 'cache') } }), end = new Promise(r => kid.on('exit', r)); let out = ''; kid.stdout.on('data', d => { out += d; if (out.includes('Starting')) kid.kill('SIGINT'); }); expect(await end).toBe(130); } finally { rmSync(root, { recursive: true, force: true }); }
});
