import { expect, test } from 'vitest';
import { choose } from '../src/session.ts';

test('two pages of each kind are enough', () => {
  expect(choose(['/post/1', '/post/2', '/post/3', '/about'], ['/'], 20).pages).toEqual(['/post/1', '/post/2', '/about']);
  expect(choose(['/season/2026/fall', '/season/2027/fall', '/season/2028/fall'], ['/'], 20).pages).toHaveLength(2);
  expect(choose([...'abcdefghi'].map(s => `/blog/${s}`), ['/'], 20).pages).toHaveLength(2);
  expect(choose(['a', 'b', 'c', 'd', 'e', 'f'].map(s => `/${s}`), ['/'], 20).pages).toHaveLength(6);
});
test('pages with names of their own are different pages', () => {
  const settings = ['profile', 'billing', 'team', 'security', 'alerts'].map(s => `/settings/${s}`), docs = ['intro', 'api', 'theming'].map(s => `/docs/v2/${s}`), user = ['posts', 'likes', 'about'].map(s => `/user/12/${s}`);
  for (const l of [settings, docs, user]) expect(choose(l, ['/'], 20).pages).toEqual(l);
});
test('says which kinds it did not open whole', () => expect(choose(['/post/1', '/post/2', '/post/3', '/post/4', ...[...'abcdefghi'].map(s => `/blog/${s}`)], ['/'], 20).alike).toEqual(new Map([['/post/…', 2], ['/blog/…', 7]])));
test('a slash at the end changes nothing', () => expect(choose([...'abcdefghijkl'].map(s => `/blog/${s}/`), ['/'], 20).pages).toEqual(['/blog/a/', '/blog/b/']));
test('opens pages that only look like something else, and says what it leaves out', () => { const fine = ['/design-outsourcing', '/blog-outreach', '/docs/2.10', '/@john.doe'], r = choose([...fine, '/logout', '/me/sign-out/', '/doc.pdf'], ['/'], 20); expect(r.pages).toEqual(fine); expect(r.shut).toEqual(['/logout', '/me/sign-out/', '/doc.pdf']); });
test('never opens addresses that do something, files or the api', () => expect(choose(['/logout', '/auth/sign-out', '/api/x', '/feed.xml', '/posts/delete', '/ok'], ['/'], 20).pages).toEqual(['/ok']));
test('says how many were left out', () => expect(choose(['/a', '/b', '/c'], ['/'], 3)).toEqual({ pages: ['/a', '/b'], more: 1 }));
