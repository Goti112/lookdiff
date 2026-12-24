import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** Something the person can fix: shown without a stack. */
export class Problem extends Error { hint: string; code: number; constructor(message: string, hint = '', code = 2) { super(message); this.hint = hint; this.code = code; } }

const git = (cwd: string, args: string[], env = {}, input?: string) => execFileSync('git', args, { cwd, input, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env }, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
const names = (text: string) => text.split('\0').filter(Boolean);
/** Built or downloaded: never needed to start the app. */
const HEAVY = /^(node_modules|\.next|\.git|dist|build|out|coverage|\.turbo|\.vercel|\.cache|\.output|\.svelte-kit|\.nuxt|\.vite|test-results|playwright-report|\.DS_Store|\.idea|\.claude)$|\.(log|tsbuildinfo)$/;

/** Folders right below this one that lookdiff could work with. */
function appsIn(dir: string): string[] {
  try { return readdirSync(dir).filter(d => { try { const p = JSON.parse(readFileSync(join(dir, d, 'package.json'), 'utf8')), deps = { ...p.dependencies, ...p.devDependencies }; return existsSync(join(dir, d, '.git')) && (deps.next || deps.vite); } catch { return false; } }); } catch { return []; }
}

export interface Project { dir: string; name: string; framework: 'next' | 'vite'; flags: string[]; commit: string; short: string; prefix: string; warnings: string[] }

export function inspect(from: string, base: string, evenIfClean = false): Project {
  // Like git, it works from any folder inside the app.
  let dir = from; for (let d = from; ; d = dirname(d)) { if (existsSync(join(d, 'package.json'))) { dir = d; break; } if (existsSync(join(d, '.git')) || d === dirname(d)) break; }
  let prefix: string, commit: string;
  try { prefix = git(dir, ['rev-parse', '--show-prefix']).trim(); } catch { const apps = appsIn(dir); throw new Problem('This folder is not in a git repository.', apps.length ? `Go into one of your projects first, for example:\n${apps.slice(0, 4).map(d => `  cd ${/^[\w.-]+$/.test(d) ? d : `'${d}'`}`).join('\n')}\nThen run lookdiff again.` : 'Run lookdiff inside your project: it compares your changes with a commit.'); }
  try { commit = git(dir, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).trim(); } catch { throw new Problem(base === 'HEAD' ? 'There are no commits yet.' : `There is no commit called ${base}.`, base === 'HEAD' ? 'Commit once, and lookdiff will compare what you do next.' : 'Check it with: git log --oneline'); }
  if (!existsSync(join(dir, 'package.json'))) throw new Problem('There is no package.json here.', 'Run lookdiff in the folder of your web app.');
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), deps = (p: Record<string, object>) => ({ ...p.dependencies, ...p.devDependencies }) as Record<string, string>, framework = deps(pkg).next ? 'next' : deps(pkg).vite ? 'vite' : undefined;
  if (!framework) throw new Problem('lookdiff works with Next.js and Vite apps, and this package.json has neither.', pkg.workspaces ? 'In a monorepo, run it in the folder of the app.' : '');
  if (!existsSync(join(dir, 'node_modules', '.bin', framework))) throw new Problem('The dependencies are not installed.', 'Install them first, for example with: npm install');
  const changed = names(git(dir, ['diff', '--name-only', '-z', commit, '--', '.'])).concat(names(git(dir, ['ls-files', '-oz', '--exclude-standard'])));
  if (!changed.length && !evenIfClean) throw new Problem(base === 'HEAD' ? 'Nothing has changed since the last commit.' : `Nothing has changed since ${base}.`, 'To see what the last commit changed, run: lookdiff --base HEAD~1', 0);
  const warnings: string[] = []; let old = pkg; try { old = JSON.parse(git(dir, ['show', `${commit}:${prefix}package.json`])); } catch { throw new Problem(`This app did not exist in ${base === 'HEAD' ? 'the last commit' : base}.`, 'Commit it once, and lookdiff will compare what you do next.'); }
  if (JSON.stringify(deps(old)) !== JSON.stringify(deps(pkg))) warnings.push('The dependencies have changed. Both versions run with the ones installed now.');
  if (changed.some(f => /(^|\/)(migrations|drizzle|prisma)\//.test(f))) warnings.push('There are database changes. Both versions use the same database, so the old one may fail.');
  // The app starts with the flags of its own dev script, without those about address and port.
  const script: string = pkg.scripts?.dev ?? '', words = (new RegExp(`(?:^|[\\s/])${framework}(?:\\s+dev)?(?=\\s|$)([^&|;]*)`).exec(script)?.[1] ?? '').trim().split(/\s+/).filter(Boolean), flags: string[] = [];
  for (let i = 0; i < words.length; i++) { if (/^(-p|-H|--port|--host|--hostname|--open|--strictPort)$/.test(words[i])) { if (words[i + 1] && !words[i + 1].startsWith('-')) i++; } else if (!/^(--(port|host|hostname|open)=|\$)/.test(words[i])) flags.push(words[i]); }
  return { dir, name: pkg.name || basename(dir), framework, flags, commit, short: commit.slice(0, 7), prefix, warnings };
}

const HOME = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'lookdiff'), RUN = join(HOME, `run-${process.pid}`), kids = new Set<ChildProcess>();
const kill = (kid: ChildProcess) => { kids.delete(kid); try { process.kill(-kid.pid!, 'SIGKILL'); } catch { /* already gone */ } };
/** Stops what was started and deletes the copies. Safe to call twice. */
export function cleanUp() { for (const k of [...kids]) kill(k); rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
export function prepare() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  for (const d of readdirSync(HOME)) { const pid = +(/^run-(\d+)$/.exec(d)?.[1] ?? 0); if (!pid) continue; try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') rmSync(join(HOME, d), { recursive: true, force: true }); } }
  mkdirSync(RUN, { mode: 0o700 });
}

/** A copy that takes no time or room where the disk can do that, and a normal one where it cannot. */
function clone(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  try { execFileSync('cp', process.platform === 'darwin' ? ['-Rc', from, to] : ['-a', '--reflink=auto', from, to], { stdio: 'ignore' }); } catch { rmSync(to, { recursive: true, force: true }); cpSync(from, to, { recursive: true, verbatimSymlinks: true }); }
}

export type Side = 'before' | 'after';
export class Copy {
  readonly dir: string; url = ''; private kid?: ChildProcess; private log = ''; private seen = new Map<string, string>(); private p: Project; private side: Side;
  constructor(p: Project, side: Side) {
    this.p = p; this.side = side; const root = join(RUN, side); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); this.dir = join(root, p.prefix); mkdirSync(this.dir, { recursive: true });
    if (side === 'before') {
      // Through an index of its own: the repository is only read.
      const env = { GIT_INDEX_FILE: join(RUN, 'index') }; git(p.dir, ['read-tree', p.commit], env); git(p.dir, ['checkout-index', '-z', '--stdin', '-q', `--prefix=${root}/`], env, git(p.dir, ['ls-files', '-z', '--', '.'], env));
    } else this.sync();
    clone(join(p.dir, 'node_modules'), join(this.dir, 'node_modules')); for (const d of ['.vite', '.cache']) rmSync(join(this.dir, 'node_modules', d), { recursive: true, force: true });
    // Settings and generated code that git ignores, which the app may need to start.
    for (const f of names(git(p.dir, ['ls-files', '-oiz', '--exclude-standard', '--directory', '--', '.']))) { const path = f.replace(/\/$/, ''); if (!path.split('/').some(s => HEAVY.test(s)) && !existsSync(join(this.dir, path))) clone(join(p.dir, path), join(this.dir, path)); }
  }
  /** Brings over what has changed in the project. Says which files. */
  sync(): string[] {
    const now = new Map<string, string>(), out: string[] = []; const env = readdirSync(this.p.dir).filter(f => /^\.env(\.|$)/.test(f));
    for (const f of new Set([...names(git(this.p.dir, ['ls-files', '-coz', '--exclude-standard', '--', '.'])), ...env])) { let s; try { s = statSync(join(this.p.dir, f)); } catch { continue; } if (!s.isFile()) continue; const mark = `${s.mtimeMs}:${s.size}`; now.set(f, mark); if (this.seen.get(f) !== mark) { cpSync(join(this.p.dir, f), join(this.dir, f), { recursive: true }); out.push(f); } }
    for (const f of this.seen.keys()) if (!now.has(f)) { rmSync(join(this.dir, f), { force: true }); out.push(f); } this.seen = now; return out;
  }
  stop() { if (this.kid) kill(this.kid); }
  async start() {
    const port = await new Promise<number>(r => { const s = createServer().listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => r(port)); }); }), next = this.p.framework === 'next'; this.log = '';
    const kid = this.kid = spawn(join(this.dir, 'node_modules', '.bin', this.p.framework), next ? ['dev', ...this.p.flags, '-p', `${port}`] : [...this.p.flags, '--port', `${port}`, '--strictPort', '--host', 'localhost'], { cwd: this.dir, detached: true, env: { ...process.env, PORT: `${port}`, BROWSER: 'none', NEXT_TELEMETRY_DISABLED: '1', FORCE_COLOR: '0' } }); kids.add(kid);
    let dead = false; kid.on('error', () => { dead = true; }); kid.on('exit', () => { dead = true; }); for (const s of [kid.stdout!, kid.stderr!]) s.on('data', d => { this.log = (this.log + d).slice(-20_000); }); this.url = `http://localhost:${port}`;
    for (const t = Date.now(); Date.now() - t < 120_000;) { try { await fetch(this.url, { signal: AbortSignal.timeout(100_000) }); return; } catch { if (dead) break; await new Promise(r => setTimeout(r, 150)); } }
    throw new Problem(`${this.side === 'before' ? 'The version in the commit' : 'The app with your changes'} does not start.`, this.tail());
  }
  // eslint-disable-next-line no-control-regex
  tail() { return this.log.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').split('\n').filter(l => l.trim()).slice(-14).join('\n').replaceAll(this.dir, '.'); }
}
