import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all } from '../db.ts';
import type { ImportProposal } from '../import-instrument/types.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import { docxFixture, labels, options } from './survey-import-fixtures.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';

let server: Server;
let base: string;
let release: (() => Promise<void>) | undefined;

function post(path: string, cookie: string, body: string | Uint8Array<ArrayBuffer>, contentType = 'application/json', csrf = true) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': contentType, ...(csrf ? { 'X-Svara-Client': 'web' } : {}) },
    body,
  });
}

async function login(email: string) {
  const response = await post('/auth/login', '', JSON.stringify({ email, password: 'SvaraDemo123!' }));
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie')!.split(';')[0];
}

before(async () => {
  release = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  await closeTestDatabase();
  await release?.();
});

test('creator review writes nothing; only confirmation creates a populated, unpublished draft', async () => {
  const creator = await login('creator.a@svara.local');
  const admin = await login('admin@svara.local');
  const path = '/survey-import/proposal/docx';
  const media = 'application/octet-stream';
  const bytes = new Uint8Array(docxFixture);
  assert.equal((await post(path, '', bytes, media)).status, 401);
  assert.equal((await post(path, admin, bytes, media)).status, 403);
  assert.equal((await post(path, creator, bytes, media, false)).status, 403);
  const renamed = await post('/survey-import/proposal/xlsx', creator, bytes, media);
  assert.equal(renamed.status, 415);
  assert.equal((await renamed.json()).code, 'format_mismatch');
  const tooLarge = await post(path, creator, new Uint8Array(5_000_001), media);
  assert.equal(tooLarge.status, 413);
  assert.equal((await tooLarge.json()).code, 'input_too_large');

  const before = await all('SELECT * FROM surveys ORDER BY id');
  const review = await post(path, creator, bytes, media);
  assert.equal(review.status, 200);
  assert.equal(review.headers.get('cache-control'), 'no-store');
  const { data: proposal } = await review.json() as { data: ImportProposal };
  assert.equal(proposal.warnings.find(({ code }) => code === 'choice_semantics_mismatch')?.excerpt, labels[1]);
  assert.deepEqual(await all('SELECT * FROM surveys ORDER BY id'), before);

  const save = (input: object) => post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Survei uji yang diedit', questions: proposal.questions, owner_scope: 'individual',
    instructions: '<b>contoh polos</b>\nBaris kedua', ...input,
  }));
  const unconfirmed = await save({});
  assert.equal(unconfirmed.status, 422);
  assert.equal((await unconfirmed.json()).code, 'confirmation_required');
  assert.equal((await save({ confirmed: true, questions: [{ label: 'Belum lengkap', type: null }] })).status, 422);
  assert.deepEqual(await all('SELECT * FROM surveys ORDER BY id'), before);

  const saved = await save({
    confirmed: true,
    questions: [proposal.questions[0], {
      ...proposal.questions[1], label: 'Pertanyaan kedua yang diedit', type: 'single_choice',
      options: [{ label: 'Pilihan A', value: null }, { label: 'Pilihan B', value: null }],
    }],
  });
  assert.equal(saved.status, 201);
  const { data } = await saved.json();
  const id = data.survey.id;
  assert.equal(data.survey.title, 'Survei uji yang diedit');
  assert.equal(data.survey.instructions, '&lt;b&gt;contoh polos&lt;/b&gt;<br />Baris kedua');
  assert.equal(data.survey.status, 'draft');
  assert.equal(data.versions.length, 1);
  const [version] = data.versions;
  assert.equal(version.status, 'draft');
  assert.equal(version.published_at, null);
  assert.equal(version.identity_gender_enabled, false);
  assert.equal(version.identity_age_enabled, false);
  assert.deepEqual(data.publicLinks, []);
  assert.deepEqual(await all('SELECT id FROM responses WHERE survey_id = ?', id), []);
  assert.deepEqual(await all('SELECT * FROM surveys WHERE id <> ? ORDER BY id', id), before);
  assert.deepEqual(data.questions.map((q: { label: string }) => q.label), [labels[0], 'Pertanyaan kedua yang diedit']);
  assert.deepEqual(await all(
    'SELECT o.label, o.value FROM question_options o JOIN questions q ON q.id = o.question_id WHERE q.version_id = ? ORDER BY q.ord, o.ord', version.id,
  ), [...options, { label: 'Pilihan A', value: null }, { label: 'Pilihan B', value: null }]);

  const empty = await save({ confirmed: true, questions: [] });
  assert.equal(empty.status, 201);
  const { data: emptyDraft } = await empty.json();
  assert.equal(emptyDraft.survey.status, 'draft');
  assert.equal(emptyDraft.versions[0].published_at, null);
  assert.deepEqual(emptyDraft.questions, []);
  assert.deepEqual(emptyDraft.publicLinks, []);
});

test('expanded HTML entities in imported instructions and hints stay literal and fit the draft', async () => {
  const creator = await login('creator.a@svara.local');
  const source = '&'.repeat(899) + '&lt;';
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Petunjuk dengan simbol', confirmed: true, instructions: source,
    questions: [{ label: 'Apakah petunjuk jelas?', type: 'short_text', hint: source }],
  }));
  assert.equal(created.status, 201);
  const { data } = await created.json();
  const stored = '&amp;'.repeat(899) + '&amp;lt;';
  assert.equal(data.survey.instructions, stored);
  assert.equal(data.questions[0].hint, stored);

  const tooLong = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Petunjuk yang terlalu panjang', confirmed: true, instructions: '&'.repeat(2001), questions: [],
  }));
  assert.equal(tooLong.status, 422);
});

test('import notes survive a fresh read, stay manager-only, and can be closed', async () => {
  const creator = await login('creator.a@svara.local');
  const wrongOrganization = await login('creator.b@svara.local');
  const sameOrganization = await login('officer@svara.local');
  const privateText = '<b>Cuplikan polos khusus pengelola</b>';
  const review = {
    pending: [{ key: 'u1', text: privateText, reason: 'Bukan pertanyaan yang lengkap.', source: { page: 2 }, options: [{ label: 'Ya', value: null }] }],
    documentNotes: ['Periksa sumber.'],
    questions: [{ source: { page: 1 }, notes: ['Periksa catatan pertanyaan.'], needsScoreCheck: true }],
  };
  const questions = [{ label: 'Sarana nyaman.', type: 'likert', options: [{ label: 'STS', value: 1 }, { label: 'SS', value: 2 }] }];
  const create = (owner_scope: 'individual' | 'organization', import_review: unknown = review) =>
    post('/surveys/import-draft', creator, JSON.stringify({ title: 'Draf catatan impor', confirmed: true, owner_scope, questions, import_review }));
  const request = (path: string, cookie: string, method = 'GET', body?: unknown) => fetch(`${base}${path}`, {
    method, headers: { Cookie: cookie, 'X-Svara-Client': 'web', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const created = await create('individual');
  assert.equal(created.status, 201);
  const { data } = await created.json();
  const path = `/surveys/${data.survey.id}/import-review`;
  const versionId = data.versions[0].id;
  const questionCode = data.questions[0].code;
  assert.equal(JSON.stringify(data).includes(privateText), false);
  const fresh = await request(path, creator);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get('cache-control'), 'no-store');
  const { data: savedReview } = await fresh.json();
  assert.deepEqual(savedReview.pending, review.pending);
  assert.equal(savedReview.questions[questionCode].needsScoreCheck, true);
  assert.equal((await request(path, '')).status, 401);
  assert.equal((await request(path, sameOrganization)).status, 403);
  assert.equal((await request(path, sameOrganization, 'PATCH', { versionId, action: 'dismiss_document' })).status, 403);
  const orgDraft = await create('organization');
  assert.equal(orgDraft.status, 201);
  const { data: orgData } = await orgDraft.json();
  const orgPath = `/surveys/${orgData.survey.id}/import-review`;
  assert.equal((await request(orgPath, wrongOrganization)).status, 403);
  assert.equal((await request(orgPath, wrongOrganization, 'PATCH', { versionId: orgData.versions[0].id, action: 'dismiss_document' })).status, 403);
  assert.equal((await request(path, creator, 'PATCH', { versionId: 'stale', action: 'dismiss_document' })).status, 409);

  assert.equal((await request(path, creator, 'PATCH', { versionId, action: 'dismiss_document' })).status, 200);
  const { data: dismissed } = await (await request(path, creator)).json();
  assert.deepEqual(dismissed.pending, []);
  assert.deepEqual(dismissed.documentNotes, []);
  assert.equal(dismissed.questions[questionCode].needsScoreCheck, true);

  const mark = (versionId: string, action: string) => request(path, creator, 'PATCH', { versionId, action, questionCode });
  assert.equal((await mark(versionId, 'check_score')).status, 200);
  assert.equal((await (await request(path, creator)).json()).data.questions[questionCode].needsScoreCheck, false);
  assert.equal((await mark(versionId, 'dismiss_question')).status, 200);
  assert.equal((await (await request(path, creator)).json()).data, null);

  const orgCode = orgData.questions[0].code;
  const putQuestion = (value: number, label: string) => request(`/surveys/${orgData.survey.id}`, creator, 'PUT', {
    title: 'Draf catatan impor', questions: [{ ...questions[0], code: orgCode, label, options: [{ label: 'STS', value }, { label: 'SS', value: 2 }] }],
  });
  assert.equal((await putQuestion(1, 'Label berubah.')).status, 200);
  assert.equal((await (await request(orgPath, creator)).json()).data.questions[orgCode].needsScoreCheck, true);
  assert.equal((await putQuestion(0, 'Label berubah.')).status, 200);
  assert.equal((await (await request(orgPath, creator)).json()).data.questions[orgCode].needsScoreCheck, false);
  const replacement = await request(`/surveys/${orgData.survey.id}`, creator, 'PUT', {
    title: 'Draf catatan impor', questions: [{ ...questions[0], label: 'Pertanyaan baru.' }],
  });
  assert.equal(replacement.status, 200);
  assert.equal((await replacement.json()).data.questions[0].code, orgCode);
  assert.equal((await (await request(orgPath, creator)).json()).data.questions[orgCode], undefined);
  assert.equal(JSON.stringify(await (await request(`/surveys/${orgData.survey.id}`, creator)).json()).includes(privateText), false);
  assert.equal((await request(`/surveys/${orgData.survey.id}`, creator, 'DELETE')).status, 204);
  assert.deepEqual(await all('SELECT version_id FROM survey_import_reviews WHERE version_id = ?', orgData.versions[0].id), []);
  assert.equal((await request(orgPath, creator)).status, 404);
});

test('owners can still read and clear private import excerpts after archiving', async () => {
  const creator = await login('creator.a@svara.local');
  const other = await login('creator.b@svara.local');
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Draf arsip', confirmed: true, questions: [],
    import_review: {
      pending: [{ key: 'u1', text: 'Cuplikan sintetis', reason: 'Periksa.', source: { page: 1 } }],
      documentNotes: [], questions: [],
    },
  }));
  assert.equal(created.status, 201);
  const { data } = await created.json();
  const path = `/surveys/${data.survey.id}`;
  const archived = await post(`${path}/archive`, creator, '{}');
  assert.equal(archived.status, 200);
  assert.equal((await archived.json()).data.versions[0].id, data.versions[0].id);
  const review = await fetch(`${base}${path}/import-review`, { headers: { Cookie: creator } });
  assert.equal(review.status, 200);
  assert.equal((await review.json()).data?.pending[0].text, 'Cuplikan sintetis');
  assert.equal((await fetch(`${base}${path}/import-review`, { headers: { Cookie: other } })).status, 403);
  const closed = await fetch(`${base}${path}/import-review`, {
    method: 'PATCH', headers: { Cookie: creator, 'X-Svara-Client': 'web', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'dismiss_document', versionId: data.versions[0].id }),
  });
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).data, null);
  assert.deepEqual(await all('SELECT version_id FROM survey_import_reviews WHERE version_id = ?', data.versions[0].id), []);
});

test('a copied question retains its unreviewed scores, even when the original is removed', async () => {
  const creator = await login('creator.a@svara.local');
  const scores = [{ label: 'STS', value: 1 }, { label: 'SS', value: 2 }];
  const original = { label: 'Sarana nyaman.', type: 'likert', options: scores };
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Draf skala', confirmed: true,
    questions: [original, { ...original, label: 'Skala tercetak.' }],
    import_review: {
      pending: [], documentNotes: [],
      questions: [
        { source: { page: 2 }, notes: ['Catatan sumber pada pertanyaan asli.'], needsScoreCheck: true },
        { source: {}, notes: [], needsScoreCheck: false },
      ],
    },
  }));
  assert.equal(created.status, 201);
  const { data } = await created.json();
  const path = `/surveys/${data.survey.id}`;
  const code = data.questions[0].code;
  assert.equal((await post(`${path}/archive`, creator, '{}')).status, 200);
  const copy = (label: string, copied_from_code?: string) => ({ ...original, label, copied_from_code });
  const saved = await fetch(`${base}${path}`, {
    method: 'PUT', headers: { Cookie: creator, 'X-Svara-Client': 'web', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Draf skala',
      questions: [
        copy('Soal baru dengan angka sama.'),
        copy('Salinan dari usulan.', code),
        copy('Salinan dari skor tercetak.', data.questions[1].code),
      ],
    }),
  });
  assert.equal(saved.status, 200);
  const { data: edited } = await saved.json();
  const draft = edited.versions.find((version: {status: string}) => version.status === 'draft');
  const questions = edited.questions.filter((question: {version_id: string}) => question.version_id === draft.id);
  const response = await fetch(`${base}${path}/import-review`, { headers: { Cookie: creator } });
  const { data: review } = await response.json();
  assert.equal(review?.versionId, draft.id);
  assert.equal(review.questions[questions[0].code], undefined);
  assert.deepEqual(review.questions[questions[1].code], { source: { page: 2 }, notes: [], needsScoreCheck: true });
  assert.equal(review.questions[questions[2].code], undefined);
});

test('oversized import notes cannot create a draft or store their source snippets', async () => {
  const creator = await login('creator.a@svara.local');
  const before = await all('SELECT id FROM surveys ORDER BY id');
  for (const pending of [
    [{ key: 'u1', text: 'a'.repeat(5000), reason: 'Terlalu panjang', source: {} }],
    Array.from({ length: 70 }, (_, index) => ({ key: `u${index}`, text: 'a'.repeat(2000), reason: 'Terlalu banyak', source: {} })),
  ]) {
    const response = await post('/surveys/import-draft', creator, JSON.stringify({
      title: 'Tidak dibuat', confirmed: true, questions: [], import_review: { pending, questions: [], documentNotes: [] },
    }));
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, 'import_review_too_large');
  }
  assert.deepEqual(await all('SELECT id FROM surveys ORDER BY id'), before);
});

test('publishing an imported draft does not pass private snippets into public forms or the codebook', async () => {
  const creator = await login('creator.a@svara.local');
  const excerpt = 'CUPLIKAN_KHUSUS_PENGELOLA';
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Draf uji sumber privat', purpose: 'Memeriksa alur impor dan publikasi.', confirmed: true,
    questions: [{ label: 'Apa saran Anda?', type: 'short_text', options: [] }],
    import_review: {
      pending: [{ key: 'example', text: excerpt, reason: 'Perlu diperiksa.', source: {} }],
      questions: [{ source: {}, notes: [], needsScoreCheck: false }], documentNotes: [],
    },
  }));
  assert.equal(created.status, 201);
  const { data } = await created.json();
  const path = `/surveys/${data.survey.id}`;
  const draft = await fetch(`${base}${path}/import-review`, { headers: { Cookie: creator } });
  assert.equal(draft.status, 200);
  assert.ok((await draft.text()).includes(excerpt));
  const publish = await post(`${path}/publish`, creator, '{}');
  assert.equal(publish.status, 200);
  const { data: published } = await publish.json();
  assert.ok(published.publicLink.token);
  const publicForm = await fetch(`${base}/public/surveys/${published.publicLink.token}`);
  const exportResult = await fetch(`${base}${path}/export?format=codebook`, { headers: { Cookie: creator } });
  assert.equal(publicForm.status, 200);
  assert.equal(exportResult.status, 200);
  assert.equal((await publicForm.text()).includes(excerpt), false);
  assert.equal((await exportResult.text()).includes(excerpt), false);
  const closed = await fetch(`${base}${path}/import-review`, { headers: { Cookie: creator } });
  assert.equal((await closed.json()).data, null);
});

test('creator downloads the XLSX template, uploads it as a proposal, and gets a specific legacy Excel error', async () => {
  const creator = await login('creator.a@svara.local');
  const path = '/survey-import/template.xlsx';
  assert.equal((await fetch(`${base}${path}`)).status, 401);
  const response = await fetch(`${base}${path}`, { headers: { Cookie: creator } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet\b/u);
  assert.match(response.headers.get('content-disposition') ?? '', /template-instrumen-svara\.xlsx/u);
  const proposal = await post('/survey-import/proposal/xlsx', creator, new Uint8Array(await response.arrayBuffer()), 'application/octet-stream');
  assert.equal(proposal.status, 200);
  const { data } = await proposal.json() as { data: ImportProposal };
  assert.equal(data.title, 'Instrumen impor');
  assert.deepEqual(data.questions.map(({ type, required, options }) => [type, required, options.map(({ value }) => value)]),
    [['single_choice', true, [null, null]], ['short_text', false, []], ['likert', true, [0, 2, 4]]]);
  assert.deepEqual(data.warnings, []);
  const old = await post('/survey-import/proposal/xls', creator,
    Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), 'application/octet-stream');
  assert.equal(old.status, 415);
  const error = await old.json();
  assert.equal(error.code, 'legacy_office_format');
  assert.match(error.error, /Simpan sebagai \.xlsx/u);
});
