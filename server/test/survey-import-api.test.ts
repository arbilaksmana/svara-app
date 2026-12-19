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
  assert.equal((await post('/survey-import/proposal/xlsx', creator, bytes, media)).status, 415);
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
