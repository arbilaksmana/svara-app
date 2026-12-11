import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import type { QuestionPayload, SurveyPayload } from '../../src/lib/api.ts';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all, run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import { resetRateLimits } from '../security.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

interface Result {
  status: number;
  json: { code?: string; error?: string; data?: unknown } & Record<string, unknown>;
  headers: Headers;
  text: string;
}

interface SurveyDetailData {
  survey: { id: string; status: string; consent_required: string; current_version_id: string | null };
  versions: Array<{ id: string; number: number; status: string }>;
  publicLinks: Array<{ id: string; version_id: string; closed_reason: string | null }>;
  questions: Array<{ id: string; code: string; label: string; version_id: string; order: number; options?: Array<{ label: string; value: number | null }> }>;
}

let server: Server;
let base: string;
const sessions = new Map<string, Promise<string>>();

async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}): Promise<Result> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'X-Svara-Client': 'web', 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const json = (text ? JSON.parse(text) : {}) as Result['json'];
  return { status: response.status, json, headers: response.headers, text };
}

async function login(email: string): Promise<string> {
  const response = await request('/auth/login', 'POST', { email, password: 'SvaraDemo123!' });
  assert.equal(response.status, 200, `login ${email}: ${response.text}`);
  return response.headers.get('set-cookie')!.split(';')[0]!;
}

function session(email: string): Promise<string> {
  let cached = sessions.get(email);
  if (!cached) {
    cached = login(email);
    sessions.set(email, cached);
  }
  return cached;
}

async function data<T>(cookie: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await request(path, method, body, { Cookie: cookie });
  assert.ok(response.status < 400, `${method} ${path}: ${response.status} ${response.text}`);
  return response.json.data as T;
}

function likert(code: string, label: string): QuestionPayload {
  return {
    code,
    type: 'likert',
    required: true,
    section: 'Bagian 1',
    label,
    hint: null,
    group_code: null,
    dimension_code: null,
    direction: null,
    options: ['Sangat tidak setuju', 'Tidak setuju', 'Netral', 'Setuju', 'Sangat setuju']
      .map((option, index) => ({ label: option, value: index + 1 })),
  };
}

function surveyPayload(title: string, firstLabel: string): SurveyPayload {
  return {
    title,
    purpose: 'Mengukur pengalaman peserta setelah kegiatan.',
    object_label: 'Kegiatan',
    instructions: 'Pilih satu jawaban.',
    questions: [likert('KP01', firstLabel), likert('KP02', 'Waktu kegiatan cukup untuk berpartisipasi.')],
  };
}

async function createPublished(cookie: string, title: string) {
  const created = await data<{ survey: { id: string } }>(cookie, '/surveys', 'POST', { title, owner_scope: 'organization' });
  const id = created.survey.id;
  const payload = surveyPayload(title, 'Materi kegiatan mudah dipahami.');
  await data(cookie, `/surveys/${id}`, 'PUT', payload);
  const published = await data<{ version: { id: string; number: number }; publicLink: { token: string | null } }>(cookie, `/surveys/${id}/publish`, 'POST');
  return { id, payload, published };
}

async function detail(cookie: string, id: string): Promise<SurveyDetailData> {
  return data<SurveyDetailData>(cookie, `/surveys/${id}`);
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

beforeEach(() => {
  // Batas laju per akun di memori proses dibersihkan antar tes agar urutan tes tidak saling memengaruhi.
  resetRateLimits();
});

after(async () => {
  if (server) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    await promise;
  }
  await closeTestDatabase();
});


test('AUDIT-H2-01: ganti tautan memakai baris kanonik versi terbaru tanpa bentrok unique index', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei cetak ulang tautan uji audit');
  const changed = { ...survey.payload, questions: [likert('KP01', 'Label versi kedua.'), survey.payload.questions[1]!] };
  await data(creator, `/surveys/${survey.id}`, 'PUT', changed);
  const second = await data<{ version: { id: string; number: number } }>(creator, `/surveys/${survey.id}/publish`, 'POST');
  const beforeRows = await all<{ id: string; version_id: string }>('SELECT id, version_id FROM public_links WHERE survey_id = ?', survey.id);
  assert.equal(beforeRows.length, 1, 'model satu tautan kanonik: baris yang sama dipindah ke versi terbaru');
  assert.equal(beforeRows[0]!.version_id, second.version.id);

  const reissued = await request(`/surveys/${survey.id}/public-link/token`, 'POST', undefined, { Cookie: creator });
  assert.equal(reissued.status, 201, reissued.text);
  const reissuedToken = (reissued.json.data as { token: string }).token;
  const reissuedContext = await request(`/public/surveys/${reissuedToken}`);
  assert.equal(reissuedContext.status, 200, reissuedContext.text);
  assert.equal((reissuedContext.json.data as { state: string; version: { number: number } }).state, 'active');
  assert.equal((reissuedContext.json.data as { version: { number: number } }).version.number, second.version.number);

  const oldToken = survey.published.publicLink.token;
  assert.ok(oldToken, 'publish pertama mengembalikan token awal');
  const oldContext = await request(`/public/surveys/${oldToken}`);
  assert.equal(oldContext.status, 404, 'token lama tidak lagi dikenal setelah tautan diganti');
  assert.equal((oldContext.json as { code?: string }).code, 'token_not_found');
  const afterRows = await all<{ id: string; version_id: string; closed_reason: string | null }>('SELECT id, version_id, closed_reason FROM public_links WHERE survey_id = ?', survey.id);
  assert.equal(afterRows.length, 1, 'ganti tautan pada model kanonik tidak menambah atau mengurangi baris');
  assert.equal(afterRows[0]!.version_id, second.version.id);
  assert.equal(afterRows[0]!.closed_reason, null);
  const detailAfter = await detail(creator, survey.id);
  assert.equal(detailAfter.publicLinks.length, 1, 'detail hanya mengirim tautan kanonik');
  assert.equal(
    detailAfter.publicLinks.find((link) => link.version_id === second.version.id)?.closed_reason,
    null,
    'baris versi terbit terbaru aktif tanpa alasan penutupan',
  );
  const bootstrap = await data<{ publicLinks: Array<{ survey_id: string; version_id: string; closed_reason: string | null }> }>(creator, '/bootstrap');
  const bootstrapLinks = bootstrap.publicLinks.filter((link) => link.survey_id === survey.id);
  assert.equal(bootstrapLinks.length, 1, 'bootstrap hanya mengirim tautan kanonik');
  assert.equal(bootstrapLinks.find((link) => link.version_id === second.version.id)?.closed_reason, null);
});

test('SUSUN-CODE-01: kode item tetap melekat pada item yang sama lintas insert dan reorder', async () => {
  const creator = await session('creator.a@svara.local');
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', {
    title: 'Survei stabilitas kode susun',
    owner_scope: 'organization',
  });
  const path = `/surveys/${created.survey.id}`;
  const base = surveyPayload('Survei stabilitas kode susun', 'Label lama.');
  const inserted = likert('', 'Pertanyaan baru disisipkan.');
  const existing = likert('Q01', 'Label lama.');
  const firstPayload = { ...base, questions: [inserted, existing] };
  await data(creator, path, 'PUT', firstPayload);

  const firstDetail = await detail(creator, created.survey.id);
  const firstCodes = new Map(firstDetail.questions.map((question) => [question.label, question.code]));
  assert.equal(firstCodes.get('Label lama.'), 'Q01', 'kode eksplisit item lama tidak boleh digeser');
  assert.equal(firstCodes.get('Pertanyaan baru disisipkan.'), 'Q02', 'item baru mendapatkan kode bebas, bukan menabrak Q01');
  assert.equal(new Set(firstCodes.values()).size, 2, 'kode dalam satu versi wajib unik');

  const syncedNew = { ...inserted, code: 'Q02' };
  const reorderedPayload = { ...base, questions: [existing, syncedNew] };
  await data(creator, path, 'PUT', reorderedPayload);
  const reorderedDetail = await detail(creator, created.survey.id);
  const reorderedCodes = new Map(reorderedDetail.questions.map((question) => [question.label, question.code]));
  assert.equal(reorderedCodes.get('Label lama.'), 'Q01', 'reorder tidak mengubah kode item lama');
  assert.equal(reorderedCodes.get('Pertanyaan baru disisipkan.'), 'Q02', 'reorder tidak mengubah kode item baru');

  const anotherInsert = likert('', 'Pertanyaan sisipan kedua.');
  await data(creator, path, 'PUT', { ...base, questions: [anotherInsert, existing, syncedNew] });
  const finalDetail = await detail(creator, created.survey.id);
  const finalCodes = new Map(finalDetail.questions.map((question) => [question.label, question.code]));
  assert.equal(finalCodes.get('Pertanyaan sisipan kedua.'), 'Q03', 'insert berikutnya memakai nomor bebas setelah kode yang sudah dipakai');
  assert.equal(finalCodes.get('Label lama.'), 'Q01');
  assert.equal(finalCodes.get('Pertanyaan baru disisipkan.'), 'Q02');
  assert.equal(new Set(finalCodes.values()).size, 3, 'insert/reorder tidak boleh menimbulkan tabrakan Qnn');
});

test('GAP-5: duplikat mempertahankan nilai opsi NULL dan salinannya tetap dapat terbit', async () => {
  const creator = await session('creator.a@svara.local');
  const source = await createPublished(creator, 'Survei nilai opsi null');
  const question = (await all<{ id: string }>('SELECT id FROM questions WHERE version_id = ? ORDER BY ord LIMIT 1', source.published.version.id))[0];
  assert.ok(question, 'pertanyaan sumber harus ada');
  await run('UPDATE question_options SET value = NULL WHERE question_id = ?', question.id);

  const duplicated = await request(`/surveys/${source.id}/duplicate`, 'POST', undefined, { Cookie: creator });
  assert.equal(duplicated.status, 201, duplicated.text);
  const copiedSurvey = (duplicated.json.data as { survey: { id: string } }).survey;
  const copied = await detail(creator, copiedSurvey.id);
  const copiedDraft = copied.versions.find((version) => version.status === 'draft');
  assert.ok(copiedDraft, 'salinan harus punya draf');
  const copiedQuestion = copied.questions.find((item) => item.version_id === copiedDraft.id && item.order === 1);
  assert.deepEqual(copiedQuestion?.options?.map((option) => option.value), [null, null, null, null, null]);

  const published = await request(`/surveys/${copiedSurvey.id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(published.status, 200, published.text);
});

test('AUDIT-02: salin survei membawa kebutuhan bukti dan pengaturan hasil sumber', async () => {
  const creator = await session('creator.a@svara.local');
  const duplicated = await data<{ survey: { id: string; consent_required: string } }>(
    creator,
    '/surveys/s_demo1/duplicate',
    'POST',
  );
  assert.equal(duplicated.survey.consent_required, 'wajib_upload', 'salinan s_demo1 mempertahankan consent_required');
  const settings = await data<{ allowResults: boolean; allowIndividual: boolean; consentRequired: string }>(
    creator,
    `/surveys/${duplicated.survey.id}/settings`,
  );
  assert.deepEqual(settings, { allowResults: true, allowIndividual: true, consentRequired: 'wajib_upload', responseNotifications: true });
});


test('AUDIT-02b: duplikat survei hanya boleh dilakukan creator seperti pembuatan survei', async () => {
  for (const email of ['orgadmin@svara.local', 'admin@svara.local']) {
    const cookie = await session(email);
    const result = await request('/surveys/s_demo1/duplicate', 'POST', undefined, { Cookie: cookie });
    assert.equal(result.status, 403, `${email}: ${result.text}`);
    assert.equal(result.json.code, 'forbidden_role');
    assert.equal(result.json.error, 'Hanya pembuat survei yang dapat membuat survei.');
  }

  const creator = await session('creator.a@svara.local');
  const created = await request('/surveys/s_demo1/duplicate', 'POST', undefined, { Cookie: creator });
  assert.equal(created.status, 201, created.text);
});

test('AUDIT-03: simpan tanpa perubahan pertanyaan tidak membangkitkan status draf pada survei tertutup', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei siklus tertutup uji audit');
  await data(creator, `/surveys/${survey.id}/close`, 'POST');

  const unchanged = { ...survey.payload, title: `${survey.payload.title} diperbarui` };
  await data(creator, `/surveys/${survey.id}`, 'PUT', unchanged);
  const afterUnchanged = await detail(creator, survey.id);
  assert.equal(afterUnchanged.survey.status, 'closed', 'metadata yang berubah sendiri tidak membuat survei menjadi draf');
  assert.equal(afterUnchanged.versions.some((version) => version.status === 'draft'), false, 'tidak ada versi draf baru');

  const changed = { ...unchanged, questions: [likert('KP01', 'Label berubah setelah penutupan.'), unchanged.questions[1]!] };
  await data(creator, `/surveys/${survey.id}`, 'PUT', changed);
  const afterChanged = await detail(creator, survey.id);
  assert.equal(afterChanged.survey.status, 'closed', 'status closed tidak berubah meskipun instrumen membuat versi draf');
  assert.equal(afterChanged.versions.some((version) => version.status === 'draft'), true, 'perubahan instrumen membuat draf');
  const republished = await request(`/surveys/${survey.id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(republished.status, 200, republished.text);
});

test('AUDIT-03: simpan tanpa perubahan pertanyaan mempertahankan status arsip', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei arsip uji audit');
  await data(creator, `/surveys/${survey.id}/archive`, 'POST');

  const unchanged = { ...survey.payload, title: `${survey.payload.title} diarsipkan` };
  await data(creator, `/surveys/${survey.id}`, 'PUT', unchanged);
  const afterUnchanged = await detail(creator, survey.id);
  assert.equal(afterUnchanged.survey.status, 'archived');
  assert.equal(afterUnchanged.versions.some((version) => version.status === 'draft'), false);

  const changed = { ...unchanged, questions: [likert('KP01', 'Label berubah setelah pengarsipan.'), unchanged.questions[1]!] };
  await data(creator, `/surveys/${survey.id}`, 'PUT', changed);
  const afterChanged = await detail(creator, survey.id);
  assert.equal(afterChanged.survey.status, 'draft');
  assert.equal(afterChanged.versions.some((version) => version.status === 'draft'), true);
  const republished = await request(`/surveys/${survey.id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(republished.status, 200, republished.text);
});

test('AUDIT-07: pembuatan survei menolak judul lebih dari 200 karakter', async () => {
  const creator = await session('creator.a@svara.local');
  const result = await request('/surveys', 'POST', { title: 'x'.repeat(201), owner_scope: 'organization' }, { Cookie: creator });
  assert.equal(result.status, 422, result.text);
  assert.equal(result.json.code, 'validation_error');
  assert.match(result.json.error ?? '', /Judul survei maksimal 200 karakter/);
});

test('AUDIT-07: batas instrumen dan nilai opsi nonnumerik ditolak dengan pesan yang menunjuk pertanyaan', async () => {
  const creator = await session('creator.a@svara.local');
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', {
    title: 'Survei validasi instrumen uji audit',
    owner_scope: 'organization',
  });
  const path = `/surveys/${created.survey.id}`;
  const basePayload = surveyPayload('Survei validasi instrumen uji audit', 'Label dasar.');
  const first = () => likert('Q01', 'Label dasar.');
  const cases: Array<{ name: string; questions: unknown; pattern: RegExp }> = [
    {
      name: 'label pertanyaan panjang',
      questions: [{ ...first(), label: 'x'.repeat(1001) }],
      pattern: /pertanyaan 1/i,
    },
    {
      name: 'bagian pertanyaan panjang',
      questions: [{ ...first(), section: 'x'.repeat(201) }],
      pattern: /pertanyaan 1/i,
    },
    {
      name: 'kode pertanyaan panjang',
      questions: [{ ...first(), code: `Q${'X'.repeat(40)}` }],
      pattern: /pertanyaan 1/i,
    },
    {
      name: 'kode pertanyaan berpola tidak sah',
      questions: [{ ...first(), code: 'KODE!' }],
      pattern: /pertanyaan 1/i,
    },
    {
      name: 'label opsi panjang',
      questions: [{ ...first(), options: [{ label: 'x'.repeat(301), value: 1 }, { label: 'Kedua', value: 2 }] }],
      pattern: /Q01|pertanyaan 1/i,
    },
    {
      name: 'jumlah opsi berlebih',
      questions: [{
        ...first(),
        options: Array.from({ length: 51 }, (_, index) => ({ label: `Opsi ${index + 1}`, value: index + 1 })),
      }],
      pattern: /Q01|pertanyaan 1/i,
    },
    {
      name: 'jumlah pertanyaan berlebih',
      questions: Array.from({ length: 301 }, (_, index) => ({ ...first(), code: `Q${String(index + 1).padStart(2, '0')}` })),
      pattern: /300 pertanyaan|maksimal 300/i,
    },
    {
      name: 'nilai opsi nonnumerik',
      questions: [{ ...first(), options: [{ label: 'Pertama', value: 'abc' }, { label: 'Kedua', value: 2 }] }],
      pattern: /Q01|pertanyaan 1/i,
    },
  ];

  for (const item of cases) {
    const result = await request(path, 'PUT', { ...basePayload, questions: item.questions }, { Cookie: creator });
    assert.equal(result.status, 422, `${item.name}: ${result.text}`);
    assert.equal(result.json.code, 'validation_error', `${item.name}: ${result.text}`);
    assert.match(result.json.error ?? '', item.pattern, `${item.name}: ${result.text}`);
  }
});

test('GAP-3A: publish menolak label opsi kembar dalam satu pertanyaan', async () => {
  const creator = await session('creator.a@svara.local');
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', {
    title: 'Survei label opsi kembar',
    owner_scope: 'organization',
  });
  const basePayload = surveyPayload('Survei label opsi kembar', 'Label dasar.');
  const first = basePayload.questions[0]!;
  first.options = [
    { label: '  Setuju  ', value: 1 },
    { label: 'setuju', value: 2 },
    { label: 'Tidak setuju', value: 3 },
  ];
  const saved = await request(`/surveys/${created.survey.id}`, 'PUT', basePayload, { Cookie: creator });
  assert.equal(saved.status, 200, 'draf boleh disimpan sebelum publikasi');

  const published = await request(`/surveys/${created.survey.id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(published.status, 422, published.text);
  assert.equal(published.json.code, 'publish_blocked');
  const details = published.json.details as { errors?: string[] } | undefined;
  assert.ok(details?.errors?.some((message) => message.includes('Label opsi kembar') && message.includes('KP01')), published.text);
});

test('AUDIT-10: offset respons negatif atau non-integer ditolak 422', async () => {
  const creator = await session('creator.a@svara.local');
  for (const offset of ['-5', '1.5', 'abc']) {
    const result = await request(`/surveys/s_demo1/responses?version=v_demo1_1&offset=${encodeURIComponent(offset)}`, 'GET', undefined, { Cookie: creator });
    assert.equal(result.status, 422, `offset=${offset}: ${result.text}`);
    assert.equal(result.json.code, 'validation_error');
    assert.match(result.json.error ?? '', /offset/i);
  }
});

test('AUDIT-11: pembaruan pengaturan parsial mempertahankan field yang tidak dikirim', async () => {
  const creator = await session('creator.a@svara.local');
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', {
    title: 'Survei pengaturan parsial uji audit',
    owner_scope: 'organization',
  });
  const path = `/surveys/${created.survey.id}/settings`;
  const initial = await request(path, 'PUT', { allowResults: false, allowIndividual: true, consent_required: 'wajib_upload' }, { Cookie: creator });
  assert.equal(initial.status, 200, initial.text);

  const partialConsent = await request(path, 'PUT', { consent_required: 'wajib_upload' }, { Cookie: creator });
  assert.equal(partialConsent.status, 200, partialConsent.text);
  assert.deepEqual(partialConsent.json.data, { allowResults: false, allowIndividual: true, consentRequired: 'wajib_upload', responseNotifications: true });

  const partialIndividual = await request(path, 'PUT', { allowIndividual: false }, { Cookie: creator });
  assert.equal(partialIndividual.status, 200, partialIndividual.text);
  assert.deepEqual(partialIndividual.json.data, { allowResults: false, allowIndividual: false, consentRequired: 'wajib_upload', responseNotifications: true });

  const stored = await data<{ allowResults: boolean; allowIndividual: boolean; consentRequired: string }>(creator, path);
  assert.deepEqual(stored, { allowResults: false, allowIndividual: false, consentRequired: 'wajib_upload', responseNotifications: true });
});

test('GAP-6: cetak ulang token tautan umum dibatasi 30 per jam per akun', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei batas cetak ulang token');
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    const response = await request(`/surveys/${survey.id}/public-link/token`, 'POST', undefined, { Cookie: creator });
    assert.equal(response.status, 201, `percobaan ${attempt}: ${response.text}`);
  }
  const limited = await request(`/surveys/${survey.id}/public-link/token`, 'POST', undefined, { Cookie: creator });
  assert.equal(limited.status, 429, limited.text);
  assert.equal(limited.json.code, 'rate_limited');
});

test('AUDIT-M-01: pembuatan survei dibatasi 30 per jam per akun dan berbagi ember dengan duplikat', async () => {
  const creator = await session('creator.a@svara.local');
  for (let index = 1; index <= 30; index += 1) {
    const created = await request('/surveys', 'POST', { title: `Survei laju ${index}` }, { Cookie: creator });
    assert.equal(created.status, 201, `pembuatan ke-${index}: ${created.text}`);
  }
  const limited = await request('/surveys', 'POST', { title: 'Survei laju 31' }, { Cookie: creator });
  assert.equal(limited.status, 429, limited.text);
  assert.equal(limited.json.code, 'rate_limited');
  assert.match(limited.json.error ?? '', /Terlalu banyak survei/);

  const duplicated = await request('/surveys/s_demo1/duplicate', 'POST', undefined, { Cookie: creator });
  assert.equal(duplicated.status, 429, 'duplikat berbagi ember yang sama');
});

test('AUDIT-M2-01: hapus draf yang belum pernah terbit beserta turunannya', async () => {
  const creator = await session('creator.a@svara.local');
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', { title: 'Draf hapus uji' });
  const draftId = created.survey.id;
  await data(creator, `/surveys/${draftId}`, 'PUT', surveyPayload('Draf hapus uji', 'Pertanyaan satu'));
  const before = await all<{ id: string }>('SELECT q.id FROM questions q JOIN survey_versions v ON v.id = q.version_id WHERE v.survey_id = ?', draftId);
  assert.ok(before.length > 0, 'draf uji punya pertanyaan agar cascade turunan teruji');

  const removed = await request(`/surveys/${draftId}`, 'DELETE', undefined, { Cookie: creator });
  assert.equal(removed.status, 204, removed.text);
  const gone = await request(`/surveys/${draftId}`, 'GET', undefined, { Cookie: creator });
  assert.equal(gone.status, 404, 'survei tidak lagi dapat dibaca');
  const leftovers = await all<{ id: string }>('SELECT id FROM survey_versions WHERE survey_id = ?', draftId);
  assert.equal(leftovers.length, 0, 'versi ikut terhapus');

  const published = await createPublished(creator, 'Survei terbit tidak dapat dihapus uji');
  const conflict = await request(`/surveys/${published.id}`, 'DELETE', undefined, { Cookie: creator });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.json.code, 'survey_not_deletable');
  assert.match(conflict.json.error ?? '', /Arsipkan/);

  const otherDraft = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', { title: 'Draf milik creator a' });
  const stranger = await session('creator.b@svara.local');
  const forbidden = await request(`/surveys/${otherDraft.survey.id}`, 'DELETE', undefined, { Cookie: stranger });
  assert.equal(forbidden.status, 403, 'akun lain tidak boleh menghapus');

  const admin = await session('admin@svara.local');
  const grant = await request('/admin/grants/u_petugas', 'PUT', { grants: [{ survey_id: otherDraft.survey.id, purpose: 'Uji izin hapus' }] }, { Cookie: admin });
  assert.equal(grant.status, 200, grant.text);
  const officer = await session('officer@svara.local');
  const officerDelete = await request(`/surveys/${otherDraft.survey.id}`, 'DELETE', undefined, { Cookie: officer });
  assert.equal(officerDelete.status, 403, 'pemegang grant baca tidak boleh menghapus');
});

test('AUDIT-M2-02: pulihkan arsip mengembalikan status closed tanpa menghidupkan tautan lama', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei pulihkan arsip uji');
  await data(creator, `/surveys/${survey.id}/archive`, 'POST');

  const restored = await request(`/surveys/${survey.id}/restore`, 'POST', undefined, { Cookie: creator });
  assert.equal(restored.status, 200, restored.text);
  const afterRestore = await detail(creator, survey.id);
  assert.equal(afterRestore.survey.status, 'closed', 'arsip yang dipulihkan menjadi closed');

  const oldToken = survey.published.publicLink.token;
  assert.ok(oldToken);
  const context = await request(`/public/surveys/${oldToken}`);
  assert.equal((context.json.data as { state: string }).state, 'closed', 'tautan lama tetap mati setelah pulih');
  const linkRow = afterRestore.publicLinks.find((link) => link.version_id === survey.published.version.id);
  assert.equal(linkRow?.closed_reason, 'archived', 'alasan arsip tidak dihapus diam-diam');

  const changed = { ...survey.payload, questions: [likert('KP01', 'Label setelah pemulihan.'), survey.payload.questions[1]!] };
  await data(creator, `/surveys/${survey.id}`, 'PUT', changed);
  const republished = await request(`/surveys/${survey.id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(republished.status, 200, 'survei yang dipulihkan dapat diterbitkan ulang seperti survei ditutup');

  const activeSurvey = await createPublished(creator, 'Survei aktif tidak dapat dipulihkan uji');
  const conflict = await request(`/surveys/${activeSurvey.id}/restore`, 'POST', undefined, { Cookie: creator });
  assert.equal(conflict.status, 409, conflict.text);

  const stranger = await session('creator.b@svara.local');
  const forbidden = await request(`/surveys/${survey.id}/restore`, 'POST', undefined, { Cookie: stranger });
  assert.equal(forbidden.status, 403, 'akun lain tidak boleh memulihkan');
});

test('AUDIT-M2-04: ringkasan tampil tanpa ambang untuk pemilik dan pemegang grant', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Ringkasan tanpa ambang uji');
  const token = survey.published.publicLink.token!;
  const context = await request(`/public/surveys/${token}`);
  assert.equal(context.status, 200, context.text);
  const consentVersion = (context.json.data as { consent_version: string }).consent_version;
  const consent = await request(`/public/surveys/${token}/consent`, 'POST', {
    version_id: consentVersion,
    respondent_click: true,
    eligibility: true,
    guardian_evidence_ref: 'm2-04-ref',
  });
  assert.ok([200, 201].includes(consent.status), consent.text);
  const consentCookie = (consent.headers.get('set-cookie') ?? '').split(';')[0]!;
  const consentId = (consent.json.data as { consent_id: string }).consent_id;
  const formRes = await request(`/public/surveys/${token}/form?consent_id=${consentId}`, 'GET', undefined, { cookie: consentCookie });
  assert.equal(formRes.status, 200, formRes.text);
  const form = formRes.json.data as { questions: Array<{ code: string; option_ids: string[] }>; consent: { consent_id: string } };
  const kp01 = form.questions.find((question) => question.code === 'KP01')!;
  const kp02 = form.questions.find((question) => question.code === 'KP02')!;
  const submit = await request(`/public/surveys/${token}/responses`, 'POST', {
    consent_id: form.consent.consent_id,
    respondent_name: 'Peserta Uji',
    respondent_email: 'responden-audit@example.test',
    answers: [
      { question_code: 'KP01', option_id: kp01.option_ids[0] },
      { question_code: 'KP02', option_id: kp02.option_ids[1] },
    ],
  }, { cookie: consentCookie, 'Idempotency-Key': `m2-04-${Date.now()}` });
  assert.equal(submit.status, 201, submit.text);

  const summaryUrl = `/surveys/${survey.id}/summary?version=${survey.published.version.id}`;
  const ownerRes = await request(summaryUrl, 'GET', undefined, { Cookie: creator });
  assert.equal(ownerRes.status, 200, ownerRes.text);
  const ownerSummary = ownerRes.json.data as { total: number | null; fewer_than: number | null; items: Array<{ code: string; options: Array<{ count: number }> }> };
  assert.equal(ownerSummary.total, 1, 'satu respons menampilkan total 1 tanpa penahanan');
  assert.equal(ownerSummary.fewer_than, null, 'field kompatibilitas selalu null');
  assert.equal(ownerSummary.items.find((item) => item.code === 'KP01')?.options[0]?.count, 1, 'hitungan opsi KP01 benar');
  assert.equal(ownerSummary.items.find((item) => item.code === 'KP02')?.options[1]?.count, 1, 'hitungan opsi KP02 benar');

  const admin = await session('admin@svara.local');
  const grant = await request('/admin/grants/u_petugas', 'PUT', { grants: [{ survey_id: survey.id, purpose: 'Uji ringkasan tanpa ambang' }] }, { Cookie: admin });
  assert.equal(grant.status, 200, grant.text);
  const officer = await session('officer@svara.local');
  const officerRes = await request(summaryUrl, 'GET', undefined, { Cookie: officer });
  assert.equal(officerRes.status, 200, officerRes.text);
  const officerSummary = officerRes.json.data as { total: number | null; items: unknown[] };
  assert.equal(officerSummary.total, 1, 'pemegang grant pada survei allow_results melihat ringkasan penuh');
  assert.ok(officerSummary.items.length > 0, 'butir pertanyaan ikut tampil untuk pemegang grant');
});
