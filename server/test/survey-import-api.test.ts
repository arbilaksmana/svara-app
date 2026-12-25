import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { after, before, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all } from '../db.ts';
import { identitySchemaFor } from '../identity-schema.ts';
import type { ImportProposal } from '../import-instrument/types.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import type { SurveyDetail } from '../../src/lib/api.ts';
import { importReviewInput } from '../../src/lib/import-review.ts';
import { prepareImportedDraft } from '../../src/screens/creator-import-draft.ts';
import { docxFixture, labels, largeXlsxFixture, options, pdf, pdf05Fixture, pdf05InstructionTail } from './survey-import-fixtures.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';

let server: Server;
let base: string;
let release: (() => Promise<void>) | undefined;
const sessions = new Map<string, string>();

function post(path: string, cookie: string, body: string | Uint8Array<ArrayBuffer>, contentType = 'application/json', csrf = true) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': contentType, ...(csrf ? { 'X-Svara-Client': 'web' } : {}) },
    body,
  });
}

async function login(email: string) {
  // Import scenarios share a session per role instead of spending the sign-in quota.
  const existing = sessions.get(email);
  if (existing) return existing;
  const response = await post('/auth/login', '', JSON.stringify({ email, password: 'SvaraDemo123!' }));
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie, `Missing session cookie for ${email}`);
  sessions.set(email, cookie);
  return cookie;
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

test('a 200-question XLSX draft can preview and save edits above 512 KB without losing data on reload', async (t) => {
  const creator = await login('creator.a@svara.local');
  const proposed = await post('/survey-import/proposal/xlsx', creator, new Uint8Array(largeXlsxFixture()), 'application/octet-stream');
  assert.equal(proposed.status, 200, proposed.ok ? '' : await proposed.text());
  const { data: proposal } = await proposed.json() as { data: ImportProposal };
  assert.equal(proposal.questions.length, 200);
  const { draft, pending } = prepareImportedDraft(proposal);
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    ...draft, confirmed: true, import_review: importReviewInput(draft, pending),
  }));
  assert.equal(created.status, 201, created.ok ? '' : await created.text());
  const { data: original } = await created.json() as { data: SurveyDetail };
  const path = `${base}/surveys/${original.survey.id}`;
  const headers = { Cookie: creator, 'X-Svara-Client': 'web', 'Content-Type': 'application/json' };
  const editable = ({ code, type, label, section, section_key, required, hint, group_code, dimension_code, direction, options }: typeof original.questions[number]) => ({
    code, type, label, section, section_key, required,
    hint, group_code, dimension_code, direction, options: options.map(({ label, value }) => ({ label, value })),
  });
  const questions = original.questions.map((question, index) => ({
    ...editable(question), label: index === 0 ? 'Pertanyaan pertama sudah diedit.' : question.label,
  }));
  const title = 'Judul XLSX sudah diedit';
  const body = JSON.stringify({ title, purpose: '<p>Tujuan yang diedit.</p>', instructions: '<p>Petunjuk baru.</p>',
    object_label: '', base_updated_at: original.survey.updated_at, questions });
  const bodySize = Buffer.byteLength(body);
  assert.ok(bodySize > 512 * 1024, `Fixture only sent ${bodySize} bytes`);
  t.diagnostic(`Preview and save send ${bodySize} bytes for ${questions.length} questions`);

  const preview = await fetch(`${path}?preview=true`, { method: 'PUT', headers, body });
  assert.equal(preview.status, 200, preview.ok ? '' : await preview.text());
  const { data: previewed } = await preview.json();
  assert.equal(previewed.instrumentChange.changed, true);
  assert.equal(previewed.survey.title, original.survey.title, 'Preview must not save changes');

  const saved = await fetch(path, { method: 'PUT', headers, body });
  assert.equal(saved.status, 200, saved.ok ? '' : await saved.text());
  const reloaded = await fetch(path, { headers });
  assert.equal(reloaded.status, 200);
  const { data } = await reloaded.json() as { data: typeof original };
  assert.equal(data.survey.title, title);
  assert.equal(data.survey.purpose, '<p>Tujuan yang diedit.</p>');
  assert.equal(data.survey.instructions, '<p>Petunjuk baru.</p>');
  assert.equal(data.questions.length, 200);
  data.questions.forEach((question, index) =>
    assert.deepEqual(editable(question), questions[index], `Question ${index + 1} must survive reload`));
});

test('new imports do not require identity by default; manual and existing drafts keep their settings', async () => {
  const creator = await login('creator.a@svara.local');
  const request = async (path: string, body?: object) => {
    const response = body ? await post(path, creator, JSON.stringify(body)) : await fetch(`${base}${path}`, { headers: { Cookie: creator } });
    assert.equal(response.status, body ? 201 : 200);
    return (await response.json()).data as SurveyDetail;
  };
  const existing = identitySchemaFor((await request('/surveys/s_demo1')).versions[0]);
  const imported = await request('/surveys/import-draft', { title: 'Impor tanpa identitas', confirmed: true, questions: [] });
  const fresh = await request(`/surveys/${imported.survey.id}`);
  assert.deepEqual(identitySchemaFor(fresh.versions[0]), {
    builtins: { name: 'hidden', email: 'hidden', age: 'hidden', gender: 'hidden' }, custom: [],
  });
  const manual = await request('/surveys', { title: 'Draf manual tidak berubah' });
  assert.equal(identitySchemaFor(manual.versions[0]).builtins.name, 'required');
  assert.deepEqual(identitySchemaFor((await request('/surveys/s_demo1')).versions[0]), existing);
});

test('proposal only asks for a name when the source includes a clear respondent name field', async () => {
  const creator = await login('creator.a@svara.local');
  const propose = async (field: string) => {
    const source = `Survei Kebun\nIdentitas responden\n${field}\nBagian Saran\n1. Apa saran Anda? ____`;
    const response = await post('/survey-import/proposal/text', creator, source, 'application/octet-stream');
    assert.equal(response.status, 200);
    return (await response.json()).data as ImportProposal;
  };
  assert.equal((await propose('Nama sekolah: ____')).identityName, undefined);
  assert.equal((await propose('Nama responden: ____')).identityName, 'optional');
  assert.equal((await propose('Nama lengkap [wajib]: ____')).identityName, 'required');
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

test('the full conflicting PDF instruction and printed range survive the draft write as a private review note', async () => {
  const creator = await login('creator.a@svara.local');
  const proposed = await post('/survey-import/proposal/pdf', creator, new Uint8Array(pdf05Fixture('Lingkari angka 1-8.')), 'application/octet-stream');
  assert.equal(proposed.status, 200);
  const { data: proposal } = await proposed.json() as { data: ImportProposal };
  const { draft, pending } = prepareImportedDraft(proposal);
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    ...draft, confirmed: true, import_review: importReviewInput(draft, pending),
  }));
  assert.equal(created.status, 201);
  const { data } = await created.json();
  assert.equal(data.survey.instructions, '');
  const review = await fetch(`${base}/surveys/${data.survey.id}/import-review`, { headers: { Cookie: creator } });
  assert.equal(review.status, 200);
  const { data: savedReview } = await review.json();
  assert.deepEqual(savedReview.pending, [{
    key: 'u1', text: `Lingkari angka 1-8. ${pdf05InstructionTail} Anda.`, source: { page: 1, row: 2 },
    reason: proposal.unmappedBlocks[0].reason, choiceRange: [1, 7],
  }]);
});

test('import notes survive a fresh read, stay manager-only, and can be closed', async () => {
  const creator = await login('creator.a@svara.local');
  const wrongOrganization = await login('creator.b@svara.local');
  const sameOrganization = await login('officer@svara.local');
  const privateText = '<b>Cuplikan polos khusus pengelola</b>';
  const review = {
    pending: [{ key: 'u1', text: privateText, reason: 'Bukan pertanyaan yang lengkap.', source: { page: 2 },
      options: [{ label: 'Ya', value: null }], noteCode: 'question_direction' }],
    documentNotes: ['Periksa sumber.'],
    questions: [{ source: { page: 1 }, notes: [
      'Catatan lama tanpa kode.',
      { noteCode: 'question_direction', message: 'Periksa catatan pertanyaan.' },
      { noteCode: 'question_extra_cells', message: 'Periksa sel tambahan.', excerpt: privateText },
    ], needsScoreCheck: true }],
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
  assert.deepEqual(savedReview.questions[questionCode], review.questions[0]);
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
  const invalidReview = await create('individual', {
    ...review, pending: [{ ...review.pending[0], noteCode: 'unknown' }],
  });
  assert.equal(invalidReview.status, 422);
  assert.equal((await invalidReview.json()).code, 'invalid_import_review');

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
    title: 'Draf catatan impor', purpose: '', object_label: '', instructions: '', questions: [{ ...questions[0], code: orgCode, label, options: [{ label: 'STS', value }, { label: 'SS', value: 2 }] }],
  });
  assert.equal((await putQuestion(1, 'Label berubah.')).status, 200);
  assert.equal((await (await request(orgPath, creator)).json()).data.questions[orgCode].needsScoreCheck, true);
  assert.equal((await putQuestion(0, 'Label berubah.')).status, 200);
  assert.equal((await (await request(orgPath, creator)).json()).data.questions[orgCode].needsScoreCheck, false);
  const replacement = await request(`/surveys/${orgData.survey.id}`, creator, 'PUT', {
    title: 'Draf catatan impor', purpose: '', object_label: '', instructions: '', questions: [{ ...questions[0], label: 'Pertanyaan baru.' }],
  });
  assert.equal(replacement.status, 200);
  const replacementCode = (await replacement.json()).data.questions[0].code;
  assert.notEqual(replacementCode, orgCode, 'pertanyaan baru tidak mewarisi kode pertanyaan yang diganti');
  const { data: reviewAfterReplacement } = await (await request(orgPath, creator)).json();
  assert.equal(reviewAfterReplacement.questions[orgCode], undefined);
  assert.equal(reviewAfterReplacement.questions[replacementCode], undefined);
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

test('imported scales can have multiple unnamed points without losing scores or review notes', async () => {
  const creator = await login('creator.a@svara.local');
  const options = [{ label: 'Baik', value: 4 }, { label: '', value: 3 }, { label: '', value: 2 }, { label: '', value: 1 }];
  const response = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Skala angka', confirmed: true,
    questions: [{ label: 'Mutu layanan', type: 'likert', options }],
    import_review: { pending: [], documentNotes: [], questions: [
      { source: { page: 1 }, notes: ['Label ujung skala belum ditemukan.'], needsScoreCheck: false },
    ] },
  }));
  assert.equal(response.status, 201);
  const { data } = await response.json();
  assert.deepEqual(data.questions[0].options.map(({ label, value }: { label: string; value: number }) => ({ label, value })), options);
  const review = await fetch(`${base}/surveys/${data.survey.id}/import-review`, { headers: { Cookie: creator } });
  assert.equal(review.status, 200);
  assert.deepEqual((await review.json()).data.questions[data.questions[0].code].notes, ['Label ujung skala belum ditemukan.']);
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
      title: 'Draf skala', purpose: '', object_label: '', instructions: '',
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

test('saving score direction or range clears only the edited import score checks', async () => {
  const creator = await login('creator.a@svara.local');
  const scores = [
    { label: 'Setuju', value: 3 },
    { label: 'Netral', value: 2 },
    { label: 'Tidak setuju', value: 1 },
  ];
  const labels = ['Ubah arah', 'Ubah rentang', 'Tetap periksa', 'Skor tercetak'];
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Draf skor turun', confirmed: true,
    questions: labels.map((label) => ({ label, type: 'likert', options: scores })),
    import_review: {
      pending: [], documentNotes: [],
      questions: labels.map((label) => ({ source: {}, notes: [], needsScoreCheck: label !== 'Skor tercetak' })),
    },
  }));
  assert.equal(created.status, 201, await created.clone().text());
  const { data } = await created.json();
  const path = `/surveys/${data.survey.id}`;
  const codes: string[] = data.questions.map((question: { code: string }) => question.code);
  const review = async () => {
    const response = await fetch(`${base}${path}/import-review`, { headers: { Cookie: creator } });
    assert.equal(response.status, 200);
    return (await response.json()).data.questions;
  };
  assert.deepEqual(data.questions.map(({ options }: { options: Array<{ value: number }> }) => options.map(({ value }) => value)), [
    [3, 2, 1], [3, 2, 1], [3, 2, 1], [3, 2, 1],
  ]);
  const before = await review();
  assert.deepEqual(codes.map((code) => before[code]?.needsScoreCheck ?? false), [true, true, true, false]);

  const saved = await fetch(`${base}${path}`, {
    method: 'PUT', headers: { Cookie: creator, 'X-Svara-Client': 'web', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Draf skor turun', purpose: '', object_label: '', instructions: '',
      questions: labels.map((label, index) => ({
        label, code: codes[index], type: 'likert',
        options: index === 0
          ? [{ label: 'Setuju', value: 1 }, { label: 'Netral', value: 2 }, { label: 'Tidak setuju', value: 3 }]
          : index === 1 ? [...scores.slice(0, 2), { label: '', value: 1 }, { label: 'Tidak setuju', value: 0 }] : scores,
      })),
    }),
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await saved.json()).data.importReviewChanged, true);
  const after = await review();
  assert.deepEqual(codes.map((code) => after[code]?.needsScoreCheck ?? false), [false, false, true, false]);
});

test('a published descending scale keeps option order and scores in the form, results, CSV and codebook', async () => {
  const creator = await login('creator.a@svara.local');
  const expected = [['Setuju', 2], ['Netral', 1], ['Tidak setuju', 0]];
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Uji skala turun', purpose: 'Menguji skor dari formulir sampai ekspor.', confirmed: true,
    questions: [{
      code: 'SKOR', label: 'Materi jelas.', type: 'likert', required: true,
      options: [{ label: 'Setuju', value: 2 }, { label: 'Netral', value: 1 }, { label: 'Tidak setuju', value: 0 }],
    }],
  }));
  assert.equal(created.status, 201, await created.clone().text());
  const { data } = await created.json();
  const path = `/surveys/${data.survey.id}`;
  const code: string = data.questions[0].code;
  const publish = await post(`${path}/publish`, creator, '{}');
  assert.equal(publish.status, 200, await publish.clone().text());
  const { data: published } = await publish.json();
  const publicPath = `/public/surveys/${published.publicLink.token}`;
  const intro = await fetch(`${base}${publicPath}`);
  assert.equal(intro.status, 200);
  const consent = await post(`${publicPath}/consent`, '', JSON.stringify({
    version_id: (await intro.json()).data.consent_version, respondent_click: true, eligibility: true,
  }));
  assert.equal(consent.status, 201, await consent.clone().text());
  const respondent = consent.headers.get('set-cookie')?.split(';')[0];
  assert.ok(respondent);
  const consentId = (await consent.json()).data.consent_id;
  const formResponse = await fetch(`${base}${publicPath}/form?consent_id=${consentId}`, { headers: { Cookie: respondent } });
  assert.equal(formResponse.status, 200, await formResponse.clone().text());
  const { data: form } = await formResponse.json();
  const formOptions: Array<{ id: string; label: string; value: number }> = form.options;
  assert.deepEqual(formOptions.map(({ label, value }) => [label, value]), expected);
  assert.deepEqual(form.questions[0].option_ids, formOptions.map(({ id }) => id));

  const submission = await fetch(`${base}${publicPath}/responses`, {
    method: 'POST',
    headers: { Cookie: respondent, 'X-Svara-Client': 'web', 'Content-Type': 'application/json', 'Idempotency-Key': 'regresi-skala-turun' },
    body: JSON.stringify({
      consent_id: consentId, respondent_name: 'Peserta Uji', respondent_email: 'skala@example.test',
      answers: [{ question_code: code, option_id: formOptions[2]?.id }],
    }),
  });
  assert.equal(submission.status, 201, await submission.clone().text());
  const read = (suffix: string) => fetch(`${base}${path}${suffix}`, { headers: { Cookie: creator } });
  const summary = await read('/summary');
  assert.equal(summary.status, 200);
  const { data: results } = await summary.json();
  assert.deepEqual(results.items[0].options.map(({ label, value, count }: { label: string; value: number; count: number }) => [label, value, count]), [
    ['Setuju', 2, 0], ['Netral', 1, 0], ['Tidak setuju', 0, 1],
  ]);

  const version = published.version.id;
  const csv = await read(`/export?version=${version}&recipient=Uji&purpose=Verifikasi%20skor`);
  assert.equal(csv.status, 200, await csv.clone().text());
  const [header, response] = (await csv.text()).replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  const column = header?.split(',').indexOf(code) ?? -1;
  assert.ok(column >= 0);
  assert.equal(response?.split(',')[column], '0');
  const codebook = await read(`/export?format=codebook&version=${version}`);
  assert.equal(codebook.status, 200);
  const rows = (await codebook.text()).split(/\r?\n/).map((line) => line.split(',')).filter((row) => row[1] === code);
  assert.deepEqual(rows.map((row) => [row[10], Number(row[9])]), expected);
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
  const label = '\uFF1DLabel, "teks"';
  const optionLabel = '\uFF20Opsi';
  const created = await post('/surveys/import-draft', creator, JSON.stringify({
    title: 'Draf uji sumber privat', purpose: 'Memeriksa alur impor dan publikasi.', confirmed: true,
    questions: [{ label, type: 'single_choice', options: [{ label: optionLabel }, { label: 'Lainnya' }] }],
    import_review: {
      pending: [{ key: 'example', text: excerpt, reason: 'Perlu diperiksa.', source: {} }],
      questions: [{ source: {}, notes: [], needsScoreCheck: false }], documentNotes: [],
    },
  }));
  assert.equal(created.status, 201);
  const { data } = await created.json();
  assert.equal(data.questions[0].label, label);
  assert.equal(data.questions[0].options[0].label, optionLabel);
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
  const codebook = await exportResult.text();
  assert.equal(codebook.includes(excerpt), false);
  assert.ok(codebook.includes(`"'\uFF1DLabel, ""teks"""`));
  assert.ok(codebook.includes(`,'${optionLabel},`));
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

function pauseUpload(path: string, cookie: string, contentType: string, csrf = true, size = 64) {
  const req = request(`${base}${path}`, {
    method: 'POST',
    headers: {
      Cookie: cookie, 'Content-Type': contentType, 'Content-Length': size,
      ...(csrf ? { 'X-Svara-Client': 'web' } : {}),
    },
  });
  const response = new Promise<number>((resolve, reject) => {
    req.once('response', (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.once('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('API waited for the request body')));
  });
  req.flushHeaders();
  return { req, response };
}

test('import resolves early admission failures without waiting for the body', async () => {
  const creator = await login('creator.a@svara.local');
  const admin = await login('admin@svara.local');
  const draft = '/surveys/import-draft';
  const proposal = '/survey-import/proposal/text';
  for (const [path, cookie, contentType, csrf, size, status] of [
    [draft, '', 'application/json', true, 64, 401],
    [draft, admin, 'application/json', true, 64, 403],
    [draft, creator, 'application/json', false, 64, 403],
    [draft, creator, 'application/json', true, 2 * 1024 * 1024 + 1, 413],
    [proposal, creator, 'application/json', true, 64, 415],
  ] as const) {
    const upload = pauseUpload(path, cookie, contentType, csrf, size);
    try {
      assert.equal(await upload.response, status);
    } finally {
      upload.req.destroy();
    }
  }
});

test('import counts incomplete bodies against its slots and releases them on disconnect', { timeout: 5000 }, async (t) => {
  const creator = await login('creator.a@svara.local');
  const path = '/survey-import/proposal/text';
  const media = 'application/octet-stream';
  const reading: Promise<unknown>[] = [];
  const closed: Promise<unknown>[] = [];
  const observe = (incoming: IncomingMessage) => {
    if (incoming.url !== `/api/v1${path}`) return;
    reading.push(once(incoming, 'resume'));
    closed.push(new Promise((resolve) => incoming.once('close', resolve)));
  };
  server.on('request', observe);
  const uploads = Array.from({ length: 2 }, () => pauseUpload(path, creator, media));
  for (const { response } of uploads) void response.catch(() => {});
  t.after(() => {
    server.off('request', observe);
    for (const { req } of uploads) req.destroy();
  });
  while (reading.length < uploads.length) await once(server, 'request');
  await Promise.all(reading);
  server.off('request', observe);
  const rejected = pauseUpload(path, creator, media);
  try {
    assert.equal(await rejected.response, 429);
  } finally {
    rejected.req.destroy();
  }
  for (const { req } of uploads) req.destroy();
  await Promise.all(closed);
  assert.equal((await post(path, creator, 'Survei uji\n1. Apa saran Anda?', media)).status, 200);
});

test('draft JSON is bounded with chunked transfer and its quota is checked without reading', async () => {
  const creator = await login('creator.b@svara.local');
  const path = '/surveys/import-draft';
  const req = request(`${base}${path}`, {
    method: 'POST',
    headers: { Cookie: creator, 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
  });
  const response = once(req, 'response');
  req.write(Buffer.alloc(2 * 1024 * 1024, 32));
  req.end(' ');
  const [tooLarge] = await response;
  tooLarge.resume();
  assert.equal(tooLarge.statusCode, 413);

  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await post(path, creator, '{}');
    await result.text();
    if (result.status === 429) break;
    assert.equal(result.status, 422);
  }
  const rejected = pauseUpload(path, creator, 'application/json');
  try {
    assert.equal(await rejected.response, 429);
  } finally {
    rejected.req.destroy();
  }
});

test('health requests stay responsive during extraction and interpretation of a large PDF', { timeout: 10_000 }, async (t) => {
  const creator = await login('creator.a@svara.local');
  const pdfPages = Array.from({ length: 75 }, (_, page) =>
    Array.from({ length: 35 }, (_, row): [number, number, string] =>
      [36, 750 - 18 * row, `Halaman ${page + 1}, baris ${row + 1}. Periksa kondisi jalur dan kebun.`]));
  const source = new Uint8Array(pdf(pdfPages));
  const emit = Worker.prototype.emit;
  const { promise: online, resolve } = Promise.withResolvers<void>();
  t.mock.method(Worker.prototype, 'emit', function (this: Worker, event: string | symbol, ...args: unknown[]) {
    if (event === 'online') resolve();
    return emit.call(this, event, ...args);
  });
  const started = performance.now();
  const result = post('/survey-import/proposal/pdf', creator, source, 'application/octet-stream');
  const health = online.then(async () => {
    const healthStarted = performance.now();
    await Promise.all(Array.from({ length: 4 }, async () => {
      const response = await fetch(`${base}/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: { ok: true } });
    }));
    return performance.now() - healthStarted;
  });
  const first = await Promise.race([health.then(() => 'health'), result.then(() => 'import')]);
  const [latency, response] = await Promise.all([health, result]);
  assert.equal(first, 'health');
  assert.equal(response.status, 200);
  await response.text();
  t.diagnostic(`${source.length} bytes, 4 health requests in ${latency.toFixed(0)}ms; import in ${(performance.now() - started).toFixed(0)}ms`);
});
