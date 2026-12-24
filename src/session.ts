import { availableParallelism } from 'node:os';
import type { Browser } from 'playwright-core';
import { capture, type Outside, type View } from './capture.ts';
import { compare, type Entry, type Finding, group, type Result, unstable } from './compare.ts';
import { type Copy, Problem } from './project.ts';
import type { Shot } from './snapshot.ts';

/** One Chrome puts all its pictures in a queue, so the work is shared out among a few. */
export const CHROMES = Math.max(1, Math.min(4, availableParallelism() >> 2));

export interface Report { pages: string[]; notes: string[]; entries: Entry[]; shots: Map<string, { before: Shot; after: Shot }>; failed: { page: string; view: View; why: string }[]; more: number; seconds: number }
export const VIEW: View[] = ['desktop', 'mobile', 'dark'], key = (page: string, view: View) => `${page} ${view}`;
const LEAVE = /\.\w{2,5}$|^\/(api|_next)(\/|$)|(log|sign)-?out|\/delete(\/|$)/i;

/** From many addresses of one kind, like /post/1 and /post/2, two are enough. */
export function choose(found: Iterable<string>, taken: string[], max: number): { pages: string[]; more: number } {
  const all = [...new Set(found)].filter(p => !LEAVE.test(p) && !taken.includes(p)), parent = (p: string) => p.slice(0, p.lastIndexOf('/')), crowd = new Map<string, number>(); for (const p of [...taken, ...all]) crowd.set(parent(p), (crowd.get(parent(p)) ?? 0) + 1);
  const kind = (p: string) => parent(p) && crowd.get(parent(p))! > 4 ? parent(p) + '/*' : p.replace(/\/[^/]*\d.*$/, '/#'), used = new Map<string, number>(); for (const p of taken) used.set(kind(p), (used.get(kind(p)) ?? 0) + 1);
  const pages: string[] = []; let more = 0; for (const p of all) { const k = kind(p), n = used.get(k) ?? 0; if (n >= 2) continue; used.set(k, n + 1); if (taken.length + pages.length < max) pages.push(p); else more++; } return { pages, more };
}

async function each<T>(list: T[], f: (t: T) => Promise<void>) { const q = [...list], n = Math.max(2, Math.min(8, availableParallelism() >> 1)); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()!); })); }

export class Session {
  private now = new Date(); private outside: Outside = new Map(); private old = new Map<string, Shot>();
  private turn = 0;
  private o: { browsers: Browser[]; before: Copy; after: Copy; pages?: string[]; max: number; say: (text: string) => void };
  constructor(o: Session['o']) { this.o = o; }
  private async take(side: 'before' | 'after', page: string, view: View): Promise<Shot> { const look = () => capture(this.o.browsers[this.turn++ % this.o.browsers.length], this.o[side].url + page, view === 'mobile' ? 'mobile' : 'desktop', this.now, this.outside), s = await look().catch(look); return view === 'dark' ? s.dark ?? s : s; }
  /** The commit to compare with is another one now. */
  rebase(before: Copy) { this.o.before = before; this.old.clear(); }

  async check(): Promise<Report> {
    const t = performance.now(), { say, max } = this.o, fresh = new Map<string, Shot>(), pages: string[] = [], failed: Report['failed'] = [], notes: string[] = [], away = new Map<string, string[]>(), missing: string[] = [], found = new Set<string>(); let more = 0, done = 0;
    for (const [k, s] of this.old) if (s.partial || s.dark?.partial) this.old.delete(k); // something was missing in it: look again
    const both = async (page: string, view: 'desktop' | 'mobile') => {
      const put = (m: Map<string, Shot>, s: Shot) => { m.set(key(page, view), s); if (s.dark) m.set(key(page, 'dark'), s.dark); };
      try { const [, b] = await Promise.all([this.old.has(key(page, view)) ? undefined : this.take('before', page, view).then(s => put(this.old, s)), this.take('after', page, view)]); put(fresh, b); }
      catch (e) { failed.push({ page, view, why: /Timeout \d+ms/.test((e as Error).message) ? 'it took too long to load' : (e as Error).message.split('\n')[0] }); } say(view === 'desktop' ? `Looking at your pages: ${++done}` : `Now on mobile: ${++done} of ${pages.length}`);
    };
    let wave = this.o.pages ?? ['/']; pages.push(...wave);
    while (wave.length) {
      await each(wave, p => both(p, 'desktop')); const extra: string[] = [], drop = (p: string) => pages.splice(pages.indexOf(p), 1);
      for (const p of wave) {
        const a = this.old.get(key(p, 'desktop')), b = fresh.get(key(p, 'desktop')); if (!a || !b) continue; for (const l of [...b.links, ...a.links]) found.add(l);
        if (a.status === 404 && b.status === 404) { drop(p); missing.push(p); continue; }
        // A page that only sends you to another one: that other one is what there is to see.
        if (a.path === b.path && b.path !== new URL('http://x' + p).pathname) { drop(p); away.set(b.path, [...(away.get(b.path) ?? []), p]); if (!pages.includes(b.path) && !extra.includes(b.path)) extra.push(b.path); }
      }
      const gone = [...missing, ...[...away.values()].flat()], next = this.o.pages ? { pages: [], more: 0 } : choose([...extra, ...found], [...pages, ...gone], max + gone.length); more = next.more; wave = this.o.pages ? extra.filter(p => !gone.includes(p)) : next.pages; pages.push(...wave);
    }
    if (!pages.length) throw new Problem(missing.length === 1 ? `${missing[0]} does not exist.` : 'None of those pages exist.', this.o.pages ? 'Check the address: both versions answer with a 404.' : 'Both versions answer with a 404. Say where to start, for example: lookdiff --pages /dashboard');
    if (missing.length) notes.push(`Not found, in either version: ${missing.join(', ')}`); for (const [to, from] of away) notes.push(`${from.join(', ')} ${from.length === 1 ? 'leads' : 'lead'} to ${to}, so ${from.length === 1 ? 'it was' : 'they were'} not compared`);
    done = 0; await each(pages, p => both(p, 'mobile')); say('Comparing');
    const long = pages.filter(p => VIEW.some(v => fresh.get(key(p, v))?.long)); if (long.length) notes.push(`Very long, compared only down to 16,000 px: ${long.join(', ')}`);
    const results: Result[] = [], shots: Report['shots'] = new Map(), jobs = pages.flatMap(page => VIEW.map(view => ({ page, view }))), open: { page: string; view: View; a: Shot; b: Shot; findings: Finding[] }[] = [];
    for (const { page, view } of jobs) {
      let a = this.old.get(key(page, view)), b = fresh.get(key(page, view));
      // Dark mode in only one version is compared with what the other shows to people who ask for it.
      if (view === 'dark' && !a !== !b) { const [p, q] = [this.old, fresh].map(m => m.get(key(page, 'desktop'))); if (p?.error || q?.error) continue; a ??= p; b ??= q; } if (!a || !b) continue;
      const no = [a, b].map(s => !s.error && s.status >= 400 ? s.status : 0); if (no[0] && no[1]) { if (view !== 'dark') failed.push({ page, view, why: no[0] === no[1] ? `it answers with error ${no[0]} in both versions` : `it answers with error ${no[0]} before and ${no[1]} after` }); continue; }
       if (a.error && b.error) { failed.push({ page, view, why: `it has an error in both versions: ${b.error.split('\n')[0]}` }); continue; } const findings = compare(a, b); a.drop(); b.drop(); if (findings.length) open.push({ page, view, a, b, findings }); else results.push({ page, view, findings }); await new Promise(r => setImmediate(r));
    }
    // Before saying that something changed, look again: what varies by itself does not count. A cause confirmed in one place is not looked at again in the others.
    const sure = new Set<string>(), known = (f: Finding) => f.keys.some(k => sure.has(k)), settle = (o: (typeof open)[number]) => { results.push({ page: o.page, view: o.view, findings: o.findings }); if (o.findings.length) shots.set(key(o.page, o.view), { before: o.a, after: o.b }); };
    while (open.length) {
      const asked = new Set<string>(), batch: typeof open = []; for (const o of [...open]) { if (o.findings.every(known)) { open.splice(open.indexOf(o), 1); settle(o); } else if (o.findings.some(f => !known(f) && !f.keys.some(k => asked.has(k)))) { open.splice(open.indexOf(o), 1); batch.push(o); for (const f of o.findings) for (const k of f.keys) asked.add(k); } }
      await each(batch, async o => {
        try { const [a2, b2] = await Promise.all([this.take('before', o.page, o.view), this.take('after', o.page, o.view)]); const flaky = [[o.a, a2], [o.b, b2]].find(([one, two]) => !one.error && two.error || one.status < 400 && two.status >= 400)?.[1];
          if (flaky) { const n = `${o.page} fails only sometimes: ${flaky.error?.split('\n')[0] ?? `error ${flaky.status}`}`; if (!notes.includes(n)) notes.push(n); } // nothing to learn from this look
          else o.findings = compare(o.a, o.b, { a: unstable(o.a, a2), b: unstable(o.b, b2) }); for (const s of [a2, b2, o.a, o.b]) s.drop(); } catch { /* the first look stands */ }
        for (const f of o.findings) for (const k of f.keys) sure.add(k); settle(o);
      });
    }
    results.sort((x, y) => jobs.findIndex(j => j.page === x.page && j.view === x.view) - jobs.findIndex(j => j.page === y.page && j.view === y.view));
    return { pages, notes, entries: group(results), shots, failed, more, seconds: (performance.now() - t) / 1000 };
  }
}
