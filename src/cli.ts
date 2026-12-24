#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs, styleText } from 'node:util';
import type { Browser } from 'playwright-core';
import { open } from './capture.ts';
import { ask, empty, forget, recall, remember } from './login.ts';
import { cleanUp, Copy, inspect, prepare, Problem } from './project.ts';
import { serve } from './report.ts';
import { CHROMES, type Report, Session } from './session.ts';

const HELP = `
  lookdiff shows what your uncommitted changes do to how your app looks.

  Usage
    lookdiff                    compare your changes with the last commit
    lookdiff --base main        compare with another commit or branch
    lookdiff --pages /,/about   look only at these pages
    lookdiff --login            log in to your app, to see the pages behind it too

  Options
    --base <commit>   what to compare with (default: the last commit)
    --pages <list>    pages to look at, separated by commas (default: follow the links from /)
    --max <number>    how many pages to look at, at most (default: 20)
    --login           log in in a window; it is remembered for the next times
    --logout          forget that login
    --no-open         do not open the report in the browser
    -h, --help        show this help
    -v, --version     show the version

  Without a terminal it prints the result and ends with 0 (nothing broken), 1 (something looks broken) or 2 (it could not look at everything).
  It runs on copies: your files are never touched, and nothing leaves your computer.
`;
const tty = !!process.stdout.isTTY, paint = (c: Parameters<typeof styleText>[0], s: string) => tty && !process.env.NO_COLOR ? styleText(c, s) : s, line = (s = '') => console.log(s && `  ${s}`), plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
let last = ''; const say = (s: string) => { if (tty) process.stdout.write(`\r\x1b[K  ${paint('dim', s + '…')}`); else if (s.replace(/\d.*/, '') !== last) { last = s.replace(/\d.*/, ''); line(s.replace(/: \d.*/, '') + '…'); } }, wipe = () => { if (tty) process.stdout.write('\r\x1b[K'); };

let loggedIn = false;
function print(r: Report, seconds: number) {
  wipe(); const wrong = r.entries.filter(e => e.broken), other = r.entries.filter(e => !e.broken), touched = new Set(r.entries.flatMap(e => e.where.map(w => w.page))), same = r.pages.filter(p => !touched.has(p) && !r.failed.some(f => f.page === p)).length;
  const names = { desktop: 'desktop', mobile: 'mobile', dark: 'dark mode' }, list = (l: typeof wrong) => { const w = Math.min(48, Math.max(...l.map(e => e.title.length))); for (const e of l) { const at = e.where.slice(0, e.hits), pages = [...new Set(at.map(x => x.page))], views = [...new Set(at.map(x => x.view))]; line(`  ${e.title.padEnd(w)}   ${paint('dim', `${pages.length === r.pages.length && pages.length > 1 ? 'every page' : pages.length === 1 ? pages[0] : plural(pages.length, 'page')}${views.length === 1 ? `, ${names[views[0] as 'dark']} only` : ''}`)}`); if (e.where[0].finding.detail) for (const l of e.where[0].finding.detail.split('\n')) line(paint('dim', `    ${l}`)); } line(); };
  line(); if (wrong.length) { line(paint(['red', 'bold'], `⚠ ${plural(wrong.length, 'thing')} ${wrong.length === 1 ? 'looks' : 'look'} broken`)); list(wrong); } if (other.length) { line(paint(['blue', 'bold'], `● ${plural(other.length, 'thing')} changed`)); list(other); }
  if (same) line(paint('green', r.entries.length ? `✓ ${plural(same, 'page')} ${same === 1 ? 'looks' : 'look'} the same` : `✓ Everything looks the same (${plural(same, 'page')})`));
  for (const n of r.notes) line(paint('dim', n));
  if (r.notes.some(n => /leads? to \S*(log-?in|sign-?in|auth)/i.test(n))) line(paint('dim', loggedIn ? 'Your login may have run out. Log in again with: lookdiff --login' : 'To see what is behind a login, run: lookdiff --login'));
  for (const f of r.failed) line(paint('yellow', `! Could not look at ${f.page} on ${f.view}: ${f.why}`)); if (r.more) line(paint('dim', `${plural(r.more, 'more page')} not checked. Use --max or --pages to choose.`));
  line(paint('dim', `Checked in ${Math.round(seconds)} s`)); line();
}

async function main() {
  let args; try { args = parseArgs({ options: { base: { type: 'string', default: 'HEAD' }, pages: { type: 'string' }, max: { type: 'string', default: '20' }, login: { type: 'boolean' }, logout: { type: 'boolean' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } }).values; } catch (e) { throw new Problem((e as Error).message.split('.')[0] + '.', 'See the options with: lookdiff --help'); }
  if (args.help) return console.log(HELP); if (args.version) return console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  const max = Number(args.max); if (!Number.isInteger(max) || max < 1) throw new Problem('--max needs a whole number, like --max 10.'); const pages = args.pages?.split(',').map(p => p.trim()).filter(Boolean).map(p => p.startsWith('/') ? p : '/' + p); if (pages && !pages.length) throw new Problem('--pages needs at least one page, like --pages /,/about.');
  if (args.logout) { line(forget(inspect(process.cwd(), 'HEAD', true).dir) ? 'The login is forgotten.' : 'There was no login to forget.'); return; } if (args.login && !tty) throw new Problem('--login needs a terminal and a desktop.', 'Log in once from your terminal: it is remembered for the next times.');
  const base = args.base; let project = inspect(process.cwd(), base, args.login); line(); line(`${paint('bold', project.name)} · your changes vs ${base === 'HEAD' ? 'the last commit' : base} ${paint('dim', `(${project.short})`)}`); for (const w of project.warnings) line(paint('yellow', `! ${w}`));

  let browsers: Browser[] = [], shown = false; for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => { wipe(); process.exit(s !== 'SIGINT' ? 1 : shown ? 0 : 130); }); process.on('exit', cleanUp);
  prepare(); if (args.login) {
    say('Starting your app'); const app = new Copy(project, 'after'); await app.start(); wipe(); line('Log in in the window that opens. Then press Enter here.'); const keys = createInterface({ input: process.stdin }); try { const got = await ask(app.url, new Promise(r => keys.once('line', r))); if (empty(got)) throw new Problem('Your app has not kept any login.', 'Press Enter only when you are in.'); remember(project.dir, got); } finally { keys.close(); app.stop(); }
    line(paint('green', '✓ Logged in. lookdiff remembers it until you run: lookdiff --logout')); line(); project = inspect(process.cwd(), base); // says so if there is nothing to compare
  }
  const login = recall(project.dir); loggedIn = !!login; say('Copying your project'); await new Promise(r => setImmediate(r)); let before = new Copy(project, 'before'); const after = new Copy(project, 'after');
  say('Starting both versions'); [browsers] = await Promise.all([Promise.all(Array.from({ length: CHROMES }, open)), before.start(), after.start()]);
  const session = new Session({ browsers, before, after, pages: pages && [...new Set(pages)], max, login, say }); let report = await session.check();
  const lost = (p: string) => (['desktop', 'mobile'] as const).every(v => report.failed.some(f => f.page === p && f.view === v)); if (report.pages.every(lost)) throw new Problem(report.pages.length === 1 ? `${report.pages[0]} could not be compared.` : 'None of the pages could be compared.', `${report.failed[0].page}: ${report.failed[0].why}\n\nWhat your app says:\n${after.tail()}`); print(report, performance.now() / 1000);
  if (!tty) { await Promise.all(browsers.map(b => b.close())); process.exit(report.entries.some(e => e.broken) ? 1 : report.failed.length ? 2 : 0); }

  let busy = false; const again = async () => {
    if (busy) return; busy = true; site.working(true); const t = performance.now();
    try { say('Bringing over your changes'); const now = inspect(process.cwd(), base, true), other = now.commit !== before.commit; if (other) { say(`Now comparing with ${now.short}`); before.stop(); before = new Copy(now, 'before'); }
      const ready = await Promise.allSettled([(other ? before.start().then(() => true) : before.refresh(now)).then(anew => { if (anew) session.rebase(before); }), after.refresh(now)]); for (const r of ready) if (r.status === 'rejected') throw r.reason; project = now; report = await session.check(); site.show(report, project); print(report, (performance.now() - t) / 1000); }
    catch (e) { wipe(); site.trouble(e instanceof Problem ? e.message : 'Something went wrong in lookdiff itself.'); complain(e); } busy = false; hint();
  };
  const site = await serve(project, base, () => void again()), hint = () => line(`Report at ${paint('cyan', site.url)}  ${paint('dim', 'Enter: check again · Ctrl+C: close')}`); site.show(report, project); shown = true;
  if (!args['no-open']) { const [cmd, ...rest] = process.platform === 'darwin' ? ['open', site.url] : ['xdg-open', site.url]; spawn(cmd, rest, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } hint();
  createInterface({ input: process.stdin }).on('line', () => void again());
}
function complain(e: unknown) { wipe(); if (e instanceof Problem) { line(); line(paint(['red', 'bold'], e.message)); if (e.hint) for (const l of e.hint.split('\n')) line(paint('dim', l)); line(); } else { line(); line(paint(['red', 'bold'], 'Something went wrong in lookdiff itself.')); console.error(e); } }
main().catch(e => { complain(e); process.exit(e instanceof Problem ? e.code : 2); });
