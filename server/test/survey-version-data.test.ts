import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readdir, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.SURVEY_IMAGES_DIR = 'server/test/.tmp-survey-version-data';
process.env.PUBLIC_LINK_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');

const { app } = await import('../app.ts');
const { get, run } = await import('../db.ts');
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
  section_key?: string;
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
  await rm(resolve(process.env.SURVEY_IMAGES_DIR!), { recursive: true, force: true });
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

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/Q842iQAAAABJRU5ErkJggg==';

async function upload(id: string, ownerType: 'question' | 'survey', ownerKey: string): Promise<ImageShape> {
  const { image_id, detail } = await data<{ image_id: string; detail: Detail }>(`/surveys/${id}/images`, 'POST', { owner_type: ownerType, owner_key: ownerKey, file_base64: PNG });
  const image = detail.images.find((row) => row.id === image_id);
  assert.ok(image, 'gambar yang diunggah harus ada di balasan');
  return image;
}

const imageOwners = (detail: Detail, versionId = draftOf(detail).id) =>
  detail.images.filter((image) => image.version_id === versionId).map((image) => image.owner_key).sort();
const fileStatus = async (id: string, imageId: string) => (await request(`/surveys/${id}/images/${imageId}/file`)).status;
const storedFiles = async () => (await readdir(resolve(process.env.SURVEY_IMAGES_DIR!), { recursive: true })).filter((name) => name.endsWith('.png')).length;

test('GAMBAR-01: menyimpan draf membuang gambar pertanyaan yang sudah tidak ada beserta berkasnya', async () => {
  const { survey } = await create([shortText('', 'Tetap'), shortText('', 'Dibuang')]);
  await upload(survey.id, 'survey', 'banner');
  await upload(survey.id, 'question', 'Q01');
  const before = await storedFiles();
  const removed = await upload(survey.id, 'question', 'Q02');
  assert.equal(await storedFiles(), before + 1);

  const saved = await save(survey.id, [shortText('Q01', 'Tetap')]);
  assert.deepEqual(imageOwners(saved), ['Q01', 'banner']);
  assert.equal(await fileStatus(survey.id, removed.id), 404);
  assert.equal(await storedFiles(), before, 'berkas yang tidak dipakai versi mana pun ikut dihapus');
});

test('GAMBAR-02: draf lanjutan tidak membawa gambar pertanyaan yang dibuang dan versi terbit tetap utuh', async () => {
  const { survey } = await create([shortText('', 'Tetap'), shortText('', 'Dibuang')]);
  await upload(survey.id, 'question', 'Q01');
  const publishedImage = await upload(survey.id, 'question', 'Q02');
  const { version } = await publish(survey.id);

  const saved = await save(survey.id, [shortText('Q01', 'Tetap'), shortText('', 'Pengganti')]);
  assert.deepEqual(imageOwners(saved), ['Q01']);
  assert.deepEqual(imageOwners(saved, version.id), ['Q01', 'Q02']);
  assert.equal(await fileStatus(survey.id, publishedImage.id), 200, 'gambar versi terbit tetap dapat dibuka');
  const replacementImage = await upload(survey.id, 'question', 'Q03');
  assert.equal(replacementImage.owner_key, 'Q03', 'pertanyaan pengganti dapat diberi gambar sendiri');
});

test('GAMBAR-03: gambar yatim peninggalan versi aplikasi lama bersih pada simpan berikutnya, sekalipun pertanyaan tidak berubah', async () => {
  const questions = [shortText('Q01', 'Tetap')];
  const { survey } = await create(questions);
  const image = await upload(survey.id, 'question', 'Q01');
  await run("UPDATE survey_images SET owner_key = 'Q09' WHERE id = ?", image.id);
  const kept = await upload(survey.id, 'question', 'Q01');
  await run("UPDATE survey_images SET owner_type = 'section', owner_key = 'sec_lama' WHERE id = ?", kept.id);
  const saved = await save(survey.id, questions);
  assert.deepEqual(imageOwners(saved), []);
});

test('GAMBAR-04: gambar bagian lama bertahan selama bagiannya masih ada', async () => {
  const questions = [{ ...shortText('Q01', 'Tetap'), section_key: 'sec_utama' }];
  const { survey } = await create(questions);
  const image = await upload(survey.id, 'question', 'Q01');
  await run("UPDATE survey_images SET owner_type = 'section', owner_key = 'sec_utama' WHERE id = ?", image.id);
  assert.deepEqual(imageOwners(await save(survey.id, questions)), ['sec_utama']);
  assert.deepEqual(imageOwners(await save(survey.id, [{ ...questions[0]!, section_key: 'sec_lain' }])), []);
});

test('GAMBAR-05: mengembalikan versi, menduplikat, dan mengunggah banner tidak menyalin gambar yatim', async () => {
  const { survey } = await create([shortText('', 'Tetap')]);
  await upload(survey.id, 'question', 'Q01');
  const { version } = await publish(survey.id);
  // Versi terbit dari aplikasi lama dapat membawa gambar milik kode yang sudah tidak ada.
  await run("UPDATE survey_images SET owner_key = 'Q09' WHERE version_id = ?", version.id);
  assert.deepEqual(imageOwners(await data<Detail>(`/surveys/${survey.id}/duplicate`, 'POST')), []);
  await upload(survey.id, 'survey', 'banner');
  assert.deepEqual(imageOwners(await data<Detail>(`/surveys/${survey.id}`)), ['banner']);
  const restored = await data<Detail>(`/surveys/${survey.id}/versions/${version.id}/restore`, 'POST', {});
  assert.deepEqual(imageOwners(restored), []);
  assert.deepEqual(imageOwners(restored, version.id), ['Q09'], 'versi terbit tidak diubah');
});

test('GAMBAR-06: gambar draf di atas versi terbit bertahan setelah arsip, pulihkan, lalu sunting', async () => {
  const first = [shortText('Q01', 'Satu')];
  const second = [...first, shortText('Q02', 'Draf baru')];
  const { survey } = await create(first);
  await publish(survey.id);
  await save(survey.id, second);
  await upload(survey.id, 'question', 'Q02');
  await data(`/surveys/${survey.id}/archive`, 'POST');
  await data(`/surveys/${survey.id}/restore`, 'POST');

  // Editor menampilkan versi bernomor tertinggi, yaitu draf yang ikut diarsipkan.
  const revived = await save(survey.id, second, { title: 'Judul setelah dipulihkan' });
  assert.deepEqual(imageOwners(revived), ['Q02']);
  assert.deepEqual(codesOf(revived), { Satu: 'Q01', 'Draf baru': 'Q02' });
});

test('GAMBAR-07: draf yang belum pernah terbit tetap bergambar setelah arsip dan pulihkan, juga bila suntingan pertama berupa gambar', async () => {
  const questions = [shortText('Q01', 'Satu'), shortText('Q02', 'Dua')];
  for (const firstEdit of ['judul', 'unggah', 'hapus'] as const) {
    const { survey } = await create(questions);
    await upload(survey.id, 'survey', 'banner');
    const image = await upload(survey.id, 'question', 'Q01');
    await data(`/surveys/${survey.id}/archive`, 'POST');
    await data(`/surveys/${survey.id}/restore`, 'POST');
    if (firstEdit === 'judul') assert.deepEqual(imageOwners(await save(survey.id, questions, { title: 'Judul baru' })), ['Q01', 'banner']);
    if (firstEdit === 'unggah') {
      await upload(survey.id, 'question', 'Q02');
      assert.deepEqual(imageOwners(await data<Detail>(`/surveys/${survey.id}`)), ['Q01', 'Q02', 'banner']);
    }
    if (firstEdit === 'hapus') {
      assert.deepEqual(imageOwners(await data<Detail>(`/surveys/${survey.id}/images/${image.id}`, 'DELETE')), ['banner']);
    }
    assert.equal((await publish(survey.id)).version.status, 'published');
  }
});

/** Jalankan `change` sementara permintaan `pending` sudah membaca survei tetapi masih menunggu kuncinya. */
async function whileWaitingForSurveyLock<T>(surveyId: string, pending: () => Promise<T>, change: (client: Client) => Promise<unknown>): Promise<T> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM surveys WHERE id = $1 FOR UPDATE', [surveyId]);
    const result = pending();
    for (let attempt = 0; ; attempt += 1) {
      const waiting = await client.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
      if (waiting.rowCount) break;
      assert.ok(attempt < 200, 'permintaan harus menunggu kunci survei');
      await new Promise((done) => setTimeout(done, 10));
    }
    await change(client);
    await client.query('COMMIT');
    return await result;
  } finally {
    await client.end();
  }
}

test('TERBIT-01: menerbitkan dua kali serentak menghasilkan satu terbitan', async () => {
  for (let round = 0; round < 3; round += 1) {
    const { survey } = await create([shortText('', 'Satu')]);
    const statuses = (await Promise.all([1, 2].map(() => request(`/surveys/${survey.id}/publish`, 'POST')))).map(({ status }) => status);
    assert.deepEqual(statuses.sort(), [200, 409]);
  }
});

test('TERBIT-02: simpanan yang tiba tepat saat terbit tidak mengembalikan status survei menjadi draf', async () => {
  const questions = [shortText('Q01', 'Satu')];
  const { survey, versions } = await create(questions);
  const saved = await whileWaitingForSurveyLock(survey.id, () => save(survey.id, [shortText('Q01', 'Satu diubah')]), async (client) => {
    await client.query("UPDATE survey_versions SET status = 'published', published_at = $2 WHERE id = $1", [versions[0]!.id, new Date().toISOString()]);
    await client.query("UPDATE surveys SET status = 'published' WHERE id = $1", [survey.id]);
  });
  assert.equal(saved.survey.status, 'published');
  assert.deepEqual(saved.versions.map(({ status }) => status), ['published', 'draft']);
});

test('ISI-01: simpan yang tidak memuat seluruh isi ditolak dan tidak mengosongkan apa pun', async () => {
  const { survey } = await create([shortText('', 'Apa pendapat Anda?')]);
  await publish(survey.id);
  const before = await data<Detail>(`/surveys/${survey.id}`);
  const questions = before.questions.map(({ code, type, required, section, label, options }) => ({ code, type, required, section, label, options }));
  const whole: Record<string, unknown> = { ...TEXT, title: 'Judul baru', questions };
  for (const field of Object.keys(whole)) {
    for (const partial of [Object.fromEntries(Object.entries(whole).filter(([key]) => key !== field)), { ...whole, [field]: null }]) {
      const refused = await request(`/surveys/${survey.id}`, 'PUT', partial);
      assert.equal(refused.status, 422, `tanpa ${field}: ${refused.text}`);
      assert.deepEqual(refused.json.details, { fields: [field] });
      assert.equal((await request(`/surveys/${survey.id}?preview=true`, 'PUT', partial)).status, 422);
    }
  }
  assert.deepEqual(await data<Detail>(`/surveys/${survey.id}`), before);
  assert.equal((await request(`/surveys/${survey.id}`, 'PUT', { ...whole, instructions: '' })).status, 200, 'bidang yang sengaja dikosongkan tetap boleh');
});

test('DRAF-01: dua unggahan serentak pada survei terbit memakai satu draf, dan basis data menolak draf kedua', async () => {
  const questions = [shortText('Q01', 'Satu'), shortText('Q02', 'Dua')];
  const { survey } = await create(questions);
  await publish(survey.id);
  await Promise.all(['Q01', 'Q02'].map((code) => upload(survey.id, 'question', code)));
  const detail = await data<Detail>(`/surveys/${survey.id}`);
  assert.equal(detail.versions.filter(({ status }) => status === 'draft').length, 1);
  assert.deepEqual(imageOwners(detail), ['Q01', 'Q02']);
  await assert.rejects(
    run("INSERT INTO survey_versions (id, survey_id, number, status, notice_version) VALUES ('v_ganda', ?, 99, 'draft', '1.0')", survey.id),
    { code: '23505' },
  );
});

/** Baris kodebook semua versi sebagai [label, nilai, arti, versions, changed]. */
async function codebookRows(id: string, code: string): Promise<string[][]> {
  const response = await request(`/surveys/${id}/export?version=all&format=codebook`);
  assert.equal(response.status, 200, response.text);
  const [header, ...lines] = response.text.replace(/^\uFEFF/, '').trim().split('\r\n').map((line) => line.split(','));
  assert.deepEqual(header, ['code', 'label', 'type', 'required', 'section', 'group_code', 'dimension_code', 'direction', 'value', 'value_label', 'empty_meaning', 'versions', 'changed']);
  return lines.filter((line) => line[0] === code).map((line) => [line[1]!, line[8]!, line[9]!, line[11]!, line[12]!]);
}

test('KODEBOOK-01: opsi yang diganti nama, dihapus, atau berubah nilai diterangkan per kelompok versi', async () => {
  const { survey } = await create([choice('Q01', 'Warna', ['Merah', 'Hijau', 'Biru']), choice('Q02', 'Setuju')]);
  await publish(survey.id);
  // Versi 2 hanya mengganti urutan opsi Q01 dan teks Q02, jadi arti setiap angka tetap.
  const reordered = choice('Q01', 'Warna', ['Merah', 'Hijau', 'Biru']);
  reordered.options.reverse();
  await save(survey.id, [reordered, choice('Q02', 'Anda setuju?')]);
  await publish(survey.id);
  await save(survey.id, [choice('Q01', 'Warna favorit', ['Merah', 'Biru']), choice('Q02', 'Anda setuju?')]);
  await publish(survey.id);

  assert.deepEqual(await codebookRows(survey.id, 'Q01'), [
    ['Warna', '3', 'Biru', '1|2', 'true'],
    ['Warna', '2', 'Hijau', '1|2', 'true'],
    ['Warna', '1', 'Merah', '1|2', 'true'],
    ['Warna favorit', '1', 'Merah', '3', 'true'],
    ['Warna favorit', '2', 'Biru', '3', 'true'],
  ]);
  assert.deepEqual(await codebookRows(survey.id, 'Q02'), [
    ['Anda setuju?', '1', 'Tidak', '1|2|3', 'true'],
    ['Anda setuju?', '2', 'Ya', '1|2|3', 'true'],
  ]);
});

test('KODEBOOK-02: pertanyaan yang berganti dari pilihan ke isian tetap menerangkan angka versi lama', async () => {
  const { survey } = await create([choice('Q01', 'Alasan', ['Harga', 'Rasa']), shortText('Q02', 'Catatan')]);
  await publish(survey.id);
  await save(survey.id, [shortText('Q01', 'Alasan'), shortText('Q02', 'Catatan')]);
  await publish(survey.id);
  assert.deepEqual(await codebookRows(survey.id, 'Q01'), [
    ['Alasan', '1', 'Harga', '1', 'true'],
    ['Alasan', '2', 'Rasa', '1', 'true'],
    ['Alasan', '', '', '2', 'true'],
  ]);
  assert.deepEqual(await codebookRows(survey.id, 'Q02'), [['Catatan', '', '', '1|2', 'false']]);
});

const REVISED = { title: 'Survei kantin baru', purpose: 'Menilai kantin sesudah renovasi.', object_label: 'kantin baru', instructions: 'Jawab semua.' };
const INTEGRATION_TOKEN = 'token-uji-isi-versi-0123456789abcdef';

const textOf = (survey: typeof TEXT) => ({ title: survey.title, purpose: survey.purpose, object_label: survey.object_label, instructions: survey.instructions });

/** Isi yang dilihat responden saat membuka tautan. */
async function respondentText(token: string): Promise<typeof TEXT> {
  return textOf((await data<{ survey: typeof TEXT }>(`/public/surveys/${token}`, 'GET', undefined, {})).survey);
}

async function discoveryTitle(id: string): Promise<string | undefined> {
  const response = await request('/integration/v1/surveys', 'GET', undefined, { Authorization: `Bearer ${INTEGRATION_TOKEN}` });
  assert.equal(response.status, 200, response.text);
  return (response.json.data as Array<{ id: string; title: string }>).find((row) => row.id === id)?.title;
}

async function createPublished(ownerScope = 'individual'): Promise<{ id: string; token: string; version: VersionShape; questions: QuestionInput[] }> {
  const { survey } = await data<Detail>('/surveys', 'POST', { title: TEXT.title, owner_scope: ownerScope });
  const questions = [shortText('Q01', 'Keluhan')];
  await save(survey.id, questions);
  const { version, publicLink } = await publish(survey.id);
  return { id: survey.id, token: publicLink.token!, version, questions };
}

test('TEKS-01: mengubah teks saja pada survei terbit membuat draf dan baru tampil ke responden setelah terbit', async () => {
  const { id, token, version, questions } = await createPublished('organization');
  await run(
    "INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, created_at, consumer) VALUES (?, 'org_smk', NULL, ?, 'uji-isi-versi')",
    createHash('sha256').update(INTEGRATION_TOKEN).digest('hex'), new Date().toISOString(),
  );
  await upload(id, 'survey', 'banner');
  await publish(id);

  const edited = await save(id, questions, REVISED);
  assert.deepEqual(textOf(edited.survey), REVISED, 'editor memakai isi draf');
  const draft = draftOf(edited);
  assert.deepEqual(codesOf(edited, draft), { Keluhan: 'Q01' });
  assert.deepEqual(imageOwners(edited, draft.id), ['banner']);
  const list = await data<Array<{ id: string; title: string }>>('/surveys');
  assert.equal(list.find((survey) => survey.id === id)?.title, REVISED.title, 'daftar menampilkan judul yang dilihat pembuat');

  assert.deepEqual(await respondentText(token), TEXT, 'responden tetap melihat isi versi terbit');
  assert.equal(await discoveryTitle(id), TEXT.title);
  const invitation = await data<{ invitation: { id: string } }>(`/surveys/${id}/invitations`, 'POST', { label: 'Kelas A', recipient_email: 'peserta@example.test' });
  const email = await get<{ subject: string; text_body: string }>('SELECT subject, text_body FROM email_outbox WHERE invitation_id = ?', invitation.invitation.id);
  assert.match(email!.subject, new RegExp(`${TEXT.title}$`));
  assert.ok(!email!.text_body.includes(REVISED.title));

  // Survei yang ditutup tetap memperlihatkan judul terbit ke integrasi, bukan judul draf.
  await data(`/surveys/${id}/close`, 'POST');
  assert.equal(await discoveryTitle(id), TEXT.title);
  assert.deepEqual(await respondentText(token), TEXT);

  const republished = await publish(id);
  assert.equal(republished.version.number, version.number + 2);
  assert.deepEqual(await respondentText(token), REVISED);
  assert.equal(await discoveryTitle(id), REVISED.title);
  assert.equal('title' in republished.version, false, 'isi per versi tidak ditambahkan ke bentuk versi di API');
});

test('TEKS-02: simpan ulang tanpa perubahan tidak membuat draf', async () => {
  const { id, questions } = await createPublished();
  const saved = await save(id, questions);
  assert.equal(saved.versions.some((version) => version.status === 'draft'), false);
});

test('TEKS-03: mengembalikan versi ikut mengembalikan teksnya dan duplikat menyalin teks yang sedang dilihat', async () => {
  const { id, token, version, questions } = await createPublished();
  await save(id, questions, REVISED);
  await publish(id);
  const viewed = { ...REVISED, title: 'Judul draf ketiga' };
  await save(id, questions, viewed);

  const duplicate = await data<Detail>(`/surveys/${id}/duplicate`, 'POST');
  assert.deepEqual(textOf(duplicate.survey), { ...viewed, title: 'Judul draf ketiga (salinan)' });

  const restored = await data<Detail>(`/surveys/${id}/versions/${version.id}/restore`, 'POST', {});
  assert.deepEqual(textOf(restored.survey), TEXT);
  assert.deepEqual(await respondentText(token), REVISED, 'versi terbit terbaru tidak berubah sebelum terbit ulang');
  await publish(id);
  assert.deepEqual(await respondentText(token), TEXT);
});

test('TEKS-04: versi yang terbit lewat aplikasi lama mengikuti survei lalu dibekukan pada simpan pertama', async () => {
  const { id, token, version, questions } = await createPublished();
  // Aplikasi lama tidak mengenal isi per versi dan langsung mengubah tabel surveys.
  await run('UPDATE survey_versions SET title = NULL, purpose = NULL, object_label = NULL, instructions = NULL WHERE id = ?', version.id);
  const oldAppText = { ...TEXT, title: 'Diubah aplikasi lama' };
  await run('UPDATE surveys SET title = ? WHERE id = ?', oldAppText.title, id);
  assert.deepEqual(await respondentText(token), oldAppText);

  await save(id, questions, REVISED);
  assert.deepEqual(await respondentText(token), oldAppText, 'draf tidak bocor ke versi terbit aplikasi lama');
  const restored = await data<Detail>(`/surveys/${id}/versions/${version.id}/restore`, 'POST', {});
  assert.deepEqual(textOf(restored.survey), oldAppText);
});

test('TEKS-05: judul yang diubah aplikasi lama saat rollback menjadi draf pada simpan berikutnya', async () => {
  const { id, token, questions } = await createPublished();
  await run('UPDATE surveys SET title = ? WHERE id = ?', REVISED.title, id);
  assert.deepEqual(await respondentText(token), TEXT);
  const saved = await save(id, questions, { title: REVISED.title });
  assert.equal(draftOf(saved).status, 'draft');
  await publish(id);
  assert.equal((await respondentText(token)).title, REVISED.title);
});

test('TEKS-06: bukti persetujuan dan undangan terpakai menampilkan judul versi yang dijawab', async () => {
  const { id, version, questions } = await createPublished('organization');
  await run(
    `INSERT INTO consent_records (id, survey_id, version_id, notice_version, basis, status, recorded_at, respondent_click, guardian_evidence_status, guardian_evidence_ref)
     VALUES ('c_isi_versi', ?, ?, '1.0', 'Persetujuan wali', 'granted', ?, 1, 'self_attested', 'surat')`,
    id, version.id, new Date().toISOString(),
  );
  const { token } = await data<{ token: string }>(`/surveys/${id}/invitations`, 'POST', { label: 'Kelas B' });
  await save(id, questions, REVISED);
  await publish(id);
  await save(id, questions, { ...REVISED, title: 'Draf berikutnya' });

  const admin = await request('/auth/login', 'POST', { email: 'orgadmin@svara.local', password: 'SvaraDemo123!' }, {});
  const evidence = await data<{ evidence: Array<{ consent_id: string; survey_title: string }> }>(
    '/org/guardian-evidence?status=self_attested', 'GET', undefined, { Cookie: admin.headers.get('set-cookie')!.split(';')[0]! },
  );
  assert.equal(evidence.evidence.find((row) => row.consent_id === 'c_isi_versi')?.survey_title, TEXT.title);

  // Undangan dibuat pada versi 1, tetapi dibuka dan dijawab pada versi 2.
  const intro = await data<{ consent_version: string }>(`/public/surveys/${token}`, 'GET', undefined, {});
  const consent = await request(`/public/surveys/${token}/consent`, 'POST', { version_id: intro.consent_version, respondent_click: true, eligibility: true }, {});
  assert.equal(consent.status, 201, consent.text);
  const session = consent.headers.get('set-cookie')!.split(';')[0]!;
  const submitted = await request(`/public/surveys/${token}/responses`, 'POST', {
    consent_id: (consent.json.data as { consent_id: string }).consent_id, respondent_name: 'Peserta Uji', respondent_email: 'peserta@example.test',
    version_id: intro.consent_version, answers: [{ question_code: 'Q01', text: 'Antre panjang' }],
  }, { Cookie: session, 'Idempotency-Key': 'isi-versi-1' });
  assert.equal(submitted.status, 201, submitted.text);
  assert.deepEqual(await respondentText(token), REVISED);
});

test('TEKS-07: bukti dari tautan umum tetap menyebut judul versi yang dijawab setelah versi baru terbit', async () => {
  const { id, token, questions } = await createPublished();
  const intro = await data<{ consent_version: string }>(`/public/surveys/${token}`, 'GET', undefined, {});
  const consent = await request(`/public/surveys/${token}/consent`, 'POST', { version_id: intro.consent_version, respondent_click: true, eligibility: true }, {});
  assert.equal(consent.status, 201, consent.text);
  const headers = { Cookie: consent.headers.get('set-cookie')!.split(';')[0]!, 'Idempotency-Key': 'isi-versi-bukti' };
  const submitted = await data<{ response_id: string; survey_title: string }>(`/public/surveys/${token}/responses`, 'POST', {
    consent_id: (consent.json.data as { consent_id: string }).consent_id, respondent_name: 'Peserta Uji', respondent_email: 'peserta@example.test',
    version_id: intro.consent_version, answers: [{ question_code: 'Q01', text: 'Antre panjang' }],
  }, headers);
  assert.equal(submitted.survey_title, TEXT.title);
  await save(id, questions, REVISED);
  await publish(id);

  const recovered = await data<{ survey_title: string }>(`/public/surveys/${token}/receipt/${submitted.response_id}`, 'GET', undefined, headers);
  assert.equal(recovered.survey_title, TEXT.title);
  assert.equal((await respondentText(token)).title, REVISED.title);
});
