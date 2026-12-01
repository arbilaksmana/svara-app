import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all, get, run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';

/**
 * Kontrak final GET /integration/v1/survey-data (schema_version 2): baris long per pertanyaan,
 * teks bebas ikut sebagai `value` string, dan tidak ada penanda simulasi pada respons/event baca.
 */
process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const TOKEN_ORG = 'contract-org-token-0123456789abcdefghijklmn';
const TOKEN_SURVEY = 'contract-survey-token-0123456789abcdefghij';
const TOKEN_OUTSIDE = 'contract-outside-token-0123456789abcdefgh';
const CONSUMER_ORG = 'modul-15-contract';
const FREE_TEXT_1 = 'Perlu panduan singkat.';
const FREE_TEXT_2 = 'Koneksi lambat.';

interface Result {
  status: number;
  json: Record<string, unknown>;
  text: string;
}

interface SurveyDataRow {
  response_id: string;
  respondent_id: string;
  submitted_at: string;
  assignment_id: string | null;
  version_id: string;
  question_code: string;
  value: number | string | null;
  option_id: string | null;
  skipped: boolean;
}

const FINAL_COLUMNS = [
  'response_id',
  'respondent_id',
  'submitted_at',
  'assignment_id',
  'version_id',
  'question_code',
  'value',
  'option_id',
  'skipped',
];

let server: Server;
let base: string;

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function insertScope(token: string, consumer: string, scope: { organizationId?: string; surveyId?: string }): Promise<void> {
  await run(
    `INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, created_at, consumer)
     VALUES (?, ?, ?, ?, ?)`,
    tokenHash(token),
    scope.organizationId ?? null,
    scope.surveyId ?? null,
    new Date().toISOString(),
    consumer,
  );
}

async function request(path: string, token: string): Promise<Result> {
  const response = await fetch(`${base}${path}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { status: response.status, json, text };
}

function rows(body: Record<string, unknown>): SurveyDataRow[] {
  assert.ok(Array.isArray(body.data), `data harus array: ${JSON.stringify(body)}`);
  return body.data as SurveyDataRow[];
}

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort();
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  await insertScope(TOKEN_ORG, CONSUMER_ORG, { organizationId: 'org_smk' });
  await insertScope(TOKEN_SURVEY, 'modul-15-survey-scope', { surveyId: 's_demo1' });
  await insertScope(TOKEN_OUTSIDE, 'modul-15-outside', { organizationId: 'org_perpus' });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  if (server) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    await promise;
  }
  await closeTestDatabase();
});

test('kontrak final: long per pertanyaan, teks bebas masuk, dan tidak ada label simulasi', async () => {
  const result = await request('/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500', TOKEN_ORG);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.json.schema_version, 2);
  assert.ok(!('simulated' in result.json), 'respons final tidak memakai field simulated');
  assert.ok(!('label' in result.json), 'respons final tidak memakai label simulasi');
  assert.equal(result.json.free_text_included, true);
  assert.deepEqual(result.json.columns, FINAL_COLUMNS);
  assert.deepEqual(sortedKeys(result.json), [
    'collection_modes',
    'columns',
    'data',
    'free_text_included',
    'identity_sources',
    'pagination',
    'schema_version',
    'survey_id',
    'survey_version',
    'survey_version_status',
  ]);

  const pagination = result.json.pagination as { limit: number; offset: number; total: number };
  assert.equal(pagination.limit, 500);
  assert.equal(pagination.offset, 0);
  assert.equal(pagination.total, 15, 'lima respons seed × tiga pertanyaan menghasilkan 15 baris long');
  const data = rows(result.json);
  assert.equal(data.length, 15);
  assert.ok(data.every((row) => sortedKeys(row).join('|') === FINAL_COLUMNS.slice().sort().join('|')), 'setiap baris memakai shape persis');

  const firstResponseRows = data.filter((row) => row.response_id === 'r_demo01');
  assert.equal(firstResponseRows.length, 3);
  const ad01 = firstResponseRows.find((row) => row.question_code === 'AD01');
  assert.ok(ad01);
  assert.equal(ad01.value, 4);
  assert.equal(ad01.option_id, 'q_ad01_opt4');
  assert.equal(ad01.skipped, false);
  assert.equal(ad01.version_id, 'v_demo1_1');

  const textRows = data.filter((row) => row.question_code === 'K02');
  assert.equal(textRows.length, 5);
  assert.ok(textRows.some((row) => row.value === FREE_TEXT_1), 'teks bebas pertama tersedia sebagai value string');
  assert.ok(textRows.some((row) => row.value === FREE_TEXT_2), 'teks bebas kedua tersedia sebagai value string');
  assert.ok(textRows.some((row) => row.value === null && row.skipped === true && row.option_id === null), 'teks kosong tetap terwakili sebagai baris skipped');
  assert.ok(textRows.every((row) => !('text' in row)), 'kontrak v2 memakai value union, bukan field text terpisah');

  const audit = await get<{ actor: string; outcome: string; object: string }>(
    "SELECT actor, outcome, object FROM audit_logs WHERE action = 'Ambil data survei' AND object = 's_demo1 · v1' ORDER BY at DESC LIMIT 1",
  );
  assert.equal(audit?.actor, CONSUMER_ORG);
  assert.equal(audit?.outcome, 'berhasil');

  const event = await get<{ simulated: number; type: string; payload: string }>(
    "SELECT simulated, type, payload FROM integration_events WHERE type = 'survey-data.read' ORDER BY at DESC, id DESC LIMIT 1",
  );
  assert.equal(event?.simulated, 0, 'event pembacaan integrasi nyata tidak lagi simulated');
  const payload = JSON.parse(event?.payload ?? '{}') as { rows?: number; survey_id?: string; version_id?: string };
  assert.equal(payload.survey_id, 's_demo1');
  assert.equal(payload.version_id, 'v_demo1_1');
  assert.equal(payload.rows, 15);

  const outbound = await get<{ simulated: number }>(
    "SELECT simulated FROM integration_events WHERE type = 'survey.submitted' ORDER BY at DESC, id DESC LIMIT 1",
  );
  assert.equal(outbound?.simulated, 1, 'event outbound Modul 13 tetap simulasi');
});

test('kontrak final: teks bebas tidak bocor lintas scope dan 404 tak terbedakan', async () => {
  const inScope = await request('/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500', TOKEN_SURVEY);
  assert.equal(inScope.status, 200, inScope.text);
  assert.ok(inScope.text.includes(FREE_TEXT_1), 'token bercakupan survei membaca teks bebas');

  for (const [token, path, label] of [
    [TOKEN_OUTSIDE, '/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500', 'token organisasi lain'],
    [TOKEN_SURVEY, '/integration/v1/survey-data?survey_id=s_demo2&version=1&limit=500', 'token survei lintas survei'],
  ] as const) {
    const denied = await request(path, token);
    assert.equal(denied.status, 404, `${label}: ${denied.text}`);
    assert.equal(denied.json.code, 'not_found');
    assert.ok(!denied.text.includes(FREE_TEXT_1) && !denied.text.includes(FREE_TEXT_2), `${label} tidak membocorkan teks bebas`);
    const missing = await request('/integration/v1/survey-data?survey_id=s_contract_missing&version=1', token);
    assert.equal(missing.status, 404, missing.text);
    assert.deepEqual(denied.json, missing.json, `${label} tidak dapat membedakan lintas scope dari survei tidak ada`);
  }

  const audits = await all<{ metadata: string | null; object: string }>(
    "SELECT metadata, object FROM audit_logs WHERE action IN ('Ambil data survei', 'Akses integrasi di luar cakupan')",
  );
  assert.ok(!JSON.stringify(audits).includes(FREE_TEXT_1), 'audit tidak menyalin jawaban teks bebas');
});

test('kontrak final: paginasi dihitung per baris jawaban long', async () => {
  const first = await request('/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=4&offset=0', TOKEN_ORG);
  assert.equal(first.status, 200, first.text);
  assert.equal((first.json.pagination as { total: number }).total, 15);
  assert.equal(rows(first.json).length, 4);

  const second = await request('/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=4&offset=4', TOKEN_ORG);
  assert.equal(second.status, 200, second.text);
  assert.equal(rows(second.json).length, 4);
  assert.notDeepEqual(
    rows(second.json).map((row) => [row.response_id, row.question_code]),
    rows(first.json).map((row) => [row.response_id, row.question_code]),
    'offset berpindah pada baris jawaban, bukan hanya mengulang respons yang sama',
  );

  const beyond = await request('/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=4&offset=15', TOKEN_ORG);
  assert.equal(beyond.status, 200, beyond.text);
  assert.equal((beyond.json.pagination as { total: number }).total, 15);
  assert.equal(rows(beyond.json).length, 0);
});
