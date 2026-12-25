/** R-02: hanya halaman publik umum yang boleh diindeks; staging seluruhnya tidak. */
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { after, test } from 'node:test';
import { INDEXABLE_PATHS } from '../../src/lib/indexing.ts';

/* Spesifier non-literal: tipe `next` tidak ikut ke typecheck server (lihat redirects.test.ts). */
const { NextRequest } = await import(String('next/server.js')) as { NextRequest: new (url: string) => unknown };
const { proxy } = await import(String(new URL('../../src/proxy.ts', import.meta.url))) as {
  proxy: (request: unknown) => { headers: Headers };
};

const load = async <T>(path: string): Promise<T> => (await import(String(new URL(path, import.meta.url))) as { default: T }).default;
const robots = await load<() => { sitemap?: string }>('../../src/app/robots.ts');
const sitemap = await load<() => Array<{ url: string }>>('../../src/app/sitemap.ts');

const ORIGIN = 'https://svara.example.org';
const saved = { origin: process.env.APP_ORIGIN, noindex: process.env.SVARA_NOINDEX };

function site(origin: string | undefined, noindex?: string): void {
  if (origin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = origin;
  if (noindex === undefined) delete process.env.SVARA_NOINDEX; else process.env.SVARA_NOINDEX = noindex;
}
const robotsTag = (path: string): string | null => proxy(new NextRequest(`${ORIGIN}${path}`)).headers.get('X-Robots-Tag');

/** Semua rute halaman dari pohon `src/app`, dengan segmen dinamis diisi contoh. */
const pages = readdirSync('src/app', { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file === 'page.tsx' || file.endsWith('/page.tsx'))
  .map((file) => `/${file.replace(/\/?page\.tsx$/, '').replaceAll(/\[\w+\]/g, 'contoh123')}`);

after(() => site(saved.origin, saved.noindex));

test('produksi: hanya halaman publik umum tanpa noindex, halaman lain dan rute tak dikenal noindex', () => {
  site(` ,${ORIGIN}/`);
  assert.deepEqual([...INDEXABLE_PATHS].sort(), ['/', '/integration', '/privacy', '/terms']);
  assert.ok(pages.length > 30 && pages.includes('/s/contoh123/form'));
  for (const path of [...pages, '/s/pl_rahasia', '/jalur-baru']) {
    assert.equal(robotsTag(path), INDEXABLE_PATHS.includes(path) ? null : 'noindex, nofollow', path);
  }
  assert.deepEqual(sitemap().map((entry) => entry.url), INDEXABLE_PATHS.map((path) => `${ORIGIN}${path}`));
  assert.equal(robots().sitemap, `${ORIGIN}/sitemap.xml`);
});

test('robots.txt tidak menyebut jalur mana pun yang tidak diindeks', () => {
  for (const noindex of [undefined, '1']) {
    site(ORIGIN, noindex);
    assert.doesNotMatch(JSON.stringify(robots()), /\/(?:s|admin|creator|auth|akun|onboarding|api)\b/);
  }
});

test('staging, lokal, dan APP_ORIGIN yang tidak diisi: seluruh halaman noindex dan sitemap kosong', () => {
  for (const [origin, noindex] of [[ORIGIN, '1'], ['http://127.0.0.1:3000', undefined], [undefined, undefined], ['bukan-url', undefined]] as const) {
    site(origin, noindex);
    for (const path of pages) assert.equal(robotsTag(path), 'noindex, nofollow', `${origin} ${path}`);
    assert.deepEqual(sitemap(), []);
    assert.equal(robots().sitemap, undefined);
  }
});
