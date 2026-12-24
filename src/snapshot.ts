export type Rect = [x: number, y: number, w: number, h: number];
export interface El {
  parent: number; tag: string; id: string; cls: string[];
  /** Text directly inside, and all the text below. */
  text: string; full: string; label: string;
  rect: Rect; lines: Rect[]; styles: Record<string, string>;
  seen: boolean; paints: boolean; /** Has a background, a border or something else that shows its edges. */ boxed: boolean; clickable: boolean;
  /** Out of sight in a box that scrolls: the part of the picture where that box is. */ out?: Rect;
  picture?: { src: string; broken: boolean; stretched: boolean };
  /** The element on top of this one, and whether it hides what is below. */
  under?: { by: number; opaque: boolean; /** A bar fixed to the bottom, seen at the end of the page. */ bar?: boolean };
  contrast?: number; cut: boolean; crushed: boolean; sticksOut: boolean;
}
export interface Shot { els: El[]; width: number; height: number; status: number; /** The code of the app fails here. */ error?: string; /** A file from another site could not be fetched. */ partial?: boolean; /** Longer than what fits in the picture. */ long: boolean; /** The same page in dark mode, if it has one. */ dark?: Shot; /** Where it ended up, and where it links to. */ path: string; /** The other site it ended up in. */ left?: string; links: string[]; png: Uint8Array; /** Decoded when first needed; `drop` lets go of them. */ readonly pixels: { w: number; h: number; data: Uint8Array }; drop(): void }

/** Runs inside the page: it cannot use anything from outside. */
export function snapshot(viewWidth: number): El[] {
  const PROPS = ('display position visibility opacity color background-color background-image font-size font-weight font-family font-style line-height letter-spacing text-align text-transform text-decoration-line white-space overflow-x overflow-y width height min-width min-height max-width max-height ' +
    'padding-top padding-right padding-bottom padding-left margin-top margin-right margin-bottom margin-left top right bottom left flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self justify-content row-gap column-gap grid-template-columns grid-template-rows grid-column-start grid-column-end order float ' +
    'border-top-width border-right-width border-bottom-width border-left-width border-top-color border-right-color border-bottom-color border-left-color border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius box-shadow transform object-fit fill stroke filter ' +
    'rotate scale translate outline-style outline-width outline-color outline-offset text-shadow clip-path background-size background-position-x background-position-y text-decoration-color text-indent word-spacing backdrop-filter list-style-type list-style-position list-style-image').split(' ');
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'NEXTJS-PORTAL', 'VITE-ERROR-OVERLAY', 'BR', 'WBR']), LEAF = new Set(['svg', 'IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'SELECT', 'INPUT', 'TEXTAREA']);
  const ink = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!, known = new Map<string, number[]>();
  const rgba = (c: string) => { let v = known.get(c); if (!v) { ink.clearRect(0, 0, 1, 1); ink.fillStyle = '#000'; ink.fillStyle = c; ink.fillRect(0, 0, 1, 1); known.set(c, v = [...ink.getImageData(0, 0, 1, 1).data]); } return v; };
  const light = ([r, g, b]: number[]) => { const f = (v: number) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  /** Very long texts are kept short, with a number that changes if anything in them does. */
  const brief = (s: string) => { if (s.length <= 4000) return s; let h = 0; for (let i = 0; i < s.length; i++) h = Math.imul(h, 31) + s.charCodeAt(i) | 0; return `${s.slice(0, 4000)} #${h}`; };
  type Box = [number, number, number, number];
  const meet = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])], area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const ALL: Box = [-1e6, -1e6, 1e6, 1e6], els: El[] = [], nodes: Element[] = [], index = new Map<Element, number>(), sx = scrollX, sy = scrollY;

  /** What is inside an element as it is shown: a web component shows its own content, and puts what it was given in its slots. */
  const inside = (e: Element): Node[] => [...(e.shadowRoot ?? e).childNodes], shown = (e: Element) => { const given = e instanceof HTMLSlotElement ? e.assignedNodes() : []; return given.length ? given : inside(e); };
  const said = (n: Node): string => !(n instanceof Element) ? n.nodeType === 3 ? n.nodeValue ?? '' : '' : SKIP.has(n.tagName) ? '' : LEAF.has(n.tagName) ? n.textContent ?? '' : shown(n).map(said).join('');
  /** The words in a form field are not text of the page, but they are read all the same. */
  const field = (e: Element) => e instanceof HTMLSelectElement ? [...e.selectedOptions].map(o => o.label).join(', ') : e instanceof HTMLTextAreaElement ? e.value || e.placeholder : !(e instanceof HTMLInputElement) || e.type === 'hidden' ? '' : /^(checkbox|radio)$/.test(e.type) ? e.checked ? '✓' : '' : e.type === 'password' ? '•'.repeat(e.value.length) || e.placeholder : e.value || e.placeholder;
  let components = false;

  /** `hard` is what cannot be seen at all; `any` also counts areas that scroll. */
  const walk = (e: Element, parent: number, hard: Box, any: Box, faded: boolean) => {
    if (SKIP.has(e.tagName)) return;
    const cs = getComputedStyle(e), map = e.computedStyleMap(), r = e.getBoundingClientRect(), box: Box = [r.left + sx, r.top + sy, r.right + sx, r.bottom + sy], styles: Record<string, string> = {};
    for (const p of PROPS) styles[p] = map.get(p)?.toString() ?? '';
    // Without a line, its color is that of the text and says nothing.
    if (styles['outline-style'] === 'none') styles['outline-color'] = styles['outline-width'] = ''; if (styles['text-decoration-line'] === 'none') styles['text-decoration-color'] = ''; for (const s of ['top', 'right', 'bottom', 'left']) if (!parseFloat(cs.getPropertyValue(`border-${s}-width`))) styles[`border-${s}-color`] = '';
    const grown = e.getAttribute('data-lookdiff-box'); if (grown !== null) Object.assign(styles, JSON.parse(grown)); // it was let grow to take the picture
    const bar = e.getAttribute('data-lookdiff-bar'); if (bar !== null) styles.translate = bar; // it was moved to take the picture
    if (parent < 0) { const root = document.documentElement.computedStyleMap(); for (const p of ['background-color', 'background-image', 'background-size', 'background-position-x', 'background-position-y']) styles[`html ${p}`] = root.get(p)?.toString() ?? ''; }
    for (const side of ['before', 'after']) { const q = getComputedStyle(e, '::' + side); if (q.content !== 'none' && q.content !== 'normal' && cs.display !== 'none') { for (const p of ['content', 'color', 'background-color', 'background-image', 'display', 'opacity', 'position', 'width', 'height', 'top', 'left', 'border-top-width', 'border-left-width', 'border-top-left-radius', 'box-shadow', 'transform', 'rotate', 'scale', 'translate']) styles[`::${side} ${p}`] = q.getPropertyValue(p); if (parseFloat(q.borderTopWidth)) styles[`::${side} border-top-color`] = q.borderTopColor; } }
    if (e.matches(':placeholder-shown')) styles['::placeholder color'] = getComputedStyle(e, '::placeholder').color; if (cs.display === 'list-item' && cs.listStyleType !== 'none') styles['::marker color'] = getComputedStyle(e, '::marker').color;
    for (const p in styles) if (styles[p].includes(location.origin)) styles[p] = styles[p].replaceAll(location.origin, ''); // the two versions have different addresses
    const clips = (v: string) => v === 'hidden' || v === 'clip', scrolls = (v: string) => v === 'auto' || v === 'scroll';
    const lines: Rect[] = [], spots: Box[] = []; let text = ''; if (e.shadowRoot) components = true;
    for (const n of shown(e)) if (n.nodeType === 3 && clean(n.nodeValue)) { text += ' ' + n.nodeValue; const g = document.createRange(); g.selectNodeContents(n); for (const q of g.getClientRects()) if (q.width > 0.5) { lines.push([q.left + sx, q.top + sy, q.width, q.height]); spots.push([q.left + sx, q.top + sy, q.right + sx, q.bottom + sy]); } }
    const own = (b: Box): Box => { const o: Box = [...b]; if (clips(cs.overflowX)) { o[0] = Math.max(o[0], box[0]); o[2] = Math.min(o[2], box[2]); } if (clips(cs.overflowY)) { o[1] = Math.max(o[1], box[1]); o[3] = Math.min(o[3], box[3]); } return o; };
    const inner = own(hard); let innerAny = own(any); if (scrolls(cs.overflowX) || scrolls(cs.overflowY)) innerAny = meet(innerAny, box);
    const gone = faded || cs.opacity === '0', visible = !gone && cs.visibility === 'visible' && cs.display !== 'none' && e.checkVisibility(), size = parseFloat(cs.fontSize), tidy = cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none';
    const shownText = spots.filter(s => area(meet(s, inner)) > 4), tops = [...new Set(lines.map(l => Math.round(l[1])))].sort((a, b) => a - b), tag = e.tagName.toLowerCase(), i = els.length;
    const clear = (c: string) => rgba(c)[3] < 8, border = ['top', 'right', 'bottom', 'left'].some(s => parseFloat(cs.getPropertyValue(`border-${s}-width`)) > 0 && !clear(cs.getPropertyValue(`border-${s}-color`))),
      boxed = border || !clear(cs.backgroundColor) || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' || Object.keys(styles).some(k => k.startsWith('::'));
    const el: El = {
      parent, tag, id: e.id, cls: [...e.classList], text: clean(text), full: '', label: clean(e.getAttribute('aria-label') || e.getAttribute('alt') || e.getAttribute('placeholder')),
      rect: [box[0], box[1], r.width, r.height], lines, styles, seen: visible && (area(meet(box, hard)) > 4 || shownText.length > 0),
      paints: visible && (LEAF.has(e.tagName) || !!text || boxed), boxed,
      clickable: e.matches('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab]'),
      cut: visible && !tidy && shownText.length > 0 && shownText.some(s => area(meet(s, inner)) < area(s) * 0.85),
      crushed: visible && tops.some((t, k) => k > 0 && t - tops[k - 1] > 1 && t - tops[k - 1] < size * 0.72), sticksOut: visible && [box, ...spots].some(b => { const c = meet(b, meet(innerAny, any)); return area(c) > 4 && c[2] > viewWidth + 1; }),
    };
    if (e instanceof HTMLImageElement) { const px = (...l: string[]) => l.reduce((n, p) => n + parseFloat(cs.getPropertyValue(p)), 0), edge = cs.boxSizing === 'border-box', a = e.naturalWidth / e.naturalHeight, b = (px('width') - (edge ? px('padding-left', 'padding-right', 'border-left-width', 'border-right-width') : 0)) / (px('height') - (edge ? px('padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width') : 0)); el.picture = { src: (e.currentSrc || e.src).replace(location.origin, ''), broken: e.complete && !e.naturalWidth && !!e.getAttribute('src'), stretched: cs.objectFit === 'fill' && r.width > 8 && r.height > 8 && Math.abs(Math.log(a / b)) > 0.12 }; }
    if (LEAF.has(e.tagName)) el.text = clean(field(e));
    if (el.seen && !area(meet(box, any)) && r.width * r.height > 4) el.out = [any[0], any[1], Math.max(0, any[2] - any[0]), Math.max(0, any[3] - any[1])];
    els.push(el); nodes.push(e); index.set(e, i);
    if (!LEAF.has(e.tagName)) for (const c of shown(e)) if (c instanceof Element) walk(c, i, inner, innerAny, gone);
    el.full = LEAF.has(e.tagName) ? el.text : brief(clean(components ? said(e) : e.textContent)); el.seen ||= els.some((c, k) => k > i && c.parent === i && c.seen);
  };
  walk(document.body, -1, ALL, ALL, false);

  /** What holds an element as it is shown, through the slots and edges of web components. */
  const above = (e: Element): Element | null => { const root = e.getRootNode(); return e.assignedSlot ?? e.parentElement ?? (root instanceof ShadowRoot ? root.host : null); }, holds = (a: Element, b: Element) => { for (let e: Element | null = b; e; e = above(e)) if (e === a) return true; return false; };
  /** Everything at a point, as seen from the innermost component the element is in: from outside, only the component itself shows. */
  const pile = (e: Element, x: number, y: number) => { let root = e.getRootNode(); for (let u: Element | null = e; u; u = u.parentElement) if (u.assignedSlot) { root = u.assignedSlot.getRootNode(); break; } return (root as ShadowRoot | Document).elementsFromPoint(x, y); };
  // What lies on top of each text and control, one screen at a time.
  const jobs = els.map((el, i) => ({ el, i, at: el.lines[0] ?? el.rect })).filter(j => j.el.seen && !j.el.out && (j.el.lines.length || j.el.clickable || LEAF.has(nodes[j.i].tagName))).sort((a, b) => a.at[1] - b.at[1]);
  const bars = nodes.flatMap((e, i) => e.hasAttribute('data-lookdiff-bar') ? [{ e: e as HTMLElement, i, r: els[i].rect }] : []); for (const b of bars) b.e.style.pointerEvents = 'none';
  // What lets clicks through is on top all the same, but it has to be asked for. It only covers if nothing shows through it.
  const mute = new Map<Element, string | null>(); for (const e of nodes) if (getComputedStyle(e).pointerEvents === 'none' && !bars.some(b => holds(b.e, e))) mute.set(e, e.getAttribute('style')); for (const e of mute.keys()) (e as HTMLElement).style.setProperty('pointer-events', 'auto', 'important');
  const thick = (e: Element) => { if (rgba(getComputedStyle(e).backgroundColor)[3] <= 229 || getComputedStyle(e).mixBlendMode !== 'normal') return false; let o = 1; for (let u: Element | null = e; u; u = above(u)) o *= +getComputedStyle(u).opacity; return o > 0.9; };
  for (const { el, i, at } of jobs) {
    const x = at[0] + at[2] / 2, y = at[1] + at[3] / 2, me = nodes[i]; if (x < 0 || x >= viewWidth || y < 0) continue;
    const bar = bars.find(b => !holds(b.e, me) && x > b.r[0] && x < b.r[0] + b.r[2] && y > b.r[1] && y < b.r[1] + b.r[3]); if (bar && rgba(getComputedStyle(bar.e).backgroundColor)[3] > 229) { el.under = { by: bar.i, opaque: true, bar: true }; continue; }
    if (y - scrollY < innerHeight * 0.25 || y - scrollY > innerHeight * 0.75) scrollTo({ top: y - innerHeight / 2, behavior: 'instant' });
    const stack = pile(me, x - scrollX, y - scrollY), pos = stack.indexOf(me), solid = (e: Element) => { if (mute.has(e)) return thick(e); const s = getComputedStyle(e); return LEAF.has(e.tagName) && e.tagName !== 'INPUT' || s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 229; };
    const top = stack[0]; if (!top) continue;
    const over = stack.slice(0, pos < 0 ? 0 : pos).filter(e => !holds(me, e) && !holds(e, me) && (!mute.has(e) || thick(e))), first = over.find(solid) ?? over[0];
    if (first && !first.closest('nextjs-portal')) { const up = (e: Element | null): number => e ? index.get(e) ?? up(above(e)) : -1; el.under = { by: up(first), opaque: solid(first) }; }
    if (el.lines.length && pos >= 0) {
      let bg: number[] | undefined = [255, 255, 255, 255];
      for (const e of stack.slice(pos)) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none' || (LEAF.has(e.tagName) && e !== me)) { bg = undefined; break; } const c = rgba(s.backgroundColor); if (c[3] > 229) { bg = c; break; } if (c[3] > 8) { bg = undefined; break; } }
      const c = rgba(getComputedStyle(me).color); if (bg && c[3] > 229 && !/text/.test(getComputedStyle(me).backgroundClip)) { const [p, q] = [light(c), light(bg)]; el.contrast = (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); }
    }
  }
  for (const b of bars) b.e.style.pointerEvents = ''; for (const [e, was] of mute) if (was === null) e.removeAttribute('style'); else e.setAttribute('style', was); scrollTo({ top: sy, behavior: 'instant' }); return els;
}
