import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { resetRateLimits } from '../security.ts';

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
