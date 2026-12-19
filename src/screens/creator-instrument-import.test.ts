import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { act, createElement } from 'react';
import type { ImportProposal, ImportProposalQuestion } from '../../server/import-instrument/types';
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
  const writes: unknown[] = [];
  const postPaths: string[] = [];
  let readError = true;
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (init.method === 'POST') postPaths.push(path);
    if (path === '/api/v1/survey-import/proposal/text') {
      if (readError) return Response.json({ error: 'Teks tidak dapat dibaca.' }, { status: 422 });
      return Response.json({ data: proposal });
    }
    if (path === '/api/v1/surveys/import-draft') {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({
        data: {
          survey: { id: 'draft-import', status: 'draft' }, versions: [{ id: 'v1', status: 'draft' }],
          questions: [{ version_id: 'v1', order: 1, code: 'Q1' }],
        },
      }, { status: 201 });
    }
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
    const review = useImportReview(id);
    return review && createElement('div', null,
      createElement(ImportedDraftNotes, { review }),
      createElement(ImportedQuestionNotes, { notes: review.questions.Q1.notes, source: 'halaman 2' }),
    );
  }

  try {
    await act(() => root.render(createElement(CreatorInstrumentImport, {
      scope: 'organization', disabled: false,
      onCreated: (id: string, pendingCount: number) => destinations.push({ url: ROUTES.creatorSusun(id), pendingCount }),
    })));
    await click('Impor instrumen');
    await act(() => field('Tempel teks').click());
    const text = field('Teks instrumen') as HTMLTextAreaElement;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(text, 'Teks pengujian');
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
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
    }]);

    await act(() => root.render(createElement(Review, { id: 'draft-import' })));
    assert.equal(document.querySelector('summary')?.textContent, 'Catatan impor');
    assert.equal(document.querySelector('details')?.open, false);
    assert.match(document.body.textContent ?? '', /2 bagian dokumen tidak masuk ke draf/);
    assert.match(document.body.textContent ?? '', /Teks butir ambigu/);
    assert.match(document.body.textContent ?? '', /Teks sumber belum dikenali/);
    assert.match(document.body.textContent ?? '', /Skor tidak dibalik saat impor/);
    assert.match(document.body.textContent ?? '', /Pertanyaan ini sudah masuk ke draf/);
    assert.doesNotMatch(document.body.textContent ?? '', /Salinan baris|Kolom arah/);
    assert.doesNotMatch(document.body.textContent ?? '', /Setuju \(1\)|Tidak setuju \(2\)/);
    const notes = sessionStorage.getItem('svara-import-review:draft-import') ?? '';
    assert.deepEqual(JSON.parse(notes).questions.Q1.source, { page: 2 });
    assert.doesNotMatch(notes, /Teks butir|Teks sumber belum dikenali/);

    sessionStorage.setItem('svara-import-review:old-draft', JSON.stringify({
      questions: { Q1: { source: { page: 2 }, notes: [directionNote] } },
      documentNotes: [],
      pendingCount: 2,
    }));
    await act(() => root.render(createElement(Review, { id: 'old-draft' })));
    assert.match(document.body.textContent ?? '', /1 bagian dokumen tidak masuk ke draf/);
    assert.match(document.body.textContent ?? '', /Skor tidak dibalik saat impor/);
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
