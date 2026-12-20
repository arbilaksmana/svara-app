import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { act, createElement } from 'react';
import type { ImportProposal, ImportProposalQuestion } from '../../server/import-instrument/types';
import type { ImportReview, ImportReviewInput } from '../../server/import-review-model';
import { ROUTES } from '../lib/routes';

const question: ImportProposalQuestion = {
  key: 'q1', type: 'single_choice', required: true, section: 'Kebun', label: 'Apakah kebun terbuka?',
  hint: '', options: [{ label: 'Ya', value: null }, { label: 'Tidak', value: null }], source: { page: 2 },
};
const directionNote = 'Kolom arah (+/-) tidak diterapkan ke skor. Periksa arah butir sebelum memakai skornya.';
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
    { id: 'w2', code: 'unclassified_block', message: directionNote, excerpt: '', location: question.source, questionKey: question.key },
  ],
  unmappedBlocks: [
    { id: 'u1', kind: 'paragraph', text: 'Teks sumber belum dikenali', location: { page: 3 }, reason: 'Teks ini belum dikenali.' },
    { id: 'u2', kind: 'table', text: 'Salinan baris yang sudah diimpor', location: question.source, reason: directionNote },
  ],
};

test('import closes the source dialog and opens Susun without a second confirmation', async (t) => {
  GlobalRegistrator.register({ url: 'http://127.0.0.1:3472' });
  t.after(async () => GlobalRegistrator.unregister());
  const testEnv = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  testEnv.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(() => { delete testEnv.IS_REACT_ACT_ENVIRONMENT; });
  const [{ createRoot }, { CreatorInstrumentImport }, { ImportedDraftNotes, ImportedQuestionNotes }, { useImportReview }] = await Promise.all([
    import('react-dom/client'), import('./CreatorInstrumentImport'), import('./ImportedDraftNotes'), import('../lib/import-review'),
  ]);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const destinations: Array<{ url: string; pendingCount: number }> = [];
  const writes: Array<{ import_review: ImportReviewInput }> = [];
  const postPaths: string[] = [];
  let readError = true;
  let stored: ImportReview | null = null;
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (init.method === 'POST') postPaths.push(path);
    if (path === '/api/v1/survey-import/proposal/text') {
      if (readError) return Response.json({ error: 'Teks tidak dapat dibaca.' }, { status: 422 });
      return Response.json({ data: proposal });
    }
    if (path === '/api/v1/surveys/import-draft') {
      const input = JSON.parse(String(init.body));
      writes.push(input);
      stored = { ...input.import_review, versionId: 'v1', questions: { Q1: input.import_review.questions[0], Q2: input.import_review.questions[1] } };
      return Response.json({
        data: {
          survey: { id: 'draft-import', status: 'draft' }, versions: [{ id: 'v1', status: 'draft' }],
          questions: [{ version_id: 'v1', order: 1, code: 'Q1' }, { version_id: 'v1', order: 2, code: 'Q2' }],
        },
      }, { status: 201 });
    }
    if (path === '/api/v1/surveys/draft-import/import-review') return Response.json({ data: stored });
    return new Response(null, { status: 503 });
  });
  const click = async (name: string) => {
    const button = [...document.querySelectorAll('button')].find((node) => node.textContent?.trim() === name);
    assert.ok(button, `Tombol "${name}" tersedia`);
    await act(() => button.click());
  };
  const field = (name: string) => {
    const label = [...document.querySelectorAll('label')].find((node) => node.textContent?.trim() === name);
    assert.ok(label?.control, `Isian "${name}" memiliki label`);
    return label.control;
  };
  function Review({ id }: { id: string }) {
    const { review } = useImportReview(id, true);
    return review && createElement('div', null,
      createElement(ImportedDraftNotes, { review, busy: false, onDismiss: () => {} }),
      ...Object.entries(review.questions).map(([key, { notes, needsScoreCheck }]) => createElement(ImportedQuestionNotes, {
        key, notes, needsScoreCheck, source: 'halaman 2', busy: false, onCheck: () => {}, onDismiss: () => {},
      })),
    );
  }

  try {
    await act(() => root.render(createElement(CreatorInstrumentImport, {
      scope: 'organization', disabled: false,
      onCreated: (id: string, pendingCount: number) => destinations.push({ url: ROUTES.creatorSusun(id), pendingCount }),
    })));
    await click('Impor instrumen');
    assert.match(field('Berkas instrumen').getAttribute('accept') ?? '', /\.xlsx.*\.odt/u);
    const input = field('Berkas instrumen') as HTMLInputElement;
    await act(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['judul'], 'uji.csv'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const template = [...document.querySelectorAll('a')].find((link) => link.textContent === 'Unduh template Excel Svara');
    assert.equal(template?.getAttribute('href'), '/api/v1/survey-import/template.xlsx');
    await act(() => field('Tempel teks').click());
    await act(() => field('Unggah berkas').click());
    await click('Impor dan buka Susun');
    assert.match(document.querySelector('[role="alert"]')?.textContent ?? '', /Pilih berkas instrumen/);
    assert.deepEqual(postPaths, []);
    await act(() => field('Tempel teks').click());
    const text = field('Teks instrumen') as HTMLTextAreaElement;
    assert.equal(text.hasAttribute('maxlength'), false, 'Tempelan harus tetap utuh untuk divalidasi');
    const setText = async (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(text, value);
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await setText('x'.repeat(200_001));
    await click('Impor dan buka Susun');
    assert.match(document.getElementById(text.getAttribute('aria-describedby')!.split(' ').at(-1)!)?.textContent ?? '', /200\.000.*bagi/is);
    assert.equal(text.getAttribute('aria-invalid'), 'true');
    assert.deepEqual(postPaths, []);
    await setText('Teks pengujian');
    assert.equal(text.getAttribute('aria-invalid'), null);
    await click('Impor dan buka Susun');
    assert.match(document.querySelector('[role="alert"]')?.textContent ?? '', /Teks tidak dapat dibaca/);
    assert.deepEqual(writes, []);
    assert.deepEqual(destinations, []);

    readError = false;
    await click('Impor dan buka Susun');
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.deepEqual(destinations, [{ url: '/creator/surveys/draft-import/susun', pendingCount: 2 }]);
    assert.deepEqual(postPaths, [
      '/api/v1/survey-import/proposal/text', '/api/v1/survey-import/proposal/text', '/api/v1/surveys/import-draft',
    ]);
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
        ],
        questions: [
          { source: { page: 2 }, notes: [directionNote], needsScoreCheck: false },
          { source: { page: 2 }, notes: [], needsScoreCheck: true },
        ],
      },
    }]);

    await act(() => root.render(createElement(Review, { id: 'draft-import' })));
    assert.equal(document.querySelector('summary')?.textContent, 'Catatan impor');
    assert.equal(document.querySelector('details')?.open, false);
    assert.match(document.body.textContent ?? '', /2 cuplikan dari bagian yang tidak masuk ke draf/);
    assert.match(document.body.textContent ?? '', /Teks butir ambigu/);
    assert.match(document.body.textContent ?? '', /Teks sumber belum dikenali/);
    assert.match(document.body.textContent ?? '', /Skor tidak dibalik saat impor/);
    assert.match(document.body.textContent ?? '', /Pertanyaan ini sudah masuk ke draf/);
    assert.doesNotMatch(document.body.textContent ?? '', /Salinan baris|Kolom arah/);
    assert.doesNotMatch(document.body.textContent ?? '', /Setuju \(1\)|Tidak setuju \(2\)/);
    assert.match(document.body.textContent ?? '', /Cek skor.*Skor tidak tertulis di dokumen/s);
    assert.equal(sessionStorage.getItem('svara-import-review:draft-import'), null);
  } finally {
    await act(() => root.unmount());
  }
});

test('import with no complete questions can start an empty draft without guessing a type', async () => {
  const { prepareImportedDraft } = await import('./creator-import-draft');
  const { draft, pending } = prepareImportedDraft({ ...proposal, title: '', questions: [proposal.questions[1]] });
  assert.equal(draft.title, 'Survei baru');
  assert.deepEqual(draft.questions, []);
  assert.deepEqual(pending.map(({ key }) => key), ['q2', 'u1', 'u2']);
});

test('suggested scores are included in the draft without guessing an unsupported question type', async () => {
  const { prepareImportedDraft } = await import('./creator-import-draft');
  const { draft, pending } = prepareImportedDraft(proposal);
  assert.deepEqual(draft.questions.map(({ key }) => key), ['q1', 'q3']);
  assert.deepEqual(draft.questions[1].options.map(({ value }) => value), [1, 2]);
  assert.deepEqual(pending.map(({ key }) => key), ['q2', 'u1']);
});
