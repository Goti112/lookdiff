import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { get } from 'node:http';
import { get as getSafe } from 'node:https';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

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

export interface Project { dir: string; name: string; framework: 'next' | 'vite'; flags: string[]; /** Set in the dev script. */ env: Record<string, string>; commit: string; short: string; prefix: string; warnings: string[] }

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
  const real = (...path: string[]) => { try { return realpathSync(join(dir, 'node_modules', ...path)); } catch { return ''; } }, home = real(framework);
  if (home && !home.startsWith(real() + '/')) throw new Problem('lookdiff does not work with this kind of monorepo yet.', `The dependencies of this app are kept outside its folder, as pnpm does in a workspace:\n  ${home}\nThe copies lookdiff makes hold only the folder of the app.`);
  const changed = names(git(dir, ['diff', '--name-only', '-z', commit, '--', '.'])).concat(names(git(dir, ['ls-files', '-oz', '--exclude-standard'])));
  if (!changed.length && !evenIfClean) throw new Problem(base === 'HEAD' ? 'Nothing has changed since the last commit.' : `Nothing has changed since ${base}.`, 'To see what the last commit changed, run: lookdiff --base HEAD~1', 0);
  const warnings: string[] = []; let old = pkg; try { old = JSON.parse(git(dir, ['show', `${commit}:${prefix}package.json`])); } catch { throw new Problem(`This app did not exist in ${base === 'HEAD' ? 'the last commit' : base}.`, 'Commit it once, and lookdiff will compare what you do next.'); }
  if (JSON.stringify(deps(old)) !== JSON.stringify(deps(pkg))) warnings.push('The dependencies have changed. Both versions run with the ones installed now.');
  if (changed.some(f => /(^|\/)(migrations|drizzle|prisma)\//.test(f))) warnings.push('There are database changes. Both versions use the same database, so the old one may fail.');
  // The app starts with the flags of its own dev script, without those about address, port and https.
  const script: string = pkg.scripts?.dev ?? '', words = (new RegExp(`(?:^|[\\s/])${framework}(?:\\s+dev)?(?=\\s|$)([^&|;]*)`).exec(script)?.[1] ?? '').trim().split(/\s+/).filter(Boolean), flags: string[] = [];
  for (let i = 0; i < words.length; i++) { if (/^(-p|-H|--port|--host|--hostname|--open|--strictPort|--experimental-https-(key|cert|ca))$/.test(words[i])) { if (words[i + 1] && !words[i + 1].startsWith('-')) i++; } else if (!/^(--(port|host|hostname|open|experimental-https-\w+)=|--experimental-https$|\$)/.test(words[i])) flags.push(words[i]); }
  // What comes before it there: settings, or something else that lookdiff does not run.
  const env: Record<string, string> = {}, head = script.slice(0, new RegExp(`(?:^|[\\s/])${framework}(?:\\s|$)`).exec(script)?.index ?? 0).split(/&&|\|\||[;|]/).pop()!, other: string[] = [];
  for (const w of head.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? []) { const [, k, v] = /^([A-Za-z_]\w*)=(.*)$/.exec(w) ?? []; if (k) { if (k !== 'PORT' && !v.includes('$')) env[k] = v.replace(/["']/g, ''); } else if (!/^(cross-env(-shell)?|env|npx|bunx?|--bun|pnpm|yarn|exec|run|x)$|node_modules/.test(w)) other.push(w); }
  if (other.length) warnings.push(`The dev script starts with “${other[0]}”, which lookdiff leaves out: what it sets may be missing.`);
  return { dir, name: pkg.name || basename(dir), framework, flags, env, commit, short: commit.slice(0, 7), prefix, warnings };
}

export const HOME = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'lookdiff'); const RUN = join(HOME, `run-${process.pid}`), kids = new Set<ChildProcess>();
const kill = (kid: ChildProcess) => { kids.delete(kid); try { process.kill(-kid.pid!, 'SIGKILL'); } catch { /* already gone */ } };
/** Stops what was started and deletes the copies. Safe to call twice. */
export function cleanUp() { for (const k of [...kids]) kill(k); rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
export function prepare() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  for (const d of readdirSync(HOME)) { const pid = +(/^run-(\d+)$/.exec(d)?.[1] ?? 0); if (!pid) continue; try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') rmSync(join(HOME, d), { recursive: true, force: true }); } }
  rmSync(RUN, { recursive: true, force: true }); mkdirSync(RUN, { mode: 0o700 }); // one from an earlier run may have had the same number
}

/** A copy that takes no time or room where the disk can do that, and a normal one where it cannot. */
function clone(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  try { execFileSync('cp', process.platform === 'darwin' ? ['-Rc', from, to] : ['-a', '--reflink=auto', from, to], { stdio: 'ignore' }); } catch { rmSync(to, { recursive: true, force: true }); cpSync(from, to, { recursive: true, verbatimSymlinks: true }); }
}

const isLink = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
/** What tells one version of a file from another. Links to folders go by where they point, and folders, if asked for, by what is in them. */
function markOf(path: string, folders = false): string | undefined { try { const s = statSync(path); return s.isFile() ? `${s.mtimeMs}:${s.size}` : isLink(path) ? readlinkSync(path) : folders && s.isDirectory() ? readdirSync(path).filter(f => !HEAVY.test(f)).map(f => `${f}=${markOf(join(path, f), true)}`).join('|') : undefined; } catch { return undefined; } }
/** Copies a file, or a link as a link. One that leaves the app would point nowhere from the copy, so its file is copied, or its folder linked from where it is. */
function bring(app: string, copy: string, f: string) {
  const from = join(app, f), to = join(copy, f), link = isLink(from); if (link || isLink(to) || existsSync(to) && statSync(to).isDirectory()) rmSync(to, { recursive: true, force: true }); mkdirSync(dirname(to), { recursive: true }); if (!link) return cpSync(from, to);
  const target = resolve(dirname(from), readlinkSync(from)), way = relative(app, target); if (way.split('/')[0] !== '..' && !isAbsolute(way)) return symlinkSync(relative(dirname(from), target) || '.', to);
  if (statSync(target).isFile()) cpSync(realpathSync(target), to); else symlinkSync(target, to);
}
/** Changes when something is installed. */
function installed(modules: string): string {
  const at = (f: string) => { try { return statSync(join(modules, f)).mtimeMs; } catch { return 0; } }, list = (d: string) => { try { return readdirSync(join(modules, d)); } catch { return []; } };
  return JSON.stringify([['.package-lock.json', '.modules.yaml', '.yarn-integrity', '.yarn-state.yml', '.prisma/client/index.js', ...list('.pnpm').filter(d => d.startsWith('@prisma+client')).map(d => `.pnpm/${d}/node_modules/.prisma/client/index.js`)].map(at), list('').filter(d => !d.startsWith('.')).flatMap(d => d.startsWith('@') ? list(d).map(p => `${d}/${p}`) : d).sort()]);
}

/** Whether anything answers there, whatever it says. */
const answers = (url: string) => new Promise<boolean>(ok => { const q = (url.startsWith('https') ? getSafe : get)(url, { rejectUnauthorized: false, timeout: 100_000 }, r => { r.destroy(); ok(true); }); q.on('error', () => ok(false)); q.on('timeout', () => q.destroy()); });

export type Side = 'before' | 'after';
export class Copy {
  readonly dir: string; url = ''; private kid?: ChildProcess; private log = ''; private seen = new Map<string, string>(); private p: Project; private side: Side; private alive = false; private modules = ''; private settings = new Map<string, string>();
  constructor(p: Project, side: Side) {
    this.p = p; this.side = side; const root = join(RUN, side); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); this.dir = join(root, p.prefix); mkdirSync(this.dir, { recursive: true });
    if (side === 'before') {
      // Through an index of its own: the repository is only read.
      const env = { GIT_INDEX_FILE: join(RUN, 'index') }; git(p.dir, ['read-tree', p.commit], env); git(p.dir, ['checkout-index', '-z', '--stdin', '-q', `--prefix=${root}/`], env, git(p.dir, ['ls-files', '-z', '--', '.'], env));
      for (const f of names(git(p.dir, ['ls-files', '-z', '--', '.'], env))) if (isLink(join(this.dir, f)) && !existsSync(join(this.dir, f)) && isLink(join(p.dir, f)) && existsSync(join(p.dir, f)) && readlinkSync(join(p.dir, f)) === readlinkSync(join(this.dir, f))) bring(p.dir, this.dir, f);
    } else this.sync();
    this.install();
    this.configure();
  }
  get commit() { return this.p.commit; }
  /** Copies the dependencies if they are not the ones it has. They may be a link to a folder somewhere else, which is not to be touched. */
  private install(): boolean {
    const from = join(this.p.dir, 'node_modules'), to = join(this.dir, 'node_modules'), now = installed(from); if (now === this.modules) return false;
    this.stop(); rmSync(to, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); clone(realpathSync(from), to); for (const d of ['.vite', '.cache']) rmSync(join(to, d), { recursive: true, force: true }); this.modules = now; return true;
  }
  /** Brings over settings and generated code that git ignores, which the app may need and are the same for both versions. Says whether any is different. */
  private configure(): boolean {
    const now = new Map<string, string>(), from = (f: string) => join(this.p.dir, f), note = (f: string) => { const mark = markOf(from(f), true); if (mark !== undefined) now.set(f, mark); };
    for (const l of names(git(this.p.dir, ['ls-files', '-oiz', '--exclude-standard', '--directory', '--', '.']))) { const f = l.replace(/\/$/, ''); if (f !== '.' && !f.split('/').some(s => HEAVY.test(s)) && (this.settings.has(f) || !existsSync(join(this.dir, f)))) note(f); }
    // What git no longer ignores is still needed; in the version with the changes, it comes with them.
    const gone: string[] = []; for (const f of this.settings.keys()) if (!now.has(f)) { if (!existsSync(from(f))) gone.push(f); else if (!this.seen.has(f)) note(f); }
    const news = [...now].filter(([f, mark]) => this.settings.get(f) !== mark).map(([f]) => f); this.settings = now; if (!news.length && !gone.length) return false;
    this.stop(); for (const f of [...gone, ...news]) rmSync(join(this.dir, f), { recursive: true, force: true }); for (const f of news) if (isLink(from(f))) bring(this.p.dir, this.dir, f); else clone(from(f), join(this.dir, f)); return true;
  }
  /** Gets ready to be looked at again. Says whether it had to start anew. */
  async refresh(now = this.p): Promise<boolean> {
    const how = (p: Project) => JSON.stringify([p.flags, p.env]), other = how(now) !== how(this.p); this.p = { ...this.p, flags: now.flags, env: now.env };
    const files = this.side === 'after' ? this.sync() : [], set = this.configure(), anew = this.install() || set || other || !this.alive || files.some(f => /^(package\.json|\.env.*|[\w-]+\.config\.\w+|tsconfig.*)$/.test(f));
    if (anew) { this.stop(); await this.start(); } else if (files.length) await new Promise(r => setTimeout(r, 1000)); return anew;
  }
  /** Brings over what has changed in the project. Says which files. */
  sync(): string[] {
    const now = new Map<string, string>(), out: string[] = []; for (const f of names(git(this.p.dir, ['ls-files', '-coz', '--exclude-standard', '--', '.']))) { const mark = f === 'node_modules' ? undefined : markOf(join(this.p.dir, f)); if (mark) now.set(f, mark); }
    for (const f of this.seen.keys()) if (!now.has(f)) { rmSync(join(this.dir, f), { force: true }); out.push(f); }
    for (const [f, mark] of now) if (this.seen.get(f) !== mark) { bring(this.p.dir, this.dir, f); out.push(f); } this.seen = now; return out;
  }
  stop() { this.alive = false; if (this.kid) kill(this.kid); }
  async start() {
    const port = await new Promise<number>(r => { const s = createServer().listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => r(port)); }); }), next = this.p.framework === 'next'; this.log = '';
    const kid = this.kid = spawn(join(this.dir, 'node_modules', '.bin', this.p.framework), next ? ['dev', ...this.p.flags, '-p', `${port}`] : [...this.p.flags, '--port', `${port}`, '--strictPort', '--host', 'localhost'], { cwd: this.dir, detached: true, env: { ...process.env, ...this.p.env, PORT: `${port}`, BROWSER: 'none', NEXT_TELEMETRY_DISABLED: '1', FORCE_COLOR: '0' } }); kids.add(kid);
    let dead = false; kid.on('error', () => { dead = true; }); kid.on('exit', () => { dead = true; if (this.kid === kid) this.alive = false; }); for (const s of [kid.stdout!, kid.stderr!]) s.on('data', d => { this.log = (this.log + d).slice(-20_000); }); this.url = `http://localhost:${port}`;
    for (const t = Date.now(); Date.now() - t < 120_000;) { for (const url of [`http://localhost:${port}`, `https://localhost:${port}`]) if (await answers(url)) { this.url = url; this.alive = !dead; return; } if (dead) break; await new Promise(r => setTimeout(r, 150)); }
    throw new Problem(`${this.side === 'before' ? 'The version in the commit' : 'The app with your changes'} does not start.`, this.tail());
  }
  // eslint-disable-next-line no-control-regex
  tail() { return this.log.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').split('\n').filter(l => l.trim()).slice(-14).join('\n').replaceAll(this.dir, '.'); }
}
