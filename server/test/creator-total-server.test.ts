import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { rateLimit, resetRateLimits } from '../security.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const { app } = await import('../app.ts');
const { get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

interface Result {
  status: number;
  json: { code?: string; error?: string; data?: unknown; details?: unknown; reason?: string } & Record<string, unknown>;
  headers: Headers;
  text: string;
}

interface QuestionInput {
  code: string;
  type: 'likert' | 'short_text' | 'single_choice';
  required: boolean;
  section: string;
  label: string;
  hint: null;
  group_code: null;
  dimension_code: null;
  direction: null;
  options: Array<{ label: string; value: number | null }>;
}

interface CreatedSurvey {
  id: string;
  payload: {
    title: string;
    purpose: string;
    object_label: string;
    instructions: string;
    questions: QuestionInput[];
  };
  published: {
    version: { id: string; number: number };
    publicLink: { token: string | null };
  };
}

interface ConsentSession {
  id: string;
  cookie: string;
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
  let json = {} as Result['json'];
  try {
    json = (text ? JSON.parse(text) : {}) as Result['json'];
  } catch {
    // Ekspor CSV memang bukan JSON; pemanggil memakai properti text.
  }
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

function choice(code: string, label: string, section = 'Bagian 1'): QuestionInput {
  return {
    code,
    type: 'single_choice',
    required: true,
    section,
    label,
    hint: null,
    group_code: null,
    dimension_code: null,
    direction: null,
    options: [
      { label: 'Tidak setuju', value: 1 },
      { label: 'Setuju', value: 2 },
    ],
  };
}

function shortText(code: string, label: string, section = 'Bagian 1'): QuestionInput {
  return {
    code,
    type: 'short_text',
    required: false,
    section,
    label,
    hint: null,
    group_code: null,
    dimension_code: null,
    direction: null,
    options: [],
  };
}

function payloadFor(title: string, questions: QuestionInput[]) {
  return {
    title,
    purpose: 'Menguji perilaku server menyeluruh.',
    object_label: 'Peserta',
    instructions: 'Pilih jawaban yang sesuai.',
    questions,
  };
}

async function createPublished(cookie: string, title: string, questions = [choice('Q1', 'Pertanyaan pertama.')]): Promise<CreatedSurvey> {
  const created = await data<{ survey: { id: string } }>(cookie, '/surveys', 'POST', { title, owner_scope: 'organization' });
  const id = created.survey.id;
  const payload = payloadFor(title, questions);
  await data(cookie, `/surveys/${id}`, 'PUT', payload);
  const published = await data<{ version: { id: string; number: number }; publicLink: { token: string | null } }>(
    cookie,
    `/surveys/${id}/publish`,
    'POST',
  );
  return { id, payload, published };
}

async function publishNext(cookie: string, survey: CreatedSurvey, questions: QuestionInput[]) {
  const payload = { ...survey.payload, questions };
  await data(cookie, `/surveys/${survey.id}`, 'PUT', payload);
  const published = await data<{ version: { id: string; number: number }; publicLink: { token: string | null } }>(
    cookie,
    `/surveys/${survey.id}/publish`,
    'POST',
  );
  survey.payload = payload;
  return published;
}

async function consent(token: string): Promise<ConsentSession> {
  const intro = await request(`/public/surveys/${token}`);
  assert.equal(intro.status, 200, intro.text);
  const consentVersion = (intro.json.data as { consent_version: string }).consent_version;
  const response = await request(`/public/surveys/${token}/consent`, 'POST', {
    version_id: consentVersion,
    respondent_click: true,
    eligibility: true,
  });
  assert.equal(response.status, 201, response.text);
  return {
    id: (response.json.data as { consent_id: string }).consent_id,
    cookie: response.headers.get('set-cookie')!.split(';')[0]!,
  };
}

function answersFor(entries: Array<[string, number | string]>) {
  return entries.map(([code, value]) => ({ question_code: code, text: String(value) }));
}

async function submit(token: string, consentSession: ConsentSession, answers: unknown, key: string): Promise<Result> {
  return request(
    `/public/surveys/${token}/responses`,
    'POST',
    { consent_id: consentSession.id, answers },
    { Cookie: consentSession.cookie, 'Idempotency-Key': key },
  );
}

async function form(token: string, consentSession: ConsentSession, review = false): Promise<Result> {
  return request(
    `/public/surveys/${token}/${review ? 'review' : 'form'}?consent_id=${encodeURIComponent(consentSession.id)}`,
    'GET',
    undefined,
    { Cookie: consentSession.cookie },
  );
}

function detailReason(result: Result): unknown {
  const details = result.json.details;
  return details && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined;
}

async function expireGraceIfColumnExists(versionId: string): Promise<void> {
  const column = await get<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'survey_versions' AND column_name = 'accept_until'",
  );
  if (column) {
    await run('UPDATE survey_versions SET accept_until = ? WHERE id = ?', new Date(Date.now() - 60_000).toISOString(), versionId);
  }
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

test('GRACE-01: consent sebelum versi baru terbit dapat menyelesaikan formulir versi lama dalam 24 jam', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei masa tenggang v1', [choice('Q1', 'Pertanyaan v1.')]);
  const token = survey.published.publicLink.token!;
  const beforeConsent = await consent(token);

  const second = await publishNext(creator, survey, [choice('Q1', 'Pertanyaan v1 berubah.'), choice('Q2', 'Pertanyaan v2.')]);
  const intro = await request(`/public/surveys/${token}`);
  assert.equal((intro.json.data as { version: { number: number } }).version.number, 2, 'pembukaan baru tetap diarahkan ke versi terbaru');

  const opened = await form(token, beforeConsent);
  assert.equal(opened.status, 200, opened.text);
  assert.equal((opened.json.data as { version: { number: number } }).version.number, 1, 'form pemilik consent lama tetap versi lama');

  const submitted = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-public-1');
  assert.equal(submitted.status, 201, submitted.text);
  assert.equal((submitted.json.data as { version_number: number }).version_number, 1);
  const stored = await get<{ version_id: string }>('SELECT version_id FROM responses WHERE id = ?', (submitted.json.data as { response_id: string }).response_id);
  assert.equal(stored?.version_id, survey.published.version.id, 'jawaban tercatat pada versi lama');

  const retry = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-public-1');
  assert.equal(retry.status, 200, retry.text);
  assert.equal((retry.json.data as { response_id: string }).response_id, (submitted.json.data as { response_id: string }).response_id);
  assert.equal(second.version.number, 2, 'setup: versi kedua benar-benar terbit');
});

test('GRACE-02: undangan yang consent sebelum versi baru terbit juga mengirim ke versi lama', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei masa tenggang undangan', [choice('Q1', 'Pertanyaan undangan v1.')]);
  const invitation = await data<{ token: string }>(creator, `/surveys/${survey.id}/invitations`, 'POST', {
    label: 'Peserta masa tenggang',
    expires_at: '2027-01-01',
  });
  const beforeConsent = await consent(invitation.token);
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan undangan berubah.'), choice('Q2', 'Pertanyaan undangan v2.')]);

  const submitted = await submit(invitation.token, beforeConsent, answersFor([['Q1', 1]]), 'grace-invitation-1');
  assert.equal(submitted.status, 201, submitted.text);
  assert.equal((submitted.json.data as { version_number: number }).version_number, 1);
  const stored = await get<{ version_id: string; assignment_id: string | null }>(
    'SELECT version_id, assignment_id FROM responses WHERE id = ?',
    (submitted.json.data as { response_id: string }).response_id,
  );
  assert.equal(stored?.version_id, survey.published.version.id);
  assert.ok(stored?.assignment_id, 'respons undangan tetap membawa assignment');
});

test('GRACE-03: consent sesudah versi baru terbit tidak dapat dipaksa memakai versi lama', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei consent versi lama', [choice('Q1', 'Pertanyaan consent v1.')]);
  const token = survey.published.publicLink.token!;
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan consent v2.')]);

  const forgedOldToken = Buffer.from(survey.published.version.id, 'utf8').toString('base64url');
  const response = await request(`/public/surveys/${token}/consent`, 'POST', {
    version_id: forgedOldToken,
    respondent_click: true,
    eligibility: true,
  });
  assert.equal(response.status, 409, response.text);
  assert.equal(response.json.code, 'notice_changed');
  const count = await get<{ count: number }>('SELECT COUNT(*) AS count FROM consent_records WHERE version_id = ?', survey.published.version.id);
  assert.equal(count?.count, 0, 'tidak ada consent v1 yang dibuat sesudah v2 terbit');
});

test('GRACE-04: setelah 24 jam kiriman versi lama ditolak submission_closed dengan reason superseded', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei akhir masa tenggang', [choice('Q1', 'Pertanyaan masa tenggang.')]);
  const token = survey.published.publicLink.token!;
  const beforeConsent = await consent(token);
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan setelah masa tenggang.')]);
  await expireGraceIfColumnExists(survey.published.version.id);

  const opened = await form(token, beforeConsent);
  assert.equal(opened.status, 409, opened.text);
  assert.equal(opened.json.code, 'submission_closed');
  assert.equal(detailReason(opened), 'superseded');
  const submitted = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-expired-1');
  assert.equal(submitted.status, 409, submitted.text);
  assert.equal(submitted.json.code, 'submission_closed');
  assert.equal(detailReason(submitted), 'superseded');
});

test('GRACE-05: tutup survei manual menghentikan masa tenggang seketika', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei tutup saat tenggang', [choice('Q1', 'Pertanyaan tutup v1.')]);
  const token = survey.published.publicLink.token!;
  const beforeConsent = await consent(token);
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan tutup v2.')]);
  await data(creator, `/surveys/${survey.id}/close`, 'POST');

  const submitted = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-close-1');
  assert.equal(submitted.status, 409, submitted.text);
  assert.equal(submitted.json.code, 'submission_closed');
  const count = await get<{ count: number }>('SELECT COUNT(*) AS count FROM responses WHERE survey_id = ?', survey.id);
  assert.equal(count?.count, 0);
});

test('GRACE-06: arsip menghentikan masa tenggang seketika', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei arsip saat tenggang', [choice('Q1', 'Pertanyaan arsip v1.')]);
  const token = survey.published.publicLink.token!;
  const beforeConsent = await consent(token);
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan arsip v2.')]);
  await data(creator, `/surveys/${survey.id}/archive`, 'POST');

  const submitted = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-archive-1');
  assert.equal(submitted.status, 409, submitted.text);
  assert.equal(submitted.json.code, 'submission_closed');
  const count = await get<{ count: number }>('SELECT COUNT(*) AS count FROM responses WHERE survey_id = ?', survey.id);
  assert.equal(count?.count, 0);
});

test('GRACE-07: rotasi token mematikan sisa masa tenggang tautan lama seketika', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei rotasi saat tenggang', [choice('Q1', 'Pertanyaan rotasi v1.')]);
  const token = survey.published.publicLink.token!;
  const beforeConsent = await consent(token);
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan rotasi v2.')]);
  const reissued = await request(`/surveys/${survey.id}/public-link/token`, 'POST', undefined, { Cookie: creator });
  assert.equal(reissued.status, 201, reissued.text);

  const submitted = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-rotated-1');
  assert.equal(submitted.status, 409, submitted.text);
  assert.equal(submitted.json.code, 'submission_closed');
  assert.equal(detailReason(submitted), 'rotated');
  const count = await get<{ count: number }>('SELECT COUNT(*) AS count FROM responses WHERE survey_id = ?', survey.id);
  assert.equal(count?.count, 0);
});

test('GRACE-08: consent yang tercatat sesudah versi digantikan tidak memenuhi syarat masa tenggang', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei syarat waktu consent', [choice('Q1', 'Pertanyaan syarat consent.')]);
  const token = survey.published.publicLink.token!;
  const beforeConsent = await consent(token);
  await publishNext(creator, survey, [choice('Q1', 'Pertanyaan syarat consent v2.')]);
  // Mundurkan waktu penutupan agar ada ruang menempatkan consent "sesudah" superseded tetapi masih
  // dalam TTL consent normal; masa tenggang sendiri tetap terbuka.
  await run(
    'UPDATE survey_versions SET closed_at = ?, accept_until = ? WHERE id = ?',
    new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(),
    survey.published.version.id,
  );
  await run(
    'UPDATE consent_records SET recorded_at = ? WHERE id = ?',
    new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    beforeConsent.id,
  );

  const submitted = await submit(token, beforeConsent, answersFor([['Q1', 2]]), 'grace-consent-late-1');
  assert.equal(submitted.status, 409, submitted.text);
  assert.equal(submitted.json.code, 'submission_closed');
  assert.equal(detailReason(submitted), 'superseded');
});

test('VIS-01: org_admin melihat survei personal miliknya dan survei grant aktif di daftar serta bootstrap', async () => {
  const orgAdmin = await session('orgadmin@svara.local');
  const creator = await session('creator.a@svara.local');
  const ownCreated = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', {
    title: 'Survei personal org admin',
    owner_scope: 'individual',
  });
  const own = { survey: { id: ownCreated.survey.id } };
  // org_admin tidak boleh membuat survei lewat API, tetapi dapat menjadi pemilik lewat riwayat
  // promosi/perpindahan peran. Skenario itulah yang harus tetap terlihat.
  await run('UPDATE surveys SET owner_id = ? WHERE id = ?', 'u_orgadmin', own.survey.id);
  const granted = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', {
    title: 'Survei personal creator untuk grant org admin',
    owner_scope: 'individual',
  });
  await run(
    `INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text, purpose, expires_at, granted_by)
     VALUES (?, ?, ?, 1, 1, 1, ?, NULL, ?)`,
    `g_vis_${Date.now()}`,
    'u_orgadmin',
    granted.survey.id,
    'uji visibilitas org admin',
    'u_admin',
  );

  const listed = await data<Array<{ id: string }>>(orgAdmin, '/surveys');
  assert.ok(listed.some((survey) => survey.id === own.survey.id), 'survei personal org_admin tidak hilang dari GET /surveys');
  assert.ok(listed.some((survey) => survey.id === granted.survey.id), 'survei grant aktif org_admin tidak hilang dari GET /surveys');
  const bootstrap = await data<{ surveys: Array<{ id: string }> }>(orgAdmin, '/bootstrap');
  assert.ok(bootstrap.surveys.some((survey) => survey.id === own.survey.id), 'survei personal org_admin tidak hilang dari bootstrap');
  assert.ok(bootstrap.surveys.some((survey) => survey.id === granted.survey.id), 'survei grant aktif org_admin tidak hilang dari bootstrap');
});

test('VIS-02: pemilik yang keluar organisasi tidak lagi melihat survei organisasi lama tanpa grant', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei organisasi alumni', [choice('Q1', 'Pertanyaan alumni.')]);
  await run('UPDATE accounts SET organization_id = NULL WHERE id = ?', 'u_creator_a');
  try {
    const listed = await data<Array<{ id: string }>>(creator, '/surveys');
    assert.equal(listed.some((item) => item.id === survey.id), false, 'survei organisasi lama tidak boleh tampil hanya karena owner_id');
    const bootstrap = await data<{ surveys: Array<{ id: string }> }>(creator, '/bootstrap');
    assert.equal(bootstrap.surveys.some((item) => item.id === survey.id), false, 'bootstrap mengikuti batas BR-11');

    await run(
      `INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text, purpose, expires_at, granted_by)
       VALUES (?, ?, ?, 1, 0, 0, ?, NULL, ?)`,
      `g_alumni_${Date.now()}`,
      'u_creator_a',
      survey.id,
      'akses baca alumni yang disetujui',
      'u_admin',
    );
    const withGrant = await data<Array<{ id: string }>>(creator, '/surveys');
    assert.ok(withGrant.some((item) => item.id === survey.id), 'grant aktif tetap memberi visibilitas meski bukan pengelola');
  } finally {
    await run('UPDATE accounts SET organization_id = ? WHERE id = ?', 'org_smk', 'u_creator_a');
  }
});

test('RACE-01: dua cetak ulang token paralel menyisakan token aktif yang sama dengan respons terakhir', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei balapan rotasi token', [choice('Q1', 'Pertanyaan rotasi paralel.')]);
  const completed: Result[] = [];
  const [first, second] = await Promise.all([
    request(`/surveys/${survey.id}/public-link/token`, 'POST', undefined, { Cookie: creator }).then((result) => (completed.push(result), result)),
    request(`/surveys/${survey.id}/public-link/token`, 'POST', undefined, { Cookie: creator }).then((result) => (completed.push(result), result)),
  ]);
  assert.equal(first.status, 201, first.text);
  assert.equal(second.status, 201, second.text);
  assert.equal(completed.length, 2);
  const tokens = completed.map((result) => (result.json.data as { token: string }).token);
  assert.notEqual(tokens[0], tokens[1], 'dua rotasi tidak boleh mengembalikan token yang sama');
  const active = await get<{ token_hash: string }>(
    `SELECT token_hash FROM public_links WHERE survey_id = ? AND status = 'active' ORDER BY created_at DESC, id DESC LIMIT 1`,
    survey.id,
  );
  assert.ok(active);
  const activeHashes = tokens.map((token) => createHash('sha256').update(token).digest('hex'));
  assert.ok(activeHashes.includes(active!.token_hash), 'token aktif harus menjadi salah satu token yang dikembalikan');
  assert.equal(active!.token_hash, activeHashes[1], 'token dari permintaan yang menang terakhir adalah satu-satunya token aktif');
});

test('LOW-01: pagination jawaban individual membawa total, limit, offset, dan nomor versi', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei pagination respons', [choice('Q1', 'Pertanyaan pagination.')]);
  const token = survey.published.publicLink.token!;
  for (const index of [1, 2]) {
    const sessionConsent = await consent(token);
    const submitted = await submit(token, sessionConsent, answersFor([['Q1', index]]), `pagination-key-${index}`);
    assert.equal(submitted.status, 201, submitted.text);
  }
  const pageResponse = await request(`/surveys/${survey.id}/responses?limit=1&offset=1`, 'GET', undefined, { Cookie: creator });
  assert.equal(pageResponse.status, 200, pageResponse.text);
  const page = pageResponse.json as unknown as { data: Array<{ version_id: string; version_number: number }>; pagination: { total: number; limit: number; offset: number } };
  assert.equal(page.data.length, 1);
  assert.deepEqual(page.pagination, { total: 2, limit: 1, offset: 1 });
  assert.equal(page.data[0]?.version_id, survey.published.version.id);
  assert.equal(page.data[0]?.version_number, 1);
});

test('LOW-02: version_id milik survei lain dan version_id tidak ada memberi respons seragam', async () => {
  const creator = await session('creator.a@svara.local');
  const first = await createPublished(creator, 'Survei oracle pertama', [choice('Q1', 'Pertanyaan oracle 1.')]);
  const second = await createPublished(creator, 'Survei oracle kedua', [choice('Q1', 'Pertanyaan oracle 2.')]);
  for (const endpoint of ['summary', 'responses', 'export?recipient=uji&purpose=uji']) {
    const foreign = await request(`/surveys/${first.id}/${endpoint}${endpoint.includes('?') ? '&' : '?'}version=${second.published.version.id}`, 'GET', undefined, { Cookie: creator });
    const missing = await request(`/surveys/${first.id}/${endpoint}${endpoint.includes('?') ? '&' : '?'}version=v_tidak_ada`, 'GET', undefined, { Cookie: creator });
    assert.equal(foreign.status, 404, `${endpoint} foreign: ${foreign.text}`);
    assert.equal(missing.status, 404, `${endpoint} missing: ${missing.text}`);
    assert.equal(foreign.json.code, missing.json.code, `${endpoint} membocorkan keberadaan versi lintas survei`);
  }
});

test('LOW-03: menyimpan draf pada survei closed tidak menghidupkan status draft', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei closed simpan draf', [choice('Q1', 'Pertanyaan closed.')]);
  await data(creator, `/surveys/${survey.id}/close`, 'POST');
  await data(creator, `/surveys/${survey.id}`, 'PUT', { ...survey.payload, questions: [choice('Q1', 'Pertanyaan closed berubah.')] });
  const stored = await get<{ status: string }>('SELECT status FROM surveys WHERE id = ?', survey.id);
  assert.equal(stored?.status, 'closed');
});

test('LOW-04: nilai NULL legacy diekspor posisional dan dijelaskan pada kodebook', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei nilai legacy', [choice('Q1', 'Pertanyaan legacy.')]);
  const token = survey.published.publicLink.token!;
  const consentSession = await consent(token);
  const submitted = await submit(token, consentSession, answersFor([['Q1', 1]]), 'legacy-null-1');
  assert.equal(submitted.status, 201, submitted.text);
  await run(
    `UPDATE question_options SET value = NULL WHERE question_id IN (SELECT id FROM questions WHERE version_id = ? AND code = 'Q1') AND ord = 1`,
    survey.published.version.id,
  );
  await run(
    `UPDATE answers SET value = NULL WHERE response_id = ? AND question_code = 'Q1'`,
    (submitted.json.data as { response_id: string }).response_id,
  );
  const csv = await request(`/surveys/${survey.id}/export?recipient=uji&purpose=uji`, 'GET', undefined, { Cookie: creator });
  assert.equal(csv.status, 200, csv.text);
  const dataLine = csv.text.split('\r\n').find((line) => line.startsWith((submitted.json.data as { response_id: string }).response_id));
  assert.equal(dataLine?.split(',')[10], '1');
  const codebook = await request(`/surveys/${survey.id}/export?format=codebook`, 'GET', undefined, { Cookie: creator });
  assert.equal(codebook.status, 200, codebook.text);
  assert.match(codebook.text, /nilai NULL legacy diekspor sebagai nilai posisional/);
});

test('LOW-05: payload publik menampilkan status undangan expired efektif', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei undangan kedaluwarsa', [choice('Q1', 'Pertanyaan undangan expired.')]);
  const invitation = await data<{ token: string; invitation: { id: string } }>(creator, `/surveys/${survey.id}/invitations`, 'POST', {
    label: 'Undangan expired',
    expires_at: '2027-01-01',
  });
  await run('UPDATE invitations SET expires_at = ? WHERE token_hash IS NOT NULL AND id IN (SELECT id FROM invitations WHERE survey_id = ? LIMIT 1)', '2020-01-01T00:00:00Z', survey.id);
  const payload = await request(`/public/surveys/${invitation.token}`);
  assert.equal(payload.status, 200, payload.text);
  assert.equal((payload.json.data as { invitation: { status: string } }).invitation.status, 'expired');
  const bootstrap = await data<{ invitations: Array<{ survey_id: string; status: string }> }>(creator, '/bootstrap');
  assert.equal(bootstrap.invitations.find((row) => row.survey_id === survey.id)?.status, 'expired', 'bootstrap memakai status efektif yang sama');
});

async function createTwoVersionSurvey() {
  const creator = await session('creator.a@svara.local');
  const v1Questions = [
    choice('QKEEP', 'Pertanyaan tetap.'),
    choice('QCHG', 'Pertanyaan berubah v1.'),
    shortText('QOLD', 'Pertanyaan lama.'),
  ];
  const survey = await createPublished(creator, 'Survei semua versi', v1Questions);
  const token = survey.published.publicLink.token!;
  const firstConsent = await consent(token);
  const firstSubmit = await submit(
    token,
    firstConsent,
    [
      { question_code: 'QKEEP', text: '1' },
      { question_code: 'QCHG', text: '1' },
      { question_code: 'QOLD', text: 'jawaban lama' },
    ],
    'all-versions-v1-submit',
  );
  assert.equal(firstSubmit.status, 201, firstSubmit.text);
  const v2Questions = [
    choice('QKEEP', 'Pertanyaan tetap.'),
    choice('QCHG', 'Pertanyaan berubah v2.'),
    choice('QNEW', 'Pertanyaan baru.'),
  ];
  const second = await publishNext(creator, survey, v2Questions);
  const secondConsent = await consent(token);
  const secondSubmit = await submit(
    token,
    secondConsent,
    [
      { question_code: 'QKEEP', text: '2' },
      { question_code: 'QCHG', text: '2' },
      { question_code: 'QNEW', text: '1' },
    ],
    'all-versions-v2-submit',
  );
  assert.equal(secondSubmit.status, 201, secondSubmit.text);
  return { creator, survey, second, firstSubmit, secondSubmit };
}

test('ALL-01: responses version=all membawa semua versi dengan pagination yang benar', async () => {
  const { creator, survey } = await createTwoVersionSurvey();
  const response = await request(`/surveys/${survey.id}/responses?version=all&limit=1&offset=1`, 'GET', undefined, { Cookie: creator });
  assert.equal(response.status, 200, response.text);
  const body = response.json as unknown as { data: Array<{ version_id: string; version_number: number }>; pagination: { total: number; limit: number; offset: number } };
  assert.equal(body.data.length, 1);
  assert.deepEqual(body.pagination, { total: 2, limit: 1, offset: 1 });
  const all = await request(`/surveys/${survey.id}/responses?version=all`, 'GET', undefined, { Cookie: creator });
  const rows = (all.json as unknown as { data: Array<{ version_number: number }> }).data;
  assert.deepEqual(rows.map((row) => row.version_number).sort(), [1, 2]);
});

test('ALL-02: summary version=all menggabungkan kode tetap, memisahkan kode berubah, dan menjaga urutan', async () => {
  const { creator, survey } = await createTwoVersionSurvey();
  const response = await request(`/surveys/${survey.id}/summary?version=all`, 'GET', undefined, { Cookie: creator });
  assert.equal(response.status, 200, response.text);
  const body = (response.json as { data: unknown }).data as {
    scope: string;
    total: number;
    versions: Array<{ number: number; total: number }>;
    items: Array<Record<string, unknown> & { code: string; present_in: number[]; changed: boolean }>;
  };
  assert.equal(body.scope, 'all');
  assert.equal(body.total, 2);
  assert.deepEqual(body.versions.map((version) => [version.number, version.total]), [[1, 1], [2, 1]]);
  const byCode = new Map(body.items.map((item) => [item.code, item]));
  assert.deepEqual(byCode.get('QKEEP')?.present_in, [1, 2]);
  assert.equal(byCode.get('QKEEP')?.changed, false);
  assert.equal(byCode.get('QKEEP')?.answered, 2);
  assert.equal((byCode.get('QKEEP')?.options as Array<{ count: number }>)[0]?.count, 1);
  assert.equal((byCode.get('QKEEP')?.options as Array<{ count: number }>)[1]?.count, 1);
  assert.equal(byCode.get('QCHG')?.changed, true);
  assert.deepEqual(byCode.get('QCHG')?.options, []);
  assert.equal((byCode.get('QCHG')?.by_version as unknown[]).length, 2);
  assert.deepEqual(byCode.get('QOLD')?.present_in, [1]);
  assert.deepEqual(body.items.map((item) => item.code), ['QKEEP', 'QCHG', 'QNEW', 'QOLD']);
});

test('ALL-03: export version=all memakai kolom versi, sel kosong lintas versi, dan kodebook gabungan', async () => {
  const { creator, survey, firstSubmit, secondSubmit } = await createTwoVersionSurvey();
  const csv = await request(`/surveys/${survey.id}/export?version=all&recipient=uji&purpose=uji`, 'GET', undefined, { Cookie: creator });
  assert.equal(csv.status, 200, csv.text);
  const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n').map((line) => line.split(','));
  const header = lines[0]!;
  assert.ok(header.includes('versi'));
  const versionIndex = header.indexOf('versi');
  const qoldIndex = header.indexOf('QOLD');
  const qnewIndex = header.indexOf('QNEW');
  assert.ok(qoldIndex > 0 && qnewIndex > 0, `header: ${header.join('|')}`);
  const firstRow = lines.find((line) => line[0] === (firstSubmit.json.data as { response_id: string }).response_id);
  const secondRow = lines.find((line) => line[0] === (secondSubmit.json.data as { response_id: string }).response_id);
  assert.equal(firstRow?.[versionIndex], '1');
  assert.equal(secondRow?.[versionIndex], '2');
  assert.equal(firstRow?.[qnewIndex], '');
  assert.equal(secondRow?.[qoldIndex], '');
  assert.equal(firstRow?.[qoldIndex], 'jawaban lama');

  const codebook = await request(`/surveys/${survey.id}/export?version=all&format=codebook`, 'GET', undefined, { Cookie: creator });
  assert.equal(codebook.status, 200, codebook.text);
  assert.match(codebook.text, /versions/);
  assert.match(codebook.text, /QCHG/);
  assert.match(codebook.text, /true/);
});

test('ALL-04: izin free text berlaku sama pada responses dan export version=all', async () => {
  const { survey } = await createTwoVersionSurvey();
  const officer = await session('officer@svara.local');
  await run(
    `INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text, purpose, expires_at, granted_by)
     VALUES (?, ?, ?, 1, 1, 0, ?, NULL, ?)`,
    `g_all_text_${Date.now()}`,
    'u_petugas',
    survey.id,
    'uji izin free text semua versi',
    'u_admin',
  );
  await run('UPDATE survey_settings SET allow_individual = 1 WHERE survey_id = ?', survey.id);
  const restrictedResponses = await request(`/surveys/${survey.id}/responses?version=all`, 'GET', undefined, { Cookie: officer });
  assert.equal(restrictedResponses.status, 200, restrictedResponses.text);
  const restrictedAnswers = (restrictedResponses.json as unknown as { data: Array<{ answers: Array<{ question_code: string; text: string | null }> }> }).data
    .flatMap((row) => row.answers)
    .filter((answer) => answer.question_code === 'QOLD');
  assert.ok(restrictedAnswers.length > 0);
  assert.ok(restrictedAnswers.every((answer) => answer.text === null), 'teks bebas disembunyikan pada responses version=all');
  const restrictedCsv = await request(`/surveys/${survey.id}/export?version=all&recipient=uji&purpose=uji`, 'GET', undefined, { Cookie: officer });
  assert.equal(restrictedCsv.status, 200, restrictedCsv.text);
  assert.equal(restrictedCsv.text.split('\r\n')[0]?.includes('QOLD'), false, 'kolom teks bebas dihilangkan pada export version=all');

  await run('UPDATE access_grants SET can_read_free_text = 1 WHERE account_id = ? AND survey_id = ?', 'u_petugas', survey.id);
  const allowedResponses = await request(`/surveys/${survey.id}/responses?version=all`, 'GET', undefined, { Cookie: officer });
  const allowedAnswers = (allowedResponses.json as unknown as { data: Array<{ answers: Array<{ question_code: string; text: string | null }> }> }).data
    .flatMap((row) => row.answers)
    .filter((answer) => answer.question_code === 'QOLD');
  assert.ok(allowedAnswers.some((answer) => answer.text === 'jawaban lama'), 'teks bebas tampil setelah grant free text');
  const allowedCsv = await request(`/surveys/${survey.id}/export?version=all&recipient=uji&purpose=uji`, 'GET', undefined, { Cookie: officer });
  assert.equal(allowedCsv.text.split('\r\n')[0]?.includes('QOLD'), true, 'kolom teks bebas kembali setelah grant free text');
});


test('SCALE-SERVER-01: publish Skala berlabel kosong diizinkan dan summary/codebook memakai angka', async () => {
  const creator = await session('creator.a@svara.local');
  const scale = {
    code: 'QSCALE', type: 'likert' as const, required: true, section: 'Bagian 1', label: 'Seberapa setuju kamu?',
    hint: null, group_code: null, dimension_code: null, direction: null,
    options: [1, 2, 3, 4, 5].map((value) => ({ label: '', value })),
  };
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', { title: 'Survei skala angka', owner_scope: 'organization' });
  const id = created.survey.id;
  const payload = payloadFor('Survei skala angka', [scale]);
  const saved = await request(`/surveys/${id}`, 'PUT', payload, { Cookie: creator });
  assert.equal(saved.status, 200, saved.text);
  const published = await request(`/surveys/${id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(published.status, 200, published.text);

  const token = (published.json.data as { publicLink: { token: string } }).publicLink.token;
  const consentSession = await consent(token);
  const submitted = await submit(token, consentSession, answersFor([['QSCALE', 3]]), 'scale-blank-label-1');
  assert.equal(submitted.status, 201, submitted.text);

  const summary = await request(`/surveys/${id}/summary`, 'GET', undefined, { Cookie: creator });
  assert.equal(summary.status, 200, summary.text);
  const item = (summary.json.data as { items: Array<{ code: string; options: Array<{ label: string; value: number; count: number }> }> }).items.find((row) => row.code === 'QSCALE');
  assert.deepEqual(item?.options.map((option) => [option.value, option.label]), [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]);
  assert.equal(item?.options[2]?.count, 1);

  const codebook = await request(`/surveys/${id}/export?format=codebook`, 'GET', undefined, { Cookie: creator });
  assert.equal(codebook.status, 200, codebook.text);
  const rows = codebook.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((line) => line.split(','));
  const scaleRows = rows.filter((row) => row[1] === 'QSCALE');
  assert.deepEqual(scaleRows.map((row) => [row[9], row[10]]), [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]);
});

test('SCALE-SERVER-02: publish Pilihan berlabel kosong tetap ditolak', async () => {
  const creator = await session('creator.a@svara.local');
  const invalidChoice = {
    ...choice('QCHOICE', 'Pilih satu jawaban.'),
    options: [{ label: '', value: 1 }, { label: 'Setuju', value: 2 }],
  };
  const created = await data<{ survey: { id: string } }>(creator, '/surveys', 'POST', { title: 'Survei pilihan kosong', owner_scope: 'organization' });
  const id = created.survey.id;
  const saved = await request(`/surveys/${id}`, 'PUT', payloadFor('Survei pilihan kosong', [invalidChoice]), { Cookie: creator });
  assert.equal(saved.status, 200, saved.text);
  const published = await request(`/surveys/${id}/publish`, 'POST', undefined, { Cookie: creator });
  assert.equal(published.status, 422, published.text);
  assert.match(published.text, /Label opsi/);
});

test('RATE-01: summary, responses, dan export memakai batas per akun dengan 429 konsisten', async () => {
  const creator = await session('creator.a@svara.local');
  const survey = await createPublished(creator, 'Survei rate limit hasil', [choice('Q1', 'Pertanyaan rate limit.')]);
  const fill = (key: string, count: number) => {
    for (let index = 0; index < count; index += 1) assert.equal(rateLimit({ key, limit: count + 1, windowMs: 60 * 60 * 1000 }), true);
  };

  let ok = await request(`/surveys/${survey.id}/summary`, 'GET', undefined, { Cookie: creator });
  assert.equal(ok.status, 200, ok.text);
  fill('summary-read:u_creator_a', 599);
  ok = await request(`/surveys/${survey.id}/summary`, 'GET', undefined, { Cookie: creator });
  assert.equal(ok.status, 429, ok.text);
  assert.equal(ok.json.code, 'rate_limited');

  resetRateLimits();
  ok = await request(`/surveys/${survey.id}/responses`, 'GET', undefined, { Cookie: creator });
  assert.equal(ok.status, 200, ok.text);
  fill('responses-read:u_creator_a', 599);
  ok = await request(`/surveys/${survey.id}/responses`, 'GET', undefined, { Cookie: creator });
  assert.equal(ok.status, 429, ok.text);
  assert.equal(ok.json.code, 'rate_limited');

  resetRateLimits();
  ok = await request(`/surveys/${survey.id}/export?recipient=uji&purpose=uji`, 'GET', undefined, { Cookie: creator });
  assert.equal(ok.status, 200, ok.text);
  fill('survey-export:u_creator_a', 59);
  ok = await request(`/surveys/${survey.id}/export?recipient=uji&purpose=uji`, 'GET', undefined, { Cookie: creator });
  assert.equal(ok.status, 429, ok.text);
  assert.equal(ok.json.code, 'rate_limited');
});
