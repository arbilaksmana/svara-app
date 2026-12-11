/* eslint-disable @typescript-eslint/no-explicit-any -- respons uji sengaja dinamis mengikuti amplop API. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';
import * as serverIdentity from '../respondent-identity.ts';
import * as clientIdentity from '../../src/lib/respondent-identity.ts';
import type { IndividualResponse, PublicContextData, SurveyDetail } from '../../src/lib/api.ts';
import { payloadHash } from '../http.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

let server: Server | undefined;
let base = '';
let cookie = '';

interface Result {
  status: number;
  json: any;
  text: string;
  headers: Headers;
}

async function req(path: string, options: { method?: string; body?: unknown; cookie?: string; idempotencyKey?: string } = {}): Promise<Result> {
  const hasBody = options.body !== undefined;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Svara-Client': 'web',
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...(options.cookie ? { Cookie: options.cookie } : {}),
    ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
  };
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? (hasBody ? 'POST' : 'GET'),
    headers,
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

function data<T>(result: Result): T {
  assert.ok(result.status < 400, result.text);
  return result.json.data as T;
}

function cookieFrom(result: Result): string {
  const raw = result.headers.get('set-cookie') ?? '';
  assert.match(raw, /^svara_respondent=/u);
  return raw.split(';')[0]!;
}

async function createPublishedSurvey(title: string, identityEnabled = false) {
  const created = await req('/surveys', { cookie, body: { title, owner_scope: 'individual' } });
  assert.equal(created.status, 201, created.text);
  const survey = data<any>(created).survey;
  const payload = {
    title,
    purpose: 'Menguji email responden',
    object_label: 'Responden',
    instructions: 'Isi dengan jujur.',
    identity_gender_enabled: identityEnabled,
    identity_age_enabled: identityEnabled,
    questions: [{
      code: 'Q01',
      type: 'short_text',
      required: true,
      section: 'Bagian 1',
      section_key: 'sec_main',
      label: 'Tanggapan',
      hint: null,
      group_code: null,
      dimension_code: null,
      direction: null,
      options: [],
    }],
  };
  const saved = await req(`/surveys/${survey.id}`, { cookie, method: 'PUT', body: payload });
  assert.equal(saved.status, 200, saved.text);
  const published = await req(`/surveys/${survey.id}/publish`, { cookie, method: 'POST' });
  assert.equal(published.status, 200, published.text);
  return {
    surveyId: survey.id,
    token: published.json.data.publicLink.token,
    versionId: published.json.data.version.id,
    payload,
  };
}

async function consentFor(token: string, label: string): Promise<{ consentId: string; cookie: string }> {
  const intro = data<any>(await req(`/public/surveys/${token}`));
  const issued = await req(`/public/surveys/${token}/consent`, {
    body: {
      version_id: intro.consent_version,
      respondent_click: true,
      eligibility: true,
      label,
    },
  });
  assert.equal(issued.status, 201, issued.text);
  return { consentId: issued.json.data.consent_id, cookie: cookieFrom(issued) };
}

async function submitResponse(input: {
  token: string;
  consentId: string;
  cookie: string;
  idempotencyKey: string;
  email?: string;
  name?: string | null;
  gender?: unknown;
  age?: unknown;
  answerText?: string;
}): Promise<Result> {
  return req(`/public/surveys/${input.token}/responses`, {
    cookie: input.cookie,
    idempotencyKey: input.idempotencyKey,
    body: {
      consent_id: input.consentId,
      answers: [{ question_code: 'Q01', text: input.answerText ?? 'Jawaban uji.' }],
      ...(input.email === undefined ? {} : { respondent_email: input.email }),
      respondent_name: input.name === null ? undefined : input.name ?? 'Peserta Uji',
      respondent_gender: input.gender,
      respondent_age: input.age,
    },
  });
}

async function scalar<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows[0] as T | undefined;
  } finally {
    await client.end();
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
  const login = await req('/auth/login', { body: { email: 'creator.a@svara.local', password: 'SvaraDemo123!' } });
  assert.equal(login.status, 200, login.text);
  cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
});

after(async () => {
  if (server) {
    const closed = Promise.withResolvers<void>();
    server.close((error) => error ? closed.reject(error) : closed.resolve());
    server.closeAllConnections();
    await closed.promise;
  }
  await closeTestDatabase();
});

test('submit publik menolak email kosong/tidak valid dan menormalisasi email valid', async () => {
  const survey = await createPublishedSurvey('Uji email responden');

  const missingConsent = await consentFor(survey.token, 'missing');
  const missing = await submitResponse({
    token: survey.token,
    consentId: missingConsent.consentId,
    cookie: missingConsent.cookie,
    idempotencyKey: 'email-missing-0001',
  });
  assert.equal(missing.status, 422, missing.text);
  assert.equal(missing.json.code, 'respondent_email_required');

  const invalidConsent = await consentFor(survey.token, 'invalid');
  const invalid = await submitResponse({
    token: survey.token,
    consentId: invalidConsent.consentId,
    cookie: invalidConsent.cookie,
    idempotencyKey: 'email-invalid-0001',
    email: 'bukan-email',
  });
  assert.equal(invalid.status, 422, invalid.text);
  assert.equal(invalid.json.code, 'respondent_email_invalid');

  const crlfConsent = await consentFor(survey.token, 'crlf');
  const crlf = await submitResponse({
    token: survey.token,
    consentId: crlfConsent.consentId,
    cookie: crlfConsent.cookie,
    idempotencyKey: 'email-crlf-000001',
    email: 'responden@example.test\r\nBcc: lain@example.test',
  });
  assert.equal(crlf.status, 422, crlf.text);
  assert.equal(crlf.json.code, 'respondent_email_invalid');

  const validConsent = await consentFor(survey.token, 'valid');
  const valid = await submitResponse({
    token: survey.token,
    consentId: validConsent.consentId,
    cookie: validConsent.cookie,
    idempotencyKey: 'email-valid-000001',
    email: '  RESPONDEN+Uji@Example.TEST  ',
  });
  assert.equal(valid.status, 201, valid.text);
  const responseId = valid.json.data.response_id;
  const stored = await scalar<{ email: string | null }>(
    `SELECT p.email FROM respondents p JOIN responses r ON r.respondent_id = p.id WHERE r.id = $1`,
    [responseId],
  );
  assert.equal(stored?.email, 'responden+uji@example.test');
});

test('jawaban individual dan CSV memuat email responden sedangkan audit tidak', async () => {
  const survey = await createPublishedSurvey('Uji tampilan email responden');
  const consent = await consentFor(survey.token, 'csv');
  const submitted = await submitResponse({
    token: survey.token,
    consentId: consent.consentId,
    cookie: consent.cookie,
    idempotencyKey: 'email-visible-00001',
    email: 'Peserta.CSV@Example.Test',
  });
  assert.equal(submitted.status, 201, submitted.text);
  const responseId = submitted.json.data.response_id;

  const individual = await req(`/surveys/${survey.surveyId}/responses`, { cookie });
  assert.equal(individual.status, 200, individual.text);
  const row = individual.json.data.find((item: any) => item.id === responseId);
  assert.ok(row, 'baris respons harus ada');
  assert.equal(row.respondent_email, 'peserta.csv@example.test');

  await scalar(
    `INSERT INTO respondents (id, source, external_ref, email, created_at)
     VALUES ('p_legacy_null', 'public_link', NULL, NULL, '2026-01-01T00:00:00Z') ON CONFLICT (id) DO NOTHING`,
  );
  const legacy = await scalar<{ email: string | null }>('SELECT email FROM respondents WHERE id = $1', ['p_legacy_null']);
  assert.equal(legacy?.email, null, 'data responden lama tetap kompatibel null');

  const exported = await req(`/surveys/${survey.surveyId}/export?recipient=Uji%20email&purpose=Verifikasi%20produk`, { cookie });
  assert.equal(exported.status, 200, exported.text);
  const lines = exported.text.replace(/^\uFEFF/u, '').trim().split(/\r?\n/u);
  const header = lines[0]!.split(',');
  assert.equal(header[2], 'respondent_email');
  assert.ok(lines.some((line) => line.includes('peserta.csv@example.test')), exported.text);

  const audits = await scalar<{ rows: Array<{ metadata: string | null; object: string }> }>(
    `SELECT COALESCE(json_agg(json_build_object('metadata', metadata, 'object', object)), '[]'::json) AS rows
       FROM audit_logs WHERE object LIKE $1`,
    [`${survey.surveyId}%`],
  );
  const serialized = JSON.stringify(audits?.rows ?? []);
  assert.equal(serialized.includes('peserta.csv@example.test'), false, 'audit tidak boleh memuat email responden');
});

test('batas nama, usia, dan opsi jenis kelamin sama di klien dan server', () => {
  assert.equal(clientIdentity.RESPONDENT_NAME_MAX, serverIdentity.RESPONDENT_NAME_MAX);
  assert.equal(clientIdentity.RESPONDENT_AGE_MIN, serverIdentity.RESPONDENT_AGE_MIN);
  assert.equal(clientIdentity.RESPONDENT_AGE_MAX, serverIdentity.RESPONDENT_AGE_MAX);
  assert.deepEqual(clientIdentity.RESPONDENT_GENDER_LABELS, serverIdentity.RESPONDENT_GENDER_LABELS);
});

test('identitas mengikuti versi terbit pada submit, jawaban individual, CSV, dan kodebook', async () => {
  const { surveyId, token, versionId, payload } = await createPublishedSurvey('Uji identitas berversi', true);
  const createDraft = await req(`/surveys/${surveyId}`, {
    cookie, method: 'PUT', body: { ...payload, identity_gender_enabled: false, identity_age_enabled: false },
  });
  const versions = data<SurveyDetail>(createDraft).versions;
  assert.equal(versions.length, 2);
  assert.equal(versions.find((v) => v.id === versionId)?.identity_gender_enabled, true);
  const draft = versions.find((v) => v.status === 'draft');
  assert.ok(draft);
  assert.equal(draft.identity_age_enabled, false);
  const intro = data<PublicContextData>(await req(`/public/surveys/${token}`));
  assert.equal(intro.version.identity_age_enabled, true);
  const first = await consentFor(token, 'identity-active');
  const form = data<PublicContextData>(await req(`/public/surveys/${token}/form?consent_id=${first.consentId}`, { cookie: first.cookie }));
  assert.equal(form.version.identity_gender_enabled, true);
  assert.equal(form.version.identity_age_enabled, true);
  const input = { token, ...first, email: 'identitas@example.test', idempotencyKey: 'identitas-aktif-1' };

  for (const [fields, code] of [
    [{ name: null }, 'respondent_name_required'],
    [{ name: '  ' }, 'respondent_name_required'],
    [{ name: 'p'.repeat(121) }, 'respondent_name_invalid'],
    [{ name: 'A\u0000B' }, 'respondent_name_invalid'],
    [{ gender: 'constructor' }, 'respondent_gender_invalid'],
    [{ age: 2.5 }, 'respondent_age_invalid'],
    [{ age: 0 }, 'respondent_age_invalid'],
    [{ age: 121 }, 'respondent_age_invalid'],
    [{ age: '22' }, 'respondent_age_invalid'],
  ] as const) {
    const rejected = await submitResponse({ ...input, ...fields });
    assert.equal(rejected.status, 422, rejected.text);
    assert.equal(rejected.json.code, code);
  }

  const activeInput = { ...input, name: '  Ani Uji  ', gender: 'perempuan', age: 120 };
  const active = await submitResponse(activeInput);
  assert.equal(active.status, 201, active.text);
  const conflict = await submitResponse({ ...activeInput, age: 1 });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.json.code, 'idempotency_conflict');

  const optional = await submitResponse({ token, ...await consentFor(token, 'identity-optional'), email: input.email, idempotencyKey: 'identitas-opsional' });
  assert.equal(optional.status, 201, optional.text);
  const published = await req(`/surveys/${surveyId}/publish`, { cookie, method: 'POST' });
  assert.equal(published.status, 200, published.text);
  const replay = await submitResponse(activeInput);
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.data.response_id, active.json.data.response_id);
  const current = data<PublicContextData>(await req(`/public/surveys/${token}`));
  assert.equal(current.version.identity_gender_enabled, false);
  assert.equal(current.version.identity_age_enabled, false);
  const inactive = await submitResponse({
    token, ...await consentFor(token, 'identity-inactive'), email: input.email, idempotencyKey: 'identitas-nonaktif', gender: 'perempuan', age: 18,
  });
  assert.equal(inactive.status, 201, inactive.text);

  const rows = data<IndividualResponse[]>(await req(`/surveys/${surveyId}/responses`, { cookie }));
  const identityFor = (result: Result) => {
    const row = rows.find((item) => item.id === result.json.data.response_id);
    assert.ok(row);
    return [row.respondent_id, row.respondent_name, row.respondent_gender, row.respondent_age];
  };
  const [activeId, ...activeIdentity] = identityFor(active);
  const [optionalId, ...optionalIdentity] = identityFor(optional);
  const [inactiveId, ...inactiveIdentity] = identityFor(inactive);
  assert.deepEqual(activeIdentity, ['Ani Uji', 'perempuan', 120]);
  assert.deepEqual(optionalIdentity, ['Peserta Uji', null, null]);
  assert.deepEqual(inactiveIdentity, ['Peserta Uji', null, null]);
  assert.equal(new Set([activeId, optionalId, inactiveId]).size, 3);

  const exportBase = `/surveys/${surveyId}/export?recipient=QA&purpose=Verifikasi`;
  const csv = await req(exportBase, { cookie });
  assert.equal(csv.status, 200, csv.text);
  assert.match(csv.text, /respondent_email,respondent_name,respondent_gender,respondent_age,/u);
  assert.match(csv.text, /identitas@example\.test,Ani Uji,perempuan,120,/u);
  const csvV2 = await req(`${exportBase}&version=${draft.id}`, { cookie });
  assert.equal(csvV2.status, 200, csvV2.text);
  assert.match(csvV2.text, /respondent_email,respondent_name,survey_id,/u);
  const codebook = await req(`${exportBase}&format=codebook`, { cookie });
  assert.equal(codebook.status, 200, codebook.text);
  assert.match(codebook.text, /respondent_gender,Jenis kelamin,single_choice,0,Identitas responden,,,,perempuan,Perempuan,[^\r\n]+,1,false/u);
  const codebookV2 = await req(`${exportBase}&format=codebook&version=${draft.id}`, { cookie });
  assert.equal(codebookV2.status, 200, codebookV2.text);
  assert.match(codebookV2.text, /2,respondent_name,Nama,text,1,/u);
  assert.doesNotMatch(codebookV2.text, /respondent_(?:gender|age)/u);

  const restored = data<SurveyDetail>(await req(`/surveys/${surveyId}/versions/${versionId}/restore`, { cookie, method: 'POST' }));
  assert.equal(restored.versions.find((v) => v.status === 'draft')?.identity_gender_enabled, true);
  const duplicate = data<SurveyDetail>(await req(`/surveys/${surveyId}/duplicate`, { cookie, method: 'POST' }));
  assert.equal(duplicate.versions[0]?.identity_age_enabled, true);
});

test('persetujuan lama tidak membuka kolom identitas yang baru diaktifkan', async () => {
  const { surveyId, token, payload } = await createPublishedSurvey('Uji perubahan pemberitahuan identitas');
  const consent = await consentFor(token, 'identity-before-publish');
  data(await req(`/surveys/${surveyId}`, { cookie, method: 'PUT', body: { ...payload, identity_age_enabled: true } }));
  data(await req(`/surveys/${surveyId}/publish`, { cookie, method: 'POST' }));
  const form = await req(`/public/surveys/${token}/form?consent_id=${consent.consentId}`, { cookie: consent.cookie });
  assert.equal(form.status, 409, form.text);
  assert.equal(form.json.code, 'consent_renewal_required');
  const submit = await submitResponse({ token, ...consent, email: 'renewal@example.test', age: 18, idempotencyKey: 'identity-consent-renewal' });
  assert.equal(submit.status, 409, submit.text);
  assert.equal(submit.json.code, 'consent_renewal_required');
});

test('retry kiriman sebelum migrasi tetap mengembalikan bukti tanpa menulis nama', async () => {
  const { token } = await createPublishedSurvey('Uji bukti kiriman lama');
  const consent = await consentFor(token, 'legacy-retry');
  const input = { token, ...consent, email: 'legacy-retry@example.test', idempotencyKey: 'identity-legacy-retry' };
  const submitted = await submitResponse(input);
  assert.equal(submitted.status, 201, submitted.text);
  const responseId = submitted.json.data.response_id;
  const hash = payloadHash({
    consent_id: consent.consentId,
    respondent_email: input.email,
    answers: [{ code: 'Q01', option_id: null, text: 'Jawaban uji.', skipped: false }],
  });
  await scalar('UPDATE submission_attempts SET payload_hash = $1 WHERE response_id = $2', [hash, responseId]);
  await scalar('UPDATE respondents SET name = NULL WHERE id = (SELECT respondent_id FROM responses WHERE id = $1)', [responseId]);
  const retry = await submitResponse({ ...input, name: null });
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.json.data.response_id, responseId);
  const legacy = await scalar<{ name: string | null }>('SELECT name FROM respondents WHERE id = (SELECT respondent_id FROM responses WHERE id = $1)', [responseId]);
  assert.equal(legacy?.name, null);
});

test('retry idempoten memperlakukan email sebagai bagian payload yang sama', async () => {
  const survey = await createPublishedSurvey('Uji retry email responden');
  const consent = await consentFor(survey.token, 'retry');
  const body = {
    token: survey.token,
    consentId: consent.consentId,
    cookie: consent.cookie,
    idempotencyKey: 'email-retry-000001',
    email: 'retry@example.test',
  };
  const first = await submitResponse(body);
  assert.equal(first.status, 201, first.text);
  const replay = await submitResponse(body);
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.data.response_id, first.json.data.response_id);

  const conflict = await submitResponse({ ...body, email: 'lain@example.test' });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.json.code, 'idempotency_conflict');
});

test('retensi menghapus respondent email yatim bersama respons yang dipurge', async () => {
  const survey = await createPublishedSurvey('Uji retensi email responden');
  const consent = await consentFor(survey.token, 'retention');
  const submitted = await submitResponse({
    token: survey.token,
    consentId: consent.consentId,
    cookie: consent.cookie,
    idempotencyKey: 'email-retention-001',
    email: 'retensi@example.test',
  });
  assert.equal(submitted.status, 201, submitted.text);
  const responseId = submitted.json.data.response_id;
  const row = await scalar<{ respondent_id: string }>('SELECT respondent_id FROM responses WHERE id = $1', [responseId]);
  assert.ok(row?.respondent_id);
  await scalar('UPDATE responses SET submitted_at = $1 WHERE id = $2', ['2020-01-01T00:00:00Z', responseId]);
  await scalar("UPDATE platform_profile SET retention_days = 1 WHERE id = 'platform'");

  const { purgeExpiredResponses } = await import('../retention.ts');
  const result = await purgeExpiredResponses({ dryRun: false, now: new Date('2026-01-03T00:00:00Z') });
  assert.ok(result.scopes.some((scope) => scope.responses > 0), 'retensi harus mempurge respons uji');

  const responseLeft = await scalar<{ id: string }>('SELECT id FROM responses WHERE id = $1', [responseId]);
  const respondentLeft = await scalar<{ id: string; email: string | null }>('SELECT id, email FROM respondents WHERE id = $1', [row.respondent_id]);
  assert.equal(responseLeft, undefined);
  assert.equal(respondentLeft, undefined, 'respondent yang hanya terkait respons purge tidak boleh tersisa membawa email');
});
