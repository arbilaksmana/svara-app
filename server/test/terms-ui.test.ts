import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

/**
 * T17 dan T23: satu istilah per konsep pada teks yang dilihat pengguna.
 *
 *   pembuat survei  peran yang menyusun survei (bukan creator, kreator, pengelola survei, atau "minta pengelola")
 *   survei          yang disusun dan diisi (bukan instrumen)
 *   respons         satu kiriman yang masuk dan jumlahnya (bukan kiriman, tanggapan)
 *   jawaban         isi yang ditulis responden
 *   ruang kerja     (bukan workspace)
 */
const OLD_TERMS = /\b(?:creator|kreator|workspace|instrumen|kiriman|tanggapan|surel|consumer|konsumen)\b|pengelola survei|\b(?:minta|hubungi|dikirim ke) pengelola\b|lintas[- ]organisasi|lintas-org|secret manager|run retensi/iu;

/** Sisa yang disengaja. Setiap entri harus masih terpakai, jadi daftar ini tidak bisa basi. */
const KEPT: Array<{ file: RegExp; text: RegExp; why: string }> = [
  { file: /^src\/screens\/IntegrationDocs\.tsx$/u, text: /consumer|konsumen/iu, why: 'dokumentasi API memakai nama kolom dan opsi perintah yang sebenarnya' },
  { file: /^server\/import-instrument\/excel-template/u, text: /Instrumen/u, why: 'nama lembar dan judul bawaan templat Excel dibaca lagi oleh pengimpor' },
  { file: /^server\/import-instrument\/interpret\.ts$/u, text: /lembar Instrumen/u, why: 'menunjuk nama lembar pada templat Excel' },
  { file: /^server\/(?:seed-data|notice-provisioning)\.ts$/u, text: /./u, why: 'teks pemberitahuan berversi; mengubahnya berarti versi baru yang harus disetujui lagi' },
  { file: /^server\/technostress-xlsx\.ts$/u, text: /xmlns/u, why: 'nama unsur XML di dalam berkas Excel' },
  { file: /^server\/routes\/admin\.ts$/u, text: /^consumer /u, why: 'pesan API menyebut nama kolom permintaan' },
];

type Found = { file: string; line: number; text: string };

function visibleStrings(root: string): Found[] {
  const found: Found[] = [];
  const read = (file: string) => {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const add = (node: ts.Node, raw: string) => {
      const text = raw.replace(/\s+/gu, ' ').trim();
      // Kelas CSS, nama kolom, rute, dan SQL bukan kalimat; kata tunggal dianggap teks bila berhuruf besar.
      const sentence = /^[A-Z][a-z]/u.test(text) || (/[a-z,.:;)}] [a-z(“"$]/iu.test(text) && !/[\w-]+-[\w[]+ [\w:[\]-]+-|^(?:SELECT|INSERT|UPDATE|DELETE|WITH|CREATE)\b|\b(?:WHERE|FROM|ORDER BY)\b/u.test(text));
      if (sentence) found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
    };
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) return;
      if (ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text);
      else if (ts.isTemplateExpression(node)) add(node, [node.head.text, ...node.templateSpans.map((span) => `…${span.literal.text}`)].join(''));
      ts.forEachChild(node, visit);
    };
    visit(source);
  };
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!/^(?:test|scripts|migrations|fixtures)$/u.test(entry.name)) walk(path);
      } else if (/\.tsx?$/u.test(entry.name) && !/\.test\./u.test(entry.name)) read(path);
    }
  };
  walk(root);
  return found;
}

const strings = [...visibleStrings('src'), ...visibleStrings('server')];

test('pemindai benar-benar membaca teks layar, server, dan email', () => {
  for (const [file, text] of [
    ['src/screens/Respondent.tsx', 'Lanjutkan isian sebelumnya'],
    ['server/mailer.ts', 'Undangan survei'],
    ['server/routes/public.ts', 'Versi ini sudah tidak menerima respons.'],
  ]) assert.ok(strings.some((item) => item.file === file && item.text.includes(text!)), `${file}: ${text}`);
});

test('T17/T23: istilah lama tidak tersisa di teks yang dilihat pengguna', () => {
  const left = strings
    .filter(({ text }) => OLD_TERMS.test(text))
    .filter(({ file, text }) => !KEPT.some((kept) => kept.file.test(file) && kept.text.test(text)));
  assert.deepEqual(left.map(({ file, line, text }) => `${file}:${line}: ${text}`), []);
});

test('T17: daftar pengecualian istilah tidak memuat entri yang sudah tidak dipakai', () => {
  for (const kept of KEPT) {
    assert.ok(strings.some(({ file, text }) => kept.file.test(file) && kept.text.test(text) && OLD_TERMS.test(text)), kept.why);
  }
});
