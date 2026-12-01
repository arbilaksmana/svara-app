import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all, get, run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import { resetRateLimits } from '../security.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const TOKEN_ORG = 'sec12-org-consumer-token-0123456789abcdef';
const TOKEN_SURVEY = 'sec12-survey-consumer-token-0123456789ab';
const TOKEN_RATE = 'sec12-rate-consumer-token-0123456789abcde';
const TOKEN_ENV_ONLY = 'sec12-env-only-token-0123456789abcdefghij';
const CONSUMER_ORG = 'modul-15-paud';
const CONSUMER_SURVEY = 'modul-13-becraft';
const CONSUMER_RATE = 'modul-15-rate';
const SURVEY_B_VERSION = 'v_sec12_demo3_published';

let server: Server;
let base: string;

interface Result {
  status: number;
  json: Record<string, unknown>;
  text: string;
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function request(path: string, token: string | null): Promise<Result> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${path}`, { headers });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { status: response.status, json, text };
}

function surveyDataPath(surveyId: string, version = '1'): string {
  return `/integration/v1/survey-data?survey_id=${encodeURIComponent(surveyId)}&version=${encodeURIComponent(version)}`;
}

async function insertTokenScope(token: string, consumer: string, scope: { organizationId?: string; surveyId?: string; expiresAt?: string | null }): Promise<void> {
  await run(
    `INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, expires_at, created_at, consumer)
     VALUES (?, ?, ?, ?, ?, ?)`,
    tokenHash(token),
    scope.organizationId ?? null,
    scope.surveyId ?? null,
    scope.expiresAt ?? null,
    new Date().toISOString(),
    consumer,
  );
}

async function runIssueScript(args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/scripts/integration-issue.ts', ...args], {
    env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  const [status] = (await once(child, 'exit')) as [number | null];
  return { status, stdout, stderr };
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  await run(
    `INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at)
     VALUES (?, 's_demo3', 1, 'published', '1.0', '2026-11-21T00:00:00Z')`,
    SURVEY_B_VERSION,
  );
  await insertTokenScope(TOKEN_ORG, CONSUMER_ORG, { organizationId: 'org_smk' });
  await insertTokenScope(TOKEN_SURVEY, CONSUMER_SURVEY, { surveyId: 's_demo3' });
  await insertTokenScope(TOKEN_RATE, CONSUMER_RATE, { organizationId: 'org_smk' });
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

test('SEC-12: dua consumer hanya membaca cakupannya; lintas cakupan sama dengan survei tidak ada', async () => {
  const ownOrg = await request(surveyDataPath('s_demo1'), TOKEN_ORG);
  assert.equal(ownOrg.status, 200, ownOrg.text);
  const ownSurvey = await request(surveyDataPath('s_demo3', SURVEY_B_VERSION), TOKEN_SURVEY);
  assert.equal(ownSurvey.status, 200, ownSurvey.text);

  const crossOrg = await request(surveyDataPath('s_demo3', SURVEY_B_VERSION), TOKEN_ORG);
  assert.equal(crossOrg.status, 404, crossOrg.text);
  const missingForOrg = await request(surveyDataPath('s_sec12_missing'), TOKEN_ORG);
  assert.equal(missingForOrg.status, 404, missingForOrg.text);
  assert.deepEqual(crossOrg.json, missingForOrg.json, 'token organisasi tidak boleh membedakan lintas scope dari tidak ada');

  const crossSurvey = await request(surveyDataPath('s_demo1'), TOKEN_SURVEY);
  assert.equal(crossSurvey.status, 404, crossSurvey.text);
  const missingForSurvey = await request(surveyDataPath('s_sec12_missing'), TOKEN_SURVEY);
  assert.equal(missingForSurvey.status, 404, missingForSurvey.text);
  assert.deepEqual(crossSurvey.json, missingForSurvey.json, 'token survei tidak boleh membedakan lintas scope dari tidak ada');
});

test('SEC-12: token absen dan tak dikenal 401 dengan respons yang sama, teraudit tanpa material token', async () => {
  const absent = await request(surveyDataPath('s_demo1'), null);
  const unknownToken = 'sec12-unknown-token-0123456789abcdefgh';
  const unknown = await request(surveyDataPath('s_demo1'), unknownToken);
  assert.equal(absent.status, 401, absent.text);
  assert.equal(unknown.status, 401, unknown.text);
  assert.deepEqual(unknown.json, absent.json);
  assert.equal(unknown.json.code, 'unauthenticated_service');

  const audits = await all<{ actor: string; outcome: string; metadata: string | null }>(
    "SELECT actor, outcome, metadata FROM audit_logs WHERE action = 'Kredensial integrasi tidak dikenal'",
  );
  assert.equal(audits.length, 2);
  assert.ok(audits.every((audit) => audit.actor === 'integrasi-tak-dikenal' && audit.outcome === 'ditolak'));
  assert.ok(!JSON.stringify(audits).includes(unknownToken), 'audit tidak boleh memuat token mentah');
  assert.ok(!JSON.stringify(audits).includes(tokenHash(unknownToken)), 'audit tidak boleh memuat hash token');
});

test('SEC-12: token kedaluwarsa ditolak dan audit memakai consumer baris token', async () => {
  const expiredToken = 'sec12-expired-token-0123456789abcdefghij';
  await insertTokenScope(expiredToken, 'modul-15-kedaluwarsa', {
    organizationId: 'org_smk',
    expiresAt: '2020-01-01T00:00:00.000Z',
  });
  const expired = await request(surveyDataPath('s_demo1'), expiredToken);
  assert.equal(expired.status, 403, expired.text);
  assert.equal(expired.json.code, 'forbidden_service_scope');

  const audit = await get<{ actor: string; outcome: string; organization_id: string | null }>(
    "SELECT actor, outcome, organization_id FROM audit_logs WHERE action = 'Kredensial integrasi kedaluwarsa' ORDER BY at DESC LIMIT 1",
  );
  assert.equal(audit?.actor, 'modul-15-kedaluwarsa');
  assert.equal(audit?.outcome, 'ditolak');
  assert.equal(audit?.organization_id, 'org_smk');
  assert.ok(!JSON.stringify(audit).includes(expiredToken));
  assert.ok(!JSON.stringify(audit).includes(tokenHash(expiredToken)));
});

test('SEC-12: audit sukses dan lintas cakupan memuat consumer yang benar', async () => {
  const successOrg = await request(surveyDataPath('s_demo1'), TOKEN_ORG);
  assert.equal(successOrg.status, 200, successOrg.text);
  const successSurvey = await request(surveyDataPath('s_demo3', SURVEY_B_VERSION), TOKEN_SURVEY);
  assert.equal(successSurvey.status, 200, successSurvey.text);
  await request(surveyDataPath('s_demo3', SURVEY_B_VERSION), TOKEN_ORG);
  await request(surveyDataPath('s_demo1'), TOKEN_SURVEY);

  const successAudits = await all<{ actor: string; object: string; outcome: string }>(
    "SELECT actor, object, outcome FROM audit_logs WHERE action = 'Ambil data survei' AND object IN (?, ?)",
    's_demo1 · v1',
    's_demo3 · v1',
  );
  assert.ok(successAudits.some((audit) => audit.actor === CONSUMER_ORG && audit.object === 's_demo1 · v1' && audit.outcome === 'berhasil'));
  assert.ok(successAudits.some((audit) => audit.actor === CONSUMER_SURVEY && audit.object === 's_demo3 · v1' && audit.outcome === 'berhasil'));

  const denialAudits = await all<{ actor: string; object: string; outcome: string }>(
    "SELECT actor, object, outcome FROM audit_logs WHERE action = 'Akses integrasi di luar cakupan'",
  );
  assert.ok(denialAudits.some((audit) => audit.actor === CONSUMER_ORG && audit.object === 's_demo3' && audit.outcome === 'ditolak'));
  assert.ok(denialAudits.some((audit) => audit.actor === CONSUMER_SURVEY && audit.object === 's_demo1' && audit.outcome === 'ditolak'));
  assert.ok(!JSON.stringify(denialAudits).includes(TOKEN_ORG));
  assert.ok(!JSON.stringify(denialAudits).includes(tokenHash(TOKEN_ORG)));
});

test('SEC-12: endpoint baca ke-121 per token ditolak 429', async () => {
  resetRateLimits();
  const path = '/integration/v1/surveys/s_demo1/assignments/a_demo01';
  for (let i = 0; i < 120; i += 1) {
    const result = await request(path, TOKEN_RATE);
    assert.equal(result.status, 200, `permintaan ke-${i + 1}: ${result.text}`);
  }
  const limited = await request(path, TOKEN_RATE);
  assert.equal(limited.status, 429, limited.text);
  assert.equal(limited.json.code, 'rate_limited');
});

test('SEC-12: INTEGRATION_TOKEN tanpa baris tabel tidak memberi akses', async () => {
  const previous = process.env.INTEGRATION_TOKEN;
  process.env.INTEGRATION_TOKEN = TOKEN_ENV_ONLY;
  try {
    const result = await request(surveyDataPath('s_demo1'), TOKEN_ENV_ONLY);
    assert.equal(result.status, 401, result.text);
    assert.equal(result.json.code, 'unauthenticated_service');
    assert.equal(await get('SELECT token_hash FROM integration_token_scopes WHERE token_hash = ?', tokenHash(TOKEN_ENV_ONLY)), undefined);
  } finally {
    if (previous === undefined) delete process.env.INTEGRATION_TOKEN;
    else process.env.INTEGRATION_TOKEN = previous;
  }
});

test('SEC-12: migration consumer menolak nama kosong atau hanya spasi', async () => {
  await assert.rejects(
    run(
      `INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, consumer)
       VALUES (?, 'org_smk', NULL, '   ')`,
      'a'.repeat(64),
    ),
    (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '23514',
  );
});

test('SEC-12: script integration:issue menerbitkan token per consumer dan hanya menyimpan hash', async () => {
  const result = await runIssueScript([
    '--consumer',
    'modul-15-script',
    '--organization',
    'org_smk',
    '--expires',
    '2099-01-01T00:00:00Z',
  ]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /TIDAK DISIMPAN/);
  const token = /^[A-Za-z0-9_-]{43}$/m.exec(result.stdout)?.[0];
  assert.ok(token, `token mentah tidak ditemukan pada output:\n${result.stdout}`);

  const row = await get<{
    token_hash: string;
    organization_id: string | null;
    survey_id: string | null;
    expires_at: string | null;
    consumer: string | null;
  }>(
    'SELECT token_hash, organization_id, survey_id, expires_at, consumer FROM integration_token_scopes WHERE token_hash = ?',
    tokenHash(token),
  );
  assert.ok(row, 'hash token harus tersimpan');
  assert.notEqual(row.token_hash, token);
  assert.equal(row.organization_id, 'org_smk');
  assert.equal(row.survey_id, null);
  assert.equal(row.expires_at, '2099-01-01T00:00:00.000Z');
  assert.equal(row.consumer, 'modul-15-script');

  const readable = await request(surveyDataPath('s_demo1'), token);
  assert.equal(readable.status, 200, readable.text);
});

test('SEC-12: script integration:issue menolak placeholder dan turunannya', async () => {
  const { integrationTokenPlaceholderProblem } = await import('../scripts/integration-issue.ts');
  assert.match(integrationTokenPlaceholderProblem('ubah-token-integrasi-lokal') ?? '', /nilai contoh/);
  assert.match(integrationTokenPlaceholderProblem('Ubah-Token-Integrasi-Lokal-cadangan') ?? '', /nilai contoh/);
  assert.equal(integrationTokenPlaceholderProblem('token-acak-kriptografis'), null);
});
