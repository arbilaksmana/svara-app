/** Penjaga statis untuk konfigurasi operasional dan perintah yang dijanjikan dokumentasi. Tidak butuh basis data. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const read = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const DOCS = ['README.md', ...readdirSync('docs').filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];
/** Perintah bawaan pnpm yang memang bukan script di package.json. */
const PNPM_BUILTIN = new Set(['install', 'audit', 'outdated', 'exec', 'run']);

test('F5: setiap GitHub Action dikunci ke SHA commit lengkap dengan komentar versi', () => {
  let total = 0;
  for (const name of readdirSync('.github/workflows')) {
    for (const [, reference] of read(`.github/workflows/${name}`).matchAll(/^\s*(?:- )?uses:\s*(.+)$/gm)) {
      total += 1;
      assert.match(reference!, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${name}: ${reference}`);
    }
  }
  assert.ok(total >= 14, `hanya ${total} pemakaian action ditemukan`);
});

test('F3: service api dikunci satu replika di kedua berkas Compose', () => {
  for (const file of ['deploy/compose.prod.yml', 'docker-compose.yml']) {
    const api = /\n {2}api:\n([\s\S]*?)\n {2}\w+:\n/.exec(read(file))?.[1] ?? '';
    assert.match(api, /\n {4}deploy:\n {6}replicas: 1\n/, file);
  }
});

test('R-05: setiap perintah pnpm yang disebut dokumentasi ada di package.json', () => {
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
  for (const file of DOCS) {
    for (const [, command] of read(file).matchAll(/\bpnpm (?:run )?([a-z][a-z0-9:-]*[a-z0-9])(?![\w:*])/g)) {
      assert.ok(command! in scripts || PNPM_BUILTIN.has(command!), `${file} menyebut \`pnpm ${command}\` yang tidak ada`);
    }
  }
});

test('R-05: setiap skrip yang disebut dokumentasi dan package.json ada di repo', () => {
  for (const file of [...DOCS, 'package.json']) {
    for (const [path] of read(file).matchAll(/(?<![\w/.-])(?:server|scripts|deploy)\/[\w./-]+\.(?:ts|mjs|sh|ya?ml)\b/g)) {
      assert.ok(existsSync(path), `${file} menyebut ${path} yang tidak ada`);
    }
  }
});

test('R-07: setiap gambar, font, dan berkas di public/ tercatat asal dan lisensinya', () => {
  const catalog = read('docs/aset-dan-lisensi.md');
  const fonts = readdirSync('src/assets/fonts');
  for (const name of [...readdirSync('public'), ...readdirSync('scene-src')]) {
    assert.ok(catalog.includes(name), `${name} belum dicatat di docs/aset-dan-lisensi.md`);
  }
  for (const name of fonts) assert.match(name, /^instrument-serif-(?:normal|italic)\.woff2$/, `font ${name} belum dicatat`);
});
