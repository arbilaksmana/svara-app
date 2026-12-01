import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const TOKEN_ORG = 'v1-discovery-org-token-0123456789abcdef';
const TOKEN_SURVEY = 'v1-discovery-survey-token-0123456789ab';
const TOKEN_OUTSIDE = 'v1-discovery-outside-token-0123456789';

interface Result {
  status: number;
  json: Record<string, unknown>;
  text: string;
}

interface DiscoveryRow {
  id: string;
  title: string;
  status: string;
  active_version_id: string | null;
  active_version_number: number | null;
}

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

async function request(path: string, options: { method?: string; body?: unknown; token?: string | null } = {}): Promise<Result> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token !== null) headers.Authorization = `Bearer ${options.token ?? TOKEN_ORG}`;
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

function discoveryRows(body: Record<string, unknown>): DiscoveryRow[] {
  assert.ok(Array.isArray(body.data), `data harus array: ${JSON.stringify(body)}`);
  return body.data as DiscoveryRow[];
}

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort();
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  await insertScope(TOKEN_ORG, 'modul-13-discovery-org', { organizationId: 'org_smk' });
  await insertScope(TOKEN_SURVEY, 'modul-13-discovery-survey', { surveyId: 's_demo1' });
  await insertScope(TOKEN_OUTSIDE, 'modul-13-discovery-outside', { organizationId: 'org_perpus' });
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

test('discovery /integration/v1/surveys membatasi daftar persis pada cakupan token', async () => {
  const org = await request('/integration/v1/surveys', { token: TOKEN_ORG });
  assert.equal(org.status, 200, org.text);
  const orgRows = discoveryRows(org.json);
  assert.deepEqual(orgRows.map((row) => row.id), ['s_demo4', 's_demo2', 's_demo1']);
  assert.ok(!orgRows.some((row) => row.id === 's_demo3'), 'survei organisasi lain tidak terlihat');
  for (const row of orgRows) {
    assert.deepEqual(sortedKeys(row), ['active_version_id', 'active_version_number', 'id', 'status', 'title']);
  }
  const demo1 = orgRows.find((row) => row.id === 's_demo1');
  assert.equal(demo1?.title, 'Pengalaman penggunaan alat bantu tugas');
  assert.equal(demo1?.status, 'published');
  assert.equal(demo1?.active_version_id, 'v_demo1_1');
  assert.equal(demo1?.active_version_number, 1);
  const archived = orgRows.find((row) => row.id === 's_demo4');
  assert.equal(archived?.status, 'archived');
  assert.equal(archived?.active_version_id, null);
  assert.equal(archived?.active_version_number, null);

  const surveyScoped = await request('/integration/v1/surveys', { token: TOKEN_SURVEY });
  assert.equal(surveyScoped.status, 200, surveyScoped.text);
  assert.deepEqual(discoveryRows(surveyScoped.json).map((row) => row.id), ['s_demo1']);

  const outside = await request('/integration/v1/surveys', { token: TOKEN_OUTSIDE });
  assert.equal(outside.status, 200, outside.text);
  assert.deepEqual(discoveryRows(outside.json).map((row) => row.id), ['s_demo3']);
  assert.ok(!discoveryRows(outside.json).some((row) => row.id === 's_demo1'), 'survei di luar scope org tidak terlihat');
});

test('seluruh endpoint integrasi bekerja di bawah /integration/v1', async () => {
  const created = await request('/integration/v1/surveys/s_demo2/invitations', {
    method: 'POST',
    body: { participant_ref: 'v1-peserta-001', label: 'Kelas V1 · 01' },
  });
  assert.equal(created.status, 201, created.text);
  const createdData = created.json.data as { assignment_id?: unknown; invitation_id?: unknown };
  assert.equal(typeof createdData.assignment_id, 'string');
  assert.equal(typeof createdData.invitation_id, 'string');
  const assignmentId = createdData.assignment_id as string;

  const reissued = await request(`/integration/v1/assignments/${assignmentId}/invitations`, {
    method: 'POST',
    body: {},
  });
  assert.equal(reissued.status, 201, reissued.text);
  const reissuedData = reissued.json.data as { assignment_id?: unknown; invitation_id?: unknown };
  assert.equal(reissuedData.assignment_id, assignmentId);
  assert.notEqual(reissuedData.invitation_id, createdData.invitation_id);

  const status = await request(`/integration/v1/surveys/s_demo2/assignments/${assignmentId}`);
  assert.equal(status.status, 200, status.text);
  const statusData = status.json.data as { assignment_id?: unknown; invitation_status?: unknown; submitted?: unknown };
  assert.equal(statusData.assignment_id, assignmentId);
  assert.equal(statusData.invitation_status, 'active');
  assert.equal(statusData.submitted, false);

  const surveyData = await request(`/integration/v1/survey-data?survey_id=s_demo2&assignment_id=${assignmentId}`);
  assert.equal(surveyData.status, 200, surveyData.text);
  assert.equal(surveyData.json.schema_version, 2);
  assert.deepEqual(surveyData.json.data, []);
});

test('endpoint integrasi lama tanpa v1 dipensiunkan sebagai 404', async () => {
  const paths = [
    { method: 'POST', path: '/integration/surveys/s_demo2/invitations', body: { participant_ref: 'legacy-1', label: 'Legacy' } },
    { method: 'POST', path: '/integration/assignments/a_demo01/invitations', body: {} },
    { method: 'GET', path: '/integration/surveys/s_demo1/assignments/a_demo01' },
    { method: 'GET', path: '/integration/survey-data?survey_id=s_demo1&version=1' },
  ] as const;
  for (const entry of paths) {
    const result = await request(entry.path, { method: entry.method, body: 'body' in entry ? entry.body : undefined });
    assert.equal(result.status, 404, `${entry.path}: ${result.text}`);
    assert.equal(result.json.code, 'not_found');
    assert.equal(result.json.error, 'Endpoint tidak ditemukan.');
  }
});

test('dokumentasi integrasi mencatat partner preview, discovery, dan pensiun endpoint lama', () => {
  const doc = readFileSync(new URL('../../docs/integration-api.md', import.meta.url), 'utf8');
  assert.match(doc, /Partner preview — kontrak `\/integration\/v1` stabil, endpoint lain dapat berubah/);
  assert.match(doc, /dipensiunkan\*\*, bukan dipertahankan sebagai alias/);
  assert.match(doc, /GET \/integration\/v1\/surveys`, `GET \/integration\/v1\/survey-data/);
  for (const path of [
    '/api/v1/integration/v1/surveys',
    '/api/v1/integration/v1/surveys/{survey_id}/invitations',
    '/api/v1/integration/v1/assignments/{assignment_id}/invitations',
    '/api/v1/integration/v1/surveys/{survey_id}/assignments/{assignment_id}',
    '/api/v1/integration/v1/survey-data',
  ]) {
    assert.ok(doc.includes(path), `dokumentasi harus memuat ${path}`);
  }
  assert.match(doc, /Kredensial tidak diterbitkan self-service/);
});
