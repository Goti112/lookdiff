import { availableParallelism } from 'node:os';
import type { Browser } from 'playwright-core';
import { capture, type Outside, type View } from './capture.ts';
import { compare, type Entry, type Finding, group, type Noise, noiseOf, type Result, unstable } from './compare.ts';
import type { Login } from './login.ts';
import { type Copy, Problem } from './project.ts';
import type { Shot } from './snapshot.ts';

/** One Chrome puts all its pictures in a queue, so the work is shared out among a few. */
export const CHROMES = Math.max(1, Math.min(4, availableParallelism() >> 2));

export interface Report { pages: string[]; notes: string[]; entries: Entry[]; shots: Map<string, { before: Shot; after: Shot }>; failed: { page: string; view: View; why: string }[]; more: number; seconds: number }
export const VIEW: View[] = ['desktop', 'mobile', 'dark'], key = (page: string, view: View) => `${page} ${view}`;
/** Files, the api and what does something just by being opened. */
const LEAVE = /\.(pdf|zip|t?gz|rar|7z|csv|xlsx?|docx?|pptx?|json|xml|txt|ics|rss|atom|png|jpe?g|gif|svg|webp|avif|ico|mp[34]|webm|mov|wav|og[gv]|woff2?|[ot]tf|css|m?js|map|wasm|exe|dmg|pkg|apk|deb|iso|epub|webmanifest)$|^\/(api|_next)(\/|$)|\/((log|sign)-?(out|off)|delete)(\/|$)/i;

/** From many addresses of one kind, like /post/1 and /post/2, two are enough. `alike` counts the ones left out for that, `more` those over the limit. */
export function choose(found: Iterable<string>, taken: string[], max: number): { pages: string[]; more: number; alike?: Map<string, number>; /** Not to be opened. */ shut?: string[] } {
  const every = [...new Set(found)].filter(p => !taken.includes(p)), shut = every.filter(p => LEAVE.test(p)), all = every.filter(p => !LEAVE.test(p)), parent = (p: string) => p.slice(0, p.lastIndexOf('/')), plain = (p: string) => p.replace(/(?<=.)\/$/, '').split('/').map(s => /\d/.test(s) && !/^v\d+(\.\d+)*$/i.test(s) ? '…' : s).join('/');
  // A few names in a folder are pages of their own, like /settings/team; a lot of them are one kind, like the posts of a blog.
  const names = new Map<string, Set<string>>(); for (const p of [...taken, ...all].map(plain)) names.set(parent(p), (names.get(parent(p)) ?? new Set()).add(p));
  const kind = (p: string) => { const k = plain(p), up = parent(k); return up && names.get(up)!.size > 8 ? up + '/…' : k; }, used = new Map<string, number>(); for (const p of taken) used.set(kind(p), (used.get(kind(p)) ?? 0) + 1);
  const pages: string[] = [], alike = new Map<string, number>(); let more = 0; for (const p of all) { const k = kind(p), n = used.get(k) ?? 0; if (n >= 2) { alike.set(k, (alike.get(k) ?? 0) + 1); continue; } used.set(k, n + 1); if (taken.length + pages.length < max) pages.push(p); else more++; } return { pages, more, alike: alike.size ? alike : undefined, shut: shut.length ? shut : undefined };
}

async function each<T>(list: T[], f: (t: T) => Promise<void>) { const q = [...list], n = Math.max(2, Math.min(8, availableParallelism() >> 1)); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()!); })); }

export class Session {
  private now = new Date(); private outside: Outside = new Map(); private old = new Map<string, Shot>();
  private turn = 0;
  private o: { browsers: Browser[]; before: Copy; after: Copy; pages?: string[]; max: number; login?: Login; say: (text: string) => void };
  constructor(o: Session['o']) { this.o = o; }
  private async take(side: 'before' | 'after', page: string, view: View): Promise<Shot> { const look = () => capture(this.o.browsers[this.turn++ % this.o.browsers.length], this.o[side].url + page, view === 'mobile' ? 'mobile' : 'desktop', this.now, this.outside, this.o.login), s = await look().catch(look); return view === 'dark' ? s.dark ?? s : s; }
  /** The commit to compare with is another one now. */
  rebase(before: Copy) { this.o.before = before; this.old.clear(); }

  async check(): Promise<Report> {
    const t = performance.now(), { say, max } = this.o, fresh = new Map<string, Shot>(), pages: string[] = [], failed: Report['failed'] = [], notes: string[] = [], away = new Map<string, string[]>(), missing: string[] = [], found = new Set<string>(), abroad = new Map<string, string>(); let more = 0, done = 0, alike: Map<string, number> | undefined, shut: string[] = []; const files = new Map<string, Set<string>>();
    for (const [k, s] of this.old) if (s.partial || s.dark?.partial) this.old.delete(k); // something was missing in it: look again
    const kept = new Set(this.old.keys());
    const both = async (page: string, view: 'desktop' | 'mobile') => {
      const put = (m: Map<string, Shot>, s: Shot) => { m.set(key(page, view), s); if (s.dark) m.set(key(page, 'dark'), s.dark); };
      const saves = (side: string) => (e: Error) => { if (/Download is starting/.test(e.message)) { files.set(page, (files.get(page) ?? new Set()).add(side)); throw new Error('it is a file to download'); } throw e; };
      try { const [a, b] = await Promise.allSettled([this.old.has(key(page, view)) ? undefined : this.take('before', page, view).then(s => put(this.old, s), saves('before')), this.take('after', page, view).then(s => put(fresh, s), saves('after'))]); for (const r of [b, a]) if (r.status === 'rejected') throw r.reason; }
      catch (e) { if (files.get(page)?.size === 2 && !this.o.pages) return; failed.push({ page, view, why: /Timeout \d+ms/.test((e as Error).message) ? 'it took too long to load' : (e as Error).message.split('\n')[0] }); } say(view === 'desktop' ? `Looking at your pages: ${++done}` : `Now on mobile: ${++done} of ${pages.length}`);
    };
    let wave = this.o.pages ?? ['/']; pages.push(...wave);
    while (wave.length) {
      await each(wave, p => both(p, 'desktop')); const extra: string[] = [], drop = (p: string) => pages.splice(pages.indexOf(p), 1);
      for (const p of wave) {
        if (files.get(p)?.size === 2 && !this.o.pages) { drop(p); continue; }
        const a = this.old.get(key(p, 'desktop')), b = fresh.get(key(p, 'desktop')); if (!a || !b) continue;
        if (a.left && b.left) { drop(p); abroad.set(p, b.left); continue; }
        for (const l of [...b.left ? [] : b.links, ...a.left ? [] : a.links]) found.add(l);
        if (a.status === 404 && b.status === 404) { drop(p); missing.push(p); continue; }
        // A page that only sends you to another one: that other one is what there is to see.
        if (!a.left && !b.left && a.path === b.path && b.path !== new URL('http://x' + p).pathname) { drop(p); away.set(b.path, [...(away.get(b.path) ?? []), p]); if (!pages.includes(b.path) && !extra.includes(b.path)) extra.push(b.path); }
      }
      const gone = [...missing, ...abroad.keys(), ...[...files.keys()].filter(p => !pages.includes(p)), ...[...away.values()].flat()], next: ReturnType<typeof choose> = this.o.pages ? { pages: [], more: 0 } : choose([...extra, ...found], [...pages, ...gone], max + gone.length); more = next.more; alike = next.alike; shut = next.shut ?? []; wave = this.o.pages ? extra.filter(p => !gone.includes(p)) : next.pages; pages.push(...wave);
    }
    if (!pages.length && abroad.size) throw new Problem([...abroad].map(([p, to]) => `${p} leads to another site (${to}).`).join(' '), 'lookdiff only compares the pages of your app.'); if (!pages.length) throw new Problem(missing.length === 1 ? `${missing[0]} does not exist.` : 'None of those pages exist.', this.o.pages ? 'Check the address: both versions answer with a 404.' : 'Both versions answer with a 404. Say where to start, for example: lookdiff --pages /dashboard');
    // What was asked for by name and could not be seen counts as not looked at.
    if (this.o.pages) { for (const page of missing) failed.push({ page, view: 'desktop', why: 'it does not exist in either version' }); for (const [page, to] of abroad) failed.push({ page, view: 'desktop', why: `it leads to another site (${to})` }); }
    else { if (missing.length) notes.push(`Not found, in either version: ${missing.join(', ')}`); for (const [p, to] of abroad) notes.push(`${p} leads to another site (${to}), so it was not compared`); }
    const few = (l: string[]) => l.slice(0, 5).join(', ') + (l.length > 5 ? ` and ${l.length - 5} more` : ''), saved = [...files.keys()].filter(p => !pages.includes(p)); if (saved.length) notes.push(`Files to download, not compared: ${few(saved)}`); if (shut.length) notes.push(`Not opened because of their address: ${few(shut)}`);
    if (alike) notes.push(`Two pages of each kind are enough, so these were not opened: ${[...alike].map(([k, n]) => `${n} more like ${k}`).join(', ')}`); for (const [to, from] of away) notes.push(`${from.join(', ')} ${from.length === 1 ? 'leads' : 'lead'} to ${to}, so ${from.length === 1 ? 'it was' : 'they were'} not compared`);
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
        const k = key(o.page, o.view), bad = (s: Shot) => !!s.error || s.status >= 400, sometimes = (s: Shot) => { const n = `${o.page} fails only sometimes: ${s.error?.split('\n')[0] ?? `error ${s.status}`}`; if (!notes.includes(n)) notes.push(n); };
        const varies: Noise = { a: new Set(), b: new Set() };
        try {
          for (let n = 0; n < 4; n++) {
            const [a2, b2] = await Promise.all([this.take('before', o.page, o.view), this.take('after', o.page, o.view)]);
            // A picture that failed by chance, or one from an earlier check when the data was another, gives way to the new one.
            const luckA = bad(o.a) && !bad(a2), luckB = bad(o.b) && !bad(b2), late = kept.has(k) && !bad(a2) && (compare(o.a, a2).length > 0 || unstable(o.a, a2).size > 0); if (luckA) sometimes(o.a); if (luckB) sometimes(o.b); o.a.drop(); o.b.drop();
            if (luckA || late) { o.a = a2; this.old.set(k, a2); kept.delete(k); } if (luckB) o.b = b2; if (luckA || luckB || late) { varies.a.clear(); varies.b.clear(); o.findings = compare(o.a, o.b); if (o.findings.length) continue; break; }
            const flaky = !bad(o.a) && bad(a2) ? a2 : !bad(o.b) && bad(b2) ? b2 : undefined; if (flaky) sometimes(flaky); /* nothing to learn from this look */ else { const more = noiseOf(o.a, o.b, a2, b2); for (const side of ['a', 'b'] as const) for (const i of more[side]) varies[side].add(i); o.findings = compare(o.a, o.b, varies); }
            for (const s of [a2, b2]) s.drop(); if (flaky || !o.findings.some(f => f.vague)) break; // what has no known cause may be chance, as when the server deals the same cards in another order: it takes more looks
          }
        } catch { /* the first look stands */ } o.a.drop(); o.b.drop();
        for (const f of o.findings) for (const k of f.keys) sure.add(k); settle(o);
      });
    }
    results.sort((x, y) => jobs.findIndex(j => j.page === x.page && j.view === x.view) - jobs.findIndex(j => j.page === y.page && j.view === y.view));
    return { pages, notes, entries: group(results), shots, failed, more, seconds: (performance.now() - t) / 1000 };
  }
}
