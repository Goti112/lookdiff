import type { El, Shot } from './snapshot.ts';

/** For each element, the index of the same one in the other version, or -1. */
export interface Match { toB: Int32Array; toA: Int32Array }

const words = (s: string) => new Set(s.toLowerCase().split(/\W+/).filter(Boolean));
function common<T>(a: Iterable<T>, b: Iterable<T>): number { const x = new Set(a), y = new Set(b); if (!x.size && !y.size) return 0; let n = 0; for (const v of x) if (y.has(v)) n++; return n / (x.size + y.size - n); }
function alike(a: El, b: El): number {
  const text = a.full || b.full ? a.full === b.full ? 3 : 2 * common(words(a.full), words(b.full)) : 0;
  return (a.tag === b.tag ? 1 : 0) + (a.id && a.id === b.id ? 2 : 0) + 2 * common(a.cls, b.cls) + text + (a.picture && a.picture.src === b.picture?.src ? 2 : 0) + (!a.cls.length && !b.cls.length && a.tag === b.tag ? 0.6 : 0);
}

export function match(a: Pick<Shot, 'els'>, b: Pick<Shot, 'els'>): Match {
  const A = a.els, B = b.els, toB = new Int32Array(A.length).fill(-1), toA = new Int32Array(B.length).fill(-1), pair = (i: number, j: number) => { toB[i] = j; toA[j] = i; };
  if (!A.length || !B.length) return { toB, toA }; // an error leaves nothing to match
  const children = (els: El[]) => { const c: number[][] = els.map(() => []); els.forEach((e, i) => { if (e.parent >= 0) c[e.parent].push(i); }); return c; }, kidsA = children(A), kidsB = children(B);
  const same = (count: number) => {
    const read = (els: El[], done: Int32Array) => { const m = new Map<string, number[]>(); els.forEach((e, i) => { const k = e.full || e.picture?.src || e.label; if (k && done[i] < 0) { const key = e.tag + '|' + k; m.get(key)?.push(i) ?? m.set(key, [i]); } }); return m; }, mb = read(B, toA);
    for (const [k, l] of read(A, toB)) { const r = mb.get(k); if (r?.length === l.length && l.length <= count) l.forEach((i, n) => pair(i, r[n])); }
  };
  const upwards = () => {
    for (let j = B.length - 1; j > 0; j--) if (toA[j] < 0) {
      const votes = new Map<number, number>(); for (const c of kidsB[j]) if (toA[c] >= 0) { const p = A[toA[c]].parent; if (p > 0 && toB[p] < 0) votes.set(p, (votes.get(p) ?? 0) + 1); }
      const best = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0]; if (best !== undefined && (A[best].tag === B[j].tag || common(A[best].cls, B[j].cls) > 0)) pair(best, j);
    }
  };
  /** An element and, while it holds a single one, what is inside: any of them may be the one that got a box around it. */
  const inside = (kids: number[][], done: Int32Array, i: number) => { const out = [i]; while (kids[i].length === 1 && done[kids[i][0]] < 0) out.push(i = kids[i][0]); return out; };
  const align = (l: number[], r: number[]) => {
    if (!l.length || !r.length || l.length * r.length > 250_000) return;
    const W = r.length + 1, best = new Float64Array((l.length + 1) * W), deepA = l.map(i => inside(kidsA, toB, i)), deepB = r.map(j => inside(kidsB, toA, j));
    const s = deepA.map(p => deepB.map(q => { let top = { v: -1, i: -1, j: -1 }; for (const i of p) for (const j of q) if (i === p[0] || j === q[0]) { const v = alike(A[i], B[j]); if (v >= 1.5 && v > top.v) top = { v, i, j }; } return top; }));
    for (let x = l.length - 1; x >= 0; x--) for (let y = r.length - 1; y >= 0; y--) best[x * W + y] = Math.max(best[(x + 1) * W + y], best[x * W + y + 1], s[x][y].v > 0 ? s[x][y].v + best[(x + 1) * W + y + 1] : 0);
    for (let x = 0, y = 0; x < l.length && y < r.length;) if (s[x][y].v > 0 && best[x * W + y] === s[x][y].v + best[(x + 1) * W + y + 1]) { pair(s[x][y].i, s[x][y].j); x++; y++; } else if (best[x * W + y] === best[(x + 1) * W + y]) x++; else y++;
  };
  const downwards = () => {
    for (let j = 0; j < B.length; j++) if (toA[j] >= 0) {
      let l = kidsA[toA[j]].filter(i => toB[i] < 0), r = kidsB[j].filter(k => toA[k] < 0); align(l, r);
      // What is left may sit one box deeper in one of the two.
      for (let depth = 0; depth < 3; depth++) { l = l.filter(i => toB[i] < 0); r = r.filter(k => toA[k] < 0); if (!l.length && !r.length) break; const open = (side: number[], kids: number[][], done: Int32Array) => side.flatMap(i => kids[i].length ? kids[i].filter(k => done[k] < 0) : [i]), l2 = open(l, kidsA, toB), r2 = open(r, kidsB, toA); align(l, r2); align(l2.filter(i => toB[i] < 0), r.filter(k => toA[k] < 0)); l = l2; r = r2; }
    }
  };
  pair(0, 0); same(1); upwards(); downwards(); same(1); same(Infinity); upwards(); downwards(); return { toB, toA };
}
