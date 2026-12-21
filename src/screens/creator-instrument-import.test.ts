import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ImportProposal, ImportProposalQuestion } from '../../server/import-instrument/types';
import type { ImportReview } from '../../server/import-review-model';
import { appendImportedInstructions, importReviewInput } from '../lib/import-review';
import { PreviewCanvas } from './creator-workspace';
import { createAndOpenImportedDraft, prepareImportedDraft } from './creator-import-draft';
import { validateInstrumentSource } from './CreatorInstrumentImport';
import { ImportedDraftNotes, ImportedQuestionNotes } from './ImportedDraftNotes';

const question: ImportProposalQuestion = {
  key: 'q1', type: 'single_choice', required: true, section: 'Kebun', label: 'Apakah kebun terbuka?',
  hint: '', options: [{ label: 'Ya', value: null }, { label: 'Tidak', value: null }], source: { page: 2 },
};
const directionNote = 'Kolom arah (+/-) tidak diterapkan ke skor. Periksa arah butir sebelum memakai skornya.';
const codedDirectionMessage = 'Periksa tanda arah di dokumen.';
const extraCellsMessage = 'Periksa sel yang tidak diimpor.';
const extraCellsExcerpt = `Isi tambahan ${'x'.repeat(320)} akhir rincian`;
const proposal: ImportProposal = {
  title: 'Survei kebun', purpose: '', object_label: '', instructions: '',
  source: { kind: 'pdf', blockCount: 5 },
  questions: [
    question,
    { ...question, key: 'q2', type: null, label: 'Teks butir ambigu', options: [] },
    { ...question, key: 'q3', type: 'likert', label: 'Teks butir dengan skor usulan',
      options: [{ label: 'Setuju', value: 1 }, { label: 'Tidak setuju', value: 2 }] },
  ],
  warnings: [
    { id: 'w1', code: 'scores_suggested', message: 'Skor tidak tercetak.', excerpt: '', location: {}, questionKey: 'q3' },
    { id: 'w2', code: 'question_direction', message: codedDirectionMessage, excerpt: '', location: question.source, questionKey: question.key },
    { id: 'w3', code: 'question_extra_cells', message: extraCellsMessage, excerpt: '', location: question.source, questionKey: question.key },
    { id: 'w4', code: 'question_direction', message: codedDirectionMessage, excerpt: '', location: question.source, questionKey: 'q2' },
    { id: 'w5', code: 'question_extra_cells', message: extraCellsMessage, excerpt: '', location: question.source, questionKey: question.key },
  ],
  unmappedBlocks: [
    { id: 'u1', kind: 'paragraph', text: 'Teks sumber belum dikenali', location: { page: 3 }, reason: 'Teks ini belum dikenali.' },
    { id: 'u2', kind: 'table', text: 'Salinan baris yang sudah diimpor', location: question.source, reason: codedDirectionMessage,
      noteCode: 'question_direction', questionKey: question.key },
    { id: 'u3', kind: 'table', text: extraCellsExcerpt, location: question.source, reason: extraCellsMessage,
      noteCode: 'question_extra_cells', questionKey: question.key },
    { id: 'u4', kind: 'table', text: 'Baris dari pertanyaan yang belum masuk', location: question.source, reason: codedDirectionMessage,
      noteCode: 'question_direction', questionKey: 'q2' },
  ],
};

test('impor menyimpan satu draf dan meminta router membuka Susun dari ID respons', async (t) => {
  const history: string[] = [];
  const writes: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/v1/surveys/import-draft' && init.method === 'POST') {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({ data: { survey: { id: 'draft-import' } } }, { status: 201 });
    }
    return new Response(null, { status: 503 });
  });
  await createAndOpenImportedDraft(proposal, 'organization', {
    router: { push: (path) => { history.push(path); } }, link: (path) => `${path}?state=default`,
    onCreated: (pendingCount) => { history.push(`dialog selesai: ${pendingCount} cuplikan`); },
  });
  assert.deepEqual(history, ['dialog selesai: 3 cuplikan', '/creator/surveys/draft-import/susun?state=default']);
  assert.deepEqual(writes, [{
    title: 'Survei kebun', purpose: '', object_label: '', instructions: '', owner_scope: 'organization', confirmed: true,
    identity_schema: { builtins: { name: 'required', age: 'hidden', email: 'hidden', gender: 'hidden' }, custom: [] },
    questions: [
      { type: 'single_choice', label: question.label, section: question.section, hint: '', required: true, options: question.options },
      { type: 'likert', label: proposal.questions[2].label, section: question.section, hint: '', required: true, options: proposal.questions[2].options },
    ],
    import_review: {
      documentNotes: [], omittedCount: 0,
      pending: [
        { key: 'q2', text: 'Teks butir ambigu', options: [], source: { page: 2 }, reason: 'Tipe, teks, atau pilihan belum bisa diimpor. Cocokkan dengan sumber sebelum menambahkan pertanyaan.' },
        { key: 'u1', text: 'Teks sumber belum dikenali', source: { page: 3 }, reason: 'Teks ini belum dikenali.' },
        { key: 'u4', text: 'Baris dari pertanyaan yang belum masuk', source: { page: 2 }, reason: codedDirectionMessage, noteCode: 'question_direction' },
      ],
      questions: [
        { source: { page: 2 }, notes: [
          { noteCode: 'question_direction', message: codedDirectionMessage },
          { noteCode: 'question_extra_cells', message: extraCellsMessage, excerpt: extraCellsExcerpt },
        ], needsScoreCheck: false },
        { source: { page: 2 }, notes: [], needsScoreCheck: true },
      ],
    },
  }]);
});

test('draf yang ditolak tidak memicu navigasi', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Draf tidak dapat dibuat.' }, { status: 422 }));
  const notCalled = () => assert.fail('Tidak boleh melanjutkan jika draf tidak dibuat');
  await assert.rejects(createAndOpenImportedDraft(proposal, 'organization', {
    router: { push: notCalled }, link: notCalled, onCreated: notCalled,
  }), /Draf tidak dapat dibuat/);
});

test('teks di batas ukuran diterima utuh; teks lebih panjang diminta dibagi', () => {
  const input = 'x'.repeat(199_999) + '?';
  assert.deepEqual(validateInstrumentSource(input), { format: 'text', input });
  const tooLong = validateInstrumentSource(input + '!');
  assert.ok('error' in tooLong);
  assert.match(tooLong.error, /200\.000.*persingkat.*setiap impor membuat draf baru/is);
  const noFile = validateInstrumentSource(null);
  assert.ok('error' in noFile);
  assert.match(noFile.error, /Pilih berkas yang berisi pertanyaan/);
});

test('catatan dokumen dan pertanyaan dibedakan di Susun', () => {
  const review: ImportReview = {
    versionId: 'v1', questions: {},
    documentNotes: ['Periksa sumber.'],
    pending: [{ key: 'q2', text: 'Teks butir ambigu', reason: directionNote, source: { page: 2 } }],
  };
  const renderDraft = renderToStaticMarkup(createElement(ImportedDraftNotes, { review, busy: false, onDismiss: () => {} }));
  assert.match(renderDraft, /<details[^>]*><summary[^>]*>Catatan impor/);
  assert.match(renderDraft, /1 cuplikan dari bagian yang tidak masuk ke draf/);
  assert.match(renderDraft, /Teks butir ambigu/);
  assert.match(renderDraft, /Cocokkan nilai jawaban/);
  assert.match(renderDraft, /Periksa sumber/);
  assert.match(renderDraft, /Hapus catatan impor/);
  assert.doesNotMatch(renderDraft, /Tutup catatan impor/);
  const renderQuestion = renderToStaticMarkup(createElement(ImportedQuestionNotes, {
    notes: [directionNote], source: 'halaman 2', needsScoreCheck: true, busy: false, onOpenScore: () => {}, onCheck: () => {}, onDismiss: () => {},
  }));
  assert.match(renderQuestion, /Skor tidak dibalik saat impor/);
  assert.match(renderQuestion, /Pertanyaan ini sudah masuk ke draf/);
  assert.doesNotMatch(renderQuestion, /Kolom arah/);
  assert.match(renderQuestion, /Cek skor.*Skor tidak tertulis di dokumen/s);
  assert.match(renderQuestion, /Buka pengaturan skor.*Tandai sudah dicek/s);
});

test('catatan berupa skor saja tetap memiliki jalan menuju pertanyaan tanpa aksi hapus dokumen', () => {
  const review: ImportReview = {
    versionId: 'v2', documentNotes: [], pending: [],
    questions: { Q01: { source: {}, notes: [], needsScoreCheck: true } },
  };
  const html = renderToStaticMarkup(createElement(ImportedDraftNotes, {
    review, busy: false, onDismiss: () => {}, onQuestionNotes: () => {},
  }));
  assert.match(html, /Catatan impor/);
  assert.match(html, /Buka catatan pertanyaan/);
  assert.doesNotMatch(html, /Hapus catatan impor/);
});

test('Susun offers the full uncertain text as instructions without replacing creator formatting', () => {
  const text = 'Pilih yang paling sesuai & periksa <skala>.\nTeks lengkap tetap tersedia.';
  const imported = {
    ...proposal, unmappedBlocks: [{ id: 'u1', kind: 'paragraph' as const, text, reason: 'Periksa sumber.', location: { page: 1, row: 2 }, instructionCandidate: true as const }],
  };
  const { draft, pending } = prepareImportedDraft(imported);
  const input = importReviewInput(draft, pending);
  const review: ImportReview = { ...input, questions: {}, versionId: 'v1' };
  const html = renderToStaticMarkup(createElement(ImportedDraftNotes, {
    review, busy: false, onDismiss: () => {}, onUseInstructions: () => {},
  }));
  assert.match(html, /Sumber: halaman 1, baris 2/);
  assert.match(html, /Pilih yang paling sesuai &amp; periksa &lt;skala&gt;\.\nTeks lengkap tetap tersedia\./);
  assert.equal(html.match(/>Gunakan sebagai petunjuk<\/button>/g)?.length, 1, 'unfinished questions do not offer this action');
  assert.equal(draft.instructions, '', 'unconfirmed text stays out of the instructions');

  const current = '<p><strong>Petunjuk kreator</strong> tetap ada.</p>';
  const instructions = appendImportedInstructions(current, text);
  assert.ok(instructions);
  assert.equal(instructions, `${current}<p>Pilih yang paling sesuai &amp; periksa &lt;skala&gt;.<br>Teks lengkap tetap tersedia.</p>`);
  assert.equal(appendImportedInstructions(instructions, text), instructions);
  const legacy = appendImportedInstructions('Petunjuk lama', text);
  assert.ok(legacy);
  assert.equal(appendImportedInstructions(legacy, text), legacy);
  assert.equal(appendImportedInstructions('x'.repeat(1999), 'Terakhir'), null);

  const preview = renderToStaticMarkup(createElement(PreviewCanvas, {
    initialStep: 'form', draft: {
      ...draft, instructions, identity_gender_enabled: false, identity_age_enabled: false, questions: [],
    },
  }));
  assert.match(preview, /Petunjuk pengisian.*<strong>Petunjuk kreator<\/strong> tetap ada\..*Pilih yang paling sesuai &amp; periksa &lt;skala&gt;\..*Teks lengkap tetap tersedia/s);
  assert.match(preview, /<input\b[^>]*\brequired=""[^>]*id="preview-respondent-name"|<input\b[^>]*id="preview-respondent-name"[^>]*\brequired=""/);
});

test('Susun menyajikan arah dan sel tambahan menurut kode catatan, bukan redaksi parser', () => {
  const { draft, pending } = prepareImportedDraft(proposal);
  const input = importReviewInput(draft, pending);
  const renderQuestion = renderToStaticMarkup(createElement(ImportedQuestionNotes, {
    notes: input.questions[0].notes, source: 'halaman 2', needsScoreCheck: false, busy: false, onOpenScore: () => {}, onCheck: () => {}, onDismiss: () => {},
  }));
  assert.match(renderQuestion, /Skor tidak dibalik saat impor/);
  assert.match(renderQuestion, /Sel tambahan tidak ikut diimpor.*akhir rincian/s);
  const renderDraft = renderToStaticMarkup(createElement(ImportedDraftNotes, {
    review: { ...input, versionId: 'v1', questions: {} }, busy: false, onDismiss: () => {},
  }));
  assert.match(renderDraft, /Baris dari pertanyaan yang belum masuk.*Cocokkan nilai jawaban/s);
  assert.doesNotMatch(renderDraft, /akhir rincian|Salinan baris yang sudah diimpor/);
});

test('import with no complete questions can start an empty draft without guessing a type', () => {
  const { draft, pending } = prepareImportedDraft({ ...proposal, title: '', questions: [proposal.questions[1]] });
  assert.equal(draft.title, 'Survei baru');
  assert.deepEqual(draft.questions, []);
  assert.deepEqual(pending.map(({ key }) => key), ['q2', 'u1', 'u2', 'u3', 'u4']);
});

test('judul yang tidak dikenali dijelaskan di Susun setelah draf dibuat', () => {
  const { draft, pending } = prepareImportedDraft({
    ...proposal,
    title: '',
    warnings: [{ id: 'w1', code: 'title_missing', message: 'Isi judul sebelum membuat draf.', excerpt: '', location: {} }],
  });
  const review = importReviewInput(draft, pending);
  const html = renderToStaticMarkup(createElement(ImportedDraftNotes, {
    review: { ...review, versionId: 'v1', questions: {}, pending: review.pending ?? [], documentNotes: review.documentNotes ?? [] },
    busy: false, onDismiss: () => {},
  }));
  assert.equal(draft.title, 'Survei baru');
  assert.match(html, /Judul tidak dikenali.*Ganti judul.*Survei baru/s);
  assert.match(html, /Judul tidak dikenali.*cuplikan dari bagian yang tidak masuk ke draf/s);
  assert.doesNotMatch(html, /sebelum membuat draf/);
});

test('suggested scores are included in the draft without guessing an unsupported question type', () => {
  const { draft, pending } = prepareImportedDraft(proposal);
  assert.deepEqual(draft.questions.map(({ key }) => key), ['q1', 'q3']);
  assert.deepEqual(draft.questions[1].options.map(({ value }) => value), [1, 2]);
  assert.deepEqual(pending.map(({ key }) => key), ['q2', 'u1', 'u4']);
});

test('catatan panjang dipisah tanpa menghilangkan akhir cuplikan atau lokasi sumber', () => {
  const text = `${'x'.repeat(3999)}\u{1F331}\n${'y'.repeat(4500)}\nAkhir cuplikan`;
  const input = importReviewInput(proposal, [{ key: 'u1', text, source: { page: 3 }, reason: 'Periksa sumber.' }]);
  assert.ok(input.pending.length > 1);
  assert.equal(input.pending.map((item) => item.text).join(''), text);
  assert.ok(input.pending.every((item) => item.text.length <= 4000 && !/\p{Surrogate}/u.test(item.text)));
  assert.ok(input.pending.every((item) => item.source.page === 3));
  assert.equal(input.omittedCount, 0);
});

test('opsi yang dipersingkat dan cuplikan yang tidak disimpan dilaporkan terpisah', () => {
  const input = importReviewInput(proposal, [
    { key: 'q5', text: 'Butir panjang', source: {}, reason: 'Periksa sumber.', options: [{ label: 'y'.repeat(301), value: 1 }] },
    { key: 'u1', text: 'x'.repeat(164_000), source: {}, reason: 'Periksa sumber.' },
  ]);
  assert.equal(input.pending[0].truncated, true);
  assert.equal(input.truncatedCount, 1);
  assert.ok((input.omittedCount ?? 0) > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(input)) <= 128_000);
});
