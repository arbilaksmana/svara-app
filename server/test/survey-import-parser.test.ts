import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { strToU8, zipSync } from 'fflate';
import { decodeDocx } from '../import-instrument/docx.ts';
import { proposeInstrument } from '../import-instrument/proposal.ts';
import { ImportInputError } from '../import-instrument/types.ts';
import { prepareImportedDraft } from '../../src/screens/creator-import-draft.ts';
import { docxFixture, labels, options, p, pdf, pdf05Anchors, pdf05Fixture, pdf05InstructionTail, pdfFixture, textFixture, title, word } from './survey-import-fixtures.ts';

test('the event loop can serve other work before a large pasted instrument finishes interpretation', async () => {
  const bytes = Buffer.from(`${title}\n${Array.from({ length: 300 }, (_, i) =>
    `${i + 1}. ${'Periksa area dan kondisi kebun. '.repeat(18)}Apa saran Anda?`).join('\n')}`);
  assert.ok(bytes.length > 170_000 && bytes.length < 200_000);
  const pending = proposeInstrument('text', bytes);
  const first = await Promise.race([pending.then(() => 'import'), setImmediate('heartbeat')]);
  const proposal = await pending;
  assert.equal(first, 'heartbeat');
  assert.equal(proposal.questions.length, 300);
});

test('an invalid worker reply is logged as internal without exposing its contents', async (t) => {
  const emit = Worker.prototype.emit;
  const sentinel = 'UNTRUSTED_CONTENT_SHOULD_NOT_BE_LOGGED';
  t.mock.method(Worker.prototype, 'emit', function (this: Worker, event: string | symbol, ...args: unknown[]) {
    return event === 'message' ? emit.call(this, event, { type: sentinel }) : emit.call(this, event, ...args);
  });
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(proposeInstrument('docx', docxFixture), (error: Error) =>
    error.name === 'ImportWorkerError' && !error.message.includes(sentinel));
  assert.match(JSON.stringify(log.mock.calls.map(({ arguments: args }) => args)), /docx.*protocol/u);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map(({ arguments: args }) => args)), new RegExp(sentinel, 'u'));
});

test('a timed-out import does not settle before the worker exits', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const emit = Worker.prototype.emit;
  let exited = false;
  t.mock.method(Worker.prototype, 'emit', function (this: Worker, event: string | symbol, ...args: unknown[]) {
    if (event === 'exit') exited = true;
    return emit.call(this, event, ...args);
  });
  const pending = proposeInstrument('text', Buffer.from(textFixture));
  t.mock.timers.tick(10_000);
  await assert.rejects(pending, (error: unknown) => error instanceof ImportInputError && error.code === 'input_too_large');
  assert.equal(exited, true);
});

test('agreement scales recognize neutral options, preserve printed scores, and flag suggested scores', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Survei ruang latihan',
    '1. Ruang latihan nyaman. Pilihan: Tidak setuju (0); Netral (2); Setuju (5)',
    '2. Jadwal latihan sesuai. Pilihan: Sangat setuju; Setuju; Ragu-ragu; Tidak setuju; Sangat tidak setuju',
    '3. Pilih warna. Pilihan: Merah (1); Kuning (2); Hijau (3)',
    '4. Pintu mudah dibuka. Pilihan: Tidak setuju (2); Biasa saja; Setuju (5)',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ value }) => value)]), [
    ['likert', [0, 2, 5]], ['likert', [5, 4, 3, 2, 1]], ['single_choice', [1, 2, 3]], [null, [2, null, 5]],
  ]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'scores_suggested').map(({ questionKey }) => questionKey), [proposal.questions[1].key]);
  assert.ok(proposal.warnings.some(({ questionKey, code }) => questionKey === proposal.questions[3].key && code === 'ambiguous_choices'));
});

test('proposes scores for satisfaction and quality but defers a scale without an identifiable direction', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Survei ruang latihan',
    '1. Seberapa puas? Pilihan: Sangat puas; Tidak puas; Sangat tidak puas; Puas; Netral',
    '2. Bagaimana kualitasnya? Pilihan: Sangat baik; Baik; Cukup; Buruk; Sangat buruk',
    'Skala jawaban: Biru; Hijau; Jingga',
    '3. Nilai kondisi pintu.',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ value }) => value)]), [
    ['likert', [5, 2, 1, 4, 3]], ['likert', [5, 4, 3, 2, 1]], [null, [null, null, null]],
  ]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'scores_suggested').map(({ questionKey }) => questionKey),
    proposal.questions.slice(0, 2).map(({ key }) => key));
  assert.ok(proposal.warnings.some(({ code, questionKey }) =>
    code === 'ambiguous_choices' && questionKey === proposal.questions[2].key));
});

test('explicit polarity determines proposed scores regardless of position, not printed scores', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Skala: Paling positif; Tengah; Paling negatif', '1. Nilai pencahayaan.',
    '2. Nilai suhu. Pilihan: Paling positif (0); Tengah (6); Paling negatif (8)',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ options }) => options.map(({ value }) => value)), [[3, 2, 1], [0, 6, 8]]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'scores_suggested').map(({ questionKey }) => questionKey),
    [proposal.questions[0].key]);
});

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

test('Word imports a matrix inside a layout table and keeps the wrapper caption', async () => {
  const row = (...values: string[]) => `<w:tr>${values.map((value) => `<w:tc>${p(value)}</w:tc>`).join('')}</w:tr>`;
  const input = word(p('Survei Aula') + '<w:tbl><w:tr><w:tc>' + p('Catatan alat ukur') +
    '<w:tbl>' + row('Pernyataan', 'Buruk (0)', 'Baik (3)') + row('Sirkulasi udara.') +
    '</w:tbl></w:tc></w:tr></w:tbl>');
  const proposal = await proposeInstrument('docx', input);
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options]), [
    ['Sirkulasi udara.', 'likert', [{ label: 'Buruk', value: 0 }, { label: 'Baik', value: 3 }]],
  ]);
  assert.equal(proposal.unmappedBlocks[0]?.text, 'Catatan alat ukur');
});

test('Word accepts a fully bold title before an instrument section but not partially bold prose', async () => {
  const font = '<w:rPr><w:b/></w:rPr>';
  const heading = '<w:rPr><w:b w:val="false"/></w:rPr>';
  const questions = p('Bagian 1') + p('1. Saran ____');
  const emphasized = (trailing: string) => word(
    `<w:p><w:r>${font}<w:t>Evaluasi ruang</w:t></w:r>${trailing}</w:p>` + questions);
  assert.equal((await proposeInstrument('docx', emphasized(''))).title, 'Evaluasi ruang');
  assert.equal((await proposeInstrument('docx', emphasized(`<w:r>${heading}<w:t> belum dimulai.</w:t></w:r>`))).title, '');
});

test('leading cover labels do not hide a substantive title and guessing a title is avoided', async () => {
  const title = 'Skala Kepuasan Taman';
  const body = [[50, 740, 'Lampiran 1'], [220, 710, title], [50, 670, '1. Saran ____']] satisfies Array<[number, number, string]>;
  assert.equal((await proposeInstrument('pdf', pdf([body]))).title, title);
  assert.equal((await proposeInstrument('docx', word(p('Lampiran 1') + p(title) + p('1. Saran ____')))).title, title);
  const unknown = await proposeInstrument('pdf', pdf([[body[0], body[2]]]));
  assert.equal(unknown.title, '');
  assert.ok(unknown.warnings.some(({ code, message }) => code === 'title_missing' && message.includes('Isi judul')));
});

test('Word uses a preceding numeric legend and treats dimension rows as sections', async () => {
  const row = (...values: string[]) => `<w:tr>${values.map((value) => `<w:tc>${p(value)}</w:tc>`).join('')}</w:tr>`;
  const merged = (label: string) => `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="5"/></w:tcPr>${p(label)}</w:tc></w:tr>`;
  const proposal = await proposeInstrument('docx', word(
    p('Skala Penataan Taman') + p('Petunjuk: Gunakan skala berikut.') + p('1 : Buruk') + p('2 : Sedang') + p('3 : Baik') +
    '<w:tbl>' + row('No.', 'Pernyataan', 'Buruk', 'Sedang', 'Baik') +
    row('', 'Dimensi 1: Jalur', '', '', '') + row('1', 'Jalur tertata.') +
    merged('Perlengkapan') + row('2', 'Tempat sampah tersedia.') + '</w:tbl>',
  ));
  assert.deepEqual(proposal.questions.map(({ section, label, options }) => [section, label, options.map(({ value }) => value)]), [
    ['Dimensi 1: Jalur', 'Jalur tertata.', [1, 2, 3]], ['Perlengkapan', 'Tempat sampah tersedia.', [1, 2, 3]],
  ]);
});

test('Word does not import a numbered response legend as questions', async () => {
  const proposal = await proposeInstrument('docx', word(
    p('Petunjuk: Beri nilai untuk setiap pernyataan.') + p('1 : Rendah') + p('2 : Cukup') + p('3 : Tinggi') +
    p('1. Jalur utama terang.') + p('2. Papan arah terbaca.'),
  ));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map(({ value }) => value)]), [
    ['Jalur utama terang.', 'likert', [1, 2, 3]], ['Papan arah terbaca.', 'likert', [1, 2, 3]],
  ]);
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

test('numbered sections preserve their labels without turning a lettered answer into a heading', async () => {
  for (const [a, b] of [['A', 'B'], ['I', 'II']]) {
    const proposal = await proposeInstrument('text', Buffer.from([
      'Survei Rute', `${a}. Awal`, '1. Asal ____', `${b}. Tujuan`, '2. Arah mana?', 'A. Utara', 'B. Selatan', '3. Alasan ____',
    ].join('\n')));
    assert.deepEqual(proposal.questions.map(({ section, label, options }) => [section, label, options.map(({ label: option }) => option)]), [
      [`${a}. Awal`, 'Asal', []],
      [`${b}. Tujuan`, 'Arah mana?', ['Utara', 'Selatan']],
      [`${b}. Tujuan`, 'Alasan', []],
    ]);
  }
});

test('plain text keeps binary choices and records skip instructions without applying branching', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Survei Akses', '1. Pernah memakai jalur ini? (Ya / Tidak)', 'Jika ya, lanjut ke nomor 3.',
    '2. Mengapa belum pernah? ____', '3. Saran ____',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map((option) => option.label)]), [
    ['Pernah memakai jalur ini?', 'single_choice', ['Ya', 'Tidak']], ['Mengapa belum pernah?', 'short_text', []],
    ['Saran', 'short_text', []],
  ]);
  assert.ok(proposal.warnings.some(({ code }) => code === 'conditional_not_applied'));
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text === 'Jika ya, lanjut ke nomor 3.'));
});

test('pasted checkbox choices are preserved without assuming a single permitted answer', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Survei Kegiatan', '1. Pilih satu zona:', '\u2610 Dalam \u25a1 Teras ( ) Taman',
    '2. Kegiatan yang diikuti:', '\u2610 Membaca', '\u2610 Berkebun',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ label }) => label)]), [
    ['single_choice', ['Dalam', 'Teras', 'Taman']], [null, ['Membaca', 'Berkebun']],
  ]);
  assert.ok(proposal.warnings.some(({ code, questionKey }) =>
    code === 'unsupported_question_shape' && questionKey === proposal.questions[1].key));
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

test('PDF imports grouped headers with centered labels and left aligned numbers across pages', async () => {
  const table = (start: number, labels: string[]): Array<[number, number, string]> => [
    [410, 720, 'Jawaban'], [64, 712, 'No'], [186, 712, 'Pertanyaan'],
    [362, 704, '1'], [405, 704, '2'], [450, 704, '3'],
    ...labels.flatMap((label, i): Array<[number, number, string]> => [
      [52, 680 - i * 30, `${i + start}.`], [92, 680 - i * 30, label],
    ]),
  ];
  const proposal = await proposeInstrument('pdf', pdf([
    [[50, 760, 'Survei Kelas'], ...table(1, ['Meja kokoh.', 'Papan jelas.'])],
    table(3, ['Kursi nyaman.']),
  ]));
  assert.deepEqual(proposal.questions.map(({ label, type, options, source }) =>
    [label, type, options.map(({ value }) => value), source.page]), [
    ['Meja kokoh.', 'likert', [1, 2, 3], 1],
    ['Papan jelas.', 'likert', [1, 2, 3], 1],
    ['Kursi nyaman.', 'likert', [1, 2, 3], 2],
  ]);
  assert.equal(proposal.warnings.filter(({ code }) => code === 'pdf_table_approximated').length, 2);
});

test('PDF joins a numbered prompt wrapped across lines before its answer blank', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Survei Pintu'], [50, 720, '1. Apa yang harus diperbaiki agar'],
    [50, 708, 'pintu masuk tetap aman selama'], [50, 696, 'hujan deras? ____'],
    [50, 674, '2. Saran lain ____'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type }) => [label, type]), [
    ['Apa yang harus diperbaiki agar pintu masuk tetap aman selama hujan deras?', 'short_text'],
    ['Saran lain', 'short_text'],
  ]);
  assert.deepEqual(proposal.unmappedBlocks, []);
});

test('PDF frequency matrix preserves wrapped statements and flags proposed scores with Selalu highest', async () => {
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
    ['Saya menyiram di pagi hari.', 'C. Perawatan', 'likert', 1, 10],
    ['Saya memangkas daun.', 'C. Perawatan', 'likert', 1, 12],
  ]);
  assert.deepEqual(proposal.questions[0].options, [
    { label: 'Selalu', value: 4 }, { label: 'Sering', value: 3 }, { label: 'Kadang-kadang', value: 2 }, { label: 'Tidak Pernah', value: 1 },
  ]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'scores_suggested').map(({ questionKey }) => questionKey),
    proposal.questions.map(({ key }) => key));
  assert.ok(proposal.unmappedBlocks.some(({ text }) => /^Nama\s*:/u.test(text)));
});

test('PDF scores agreement abbreviations independently of column order but leaves nominal choices unscored', async () => {
  const header = (y: number, choices: string[]): Array<[number, number, string]> => [
    [54, y, 'No'], [195, y, 'Pernyataan'], ...choices.map((choice, i): [number, number, string] => [385 + 38 * i, y, choice]),
  ];
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Angket taman uji'], ...header(710, ['STS', 'TS', 'N', 'S', 'SS']),
    [58, 690, '1'], [83, 690, 'Gerbang mudah ditemukan.'],
    ...header(640, ['Kayu', 'Batu', 'Besi']), [58, 620, '2'], [83, 620, 'Bahan yang dipilih'],
    ...header(570, ['SS', 'TS', 'N', 'S', 'STS']), [58, 550, '3'], [83, 550, 'Taman terawat.'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ value }) => value)]),
    [['likert', [1, 2, 3, 4, 5]], ['single_choice', [null, null, null]], ['likert', [5, 2, 3, 4, 1]]]);
  assert.equal(proposal.warnings.filter(({ code }) => code === 'scores_suggested').length, 2);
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
    ['Gelap \u2013 Terang', 'likert', [['Gelap', 1], ['', 2], ['', 3], ['', 4], ['', 5], ['', 6], ['Terang', 7]]],
    ['Gersang \u2013 Rindang', 'likert', [['Gersang', 1], ['', 2], ['', 3], ['', 4], ['', 5], ['', 6], ['Rindang', 7]]],
  ]);
  assert.equal(prepareImportedDraft(proposal).draft.questions.length, 2);
});

test('PDF 05 keeps the whole wrapped scale instruction and leaves all eight scored items intact', async () => {
  const proposal = await proposeInstrument('pdf', pdf05Fixture());
  assert.equal(proposal.instructions, `Lingkari angka 1-7. ${pdf05InstructionTail} Anda.`);
  assert.deepEqual(proposal.unmappedBlocks, []);
  assert.deepEqual(proposal.questions.map(({ label, type, required, options }) => [label, type, required, options]), pdf05Anchors.map(([left, right]) => [
    `${left} \u2013 ${right}`, 'likert', false,
    [left, '', '', '', '', '', right].map((label, i) => ({ label, value: i + 1 })),
  ]));
  assert.equal(prepareImportedDraft(proposal).draft.instructions, proposal.instructions);
});

test('PDF does not report a conflict when the instruction lists the same endpoints in reverse', async () => {
  const proposal = await proposeInstrument('pdf', pdf05Fixture('Lingkari angka 7-1.'));
  assert.equal(proposal.instructions, `Lingkari angka 7-1. ${pdf05InstructionTail} Anda.`);
  assert.deepEqual(proposal.unmappedBlocks, []);
  assert.ok(proposal.questions.every(({ options }) => options.map(({ value }) => value).join() === '1,2,3,4,5,6,7'));
});

test('PDF 05 records a conflicting instruction separately without changing the printed choice values', async () => {
  const proposal = await proposeInstrument('pdf', pdf05Fixture('Lingkari angka 1-8.'));
  const text = `Lingkari angka 1-8. ${pdf05InstructionTail} Anda.`;
  assert.equal(proposal.instructions, '');
  assert.equal(proposal.questions.length, pdf05Anchors.length);
  assert.deepEqual(proposal.unmappedBlocks.map(({ text, location, instructionCandidate, choiceRange }) => ({ text, location, instructionCandidate, choiceRange })), [
    { text, location: { page: 1, row: 2 }, instructionCandidate: undefined, choiceRange: [1, 7] },
  ]);
  const { draft, pending } = prepareImportedDraft(proposal);
  assert.equal(draft.instructions, '');
  assert.deepEqual(pending.map(({ text, choiceRange }) => [text, choiceRange]), [[text, [1, 7]]]);
  assert.ok(draft.questions.every(({ options }) => options.map(({ value }) => value).join() === '1,2,3,4,5,6,7'));
});

test('PDF maps a shared circle scale to both anchors without reversing printed values', async () => {
  const columns = (y: number, marks: (index: number) => string) =>
    Array.from({ length: 5 }, (_, i): [number, number, string] => [175 + i * 28, y, marks(i)]);
  const proposal = await proposeInstrument('pdf', pdf([[
    ...columns(725, (i) => String(i + 1)),
    [70, 703, 'Dingin'], ...columns(703, () => 'o'), [320, 703, 'Hangat'], [445, 703, '1'],
    [70, 681, 'Tenang'], ...columns(681, () => 'o'), [320, 681, 'Bising'], [445, 681, '2'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, options }) => [label, options.map(({ label, value }) => [label, value])]), [
    ['Dingin \u2013 Hangat', [['Dingin', 1], ['', 2], ['', 3], ['', 4], ['Hangat', 5]]],
    ['Tenang \u2013 Bising', [['Tenang', 1], ['', 2], ['', 3], ['', 4], ['Bising', 5]]],
  ]);
  assert.ok(proposal.questions.every(({ type }) => type === 'likert'));
});

test('PDF leading answer blanks use a nearby explicit scale, not free text', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [175, 720, '1'], [310, 720, '2'], [450, 720, '3'],
    [160, 705, 'Tidak'], [294, 705, 'Cukup'], [440, 705, 'Ya'],
    [70, 650, '1. ____ Aman'], [70, 625, '2. ____ Teduh'],
  ], [
    [70, 700, '3. ____ Terang'],
    [70, 645, '4. Saran ____'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map(({ value }) => value)]), [
    ['Aman', 'likert', [1, 2, 3]], ['Teduh', 'likert', [1, 2, 3]], ['Terang', 'likert', [1, 2, 3]], ['Saran', 'short_text', []],
  ]);
});

test('PDF numeric matrix associates wrapped headers and stems and leaves office totals in notes', async () => {
  const values = (y: number): Array<[number, number, string]> => [[335, y, '0'], [405, y, '1'], [475, y, '2']];
  const proposal = await proposeInstrument('pdf', pdf([[
    [314, 737, 'Tidak'], [386, 737, 'Kadang'], [455, 737, 'Hampir'],
    [311, 726, 'pernah'], [383, 726, 'kadang'], [455, 726, 'selalu'],
    [80, 692, '1. Papan petunjuk terlihat'], ...values(692), [94, 680, 'dari jalan utama.'],
    [80, 650, '2. Informasi tersedia'], [94, 638, 'pada saat libur.'], ...values(638),
    [170, 601, 'For office use only: Total score _____ = _____ + _____'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options]), [
    ['Papan petunjuk terlihat dari jalan utama.', 'likert', [
      { label: 'Tidak pernah', value: 0 }, { label: 'Kadang kadang', value: 1 }, { label: 'Hampir selalu', value: 2 },
    ]],
    ['Informasi tersedia pada saat libur.', 'likert', [
      { label: 'Tidak pernah', value: 0 }, { label: 'Kadang kadang', value: 1 }, { label: 'Hampir selalu', value: 2 },
    ]],
  ]);
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text.includes('Total score')));
});

test('PDF matrix retains abbreviated labels and scores with a question-level review note', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [55, 735, 'No'], [165, 735, 'Pernyataan'], [340, 735, '1'], [403, 735, '2'], [466, 735, '3'],
    [333, 719, 'TP'], [400, 719, 'JR'], [462, 719, 'SL'],
    [58, 695, '1'], [110, 695, 'Pintu mudah dibuka.'],
    [340, 691, 'o'], [403, 691, 'o'], [466, 691, 'o'],
    [58, 667, '2'], [110, 667, 'Lantai bersih.'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options]), [
    ['likert', [{ label: 'TP', value: 1 }, { label: 'JR', value: 2 }, { label: 'SL', value: 3 }]],
    ['likert', [{ label: 'TP', value: 1 }, { label: 'JR', value: 2 }, { label: 'SL', value: 3 }]],
  ]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'pdf_scale_labels_unresolved').map(({ questionKey }) => questionKey),
    proposal.questions.map(({ key }) => key));
});

test('PDF columns preserve independent wrapped stems and their printed option scores off-center', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [40, 720, '1.'], [58, 720, 'Apakah bangku'], [280, 720, '3 .'], [301, 720, 'Apakah lampu'],
    [58, 707, 'cukup kuat?'], [301, 707, 'cukup terang?'],
    [58, 693, 'a. Tidak'], [252, 693, '0'], [301, 693, 'a. Redup'], [525, 693, '2'],
    [58, 680, 'b. Ya'], [252, 680, '4'], [301, 680, 'b. Terang'], [525, 680, '5'],
    [40, 660, '2.'], [58, 660, 'Saran ____'], [280, 660, '4 .'], [301, 660, 'Usulan ____'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, options }) => [label, options.map(({ label, value }) => [label, value])]), [
    ['Apakah bangku cukup kuat?', [['Tidak', 0], ['Ya', 4]]], ['Saran', []],
    ['Apakah lampu cukup terang?', [['Redup', 2], ['Terang', 5]]], ['Usulan', []],
  ]);
});

test('PDF mixed form keeps marked choices, but does not turn multi-select into single choice', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [170, 750, 'Kuesioner fasilitas taman'],
    [50, 739, 'Bagian 1: Data diri (isian singkat)'],
    [50, 735, '1. Nama: ______'], [50, 730, '2. Kota asal: ______'],
    [50, 725, 'Bagian A: Pilih satu'], [50, 708, '1. Jalur mana?'], [50, 692, '( ) Barat'], [140, 692, '( ) Timur'],
    [50, 668, 'Bagian B: Pilih lebih dari satu'], [50, 652, '2. Peralatan mana?'], [50, 636, '[ ] Sapu'], [50, 620, '[ ] Sekop'],
    [50, 598, 'Bagian C: Skala'], [50, 582, '3. Jalur terawat.'], [200, 582, '1'], [218, 582, '2'], [236, 582, '3'],
    [50, 557, 'Bagian D: Isian'], [50, 540, '4. Jelaskan alasan.'], [50, 524, '__________'], [50, 508, '__________'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map(({ label: choice, value }) => [choice, value])]), [
    ['Jalur mana?', 'single_choice', [['Barat', null], ['Timur', null]]],
    ['Peralatan mana?', null, [['Sapu', null], ['Sekop', null]]],
    ['Jalur terawat.', 'likert', [['', 1], ['', 2], ['', 3]]],
    ['Jelaskan alasan.', 'short_text', []],
  ]);
  assert.equal(proposal.warnings.find(({ code }) => code === 'unsupported_question_shape')?.questionKey, proposal.questions[1].key);
  assert.ok(proposal.warnings.some(({ code, excerpt }) => code === 'identity_not_imported' && excerpt.startsWith('2. Kota asal')));
});

test('selection constraints apply between the stem and options and across a section', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    '1. Perlengkapan mana?', 'Pilih beberapa.', 'a) Sapu', 'b) Pel',
    'Bagian A: Pilih beberapa', '2. Ruang mana?', 'a) Utara', 'b) Selatan',
    'Bagian B: Pilih satu', '3. Giliran mana?', '[ ] Pagi', '[ ] Sore',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ type }) => type), [null, null, 'single_choice']);
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text === 'Pilih beberapa.'));
});

test('PDF defers ambiguous checkboxes and preserves printed marked scores', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 730, '1. Alat mana?'], [50, 714, '[ ] Sapu'], [50, 698, '[ ] Pel'],
    [50, 675, '2. Bagaimana kondisinya?'], [50, 659, 'Pilih satu.'],
    [50, 643, '( ) Buruk (-2,5)'], [50, 627, '( ) Netral (0)'], [50, 611, '( ) Baik (3.5)'],
    [50, 588, '3. Bagaimana hasilnya? Pilih satu:'],
    [50, 572, 'Kurang (-1) [ ]'], [50, 556, 'Cukup (0) [ ]'], [50, 540, 'Bagus (2) [ ]'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ label, value }) => [label, value])]), [
    [null, [['Sapu', null], ['Pel', null]]],
    ['likert', [['Buruk', -2.5], ['Netral', 0], ['Baik', 3.5]]],
    ['single_choice', [['Kurang', -1], ['Cukup', 0], ['Bagus', 2]]],
  ]);
  assert.ok(proposal.warnings.some(({ code }) => code === 'unsupported_question_shape'));
  assert.ok(!proposal.warnings.some(({ code }) => code === 'scores_suggested'));
});

test('PDF section rating range applies to its statements, not to the next section', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Angket perawatan taman'], [50, 720, 'Bagian A: Skala 1-5'],
    [50, 700, '1. Jalur terawat.'], [50, 680, '2. Bangku bersih.'],
    [50, 650, 'Bagian B: Isian'], [50, 630, '3. Jelaskan alasan. ____'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ section, type, options }) => [section, type, options.map(({ label, value }) => [label, value])]), [
    ['Bagian A: Skala 1-5', 'likert', [['', 1], ['', 2], ['', 3], ['', 4], ['', 5]]],
    ['Bagian A: Skala 1-5', 'likert', [['', 1], ['', 2], ['', 3], ['', 4], ['', 5]]],
    ['Bagian B: Isian', 'short_text', []],
  ]);
  assert.equal(proposal.warnings.filter(({ code }) => code === 'scale_range_expanded').length, 2);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'scale_endpoint_labels_missing').map(({ questionKey }) => questionKey), ['q1', 'q2']);
});

test('an inline scale range applies only to its prompt and preserves endpoint labels', async () => {
  const lines = ['Survei Udara', '1. Seberapa nyaman udara? Skala 1 (Pengap) sampai 4 (Segar)', '2. Usul perbaikan ____'];
  for (const proposal of await Promise.all([
    proposeInstrument('text', Buffer.from(lines.join('\n'))),
    proposeInstrument('pdf', pdf([lines.map((line, index) => [50, 750 - index * 25, line])])),
  ])) {
    assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ label, value }) => [label, value])]), [
      ['likert', [['Pengap', 1], ['', 2], ['', 3], ['Segar', 4]]],
      ['short_text', []],
    ]);
    assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'scale_range_expanded').map(({ questionKey }) => questionKey),
      [proposal.questions[0].key]);
  }
});

test('a printed legend labels the endpoints of a descending scale without adding intermediate labels', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Angket mutu taman'], [50, 720, 'Skor: 1 = Sangat buruk; 5 = Sangat baik.'],
    [50, 690, '1. Mutu jalur'], [50, 665, '2. Mutu tempat duduk'],
    ...[690, 665].flatMap((y) => Array.from({ length: 5 }, (_, i): [number, number, string] => [260 + 44 * i, y, String(5 - i)])),
  ]]));
  const { draft } = prepareImportedDraft(proposal);
  assert.equal(draft.questions.length, 2);
  assert.deepEqual(draft.questions[0].options.map(({ label, value }) => [label, value]),
    [['Sangat baik', 5], ['', 4], ['', 3], ['', 2], ['Sangat buruk', 1]]);
  assert.ok(!proposal.warnings.some(({ code }) => code === 'scale_endpoint_labels_missing'));
});

test('a written scale range can define its two endpoints using equals signs', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Survei taman',
    '1. Seberapa baik jalurnya? Skala 1 = sangat buruk ... 5 = sangat baik.',
  ].join('\n')));
  assert.equal(proposal.questions[0].type, 'likert');
  assert.deepEqual(proposal.questions[0].options.map(({ label, value }) => [label, value]),
    [['sangat buruk', 1], ['', 2], ['', 3], ['', 4], ['sangat baik', 5]]);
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
    [50, 420, 'Y. Kebersihan'], ...header(403), [58, 385, '2'], [83, 385, 'Jalur masih kotor.'], [620, 385, '-'], [725, 385, 'Rubrik A'],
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
  assert.ok(proposal.unmappedBlocks.some(({ text, location }) => text.includes('Jalur masih kotor.') && text.includes(' | -') &&
    location.page === reversed.source.page && location.row === reversed.source.row));
  assert.ok(proposal.warnings.some(({ questionKey, code, direction }) =>
    questionKey === reversed.key && code === 'question_direction' && direction?.sign === '-'));
  assert.ok(proposal.warnings.some(({ questionKey, code, message }) =>
    questionKey === reversed.key && code === 'question_extra_cells' && message.includes('Rubrik A')));
});

test('PDF imports branch prompts as ordinary questions with source conditions and no branching', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Kuesioner pemakaian taman'],
    [50, 720, '1) Siapa yang menemani? ______'],
    [50, 700, '2) Sudah berkunjung? (Pernah / Belum)'],
    [68, 680, '2a. Jika pernah, kapan? ______'],
    [68, 660, '2b. Jika belum, mengapa? ______'],
    [50, 640, 'Bagaimana pendapat Anda tentang jalur:'],
    [60, 622, 'a. Rata ['], [142, 622, ']'],
    [60, 604, 'b. Curam ['], [142, 604, ']'],
    [50, 580, 'Catatan acak, tanpa nomor | lanjutkan bila perlu.'],
    [50, 560, 'Masih ada saran?'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type, options, hint }) => [label, type, options.map(({ label: choice }) => choice), hint]), [
    ['Siapa yang menemani?', 'short_text', [], ''],
    ['Sudah berkunjung?', 'single_choice', ['Pernah', 'Belum'], ''],
    ['Jika pernah, kapan?', 'short_text', [], 'Jika pernah'],
    ['Jika belum, mengapa?', 'short_text', [], 'Jika belum'],
    ['Bagaimana pendapat Anda tentang jalur:', null, ['Rata', 'Curam'], ''],
    ['Masih ada saran?', null, [], ''],
  ]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'conditional_not_applied').map(({ questionKey }) => questionKey),
    proposal.questions.slice(2, 4).map(({ key }) => key));
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text.includes('tanpa nomor | lanjutkan')));
});

test('PDF shared rating instructions make each marked criterion a scale and leave pipe fragments for review', async () => {
  const proposal = await proposeInstrument('pdf', pdf([[
    [50, 750, 'Survei fasilitas taman'],
    [50, 720, 'Beri nilai 1 (Sempit) sampai 10 (Luas) untuk tiap kriteria:'],
    [68, 700, 'a. Jalur masuk [ ]'], [68, 680, 'b. Pintu keluar [ ]'],
    [50, 660, 'Contoh: Fasilitas | Skor | Tanggal | Keterangan?'],
    [50, 640, 'Terakhir, saran apa yang ingin Anda sampaikan?'],
  ]]));
  assert.deepEqual(proposal.questions.map(({ label, type }) => [label, type]),
    [['Jalur masuk', 'likert'], ['Pintu keluar', 'likert'], ['Terakhir, saran apa yang ingin Anda sampaikan?', 'short_text']]);
  for (const question of proposal.questions.slice(0, 2)) {
    assert.deepEqual(question.options.map(({ label, value }) => [label, value]),
      [['Sempit', 1], ['', 2], ['', 3], ['', 4], ['', 5], ['', 6], ['', 7], ['', 8], ['', 9], ['Luas', 10]]);
  }
  assert.ok(proposal.unmappedBlocks.some(({ text }) => text.includes('Fasilitas | Skor |')));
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

test('answer blanks disappear from prompts and options, but punctuation inside sentences stays', async () => {
  const proposal = await proposeInstrument('text', Buffer.from([
    'Survei taman',
    '1. Nama unit ____ / KOTA .....................',
    '2. Apa yang dipilih?',
    'a. Lainnya: ________',
    'b. Tunggu... sebentar',
    '3. Apa arti "tunggu.... sebentar"? ____',
    '4. Bidang.............(keahlian) ____',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options.map((option) => option.label)]), [
    ['Nama unit / KOTA', 'short_text', []],
    ['Apa yang dipilih?', 'single_choice', ['Lainnya:', 'Tunggu... sebentar']],
    ['Apa arti "tunggu.... sebentar"?', 'short_text', []],
    ['Bidang (keahlian)', 'short_text', []],
  ]);
});
