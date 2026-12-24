/** Each case is one edit somebody could make. `at` is the element the report must point to, `kind` what it must call it. */
export interface Case { name: string; css?: string; edit?: (html: string) => string; at?: string; kind?: string; view?: 'desktop' | 'mobile' }
const swap = (a: string, b: string) => (h: string) => { if (!h.includes(a)) throw new Error('not in the page: ' + a); return h.replace(a, b); };

export const BREAKS: Case[] = [
  { name: 'titles stop wrapping', css: '.card h3{white-space:nowrap}', at: '.card h3', kind: 'overlap' },
  { name: 'white text on a white button', css: '.buy{background:#fff}', at: '.buy', kind: 'unreadable' },
  { name: 'hero wider than a phone', css: '.hero{width:700px}', at: '.hero', kind: 'sideways', view: 'mobile' },
  { name: 'price cut off', css: '.total{width:30px;overflow:hidden;white-space:nowrap}', at: '.total', kind: 'cut' },
  { name: 'fixed banner over the button', edit: swap('<main>', '<div class="promo" style="position:absolute;left:0;right:0;top:120px;height:190px;background:#ffe9a8">Free shipping this week</div><main>'), at: '.promo', kind: 'covered' },
  { name: 'image address broken', edit: swap('src="IMG2"', 'src="/nope.png"'), at: '.card img', kind: 'image' },
  { name: 'image stretched', css: '.card img{object-fit:fill;height:220px}', at: '.card img', kind: 'stretched' },
  { name: 'pay button lost', edit: swap('<button class="btn pay" type="button">Pay now</button>', ''), at: '.pay', kind: 'removed' },
  { name: 'menu hidden on phones', css: '@media(max-width:600px){nav{display:none}}', at: 'nav', kind: 'hidden', view: 'mobile' },
  { name: 'invisible layer blocks the form', edit: swap('<section class="panel">', '<section class="panel" style="position:relative"><div class="veil" style="position:absolute;inset:0"></div>'), at: '.veil', kind: 'covered' },
  { name: 'grid falls to one column', css: '.grid{grid-template-columns:1fr}', at: '.grid', kind: 'style' },
  { name: 'missing value printed', edit: swap('<b class="total">€18.00</b>', '<b class="total">€undefined</b>'), at: '.total', kind: 'junk' },
  { name: 'cards not rendered', edit: h => h.replace(/<li class="card">[\s\S]*<\/li>/, ''), at: '.card', kind: 'removed' },
  { name: 'heading too large for a phone', css: '.hero h1{font-size:120px}', at: '.hero h1', kind: 'sideways', view: 'mobile' },
  { name: 'negative margin', css: '.hero .lead{margin-top:-38px}', at: '.lead', kind: 'overlap' },
  { name: 'lines on top of each other', css: '.legal{line-height:.4}', at: '.legal', kind: 'crushed', view: 'mobile' },
  { name: 'brand colour changed', css: ':root{--brand:#0b8a5f}', at: '.btn', kind: 'style' },
  { name: 'one line pushes everything', edit: swap('<ul class="grid">', '<p class="tip">Tip: tap a cup to see more.</p><ul class="grid">'), at: '.tip', kind: 'added' },
  { name: 'icon ten times bigger', css: '.panel svg{width:200px;height:200px}', at: '.panel svg', kind: 'style' },
  { name: 'section collapsed', css: '.note{height:0;overflow:hidden}', at: '.note', kind: 'hidden' },
];
/** None of these can be seen, so none may be reported. */
export const HARMLESS: Case[] = [
  { name: 'nothing' },
  { name: 'class renamed', edit: h => h.replaceAll('lead', 'subtitle') },
  { name: 'wrapper added', edit: h => h.replace('<ul class="grid">', '<div><ul class="grid">').replace('</ul>', '</ul></div>') },
  { name: 'wrapper around the text', edit: swap('<h2>Our workshop</h2>', '<h2><span>Our workshop</span></h2>') },
  { name: 'pixels written as rem', css: '.hero h1{margin-bottom:.5rem}.price{font-size:1rem}' },
  { name: 'colour written another way', css: '.btn{background:rgb(36 87 214)}' },
  { name: 'unused rule', css: '.modal{position:fixed;inset:0;color:red}.card:hover{transform:scale(2)}' },
  { name: 'z-index without effect', css: '.panel{position:relative;z-index:1}' },
  { name: 'attributes and spaces', edit: h => h.replaceAll('<li class="card">', '\n   <li   data-id="7" class="card">') },
  { name: 'tag swapped', edit: h => h.replace('<section class="note">', '<article class="note">').replace(/(ever quite the same colour\.<\/p>)<\/section>/, '$1</article>') },
];
const art = (a: string, b: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="${a}"/><circle cx="150" cy="100" r="60" fill="${b}"/></svg>`)}`;
export function build(html: string, c: Case = { name: '' }): string {
  const page = c.edit ? c.edit(html) : html, art4 = [art('#7f9a6b', '#dfe8d2'), art('#b3704a', '#f0d6c2'), art('#4a6fa5', '#d2e0f2'), art('#8a5a83', '#ecd6e8')];
  return art4.reduce((h, src, i) => h.replace(`IMG${i + 1}`, src), page).replace('</head>', () => `<style>${c.css ?? ''}</style></head>`);
}
