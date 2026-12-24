import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.SURVEY_IMAGES_DIR = 'server/test/.tmp-survey-version-data';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { resetRateLimits } = await import('../security.ts');

interface QuestionInput {
  code: string;
  type: 'likert' | 'short_text' | 'single_choice';
  required: boolean;
  section: string;
  label: string;
  options: Array<{ label: string; value: number | null }>;
  copied_from_code?: string;
}
interface VersionShape { id: string; number: number; status: string; published_at: string | null }
interface QuestionShape extends QuestionInput { id: string; version_id: string }
interface ImageShape { id: string; version_id: string; owner_type: string; owner_key: string }
interface Detail {
  survey: { id: string; title: string; purpose: string; object_label: string; instructions: string; status: string; updated_at: string };
  versions: VersionShape[];
  questions: QuestionShape[];
  images: ImageShape[];
}
interface Published { version: VersionShape; publicLink: { token: string | null }; detail: Detail }

let server: Server;
let base = '';
let cookie = '';

async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = { Cookie: cookie }) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { Accept: 'application/json', 'X-Svara-Client': 'web', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* CSV dan berkas gambar bukan JSON. */ }
  return { status: response.status, text, json, headers: response.headers };
}

async function data<T>(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>): Promise<T> {
  const response = await request(path, method, body, headers);
  assert.ok(response.status < 400, `${method} ${path}: ${response.status} ${response.text}`);
  return response.json.data as T;
}

function choice(code: string, label: string, labels = ['Tidak', 'Ya']): QuestionInput {
  return { code, type: 'single_choice', required: false, section: 'Bagian 1', label, options: labels.map((option, index) => ({ label: option, value: index + 1 })) };
}

function shortText(code: string, label: string): QuestionInput {
  return { code, type: 'short_text', required: false, section: 'Bagian 1', label, options: [] };
}

const TEXT = { title: 'Survei kantin', purpose: 'Menilai kantin.', object_label: 'kantin', instructions: 'Isi dengan jujur.' };

const save = (id: string, questions: QuestionInput[], text: Partial<typeof TEXT> = {}) =>
  data<Detail>(`/surveys/${id}`, 'PUT', { ...TEXT, ...text, questions });
const publish = (id: string) => data<Published>(`/surveys/${id}/publish`, 'POST');

async function create(questions: QuestionInput[]): Promise<Detail> {
  const { survey } = await data<Detail>('/surveys', 'POST', { title: TEXT.title, owner_scope: 'individual' });
  return save(survey.id, questions);
}

function draftOf(detail: Detail): VersionShape {
  const draft = detail.versions.find((version) => version.status === 'draft');
  assert.ok(draft, 'survei harus punya draf');
  return draft;
}

function codesOf(detail: Detail, version = draftOf(detail)): Record<string, string> {
  return Object.fromEntries(detail.questions.filter((question) => question.version_id === version.id).map((question) => [question.label, question.code]));
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  const login = await request('/auth/login', 'POST', { email: 'creator.a@svara.local', password: 'SvaraDemo123!' }, {});
  assert.equal(login.status, 200, login.text);
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
});

beforeEach(() => resetRateLimits());

after(async () => {
  const closed = Promise.withResolvers<void>();
  server.close((error) => error ? closed.reject(error) : closed.resolve());
  server.closeAllConnections();
  await closed.promise;
  await closeTestDatabase();
});

test('KODE-01: kode pertanyaan versi terbit yang dihapus tidak diberikan ke pertanyaan baru', async () => {
  const { survey } = await create([shortText('', 'Nama kantin'), shortText('', 'Keluhan')]);
  await publish(survey.id);

  // Draf pertama membuang Q02 dan menambah pertanyaan di posisi yang sama.
  const replaced = await save(survey.id, [shortText('Q01', 'Nama kantin'), shortText('', 'Saran')]);
  assert.deepEqual(codesOf(replaced), { 'Nama kantin': 'Q01', Saran: 'Q03' });

  // Q02 hanya tersisa di versi 1; simpan berikutnya dan salinan tetap tidak boleh memakainya.
  const copied = await save(survey.id, [
    shortText('Q01', 'Nama kantin'),
    { ...shortText('', 'Nama kantin (salinan)'), copied_from_code: 'Q01' },
    shortText('Q03', 'Saran diperjelas'),
  ]);
  assert.deepEqual(codesOf(copied), { 'Nama kantin': 'Q01', 'Nama kantin (salinan)': 'Q04', 'Saran diperjelas': 'Q03' });
});

test('KODE-02: kode dari versi terbit mana pun tetap terpakai sesudah versi lama dikembalikan', async () => {
  const { survey } = await create([shortText('', 'Pertama')]);
  const first = await publish(survey.id);
  await save(survey.id, [shortText('Q01', 'Pertama'), shortText('', 'Kedua')]);
  await publish(survey.id);

  const restored = await data<Detail>(`/surveys/${survey.id}/versions/${first.version.id}/restore`, 'POST', {});
  assert.deepEqual(codesOf(restored), { Pertama: 'Q01' });
  const added = await save(survey.id, [shortText('', 'Ketiga'), shortText('Q01', 'Pertama')]);
  assert.deepEqual(codesOf(added), { Ketiga: 'Q03', Pertama: 'Q01' });
});

test('KODE-03: survei baru mulai dari Q01 dan duplikat mempertahankan kodenya sendiri', async () => {
  const { survey } = await create([shortText('', 'Pertama'), shortText('', 'Kedua')]);
  await publish(survey.id);
  await save(survey.id, [shortText('Q02', 'Kedua')]);
  const duplicate = await data<Detail>(`/surveys/${survey.id}/duplicate`, 'POST');
  assert.deepEqual(codesOf(duplicate), { Kedua: 'Q02' });
  const added = await save(duplicate.survey.id, [shortText('', 'Baru'), shortText('Q02', 'Kedua')]);
  assert.deepEqual(codesOf(added), { Baru: 'Q01', Kedua: 'Q02' }, 'riwayat kode survei asal tidak ikut ke duplikat');
});
