import { type Match, match } from './match.ts';
import type { El, Rect, Shot } from './snapshot.ts';

export type Break = 'error' | 'image' | 'junk' | 'hidden' | 'covered' | 'overlap' | 'sideways' | 'unreadable' | 'cut' | 'crushed' | 'stretched';
export type Kind = Break | 'removed' | 'added' | 'style' | 'text' | 'picture';
export interface Change { prop: string; from: string; to: string }
export interface Finding { kind: Kind; broken: boolean; name: string; says: string; at: { a: number; b: number }; before?: Rect; after?: Rect; changes: Change[]; also: Break[]; count: number; /** The message of an error. */ detail?: string; /** The same in every page and size where the cause is the same. */ keys: string[]; covers?: string; coveredBy?: string; /** The pictures differ and it is not known why. */ vague?: boolean; /** Every element of the first version it was found in, for `unstable`. */ all?: number[];
  /** Every place it happens in. A side where it does not exist gets the point it would be at, with no size. */ spots: Spot[] }
/** `shift` is how far down its surroundings went because of something above: what the element moved beyond that, it moved itself. `pushes` is whether coming or going made room or closed it. */
export interface Spot { before: Rect; after: Rect; shift: number; pushes?: boolean }
export interface Noise { a: Set<number>; b: Set<number> }

const INHERITED = new Set('color font-size font-weight font-family font-style line-height letter-spacing word-spacing list-style-type list-style-position list-style-image text-indent text-shadow text-align text-transform white-space visibility fill stroke'.split(' '));
const ORDER: Break[] = ['error', 'image', 'junk', 'hidden', 'covered', 'overlap', 'sideways', 'unreadable', 'cut', 'crushed', 'stretched'];
const JUNK = /\bundefined\b|\bNaN\b|\bnull\b|\[object Object\]|Invalid Date/;

export function nameOf(els: El[], i: number): string {
  const e = els[i], short = (s: string) => s.length > 32 ? s.slice(0, 30).trimEnd() + '…' : s, what = e.tag === 'a' ? 'link' : e.tag === 'button' ? 'button' : /^h\d$/.test(e.tag) ? 'heading' : e.tag === 'img' || e.tag === 'svg' ? 'image' : e.tag === 'input' ? 'field' : e.tag === 'nav' ? 'menu' : e.tag === 'svg' ? 'icon' : e.tag === 'canvas' ? 'drawing' : '';
  const text = e.label || ((e.text && e.full.length < 90) || e.clickable || /^h\d$/.test(e.tag) ? e.full : e.text); if (text) return `“${short(text)}”${what && ' ' + what}`;
  const part = ({ body: 'whole page', header: 'page header', footer: 'page footer', form: 'form', main: 'main content', table: 'table' } as Record<string, string>)[e.tag], utility = /^(flex|grid|block|inline|hidden|contents|relative|absolute|fixed|sticky|static|container|truncate|group|peer|border|rounded|shadow|uppercase|italic|underline|grow|shrink|visible|invisible|sr-only|antialiased)$|^-?(m|p|w|h|gap|text|bg|font|items|justify|self|flex|grid|col|row|max|min|top|left|right|bottom|inset|z|border|rounded|shadow|size|space|overflow|leading|tracking|line|whitespace|object|opacity|order|shrink|grow|mx|my|mt|mb|ml|mr|px|py|pt|pb|pl|pr)-/;
  if (part) return part; if (what) return what; if (e.id) return `#${e.id}`; const cls = e.cls.find(c => /^[a-z][a-z-]{2,}$/i.test(c) && !utility.test(c)); if (cls) return `.${cls}`;
  // A box without a name goes by the first words in it.
  const within = (k: number) => { for (let p = els[k].parent; p >= i; p = els[p].parent) if (p === i) return true; return false; }, first = els.find((x, k) => k > i && x.text && within(k)), box = e.tag === 'li' ? 'item' : e.tag === 'ul' || e.tag === 'ol' ? 'list' : 'box'; return first ? `${box} with “${short(first.text)}”` : box;
}

/** Whether a piece of one picture looks the same as a piece of the same size in the other. */
function looksSame(a: Shot, ra: Rect, b: Shot, rb: Rect, allow = 0, eye = 20): boolean {
  const w = Math.round(ra[2]), h = Math.round(ra[3]); if (Math.abs(ra[2] - rb[2]) > 0.6 || Math.abs(ra[3] - rb[3]) > 0.6) return false;
  const [ax, ay, bx, by] = [ra[0], ra[1], rb[0], rb[1]].map(Math.round); let off = 0; const limit = allow * w * h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const X = ax + x, Y = ay + y, U = bx + x, V = by + y; if (X < 0 || Y < 0 || U < 0 || V < 0 || X >= a.pixels.w || U >= b.pixels.w || Y >= a.pixels.h || V >= b.pixels.h) continue; const p = (Y * a.pixels.w + X) * 4, q = (V * b.pixels.w + U) * 4; for (let k = 0; k < 3; k++) if (Math.abs(a.pixels.data[p + k] - b.pixels.data[q + k]) > eye) { if (++off > limit) return false; break; } }
  return true;
}
/** The same picture half a pixel further down is drawn a little differently, so then only averages of small areas count. */
function samePicture(a: Shot, ra: Rect, b: Shot, rb: Rect, ma: Rect[], mb: Rect[]): boolean {
  if (ra[1] + ra[3] > a.pixels.h + 1 || rb[1] + rb[3] > b.pixels.h + 1) return true; // past the end of the capture
  if (ma.length || mb.length) return sameParts(a, ra, b, rb, ma, mb); const part = (v: number) => v - Math.floor(v), apart = (p: number, q: number) => { const d = Math.abs(part(p) - part(q)); return Math.min(d, 1 - d) > 0.05; };
  if (!apart(ra[0], rb[0]) && !apart(ra[1], rb[1])) return looksSame(a, ra, b, rb, 0.02);
  return sameParts(a, ra, b, rb, [], []);
}
/** Compares averages of small areas, leaving out those with something else in front in either version. */
function sameParts(a: Shot, ra: Rect, b: Shot, rb: Rect, ma: Rect[], mb: Rect[]): boolean {
  const cells = (v: number) => Math.max(1, Math.min(Math.floor(v / 12), Math.max(12, Math.min(40, Math.floor(v / 32))))), nx = cells(ra[2]), ny = cells(ra[3]), hidden = (r: Rect, m: Rect[], cx: number, cy: number) => { const c: Rect = [r[0] + r[2] * cx / nx, r[1] + r[3] * cy / ny, r[2] / nx, r[3] / ny]; return m.some(q => meets(c, q)); };
  const mean = (s: Shot, r: Rect, cx: number, cy: number) => { const t = [0, 0, 0]; let n = 0; for (let y = Math.round(r[1] + r[3] * cy / ny); y < Math.round(r[1] + r[3] * (cy + 1) / ny); y++) for (let x = Math.round(r[0] + r[2] * cx / nx); x < Math.round(r[0] + r[2] * (cx + 1) / nx); x++) if (x >= 0 && y >= 0 && x < s.pixels.w && y < s.pixels.h) { const p = (y * s.pixels.w + x) * 4; for (let k = 0; k < 3; k++) t[k] += s.pixels.data[p + k]; n++; } return n ? t.map(v => v / n) : undefined; };
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) { if (hidden(ra, ma, cx, cy) || hidden(rb, mb, cx, cy)) continue; const p = mean(a, ra, cx, cy), q = mean(b, rb, cx, cy); if (p && q && p.some((v, k) => Math.abs(v - q[k]) > 16)) return false; } return true;
}
/** Where the two pictures differ, looking at averages of small squares, or nothing if they do not. */
function differs(a: Shot, b: Shot): Rect | undefined {
  const S = 16, w = Math.min(a.pixels.w, b.pixels.w), h = Math.min(a.pixels.h, b.pixels.h); let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y += S) for (let x = 0; x < w; x += S) {
    const t = [0, 0, 0], X = Math.min(w, x + S), Y = Math.min(h, y + S), n = (X - x) * (Y - y); for (let v = y; v < Y; v++) for (let u = x; u < X; u++) { const p = (v * a.pixels.w + u) * 4, q = (v * b.pixels.w + u) * 4; for (let k = 0; k < 3; k++) t[k] += a.pixels.data[p + k] - b.pixels.data[q + k]; }
    if (t.some(v => Math.abs(v) / n > 16)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); }
  }
  return x1 ? [x0, y0, x1 - x0, y1 - y0] : undefined;
}
const meets = (p: Rect, q: Rect) => p[0] < q[0] + q[2] && q[0] < p[0] + p[2] && p[1] < q[1] + q[3] && q[1] < p[1] + p[3];
const hits = (p: Rect, q: Rect) => { const cut = ([x, y, w, h]: Rect): Rect => [x, y + h * 0.2, w, h * 0.6], [a, b] = [cut(p), cut(q)]; return Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > 3 && Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > 3; };
/** Pairs of texts printed one over the other. */
function overlaps(els: El[]): [number, number][] {
  const rows = els.flatMap((e, i) => e.seen && !e.out && !e.under?.opaque ? e.lines.map(r => ({ i, r })) : []).sort((x, y) => x.r[1] - y.r[1]), out = new Map<string, [number, number]>();
  for (let x = 0; x < rows.length; x++) for (let y = x + 1; y < rows.length && rows[y].r[1] < rows[x].r[1] + rows[x].r[3]; y++) if (rows[x].i !== rows[y].i && hits(rows[x].r, rows[y].r)) { const p: [number, number] = [Math.min(rows[x].i, rows[y].i), Math.max(rows[x].i, rows[y].i)]; out.set(p.join(), p); }
  return [...out.values()];
}

export function compare(a: Shot, b: Shot, noise?: Noise, m: Match = match(a, b)): Finding[] {
  const A = a.els, B = b.els, ups = function* (els: El[], i: number) { for (; i >= 0; i = els[i].parent) yield i; }, quietA = (i: number) => !!noise && (noise.a.has(i) || noise.b.has(m.toB[i])), quietB = (j: number) => !!noise && (noise.b.has(j) || noise.a.has(m.toA[j]));
  type Cause = { kind: Kind; a: number; b: number; changes: Change[]; breaks: { kind: Break; on: number; other?: number }[] };
  const maybe: [number, number][] = [], causes: Cause[] = [], onA = new Map<number, Cause>(), onB = new Map<number, Cause>(), add = (kind: Kind, i: number, j: number, changes: Change[] = []) => { const c: Cause = { kind, a: i, b: j, changes, breaks: [] }; causes.push(c); if (i >= 0) onA.set(i, c); if (j >= 0) onB.set(j, c); return c; };
  const whole = (kind: Kind, says: string): Finding[] => [{ spots: [{ shift: 0, before: [0, 0, a.width, Math.min(a.height, 600)], after: [0, 0, b.width, Math.min(b.height, 600)] }], keys: [says], kind, broken: kind === 'error', name: 'This page', says, at: { a: 0, b: 0 }, changes: [], also: [], count: 1 }];
  const where = /([\w@./[\]()-]+\.\w+)(?::| \()(\d+:\d+)/.exec(b.error ?? ''); // the same place in the code is the same mistake, however it is told
  if (b.error && !a.error) return [{ ...whole('error', 'Your code has an error')[0], keys: ['error|' + b.error.split('\n')[0], ...where ? [`error at ${where[1].replace(/^.*?\.\//, '')}:${where[2]}`] : []], detail: b.error }]; if (a.error && b.error) return [];
  if (b.status >= 400 && (a.status < 400 || a.error)) return whole('error', b.status === 404 ? 'This page no longer exists' : `This page fails with error ${b.status}`); if (a.status >= 400 && b.status < 400) return whole('added', a.status === 404 ? 'This page is new' : 'This page works again');
  if (a.error) return whole('added', 'This page works again');
  if (Buffer.compare(a.png, b.png) === 0 && JSON.stringify(a.els) === JSON.stringify(b.els)) return [];

  // 1. Causes: what is different in itself, not because something else moved it.
  const place = (els: El[], i: number) => { const p = els[els[i].parent]; return p ? [els[i].rect[0] - p.rect[0], els[i].rect[1] - p.rect[1]] : [0, 0]; };
  /** Whether what comes right after it, or the end of what holds it, is now at another distance. */
  const nudges = (i: number, j: number) => {
    const p = B[j].parent; if (p < 0 || m.toA[p] < 0) return false; let next = -1; for (let k = j + 1; k < B.length && B[k].parent >= p; k++) if (B[k].parent === p && B[k].seen && m.toA[k] >= 0 && !/fixed|absolute/.test(B[k].styles.position)) { next = k; break; }
    const gap = (els: El[], from: number, to: number, end: boolean) => { const r = els[from].rect, q = els[to].rect; return end ? [q[0] + q[2] - r[0], q[1] + q[3] - r[1]] : [q[0] - r[0], q[1] - r[1]]; };
    const [x, y] = next >= 0 ? gap(A, i, m.toA[next], false) : gap(A, i, m.toA[p], true), [u, v] = next >= 0 ? gap(B, j, next, false) : gap(B, j, p, true); return Math.abs(x - u) > 0.6 || Math.abs(y - v) > 0.6;
  };
  const lone = (els: El[], other: El[], to: Int32Array, i: number, shot: Shot, shot2: Shot) => {
    const e = els[i]; if (!e.seen || to[i] >= 0) return false; let up = e.parent; while (up >= 0 && to[up] < 0) { if (els[up].seen && !carries(els, to, up)) return false; up = els[up].parent; }
    if (up >= 0 && !e.out) { // Nothing to see if the box looks the same, and so does the place of this one, which may be outside the box.
      const [r, home, there] = [e.rect, els[up].rect, other[to[up]].rect]; if (looksSame(shot, home, shot2, there) && looksSame(shot, r, shot2, [there[0] + r[0] - home[0], there[1] + r[1] - home[1], r[2], r[3]])) return false;
    } return e.paints || !carries(els, to, i) && e.full !== '' || els.some((c, k) => c.parent === i && c.seen);
  };
  const cache = new Map<El[], Uint8Array>(), carries = (els: El[], to: Int32Array, i: number) => { let c = cache.get(els); if (!c) { c = new Uint8Array(els.length); for (let k = els.length - 1; k > 0; k--) if (to[k] >= 0 || c[k]) c[els[k].parent] = 1; cache.set(els, c); } return c[i] === 1; };
  A.forEach((e, i) => { if (!quietA(i) && lone(A, B, m.toB, i, a, b) && (!carries(A, m.toB, i) || e.paints && !e.text)) add('removed', i, -1); });
  B.forEach((e, j) => {
    if (quietB(j)) return; const i = m.toA[j];
    if (i < 0) { if (lone(B, A, m.toA, j, b, a) && (!carries(B, m.toA, j) || e.paints && !e.text)) add('added', -1, j); return; }
    const o = A[i], up = e.parent, pi = up >= 0 ? m.toA[up] : -1; if (!o.seen && !e.seen || up >= 0 && !e.seen && !B[up].seen) return; const changes: Change[] = [], resized = [2, 3].some(k => Math.abs(o.rect[k] - e.rect[k]) > 0.6); // what CSS adds to a box may follow its size
    for (const prop of new Set([...Object.keys(o.styles), ...Object.keys(e.styles)])) { const from = o.styles[prop] ?? '', to = e.styles[prop] ?? ''; if (from === to) continue; if (prop === 'display' && pi >= 0 && e.seen && A[pi].styles.display !== B[up].styles.display && /^(inline-)?(block|flex|grid)$|^inline$/.test(to)) continue; if (INHERITED.has(prop) && pi >= 0 && A[pi].styles[prop] === from && B[up].styles[prop] === to) continue; if (resized && /^::\w+ (width|height|top|left|transform)$/.test(prop) || /^::(placeholder|marker)/.test(prop) && (!from || !to || o.styles.color !== e.styles.color)) continue; changes.push({ prop, from, to }); }
    const [x0, y0] = place(A, i), [x1, y1] = place(B, j), shifted = Math.abs(x0 - x1) > 0.6 || Math.abs(y0 - y1) > 0.6, moved = shifted && changes.some(c => /^(margin|top|left|right|bottom|position|transform|translate|rotate|scale|align-self|order|float|grid-)/.test(c.prop));
    const pushes = changes.some(c => /^(margin|position|display|float|order|flex)/.test(c.prop)) && nudges(i, j);
    // Shadows and outlines are painted around the box, and the background of the page is everywhere.
    const spills = changes.some(c => /^(box-shadow|text-shadow|filter|outline-(style|width|offset))$/.test(c.prop) || c.prop === 'outline-color' && e.styles['outline-style'] !== 'none'), added = changes.some(c => c.prop.startsWith('::')), out = added || changes.some(c => c.prop.startsWith('list-style')) ? 60 : spills ? 12 : 0, wide = ([x, y, w, h]: Rect): Rect => [x - out, y - out, w + 2 * out, h + 2 * out],
      // A light grey in place of white is easy to miss in the picture, but the change is there.
      eye = changes.some(c => /color|background|shadow|opacity|filter|^(fill|stroke)$/.test(c.prop)) ? 2 : 20, page = up < 0 && changes.some(c => c.prop.startsWith('html '));
    const restyled = changes.length > 0 && (moved || o.out && e.out /* not in the picture, but there to be scrolled to */ || page && !looksSame(a, [0, 0, a.width, a.height], b, [0, 0, b.width, b.height], 0, eye) || pushes || o.seen !== e.seen || !looksSame(a, wide(o.rect), b, wide(e.rect), 0, eye)), reworded = o.text !== e.text && o.full !== e.full && (!restyled || o.seen && e.seen);
    if (reworded) add('text', i, j, [{ prop: 'text', from: o.text, to: e.text }]); if (restyled) add('style', i, j, changes); // both are told, and what broke goes with the style
    if (!reworded && !restyled && e.seen && o.seen && (o.picture || ['svg', 'canvas', 'video', 'iframe'].includes(e.tag)) && (o.picture?.src !== e.picture?.src || Math.abs(o.rect[2] - e.rect[2]) < 0.6 && Math.abs(o.rect[3] - e.rect[3]) < 0.6) ) maybe.push([i, j]);
  });

  // A picture has changed only if it differs where nothing else is in front, and not because all that holds it changed.
  const front = (els: El[], i: number, own: 'a' | 'b') => { const up = new Set(ups(els, i)), out: Rect[] = [], me = els[i].rect, wraps = (r: Rect) => r[0] <= me[0] + 1 && r[1] <= me[1] + 1 && r[0] + r[2] >= me[0] + me[2] - 1 && r[1] + r[3] >= me[1] + me[3] - 1; els.forEach((e, k) => { if (k !== i && e.seen && e.paints && !up.has(k) && e.parent !== i && (k > i || /fixed|sticky/.test(e.styles.position)) && meets(e.rect, me) && !wraps(e.rect)) out.push(e.rect); }); for (const c of causes) if (c[own] >= 0 && !up.has(c[own]) && meets(els[c[own]].rect, els[i].rect)) out.push(els[c[own]].rect); return out; };
  for (const [i, j] of maybe) { const same = A[i].picture?.src === B[j].picture?.src; if (causes.some(c => c.kind === 'picture' && c.b >= 0 && B[c.b].rect.every((v, k) => Math.abs(v - B[j].rect[k]) < 1))) continue; if (same && [...ups(B, B[j].parent)].some(u => onB.get(u)?.kind === 'style')) continue; if (!samePicture(a, A[i].rect, b, B[j].rect, front(A, i, 'a'), front(B, j, 'b'))) add('picture', i, j); }

  // 2. What is broken now and was fine before.
  const found: { kind: Break; on: number; other?: number; gone?: boolean }[] = [], fresh = (j: number, f: (e: El) => boolean | undefined) => !quietB(j) && B[j].seen && f(B[j]) && (m.toA[j] < 0 || !f(A[m.toA[j]]));
  B.forEach((_, j) => {
    const i = m.toA[j]; if (i >= 0 && A[i].seen && !B[j].seen && !quietB(j) && (B[j].parent < 0 || B[B[j].parent].seen || m.toA[B[j].parent] < 0) && (A[i].full || A[i].paints)) found.push({ kind: 'hidden', on: j });
    if (fresh(j, e => e.picture?.broken)) found.push({ kind: 'image', on: j }); if (fresh(j, e => e.picture?.stretched)) found.push({ kind: 'stretched', on: j });
    if (fresh(j, e => JUNK.test(e.text))) found.push({ kind: 'junk', on: j }); if (fresh(j, e => e.cut)) found.push({ kind: 'cut', on: j }); if (fresh(j, e => e.crushed)) found.push({ kind: 'crushed', on: j });
    if (fresh(j, e => e.contrast !== undefined && e.contrast < 1.9)) found.push({ kind: 'unreadable', on: j });
    if (fresh(j, e => e.under && (e.under.opaque || e.clickable && !e.under.opaque))) { const u = B[j].under!; if (u.opaque || !B[u.by]?.lines.length) found.push({ kind: 'covered', on: j, other: u.by }); }
  });
  if (!A.some(e => e.seen && e.sticksOut)) { const j = B.findIndex((e, k) => e.seen && e.sticksOut && !quietB(k)); if (j >= 0) found.push({ kind: 'sideways', on: j }); }
  const old = new Set(overlaps(A).map(p => p.join())); for (const [p, q] of overlaps(B)) if (!quietB(p) && !quietB(q)) { const k = [m.toA[p], m.toA[q]].sort((x, y) => x - y).join(); if (!old.has(k)) found.push({ kind: 'overlap', on: p, other: q }); }

  // Something that was already fixed floats over whatever scrolls by: where the picture catches it means nothing.
  const floats = (els: El[], i: number) => i >= 0 && [...ups(els, i)].some(u => /fixed|sticky/.test(els[u].styles.position)), always = (j: number) => floats(B, j) && floats(A, m.toA[j]);
  for (let k = found.length - 1; k >= 0; k--) { const f = found[k]; if (f.other !== undefined && !B[f.on].under?.bar && always(f.on) !== always(f.other)) found.splice(k, 1); }

  // 3. Each broken thing goes with what caused it; without one, it stands alone.
  for (const f of found) {
    let c: Cause | undefined; for (const from of [f.on, f.other]) if (!c && from !== undefined) for (const u of ups(B, from)) if (onB.has(u)) { c = onB.get(u); break; }
    if (f.kind === 'covered' && f.other !== undefined) for (const u of ups(B, f.other)) if (onB.has(u)) { c = onB.get(u); break; }
    if (!c && f.kind === 'hidden' && causes.some(k => k.kind === 'removed' && [...ups(A, k.a)].includes(m.toA[f.on]))) continue;
    if (!c && f.kind !== 'hidden') { const near = [...ups(B, f.on)].slice(1); c = causes.find(k => k.b >= 0 && near.includes(B[k.b].parent) || k.a >= 0 && k.b < 0 && near.includes(m.toB[A[k.a].parent])); }
    const alone = f.kind === 'covered' ? f.other! : f.on; (c ?? add(f.kind, m.toA[alone], alone)).breaks.push(f);
  }

  // 4. The same change in several places is told once.
  const reach = (e: El): Rect => { const all = [e.rect, ...e.lines], x = Math.min(...all.map(r => r[0])), y = Math.min(...all.map(r => r[1])); return [x, y, Math.max(...all.map(r => r[0] + r[2])) - x, Math.max(...all.map(r => r[1] + r[3])) - y]; };
  const stand = (els: El[], other: El[], to: Int32Array, i: number): Rect => { let p = els[i].parent; while (p > 0 && to[p] < 0) p = els[p].parent; const [r, home, there] = [els[i].rect, els[Math.max(0, p)].rect, other[Math.max(0, to[Math.max(0, p)])].rect]; return [there[0] + r[0] - home[0], there[1] + r[1] - home[1], 0, 0]; };
  const flows = (e: El) => !/fixed|absolute/.test(e.styles.position), under = (r: Rect) => r[1] + r[3];
  /** How much further down the surroundings of an element are in the other version: what comes right above it or, if it is the first, what holds it. */
  const drift = (els: El[], other: El[], to: Int32Array, i: number, taller: number): number => {
    for (const u of ups(els, i)) if (els[u].styles.position === 'fixed') { const d = to[u] >= 0 ? other[to[u]].rect[1] - els[u].rect[1] : 0; return Math.abs(d - taller) < 1 ? d : 0; } // a bar at the bottom goes with the end of the page
    for (let k = i; k > 0; k = els[k].parent) {
      const up = els[k].parent, top = els[k].rect[1]; let last = -1; for (let n = up + 1; n < k; n++) if (els[n].parent === up && els[n].seen && flows(els[n]) && to[n] >= 0 && other[to[n]].seen && under(els[n].rect) <= top + 1 && (last < 0 || under(els[n].rect) >= under(els[last].rect))) last = n;
      if (last >= 0) return under(other[to[last]].rect) - under(els[last].rect); if (up >= 0 && to[up] >= 0 && other[to[up]].seen) return other[to[up]].rect[1] - els[up].rect[1];
    } return 0; };
  /** Whether what comes after it is no longer where it would be without it. */
  const makesRoom = (els: El[], other: El[], to: Int32Array, i: number, shift: number) => { if (!flows(els[i])) return false; const end = under(els[i].rect); for (let k = i; k > 0; k = els[k].parent) { const next = els.findIndex((e, n) => n > k && e.parent === els[k].parent && e.seen && flows(e) && to[n] >= 0 && e.rect[1] >= end - 1); if (next >= 0) return Math.abs(other[to[next]].rect[1] - els[next].rect[1] - shift) > 1; } return false; };
  const rest = (i: number, j: number): Pick<Spot, 'shift' | 'pushes'> => { const old = i >= 0 && A[i].seen, shift = Math.round(old ? drift(A, B, m.toB, i, b.height - a.height) : -drift(B, A, m.toA, j, a.height - b.height)); return i >= 0 && j >= 0 && A[i].seen && B[j].seen ? { shift } : { shift, pushes: old ? makesRoom(A, B, m.toB, i, shift) : makesRoom(B, A, m.toA, j, -shift) }; };
  /** Bare text goes by its words: its box may be as wide as the page and nobody sees it. */
  const words = (els: El[], i: number): Rect => { const all = els.flatMap((e, k) => k === i ? e.lines : k > i && e.seen && [...ups(els, k)].includes(i) ? [e.rect, ...e.lines] : []), x = Math.min(...all.map(r => r[0])), y = Math.min(...all.map(r => r[1])); return all.length ? [x, y, Math.max(...all.map(r => r[0] + r[2])) - x, Math.max(...all.map(under)) - y] : reach(els[i]); };
  const spotOf = (i: number, j: number): Spot => {
    const p = i >= 0 ? A[i] : undefined, q = j >= 0 ? B[j] : undefined, bare = ![p, q].some(e => e && (e.boxed || !e.text)) && (!p || !q || !p.seen || !q.seen || Math.abs(p.rect[2] - q.rect[2]) < 1 && Math.abs(p.rect[3] - q.rect[3]) < 1), of = (els: El[], k: number) => els[k].out ?? (bare && els[k].seen ? words(els, k) : reach(els[k]));
    return { ...rest(i, j), before: p ? of(A, i) : stand(B, A, m.toA, j), after: q ? of(B, j) : stand(A, B, m.toB, i) }; };
  type Member = { c: Cause; also: Break[]; lost: boolean; e: El; i: number; els: El[]; spot: Finding['spots'][number]; keys: string[] };
  const groups: { keys: Set<string>; members: Member[] }[] = [];
  for (const c of causes) {
    const els = c.b >= 0 ? B : A, i = c.b >= 0 ? c.b : c.a, e = els[i], spot = spotOf(c.a, c.b); if (spot.before[3] && spot.before[1] >= a.height || spot.after[3] && spot.after[1] >= b.height) continue; // below the end of the picture
    const also = ORDER.filter(k => c.breaks.some(x => x.kind === k)), lost = c.kind === 'removed' && els.some((x, k) => x.clickable && [...ups(els, k)].includes(i)), path = [...ups(els, i)].map(u => `${els[u].tag}.${els[u].cls.join('.')}`).join('<'), come = c.kind === 'added' || c.kind === 'removed';
    const what = c.kind === 'style' ? c.changes.map(x => `${x.prop}:${x.from}>${x.to}`).join(';') : c.kind === 'text' ? `${c.changes[0].from}>${c.changes[0].to}` : `${e.tag}.${e.cls.join('.')}|${els[e.parent]?.cls.join('.') ?? ''}`, keys = [`${c.kind}|${what}`];
    if (!come || !e.full) keys.push(`${c.kind}|${path}|${c.kind === 'text' ? c.changes[0].from : c.changes.map(x => x.prop).sort()}`); if (come && e.full) keys.push(`${c.kind}|${e.tag}|${e.full}`); if (also.includes('image')) keys.push('image');
    // The same colour swapped for the same other one, here and there, is one variable that changed.
    for (const x of c.changes) if (/color$|^(fill|stroke)$/.test(x.prop) && !/^(none|currentcolor|rgba\(0, 0, 0, 0\)|)$/i.test(x.from) && !/^(none|currentcolor|rgba\(0, 0, 0, 0\)|)$/i.test(x.to)) keys.push(`paint|${x.from}>${x.to}`);
    const m: Member = { c, also, lost, e, i, els, spot, keys }, near = groups.filter(g => keys.some(k => g.keys.has(k))), home = near[0] ?? { keys: new Set<string>(), members: [] }; if (!near.length) groups.push(home);
    for (const g of near.slice(1)) { home.members.push(...g.members); for (const k of g.keys) home.keys.add(k); groups.splice(groups.indexOf(g), 1); } home.members.push(m); for (const k of keys) home.keys.add(k);
  }
  // The pictures differ and nothing above says why: that is told too, unless part of the page varies by itself.
  if (!groups.length && !noise?.a.size && !noise?.b.size) { const r = differs(a, b); if (r) return [{ ...whole('picture', 'This page looks different')[0], vague: true, keys: [`picture|${b.path}`], spots: [{ shift: 0, before: r, after: r }] }]; }
  return groups.map(({ keys, members }): Finding => {
    const rank = (x: Member) => x.also.length ? ORDER.indexOf(x.also[0]) : x.lost ? 50 : 99, best = Math.min(...members.map(rank)), told = best < 99 ? members.filter(x => rank(x) < 99) : members, { c, i, els, also, lost } = members.find(x => rank(x) === best)!, hidden = c.breaks.find(x => x.kind === 'covered');
    const byIt = hidden && c.b >= 0 && hidden.other !== undefined && ![...ups(B, hidden.other)].includes(c.b), f: Finding = { all: members.map(x => x.c.a), spots: told.map(x => x.spot), keys: [...keys], covers: hidden && !byIt ? nameOf(B, hidden.on) : undefined, coveredBy: byIt ? barName(B, hidden.other!) : undefined, kind: also[0] ?? c.kind, broken: also.length > 0 || lost, name: nameOf(els, i), says: '', at: { a: c.a, b: c.b }, before: c.a >= 0 ? A[c.a].rect : undefined, after: c.b >= 0 ? B[c.b].rect : undefined, changes: c.changes, also, count: told.length };
    f.says = tell(f); return f;
  }).sort((x, y) => +y.broken - +x.broken || y.count - x.count);
}
const barName = (els: El[], i: number) => /fixed|sticky/.test(els[i].styles.position) ? 'the fixed bar' : nameOf(els, i);

const SAYS: Record<Exclude<Kind, 'style' | 'text'>, string> = { error: 'fails to load', image: 'does not load', junk: 'shows a missing value', hidden: 'is no longer visible', covered: 'covers something else', overlap: 'overlaps other text', sideways: 'is wider than the screen', unreadable: 'can no longer be read', cut: 'is cut off', crushed: 'has its lines on top of each other', stretched: 'is stretched', removed: 'is gone', added: 'is new', picture: 'looks different' };
/** Which way it went by itself, if it did: not what something above pushed it. */
function moved({ before: a, after: b, spots: [s] }: Finding): string {
  if (!a || !b || !a[3] || !b[3]) return ''; const y = Math.round(b[1] - a[1] - s.shift), x = Math.round(b[0] - a[0]), way = [y && `${Math.abs(y)} px ${y > 0 ? 'down' : 'up'}`, x && `${Math.abs(x)} px to the ${x > 0 ? 'right' : 'left'}`].filter(Boolean).join(' and '); return way && `moved ${way}`;
}
/** What a change of style does, in words anyone would use. */
function effect(f: Finding): string {
  const of = (re: RegExp) => f.changes.filter(c => re.test(c.prop)), px = (s: string) => parseFloat(s), out: string[] = [], [a, b] = [f.before, f.after], font = of(/^font-size$/)[0], weight = of(/^font-weight$/)[0], round = of(/radius$/)[0], clear = of(/^opacity$/)[0];
  if (font) out.push(`has ${px(font.to) > px(font.from) ? 'bigger' : 'smaller'} text (${font.from} → ${font.to})`); if (weight) out.push(`has ${px(weight.to) > px(weight.from) ? 'bolder' : 'lighter'} text`); if (of(/^font-(family|style)$/).length) out.push('has another font');
  if (of(/^(?!outline).*color$|^(fill|stroke|(html )?background-image)$/).length) out.push('changed color'); if (round) out.push(`has ${px(round.to) > px(round.from) ? 'rounder' : 'sharper'} corners`); if (clear) out.push(px(clear.to) < px(clear.from) ? 'is more see-through' : 'is less see-through');
  for (const [prop, what] of [['letter-spacing', 'letters'], ['word-spacing', 'words'], ['line-height', 'lines']]) { const c = f.changes.find(c => c.prop === prop); if (c && !font) out.push(`has ${(px(c.to) || 0) > (px(c.from) || 0) ? 'more' : 'less'} space between ${what}`); }
  const went = moved(f); if (a && b && of(went ? /^(display|grid|flex|align|justify|float)/ : /^(display|grid|flex|align|justify|float|order|position)/).length) out.push('is laid out differently');
  if (of(/^rotate$/).length) out.push('is turned'); const scale = of(/^scale$/)[0]; if (scale) out.push('has another size'); if (of(/^outline/).length) out.push('has another outline'); if (of(/^list-style/).length) out.push('has other marks');
  if (a && b && !font && !scale) for (const [k, more, less] of [[3, 'taller', 'shorter'], [2, 'wider', 'narrower']] as const) { const d = Math.round(b[k] - a[k]); if (d && out.length < 2) out.push(`is ${Math.abs(d)} px ${d > 0 ? more : less}`); }
  if (out.length < 2 && went && of(/^(margin|top|left|right|bottom|transform|translate|position|order)/).length) out.push(went);
  if (!out.length) { const gap = of(/^(margin|padding|row-gap|column-gap)/).find(c => /px$/.test(c.from) && /px$/.test(c.to)); if (gap) out.push(`has ${px(gap.to) > px(gap.from) ? 'more' : 'less'} space around it (${gap.from} → ${gap.to})`); else if (of(/^border/).length) out.push('has another border'); else if (of(/^(box|text)-shadow/).length) out.push('has another shadow'); else if (of(/^(top|left|right|bottom|transform|translate)$/).length) out.push('has moved'); else out.push('looks different'); }
  return out.slice(0, 2).join(' and ').replace(' and is ', ' and ');
}
function tell(f: Finding): string {
  const more = f.count > 1 ? ` (and ${f.count - 1} more like it)` : ''; if (f.kind === 'text') return `${f.name}: the text changed${more}`;
  if (f.kind === 'covered' && f.covers) return `${f.name} covers ${f.covers}`; if (f.kind === 'covered' && f.coveredBy) return `${f.name} is covered by ${f.coveredBy}`; return `${f.name} ${f.kind === 'style' ? effect(f) : SAYS[f.kind]}${more}`;
}

const MANY: Partial<Record<Kind, string>> = { overlap: 'Text overlaps', cut: 'Text is cut off', unreadable: 'Text can’t be read', stretched: 'Images are stretched', image: 'Images don’t load', sideways: 'Content is wider than the screen' };
/** Short, and about all the places at once. */
function titleOf(hits: Finding[]): string { const f = hits[0]; if (MANY[f.kind] && (f.count > 1 || hits.some(h => h.name !== f.name))) return MANY[f.kind]!; return f.says.replace(/ \(and \d+ more like it\)$/, ''); }

export interface Result { page: string; view: string; findings: Finding[] }
/** `where` starts with the places where it is what the title says; `hits` counts them. In the others the same cause only shows as a change. */
export interface Entry { kind: Kind; broken: boolean; title: string; says: string; hits: number; where: { page: string; view: string; finding: Finding }[] }
/** One entry for each cause, however many pages and sizes it shows up in. */
export function group(results: Result[]): Entry[] {
  const sets: { keys: Set<string>; where: Entry['where'] }[] = [], rank = (f: Finding) => f.broken ? ORDER.indexOf(f.kind as Break) + 1 || 50 : 99;
  for (const { page, view, findings } of results) for (const finding of findings) {
    const near = sets.filter(s => finding.keys.some(k => s.keys.has(k))), home = near[0] ?? { keys: new Set<string>(), where: [] }; if (!near.length) sets.push(home);
    for (const s of near.slice(1)) { home.where.push(...s.where); for (const k of s.keys) home.keys.add(k); sets.splice(sets.indexOf(s), 1); } home.where.push({ page, view, finding }); for (const k of finding.keys) home.keys.add(k);
  }
  const entries = sets.map(({ where }): Entry => {
    const once = new Map<string, Entry['where'][number]>(); for (const w of where) { const k = `${w.page} ${w.view}`, had = once.get(k); if (!had || rank(w.finding) < rank(had.finding)) once.set(k, w); else if (rank(w.finding) === rank(had.finding)) once.set(k, { ...had, finding: { ...had.finding, count: had.finding.count + w.finding.count, spots: [...had.finding.spots, ...w.finding.spots] } }); }
    const all = [...once.values()], best = Math.min(...all.map(w => rank(w.finding))), hits = all.filter(w => rank(w.finding) === best), f = hits[0].finding; return { kind: f.kind, broken: f.broken, title: titleOf(hits.map(w => w.finding)), says: f.says, hits: hits.length, where: [...hits, ...all.filter(w => !hits.includes(w))] };
  });
  // Two lines with the same words tell nothing more than one.
  const told = new Map<string, Entry>(); for (const e of entries) {
    const k = `${e.broken} ${e.title}`, had = told.get(k); if (!had) { told.set(k, e); continue; }
    const places = new Map<string, Entry['where'][number]>(), put = (w: Entry['where'][number]) => { const at = `${w.page} ${w.view}`, p = places.get(at); places.set(at, p ? { ...p, finding: { ...p.finding, count: p.finding.count + w.finding.count, spots: [...p.finding.spots, ...w.finding.spots] } } : w); };
    for (const w of [...had.where.slice(0, had.hits), ...e.where.slice(0, e.hits)]) put(w); const hits = places.size, rest = [...had.where.slice(had.hits), ...e.where.slice(e.hits)].filter(w => !places.has(`${w.page} ${w.view}`)); for (const w of rest) put(w);
    told.set(k, { ...had, hits, where: [...places.values()] });
  }
  return [...told.values()].sort((x, y) => +y.broken - +x.broken || y.hits - x.hits);
}

/** What differs between two pictures of the same version is not to be trusted. */
export function unstable(first: Shot, second: Shot): Set<number> {
  const m = match(first, second), out = new Set<number>(); for (const f of compare(first, second, undefined, m)) for (const i of f.all ?? [f.at.a]) if (i >= 0) out.add(i);
  first.els.forEach((e, i) => { const o = second.els[m.toB[i]]; if (!o || o.text !== e.text || (e.tag === 'canvas' || e.tag === 'video' || e.tag === 'iframe' || e.tag === 'img') && !looksSame(first, e.rect, second, o.rect, 0.001)) out.add(i); }); return out;
}
/** What to leave out after a second look at each version: what varies in one of them, and what one lacks now but had, or gets, the other time. */
export function noiseOf(a: Shot, b: Shot, a2: Shot, b2: Shot): Noise {
  const n: Noise = { a: unstable(a, a2), b: unstable(b, b2) }, m = match(a, b), inB = match(a, b2), inA = match(b, a2);
  m.toB.forEach((j, i) => { if (j < 0 && inB.toB[i] >= 0) n.a.add(i); }); m.toA.forEach((i, j) => { if (i < 0 && inA.toB[j] >= 0) n.b.add(j); }); return n;
}
