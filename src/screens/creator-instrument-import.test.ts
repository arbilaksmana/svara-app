import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { act, createElement } from 'react';
import type { ImportProposal } from '../../server/import-instrument/types';

const proposal: ImportProposal = {
  title: 'Survei dari dokumen', purpose: '', object_label: '', instructions: '',
  source: { kind: 'text', blockCount: 4 },
  questions: [
    { key: 'q1', type: null, required: true, section: 'Bagian asal', label: 'Apakah Anda setuju?', hint: '',
      options: [{ label: 'Jarang', value: -1 }, { label: 'Sering', value: null }], source: { page: 2, row: 4 } },
    { key: 'q2', type: null, required: false, section: 'Bagian asal', label: 'Centang semua yang sesuai', hint: '',
      options: [{ label: 'A', value: null }], source: { page: 3 } },
    { key: 'q3', type: 'likert', required: false, section: '', label: 'Taman mudah dijangkau.', hint: '',
      options: [{ label: 'Setuju', value: 1 }, { label: 'Netral', value: 2 }, { label: 'Tidak setuju', value: 3 }],
      source: { page: 3, row: 5 } },
  ],
  warnings: [
    { id: 'w1', code: 'ambiguous_choices', message: 'Pilihan jawaban belum jelas.', excerpt: 'Apakah Anda setuju?',
      location: { page: 2, row: 4 }, questionKey: 'q1' },
    { id: 'w2', code: 'unsupported_question_shape', message: 'Jawaban dengan banyak pilihan belum didukung.',
      excerpt: 'Centang semua yang sesuai', location: { page: 3 }, questionKey: 'q2' },
    { id: 'w3', code: 'scores_suggested', message: 'Skor tidak tercetak.',
      excerpt: 'Taman mudah dijangkau.', location: { page: 3, row: 5 }, questionKey: 'q3' },
  ],
  unmappedBlocks: [
    { id: 'u1', kind: 'paragraph', text: 'Apa masukan Anda?', location: { page: 4, paragraph: 8 },
      reason: 'Teks ini belum dikenali.' },
    { id: 'u2', kind: 'paragraph', text: 'Catatan untuk peneliti', location: { page: 4, paragraph: 9 },
      reason: 'Teks ini belum dikenali.' },
  ],
};

test('review corrects an ambiguous item, explicitly skips unsupported content, and creates only a draft', async (t) => {
  GlobalRegistrator.register({ url: 'http://127.0.0.1:3472' });
  t.after(async () => GlobalRegistrator.unregister());
  const testEnv = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  testEnv.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(() => { delete testEnv.IS_REACT_ACT_ENVIRONMENT; });
  const [{ createRoot }, { CreatorInstrumentImport }] = await Promise.all([
    import('react-dom/client'), import('./CreatorInstrumentImport'),
  ]);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const created: string[] = [];
  const writes: unknown[] = [];
  const postPaths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (init.method === 'POST') postPaths.push(path);
    if (path === '/api/v1/survey-import/proposal/text') return Response.json({ data: proposal });
    if (path === '/api/v1/surveys/import-draft') {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({
        data: {
          survey: { id: 'draft-review', status: 'draft' }, versions: [{ id: 'v1', status: 'draft' }],
          questions: [1, 2, 3].map((order) => ({ version_id: 'v1', order, code: `Q${order}` })),
        },
      }, { status: 201 });
    }
    return new Response(null, { status: 503 });
  });
  const click = async (name: string) => {
    const button = [...document.querySelectorAll('button')].find((node) =>
      (node.getAttribute('aria-label') ?? node.textContent?.trim()) === name,
    );
    assert.ok(button, `Tombol "${name}" tersedia`);
    await act(() => button.click());
  };
  const field = (name: string) => {
    const label = [...document.querySelectorAll('label')].find((node) => node.textContent?.trim() === name);
    assert.ok(label?.control, `Isian "${name}" memiliki label`);
    return label.control;
  };
  const set = async (name: string, value: string) => {
    const control = field(name);
    await act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')?.set?.call(control, value);
      control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  };
  const save = () => click('Buat draf & buka editor');

  try {
    await act(() => root.render(createElement(CreatorInstrumentImport, {
      scope: 'individual', disabled: false, onCreated: (id: string) => created.push(id),
    })));
    await click('Impor instrumen');
    await act(() => field('Tempel teks').click());
    await set('Teks instrumen', 'Teks pengujian; parser tidak dipanggil.');
    await click('Tinjau instrumen');
    assert.equal(document.activeElement?.textContent, 'Tinjau hasil impor');
    assert.match(document.body.textContent ?? '', /Jawaban dengan banyak pilihan belum didukung/);
    assert.match(document.body.textContent ?? '', /halaman 2, baris 4/);
    assert.match(document.body.textContent ?? '', /Apa masukan Anda\?/);
    await save();
    assert.equal(writes.length, 0, 'Tipe belum dipilih');
    assert.equal(document.activeElement, field('Tipe pertanyaan'));

    await set('Judul survei', 'Survei yang dikoreksi');
    await set('Tipe pertanyaan', 'short_text');
    await save();
    assert.equal(writes.length, 0, 'Mengganti tipe tidak diam-diam membuang pilihan');
    await set('Tipe pertanyaan', 'likert');
    await save();
    assert.equal(document.activeElement, field('Skor pilihan 2'), 'Skala membutuhkan skor untuk semua pilihan');
    await set('Tipe pertanyaan', 'single_choice');
    await set('Teks pertanyaan', 'Seberapa sering Anda membaca?');
    await set('Bagian', 'Kebiasaan');
    await set('Skor pilihan 1', 'bukan angka');
    await save();
    assert.equal(writes.length, 0, 'Skor invalid tidak dikirim');
    assert.equal(document.activeElement, field('Skor pilihan 1'));
    assert.equal(document.activeElement?.getAttribute('aria-invalid'), 'true');
    await set('Skor pilihan 1', '0');
    await set('Label pilihan 1', 'Tidak pernah');
    await click('Sunting pertanyaan 2');
    await click('Lewati pertanyaan 2');
    await click('Sertakan kembali pertanyaan 2');
    await save();
    assert.equal(writes.length, 0, 'Mengembalikan butir memerlukan keputusan lagi');
    await click('Lewati pertanyaan 2');
    await save();
    assert.equal(writes.length, 0, 'Teks belum dikenali tidak ditinggalkan tanpa keputusan');
    await click('Tambah teks 1 sebagai pertanyaan');
    await set('Tipe pertanyaan', 'short_text');
    await set('Bagian', 'Masukan');
    await save();
    assert.equal(writes.length, 0, 'Teks yang tersisa juga harus ditinggalkan secara eksplisit');
    const leaveUnmapped = field('Buat draf tanpa 1 teks yang belum dijadikan pertanyaan');
    assert.equal(document.activeElement, leaveUnmapped);
    await act(() => leaveUnmapped.click());
    await save();
    assert.equal(writes.length, 0, 'Skor usulan harus dikonfirmasi setelah perbaikan lain');
    const confirmScores = field('Konfirmasi skor untuk pertanyaan dengan skor usulan');
    assert.equal(document.activeElement, confirmScores);
    await act(() => confirmScores.click());
    await click('Sunting pertanyaan 3');
    await set('Skor pilihan 1', '0');
    await save();
    assert.equal(writes.length, 0, 'Mengedit skor usulan meminta konfirmasi ulang');
    await act(() => confirmScores.click());
    await save();

    assert.deepEqual(created, ['draft-review']);
    assert.equal(writes.length, 1);
    assert.deepEqual(postPaths, ['/api/v1/survey-import/proposal/text', '/api/v1/surveys/import-draft']);
    assert.deepEqual(writes[0], {
      title: 'Survei yang dikoreksi', purpose: '', object_label: '', instructions: '',
      owner_scope: 'individual', confirmed: true,
      identity_schema: { builtins: { name: 'required', age: 'hidden', email: 'hidden', gender: 'hidden' }, custom: [] },
      questions: [
        { type: 'single_choice', label: 'Seberapa sering Anda membaca?', section: 'Kebiasaan', hint: '', required: true,
          options: [{ label: 'Tidak pernah', value: 0 }, { label: 'Sering', value: null }] },
        { type: 'likert', label: 'Taman mudah dijangkau.', section: '', hint: '', required: false,
          options: [{ label: 'Setuju', value: 0 }, { label: 'Netral', value: 2 }, { label: 'Tidak setuju', value: 3 }] },
        { type: 'short_text', label: 'Apa masukan Anda?', section: 'Masukan', hint: '', required: false, options: [] },
      ],
    });
    const notes = JSON.parse(sessionStorage.getItem('svara-import-review:draft-review') ?? '{}');
    assert.deepEqual(notes.questions?.Q3?.source, { page: 4, paragraph: 8 });
    assert.deepEqual(notes.questions?.Q3?.notes, []);
  } finally {
    await act(() => root.unmount());
  }
});
