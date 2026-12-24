import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import sanitizeHtml from 'sanitize-html';
import { richTextHtml } from '../../src/lib/rich-text.ts';
import { sanitizeRichTextInput } from '../rich-text.ts';

// R-03: pustaka berat tidak boleh kembali ke berkas JavaScript kunjungan pertama. Yang diperiksa
// adalah impor statis: `import type` hilang saat kompilasi dan `import()` menjadi berkas terpisah.

const ROOT = process.cwd();
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolveLocal(from: string, specifier: string): string | null {
  const base = join(dirname(from), specifier);
  return EXTENSIONS.map((extension) => base + extension).find((path) => /\.tsx?$/.test(path) && existsSync(path)) ?? null;
}

/** Semua modul yang ikut terunduh bersama `entry`: berkas lokal (relatif ke akar repo) dan nama paket. */
function staticImports(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [join(ROOT, entry)];
  for (let file = queue.pop(); file; file = queue.pop()) {
    const name = relative(ROOT, file).replaceAll('\\', '/');
    if (seen.has(name)) continue;
    seen.add(name);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
      const local = match[1].startsWith('.') ? resolveLocal(file, match[1]) : null;
      if (local) queue.push(local);
      else seen.add(match[1]);
    }
  }
  return seen;
}

function assertAbsent(entry: string, banned: RegExp[]) {
  const imports = [...staticImports(entry)];
  assert.ok(imports.length > 2, `${entry}: penelusuran impor tidak berjalan`);
  for (const pattern of banned) {
    assert.deepEqual(imports.filter((name) => pattern.test(name)), [], `${entry} memuat ${pattern} sejak awal`);
  }
}

const RICH_TEXT_PARSER = /^(?:sanitize-html|postcss|htmlparser2)$/;
const MOTION = /^motion(?:\/|$)/;
const EDITOR = /^@tiptap\//;
const CHARTS = /^recharts/;
const PREVIEW_DATA = /^src\/lib\/mock-preview/;

test('R-03: alur responden tidak memuat pustaka ruang kerja, animasi, atau pembersih HTML', () => {
  const banned = [RICH_TEXT_PARSER, MOTION, EDITOR, CHARTS, PREVIEW_DATA, /^radix-ui$|^@radix-ui\//, /components\/AdminSidebar/, /components\/Shell\.tsx/];
  // Layout dan not-found akar ikut terkirim bersama setiap halaman, jadi keduanya terikat aturan yang sama.
  for (const entry of ['src/app/s/[token]/form/page.tsx', 'src/app/layout.tsx', 'src/app/not-found.tsx']) assertAbsent(entry, banned);
  assert.ok(staticImports('src/app/s/[token]/form/page.tsx').has('src/lib/rich-text.ts'), 'penelusuran mencapai modul terdalam');
});

test('R-03: editor dan admin memuat tiptap serta recharts di luar berkas awal', () => {
  for (const entry of ['src/screens/CreatorSusun.tsx', 'src/screens/CreatorCore.tsx', 'src/screens/CreatorData.tsx']) {
    assertAbsent(entry, [RICH_TEXT_PARSER, MOTION, EDITOR, CHARTS, PREVIEW_DATA]);
  }
  for (const entry of [...['Summary', 'Accounts', 'Audit', 'Integration', 'Requests'].map((page) => `src/screens/admin/Admin${page}.tsx`), 'src/screens/OrgSummary.tsx']) assertAbsent(entry, [CHARTS, PREVIEW_DATA]);
});

/** Perender sebelum R-03, dipakai sebagai acuan. Urutan atribut tautan diseragamkan karena tidak bermakna di HTML. */
function referenceHtml(value: string): string {
  return sanitizeHtml(value, {
    allowedTags: ['p', 'br', 'strong', 'em', 'u', 'a', 'ul', 'ol', 'li'],
    allowedAttributes: { a: ['href', 'target', 'rel'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    nestingLimit: 24,
    transformTags: {
      a: (tagName, { href }): sanitizeHtml.Tag => (
        { tagName, attribs: href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {} }
      ),
    },
  });
}

test('R-03: HTML yang disimpan server dirender persis sama oleh pembersih ringan', () => {
  const samples = [
    '<p>Satu <strong>tebal</strong> <em>miring</em> <u>garis</u></p><p>Dua</p>',
    '<p>baris<br>baru</p><ul><li>a</li><li><p>b</p><ol><li>c</li></ol></li></ul>',
    '<p>5 &lt; 6 &amp; 7 &gt; 2, "kutip" \'tunggal\' &amp;lt; &nbsp; é 😀</p>',
    '<p><a href="https://contoh.test/?a=1&amp;b=2#x">tautan</a> <a href="mailto:a@contoh.test">surat</a> <a href="/relatif">r</a></p>',
    '<p><a target="_self" href="https://contoh.test">urutan atribut</a> <a href="javascript:alert(1)">tanpa href</a> <a>kosong</a></p>',
    '<div><p>dibungkus</p></div><h1>judul</h1><script>alert(1)</script><p>akhir</p>',
    '<ul><li>satu<li>dua</ul><p>tak ditutup <strong>tebal',
  ];
  for (const sample of samples) {
    const stored = sanitizeRichTextInput(sample, 'purpose', 4000);
    assert.equal(richTextHtml(stored), referenceHtml(stored), sample);
  }
});

test('R-03: HTML acak yang lolos server tetap sama, dan HTML mentah selalu aman', () => {
  // Generator berbenih tetap agar kegagalan dapat diulang.
  let seed = 20261225;
  const next = (max: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 8) % max;
  };
  const pieces = [
    '<p>', '</p>', '<br>', '<br/>', '</br>', '<strong>', '</strong>', '<em>', '</em>', '<u>', '</u>', '<ul>', '</ul>', '<ol>', '</ol>', '<li>', '</li>',
    '<a href="https://a.test/?x=1&y=2">', "<a href='javascript:alert(1)'>", '<a href=" java\nscript:alert(1)">', '<a href="&#106;avascript:alert(1)">',
    '<a href="javascript&colon;alert(1)">', '<a href="//jahat.test">', '<a href="/\\jahat.test">', '<a href=data:text/html,x>', '<a onclick="x()" href="https://b.test">', '</a>',
    '<script>', '</script>', '<style>', '</style>', '<img src=x onerror=alert(1)>', '<svg onload=alert(1)>', '<!-- -->', '<!--', '<P ONCLICK=x>', '<a href="x" "onmouseover=alert(1)>',
    'teks', ' ', '\n', '&', '&amp;', '&lt;script&gt;', '&#60;', '<', '>', '"', "'", '`', '=', '</', '<p', '<a href="',
  ];
  const richTag = /<\/?(?:p|br|strong|em|u|a|ul|ol|li)\b/i;
  let compared = 0;
  for (let round = 0; round < 4000; round += 1) {
    const raw = Array.from({ length: 1 + next(14) }, () => pieces[next(pieces.length)]).join('');
    const stored = sanitizeRichTextInput(raw, 'purpose', 4000);
    const rendered = richTextHtml(stored);
    if (richTag.test(stored)) assert.equal(rendered, referenceHtml(stored), JSON.stringify(raw));

    const direct = richTextHtml(raw);
    // Aman bila setiap `<` membuka tag dari daftar izin dengan bentuk tetap, dan pembersih server tidak menemukan apa pun untuk dibuang.
    const leftover = direct.replace(/<\/?(?:p|strong|em|u|a|ul|ol|li)>|<br ?\/?>|<a (?:href="[^"<>]*" )?target="_blank" rel="noopener noreferrer">/g, '');
    assert.doesNotMatch(leftover, /</, JSON.stringify({ raw, direct }));
    for (const [, href] of direct.matchAll(/href="([^"]*)"/g)) {
      const decoded = href.replaceAll('&amp;', '&').replace(/\s/g, '');
      assert.doesNotMatch(decoded, /^(?:javascript|data|vbscript):|^[\\/]{2}/i, JSON.stringify({ raw, direct }));
    }
    if (!richTag.test(raw)) continue; // Teks tanpa tag memakai escapeHtml, bukan pembersih ini.
    compared += 1;
    // Keluaran mentah pun tidak menyisakan apa pun yang masih akan dibuang pembersih acuan, selain bentuk tautan tanpa href (dan `&#60;`, yang sama dengan `&lt;`).
    assert.equal(direct.replaceAll('<a target="_blank" rel="noopener noreferrer">', '<a>').replaceAll('&#60;', '&lt;'), referenceHtml(direct), JSON.stringify({ raw, direct }));
  }
  assert.ok(compared > 2_000, `hanya ${compared} kasus dibandingkan`);
});

test('R-03: teks bersarang dan tag tak tertutup tidak membuat perender macet', () => {
  const started = performance.now();
  for (const piece of ['<', '<a "', '<p>', '<!--', '<a href="', '&', '<ul><li>']) richTextHtml(`<p>${piece.repeat(20_000)}`);
  assert.ok(performance.now() - started < 2_000);
});
