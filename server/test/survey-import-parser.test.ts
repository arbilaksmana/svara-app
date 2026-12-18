import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { decodeDocx } from '../import-instrument/docx.ts';
import { proposeInstrument } from '../import-instrument/proposal.ts';
import { ImportInputError } from '../import-instrument/types.ts';
import { docxFixture, labels, options, p, pdf, pdfFixture, textFixture, title, word } from './survey-import-fixtures.ts';

test('equivalent DOCX matrix, positioned text PDF and pasted list preserve question, section, option and score order', async () => {
  const proposals = await Promise.all([
    proposeInstrument('docx', docxFixture),
    proposeInstrument('pdf', pdfFixture),
    proposeInstrument('text', Buffer.from(textFixture)),
  ]);
  for (const proposal of proposals) {
    assert.equal(proposal.title, title);
    assert.deepEqual(proposal.questions.map(({ label, section, type, required, options }) => ({ label, section, type, required, options })),
      labels.map((label) => ({ label, section: 'Bagian A', type: 'likert', required: false, options })));
    const mismatch = proposal.warnings.find((warning) => warning.code === 'choice_semantics_mismatch');
    assert.equal(mismatch?.excerpt, labels[1]);
    assert.ok(mismatch.location.row || mismatch.location.paragraph);
  }
  const table = decodeDocx(docxFixture).blocks.find((block) => block.kind === 'table')!;
  assert.equal(table.rows[0].cells[0].rowSpan, 2);
  assert.equal(table.rows[0].cells[2].colSpan, 3);
});

test('Word list markers and body order are preserved, including lettered choices', async () => {
  const numbering = '<w:numbering xmlns:w="urn:word"><w:abstractNum w:abstractNumId="0">' +
    '<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>' +
    '<w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl></w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
  const num = (level: number) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`;
  const docx = word(p(title) + p('Pilih lokasi?', num(0)) + p('Utara', num(1)) + p('Selatan', num(1)) +
    '<w:tbl><w:tr><w:tc>' + p('Catatan tabel') + '</w:tc></w:tr></w:tbl>' + p('Tuliskan alasan [isian]', num(0)),
  { 'word/numbering.xml': strToU8(numbering) });
  const decoded = decodeDocx(docx);
  assert.deepEqual(decoded.blocks.map((block) => block.kind), ['paragraph', 'paragraph', 'paragraph', 'paragraph', 'table', 'paragraph']);
  const result = await proposeInstrument('docx', docx);
  assert.deepEqual(result.questions.map((question) => [question.type, question.options]), [
    ['single_choice', [{ label: 'Utara', value: null }, { label: 'Selatan', value: null }]],
    ['short_text', []],
  ]);
  assert.equal(result.unmappedBlocks[0]?.text, 'Catatan tabel');
});

test('plain text covers inline, free-text, unsupported selection, missing title and identity notes', async () => {
  const result = await proposeInstrument('text', Buffer.from(
    'Identitas responden\nNama: ______\nBagian A\n1. Warna? a) Merah b) Biru\n2. Jelaskan alasan. ____\n' +
    '3. Pilih semua yang sesuai: a) Kayu b) Logam\n4. Kategori?\nCatatan penutup',
  ));
  assert.equal(result.title, '');
  assert.deepEqual(result.questions.map(({ type }) => type), ['single_choice', 'short_text', null, null]);
  assert.deepEqual(result.questions[0].options.map(({ label, value }) => [label, value]), [['Merah', null], ['Biru', null]]);
  assert.ok(result.warnings.some((warning) => warning.code === 'title_missing'));
  assert.equal(result.warnings.find((warning) => warning.code === 'unsupported_question_shape')?.location.paragraph, 6);
  assert.ok(result.unmappedBlocks.some((block) => block.text === 'Nama: ______'));
  assert.ok(result.unmappedBlocks.some((block) => block.text === 'Catatan penutup'));
});

test('explicit shared scale ends introductory instructions and applies to numbered statements', async () => {
  const result = await proposeInstrument('text', Buffer.from(
    'Judul: Kebun uji\nTujuan: Menilai perawatan\nPetunjuk\nPilih satu jawaban.\nSkala jawaban: -2; 0; 2\n1. Kebun dirawat\n2. Kebun dibuka',
  ));
  assert.equal(result.purpose, 'Menilai perawatan');
  assert.deepEqual(result.questions.map(({ label, options }) => [label, options.map(({ value }) => value)]),
    [['Kebun dirawat', [-2, 0, 2]], ['Kebun dibuka', [-2, 0, 2]]]);
});

test('PDF positions preserve independent columns and page order, and flag unreadable pages', async () => {
  const input = pdf([[
    [40, 750, title], [40, 700, '1. Kiri satu? ____'], [330, 700, '3. Kanan satu? ____'],
    [40, 680, '2. Kiri dua? ____'], [330, 680, '4. Kanan dua? ____'],
  ], [], [[40, 700, '5. Halaman akhir? ____']]]);
  const result = await proposeInstrument('pdf', input);
  assert.deepEqual(result.questions.map(({ label, source }) => [label, source.page]), [
    ['Kiri satu?', 1], ['Kiri dua?', 1], ['Kanan satu?', 1], ['Kanan dua?', 1], ['Halaman akhir?', 3],
  ]);
  assert.equal(result.warnings.find(({ code }) => code === 'blank_pdf_page')?.location.page, 2);
});

test('blank PDFs, corrupt inputs, unsupported archives and expansion limits are distinct', async () => {
  const isCode = (code: string) => (error: unknown) => error instanceof ImportInputError && error.code === code;
  await assert.rejects(proposeInstrument('pdf', pdf([[]])), isCode('no_readable_text'));
  await assert.rejects(proposeInstrument('pdf', Buffer.from('%PDF-1.4\ntruncated')), isCode('corrupt_file'));
  await assert.rejects(proposeInstrument('docx', Buffer.from('bad archive')), isCode('corrupt_file'));
  await assert.rejects(proposeInstrument('docx', Buffer.from(zipSync({ 'readme.txt': strToU8('not Word') }))), isCode('unsupported_file'));
  await assert.rejects(proposeInstrument('docx', word('', { 'word/document.xml': strToU8(' ') })), isCode('corrupt_file'));
  const expanded = word(p('x'.repeat(4_010_000)));
  assert.ok(expanded.length < 5_000_000);
  await assert.rejects(proposeInstrument('docx', expanded), isCode('input_too_large'));
  await assert.rejects(proposeInstrument('text', Buffer.from('x'.repeat(200_001))), isCode('input_too_large'));
});
