import assert from 'node:assert/strict';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import type { ServerRevision } from '../../src/lib/api.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.SURVEY_IMAGES_DIR = 'server/test/.tmp-draft-session';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { resetRateLimits } = await import('../security.ts');
const { ApiError } = await import('../../src/lib/api.ts');
const store = await import('../../src/lib/store.ts');
const { findSurvey, surveyImages } = await import('../../src/lib/fixtures/surveys.ts');
const { createDraftSession } = await import('../../src/lib/draft-session.ts');
const { applyGeneratedQuestionCodes, generatedQuestionCodeMap } = await import('../../src/lib/editor-sync.ts');
const { loadDraft, payloadFor } = await import('../../src/screens/creator-workspace.tsx');

type Draft = ReturnType<typeof loadDraft>;
interface Detail { survey: { id: string; title: string; updated_at: string }; questions: Array<{ code: string; label: string; version_id: string }>; versions: Array<{ id: string; status: string }> }

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/Q842iQAAAABJRU5ErkJggg==';
const banner = { owner_type: 'survey', owner_key: 'banner', file_base64: PNG } as const;
const realFetch = globalThis.fetch;
let server: Server;
let base = '';
let mine = '';
let other = '';

/** Penghalang jaringan antara klien web dan API; tiap tes boleh menyela permintaan. */
type Intercept = (path: string, method: string, go: () => Promise<Response>) => Promise<Response>;
let intercept: Intercept = (_path, _method, go) => go();

async function login(email: string): Promise<string> {
  const response = await realFetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' }, body: JSON.stringify({ email, password: 'SvaraDemo123!' }),
  });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie')!.split(';')[0]!;
}

async function call<T>(cookie: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await realFetch(`${base}${path}`, {
    method, headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Svara-Client': 'web' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json() as { data: T };
  assert.ok(response.status < 400, `${method} ${path}: ${response.status} ${JSON.stringify(json)}`);
  return json.data;
}

const question = (label: string) => ({ code: 'Q01', type: 'short_text', label, options: [] });
const savedBySomeoneElse = (id: string) => call<Detail>(other, `/surveys/${id}`, 'PUT', { title: 'Judul orang lain', purpose: 'Uji.', questions: [question('Label orang lain')] });

/** Editor tanpa tampilan: sesi, store, dan payload yang sama dengan halaman Susun. */
async function openEditor() {
  const { survey } = await call<Detail>(mine, '/surveys', 'POST', { title: 'Autosave', owner_scope: 'organization' });
  await call(mine, `/surveys/${survey.id}`, 'PUT', { title: 'Autosave', purpose: 'Uji.', questions: [question('Awal')] });
  await store.refreshBootstrap();
  let draft: Draft = loadDraft(survey.id);
  const session = createDraftSession({
    initialBase: findSurvey(survey.id)!.updated_at,
    toPayload: payloadFor,
    send: async (payload: ReturnType<typeof payloadFor>) => (await store.saveDraftWithDetail(survey.id, payload)).detail,
    onSaved: (detail, snapshot, payload) => {
      const target = detail.versions.find((version) => version.status === 'draft') ?? detail.versions.find((version) => version.id === detail.survey.current_version_id);
      const codes = generatedQuestionCodeMap(snapshot.questions, payload.questions, detail.questions.filter((row) => row.version_id === target?.id));
      if (codes.size > 0) draft = { ...draft, questions: applyGeneratedQuestionCodes(draft.questions, codes) };
    },
  });
  const change = (recipe: (current: Draft) => Draft) => { session.markDirty(); draft = recipe(draft); };
  return {
    id: survey.id,
    session,
    type: (label: string) => change((current) => ({ ...current, questions: current.questions.map((row, index) => index === 0 ? { ...row, label } : row) })),
    add: (label: string) => change((current) => ({ ...current, questions: [...current.questions, { ...current.questions[0]!, key: `baru-${label}`, code: '', label }] })),
    save: () => session.flush(() => draft),
    codes: () => draft.questions.map((row) => row.code),
    stored: async () => {
      const detail = await call<Detail>(mine, `/surveys/${survey.id}`);
      const latest = detail.versions.find((version) => version.status === 'draft') ?? detail.versions.at(-1)!;
      return { title: detail.survey.title, labels: detail.questions.filter((row) => row.version_id === latest.id).map((row) => row.label) };
    },
  };
}

const conflicts = (attempt: Promise<unknown>) => assert.rejects(attempt, (error) => error instanceof ApiError && error.status === 409 && error.code === 'survey_conflict');

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  mine = await login('creator.a@svara.local');
  other = await login('orgadmin@svara.local');
  globalThis.fetch = (input, init = {}) => {
    if (typeof input !== 'string' || !input.startsWith('/api/v1')) return realFetch(input, init);
    const path = input.slice('/api/v1'.length);
    const headers = new Headers(init.headers);
    headers.set('Cookie', mine);
    return intercept(path, init.method ?? 'GET', () => realFetch(`${base}${path}`, { ...init, headers }));
  };
});

beforeEach(() => {
  resetRateLimits();
  intercept = (_path, _method, go) => go();
});

after(async () => {
  globalThis.fetch = realFetch;
  const closed = Promise.withResolvers<void>();
  server.close((error) => error ? closed.reject(error) : closed.resolve());
  server.closeAllConnections();
  await closed.promise;
  await rm(resolve(process.env.SURVEY_IMAGES_DIR!), { recursive: true, force: true });
  await closeTestDatabase();
});

test('SESI-01: simpanan orang lain di sela autosave dan muat data umum membuat simpan berikutnya bentrok', async () => {
  const editor = await openEditor();
  let once = true;
  intercept = async (path, _method, go) => {
    if (path === '/bootstrap' && once) {
      once = false;
      await savedBySomeoneElse(editor.id);
    }
    return go();
  };
  editor.type('Punyaku');
  await editor.save();
  editor.type('Punyaku lagi');
  await conflicts(editor.save());
  assert.deepEqual(await editor.stored(), { title: 'Judul orang lain', labels: ['Label orang lain'] });
});

test('SESI-02: unggah, hapus gambar, terbit, tutup, dan arsip tidak menyembunyikan simpanan orang lain', async () => {
  const actions: Array<[string, (id: string) => Promise<{ revision?: ServerRevision }>]> = [
    ['unggah', (id) => store.uploadImage(id, banner)],
    ['terbit', (id) => store.publishVersion(id)],
    ['tutup', (id) => store.closeVersion(id)],
    ['arsip', (id) => store.archiveSurvey(id)],
  ];
  for (const [name, action] of actions) {
    const editor = await openEditor();
    if (name === 'tutup') await editor.session.applyServerChange(() => store.publishVersion(editor.id));
    await savedBySomeoneElse(editor.id);
    await editor.session.applyServerChange(() => action(editor.id));
    editor.type('Punyaku');
    await conflicts(editor.save());
    assert.equal((await editor.stored()).title, 'Judul orang lain', name);
  }

  const editor = await openEditor();
  await editor.session.applyServerChange(() => store.uploadImage(editor.id, banner));
  const image = surveyImages.find((row) => row.owner_key === 'banner' && findSurvey(editor.id)!.current_version_id === row.version_id)!;
  await savedBySomeoneElse(editor.id);
  await editor.session.applyServerChange(() => store.deleteImage(editor.id, image.id));
  editor.type('Punyaku');
  await conflicts(editor.save());
});

test('SESI-03: tindakan sendiri tidak memunculkan bentrok palsu, juga saat mengetik selama unggah', async () => {
  const editor = await openEditor();
  const upload = editor.session.applyServerChange(() => store.uploadImage(editor.id, banner));
  editor.type('Diketik saat mengunggah');
  await Promise.all([upload, editor.save()]);
  const image = surveyImages.find((row) => row.owner_key === 'banner' && findSurvey(editor.id)!.current_version_id === row.version_id)!;
  await call(mine, `/surveys/${editor.id}/images/${image.id}`, 'PATCH', { alt_text: 'Kantin' });
  editor.type('Sesudah ubah teks alternatif');
  await editor.save();
  await editor.session.applyServerChange(() => store.deleteImage(editor.id, image.id));
  for (const [name, action] of [['terbit', store.publishVersion], ['tutup', store.closeVersion], ['arsip', store.archiveSurvey]] as const) {
    await editor.session.applyServerChange<{ revision?: ServerRevision }>(() => action(editor.id));
    editor.type(`Sesudah ${name}`);
    await editor.save();
    assert.deepEqual((await editor.stored()).labels, [`Sesudah ${name}`]);
  }
});

test('SESI-04: balasan simpan yang hilang tidak menjadi bentrok palsu dan tidak menggandakan pertanyaan', async () => {
  const editor = await openEditor();
  let lose = true;
  intercept = async (_path, method, go) => {
    const response = await go();
    if (method !== 'PUT' || !lose) return response;
    lose = false;
    await response.text();
    throw new TypeError('sinyal putus');
  };
  editor.add('Tambahan');
  await assert.rejects(editor.save(), (error) => error instanceof ApiError && error.status === 0);
  editor.type('Diketik setelah putus');
  await editor.save();
  assert.deepEqual(await editor.stored(), { title: 'Autosave', labels: ['Diketik setelah putus', 'Tambahan'] });
  assert.deepEqual(editor.codes(), ['Q01', 'Q02'], 'kode dari kiriman yang balasannya hilang tetap dipakai');
});

test('SESI-05: balasan hilang lalu orang lain menyimpan tetap bentrok', async () => {
  const editor = await openEditor();
  let lose = true;
  intercept = async (_path, method, go) => {
    const response = await go();
    if (method !== 'PUT' || !lose) return response;
    lose = false;
    await savedBySomeoneElse(editor.id);
    throw new TypeError('sinyal putus');
  };
  editor.type('Punyaku');
  await assert.rejects(editor.save());
  await conflicts(editor.save());
  assert.equal((await editor.stored()).title, 'Judul orang lain');
});
