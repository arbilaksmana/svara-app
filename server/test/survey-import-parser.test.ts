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

test('centered matrix headings do not obscure left-aligned wrapped statements or invent legend scores', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [190, 750, 'Angket taman uji'], [50, 730, 'A. Identitas responden'], [50, 710, 'Nama'], [130, 710, ': ______'],
    [50, 690, 'B. Petunjuk'], [50, 673, 'Beri tanda. SL = Selalu; SR = Sering; KK = Kadang-kadang; TP ='],
    [50, 658, 'Tidak Pernah.'], [50, 640, 'C. Perawatan'],
    [54, 620, 'No'], [190, 620, 'Pernyataan'], [430, 620, 'Jawaban'],
    [378, 606, 'SL'], [420, 606, 'SR'], [462, 606, 'KK'], [505, 606, 'TP'],
    [58, 592, '1'], [83, 592, 'Saya menyiram'], [83, 579, 'di pagi hari.'],
    [58, 565, '2'], [83, 565, 'Saya memangkas daun.'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, section, type, source }) => [label, section, type, source.page, source.row]), [
    ['Saya menyiram di pagi hari.', 'C. Perawatan', 'single_choice', 1, 10],
    ['Saya memangkas daun.', 'C. Perawatan', 'single_choice', 1, 12],
  ]);
  assert.deepEqual(proposal.questions[0].options, [
    { label: 'Selalu', value: null }, { label: 'Sering', value: null }, { label: 'Kadang-kadang', value: null }, { label: 'Tidak Pernah', value: null },
  ]);
  assert.ok(proposal.unmappedBlocks.some(({ text }) => /^Nama\s*:/u.test(text)));
});

test('PDF yes/no matrix preserves its internal sections, not the respondent fields', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [180, 750, 'Lembar peninjauan taman'], [50, 730, 'Nama Responden'], [155, 730, ': ______'],
    [50, 710, 'Tanggal Pengisian'], [155, 710, ': ______'],
    [54, 680, 'No'], [195, 680, 'Butir Pertanyaan'], [445, 680, 'Ya'], [500, 680, 'Tidak'],
    [50, 665, 'A. Akses'], [58, 650, '1'], [83, 650, 'Apakah gerbang terbuka?'],
    [50, 630, 'B. Fasilitas'], [58, 615, '2'], [83, 615, 'Apakah bangku tersedia?'],
    [50, 595, 'C. Keamanan'], [58, 580, '3'], [83, 580, 'Apakah jalur terang?'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ section, type, options }) => [section, type, options]), [
    ['A. Akses', 'single_choice', [{ label: 'Ya', value: null }, { label: 'Tidak', value: null }]],
    ['B. Fasilitas', 'single_choice', [{ label: 'Ya', value: null }, { label: 'Tidak', value: null }]],
    ['C. Keamanan', 'single_choice', [{ label: 'Ya', value: null }, { label: 'Tidak', value: null }]],
  ]);
  assert.equal(proposal.warnings.filter(({ code }) => code === 'identity_not_imported').length, 2);
});

test('PDF semantic differential rows retain the two endpoints and all seven printed values', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [185, 750, 'Penilaian suasana taman'],
    [50, 700, 'Gelap'], [420, 700, 'Terang'], [50, 680, 'Gersang'], [420, 680, 'Rindang'],
    ...[700, 680].flatMap((y) => Array.from({ length: 7 }, (_, i): [number, number, string] => [180 + 33 * i, y, String(i + 1)])),
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map(({ label: choice, value }) => [choice, value])]), [
    ['Gelap / Terang', 'likert', [['Gelap', 1], ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['Terang', 7]]],
    ['Gersang / Rindang', 'likert', [['Gersang', 1], ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['Rindang', 7]]],
  ]);
});

test('PDF mixed form keeps marked choices, but does not turn multi-select into single choice', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [170, 750, 'Kuesioner fasilitas taman'],
    [50, 725, 'Bagian A: Pilih satu'], [50, 708, '1. Jalur mana?'], [50, 692, '( ) Barat'], [140, 692, '( ) Timur'],
    [50, 668, 'Bagian B: Pilih lebih dari satu'], [50, 652, '2. Peralatan mana?'], [50, 636, '[ ] Sapu'], [50, 620, '[ ] Sekop'],
    [50, 598, 'Bagian C: Skala'], [50, 582, '3. Jalur terawat.'], [200, 582, '1'], [218, 582, '2'], [236, 582, '3'],
    [50, 557, 'Bagian D: Isian'], [50, 540, '4. Jelaskan alasan.'], [50, 524, '__________'], [50, 508, '__________'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map(({ label: choice, value }) => [choice, value])]), [
    ['Jalur mana?', 'single_choice', [['Barat', null], ['Timur', null]]],
    ['Peralatan mana?', null, [['Sapu', null], ['Sekop', null]]],
    ['Jalur terawat.', 'likert', [['1', 1], ['2', 2], ['3', 3]]],
    ['Jelaskan alasan.', 'short_text', []],
  ]);
  assert.equal(proposal.warnings.find(({ code }) => code === 'unsupported_question_shape')?.questionKey, proposal.questions[1].key);
});

test('PDF assessment imports only indicators, inheriting aspect and retaining footer notes for review', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [185, 750, 'Lembar telaah taman'], [50, 725, 'Skor: 1 = Kurang layak; 2 = Cukup layak; 3 = Layak; 4 = Sangat layak.'],
    [54, 700, 'No'], [108, 700, 'Aspek'], [246, 700, 'Indikator'], [406, 700, '1'], [442, 700, '2'], [478, 700, '3'], [514, 700, '4'],
    [58, 686, '1'], [84, 686, 'Fasilitas'], [171, 686, 'Papan tersedia.'],
    [58, 670, '2'], [171, 670, 'Bangku tersedia.'],
    [58, 654, '3'], [84, 654, 'Keamanan'], [171, 654, 'Jalur terang.'],
    [50, 620, 'Komentar: Tambahkan peta.'], [50, 605, '__________'],
    [50, 584, 'Kesimpulan:'], [50, 568, '[ ] Layak dengan catatan'], [50, 552, '[ ] Perlu ditinjau ulang'],
    [425, 528, 'Penilai, _________'], [425, 508, 'Tanda tangan'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, section, type }) => [label, section, type]), [
    ['Papan tersedia.', 'Fasilitas', 'likert'], ['Bangku tersedia.', 'Fasilitas', 'likert'], ['Jalur terang.', 'Keamanan', 'likert'],
  ]);
  assert.deepEqual(proposal.questions[0].options.map(({ label, value }) => [label, value]),
    [['Kurang layak', 1], ['Cukup layak', 2], ['Layak', 3], ['Sangat layak', 4]]);
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text.includes('Komentar: Tambahkan peta.')));
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text.startsWith('Kesimpulan:') && text.includes('[ ] Perlu ditinjau ulang')));
});

test('landscape PDF repeats headers without losing section, score or per-item direction', async () => {
  const header = (y: number): Array<[number, number, string]> => [
    [54, y, 'No'], [315, y, 'Pernyataan'], [615, y, '+/-'], [650, y, 'STS'], [690, y, 'TS'], [730, y, 'S'], [760, y, 'SS'],
  ];
  const proposal = await proposeInstrument('pdf', pdf([[
    [200, 530, 'Survei Taman Terbuka'], [50, 510, 'Skor: STS = 1 TS = 2 S = 3 SS = 4. +/- arah butir.'],
    [50, 485, 'X1. Pepohonan'], ...header(468), [58, 450, '1'], [83, 450, 'Pohon cukup teduh.'], [620, 450, '+'],
    [50, 420, 'Y. Kebersihan'], ...header(403), [58, 385, '2'], [83, 385, 'Jalur masih kotor.'], [620, 385, '-'],
  ], [
    ...header(530), [58, 512, '3'], [83, 512, 'Tempat sampah tersedia.'], [620, 512, '+'],
  ]], [842, 595]));
  assert.deepEqual(proposal.questions.map(({ section, type, source }) => [section, type, source.page]), [
    ['X1. Pepohonan', 'likert', 1], ['Y. Kebersihan', 'likert', 1], ['Y. Kebersihan', 'likert', 2],
  ]);
  for (const question of proposal.questions) {
    assert.deepEqual(question.options.map(({ label, value }) => [label, value]), [['STS', 1], ['TS', 2], ['S', 3], ['SS', 4]]);
  }
  const reversed = proposal.questions[1];
  assert.ok(proposal.unmappedBlocks.some(({ text, location }) => text.includes('Jalur masih kotor.') && text.endsWith(' | -') &&
    location.page === reversed.source.page && location.row === reversed.source.row));
  assert.ok(proposal.warnings.some(({ questionKey, message }) => questionKey === reversed.key && /arah/iu.test(message)));
});

test('PDF review keeps conditional prompts, explicit choices and unclassified source notes', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Kuesioner pemakaian taman'],
    [50, 720, '1) Siapa yang menemani? ______'],
    [50, 700, '2) Sudah berkunjung? (Pernah / Belum)'],
    [68, 680, 'a. Jika pernah, kapan? ______'],
    [68, 660, 'b. Jika belum, mengapa? ______'],
    [50, 640, 'Bagaimana pendapat Anda tentang jalur:'],
    [60, 622, 'a. Rata ['], [142, 622, ']'],
    [60, 604, 'b. Curam ['], [142, 604, ']'],
    [50, 580, 'Catatan acak, tanpa nomor | lanjutkan bila perlu.'],
    [50, 560, 'Masih ada saran?'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map(({ label: choice }) => choice)]), [
    ['Siapa yang menemani?', 'short_text', []],
    ['Sudah berkunjung?', null, ['Pernah', 'Belum']],
    ['Bagaimana pendapat Anda tentang jalur:', null, ['Rata', 'Curam']],
    ['Masih ada saran?', null, []],
  ]);
  for (const condition of ['Jika pernah, kapan?', 'Jika belum, mengapa?']) {
    assert.ok(proposal.unmappedBlocks.some(({ text }) => text.includes(condition)));
  }
  assert.ok(proposal.warnings.some(({ code, message }) => code === 'unsupported_question_shape' && /kondisional/iu.test(message)));
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text.includes('tanpa nomor | lanjutkan')));
});

test('blank PDFs, corrupt inputs, unsupported archives and expansion limits are distinct', async () => {
  const isCode = (code: string) => (error: unknown) => error instanceof ImportInputError && error.code === code;
  await assert.rejects(proposeInstrument('pdf', pdf([[]])), isCode('no_readable_text'));
  await assert.rejects(proposeInstrument('pdf', pdf(Array.from({ length: 81 }, () => []))), isCode('input_too_large'));
  await assert.rejects(proposeInstrument('pdf', Buffer.from('%PDF-1.4\ntruncated')), isCode('corrupt_file'));
  await assert.rejects(proposeInstrument('docx', Buffer.from('bad archive')), isCode('corrupt_file'));
  await assert.rejects(proposeInstrument('docx', Buffer.from(zipSync({ 'readme.txt': strToU8('not Word') }))), isCode('unsupported_file'));
  await assert.rejects(proposeInstrument('docx', word('', { 'word/document.xml': strToU8(' ') })), isCode('corrupt_file'));
  const expanded = word(p('x'.repeat(4_010_000)));
  assert.ok(expanded.length < 5_000_000);
  await assert.rejects(proposeInstrument('docx', expanded), isCode('input_too_large'));
  await assert.rejects(proposeInstrument('text', Buffer.from('x'.repeat(200_001))), isCode('input_too_large'));
});
