import { expect, test } from 'vitest';
import { choose } from '../src/session.ts';

test('two pages of each kind are enough', () => {
  expect(choose(['/post/1', '/post/2', '/post/3', '/about'], ['/'], 20).pages).toEqual(['/post/1', '/post/2', '/about']);
  expect(choose(['/season/2026/fall', '/season/2026/summer', '/season/2027/fall'], ['/'], 20).pages).toHaveLength(2);
  expect(choose(['a', 'b', 'c', 'd', 'e', 'f'].map(s => `/blog/${s}`), ['/'], 20).pages).toHaveLength(2);
  expect(choose(['a', 'b', 'c', 'd', 'e', 'f'].map(s => `/${s}`), ['/'], 20).pages).toHaveLength(6);
});
test('never opens addresses that do something, files or the api', () => expect(choose(['/logout', '/auth/sign-out', '/api/x', '/feed.xml', '/posts/delete', '/ok'], ['/'], 20).pages).toEqual(['/ok']));
test('says how many were left out', () => expect(choose(['/a', '/b', '/c'], ['/'], 3)).toEqual({ pages: ['/a', '/b'], more: 1 }));
