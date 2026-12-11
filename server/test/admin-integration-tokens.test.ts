import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all, get, nowIso, run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const ADMIN_EMAIL = 'admin@svara.local';
const CREATOR_EMAIL = 'creator.a@svara.local';
const PASSWORD = 'SvaraDemo123!';
const ORG_ID = 'org_smk';
const ORG_NAME = 'SMK Nusantara (contoh)';
const SURVEY_ID = 's_demo1';
const SURVEY_TITLE = 'Pengalaman penggunaan alat bantu tugas';

let server: Server;
let base: string;

interface Result {
  status: number;
  json: Record<string, unknown>;
  text: string;
  headers: Headers;
}

interface Credential {
  id: string;
  consumer: string;
  organization_id: string | null;
  survey_id: string | null;
  organization_name: string | null;
  survey_title: string | null;
  scope_type: 'organization' | 'survey';
  scope_id: string;
  scope_name: string;
  expires_at: string | null;
  created_at: string | null;
  revoked_at: string | null;
  status: 'active' | 'revoked' | 'expired';
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function futureDate(days = 30): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function futureIso(days = 30): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

async function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string; auth?: string } = {},
): Promise<Result> {
  const headers = new Headers({ Accept: 'application/json', 'X-Svara-Client': 'web' });
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.auth) headers.set('Authorization', options.auth);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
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
  return { status: response.status, json, text, headers: response.headers };
}

function data<T>(result: Result): T {
  assert.equal(result.status < 400, true, result.text);
  return (result.json as { data: T }).data;
}

async function login(email: string): Promise<string> {
  const result = await request('/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(result.status, 200, `login ${email}: ${result.text}`);
  const cookie = result.headers.get('set-cookie') ?? '';
  assert.ok(cookie.startsWith('svara_session='), 'cookie sesi harus terpasang');
  return cookie.split(';')[0]!;
}

async function loginCached(email: string): Promise<string> {
  const existing = sessions.get(email);
  if (existing) return existing;
  const cookie = login(email);
  sessions.set(email, cookie);
  return cookie;
}

const sessions = new Map<string, Promise<string>>();

function surveyDataPath(surveyId: string, version = '1'): string {
  return `/integration/v1/survey-data?survey_id=${encodeURIComponent(surveyId)}&version=${encodeURIComponent(version)}`;
}

async function integrationGet(path: string, token: string): Promise<Result> {
  return request(path, { auth: `Bearer ${token}` });
}

async function issueToken(
  cookie: string,
  input: { consumer: string; organization_id?: string | null; survey_id?: string | null; expires_at?: string | null },
): Promise<Result> {
  return request('/admin/integration/tokens', { method: 'POST', cookie, body: input });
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

test('test:admin-integration-tokens non-super-admin ditolak sebelum menyentuh kelola token', async () => {
  const creator = await loginCached(CREATOR_EMAIL);
  const list = await request('/admin/integration/tokens', { cookie: creator });
  assert.equal(list.status, 403, list.text);
  assert.equal(list.json.code, 'forbidden_role');

  const issue = await issueToken(creator, {
    consumer: 'consumer-tidak-sah',
    organization_id: ORG_ID,
    expires_at: futureDate(),
  });
  assert.equal(issue.status, 403, issue.text);

  const revoke = await request('/admin/integration/tokens/itok_missing/revoke', { method: 'POST', cookie: creator });
  assert.equal(revoke.status, 403, revoke.text);

  const anonymous = await request('/admin/integration/tokens');
  assert.equal(anonymous.status, 401, anonymous.text);
});

test('test:admin-integration-tokens menerbitkan token organisasi yang langsung valid dan teraudit tanpa material token', async () => {
  const admin = await loginCached(ADMIN_EMAIL);
  const consumer = 'modul-15-ui-test-org';
  const issued = await issueToken(admin, {
    consumer,
    organization_id: ORG_ID,
    survey_id: null,
    expires_at: futureDate(45),
  });
  assert.equal(issued.status, 201, issued.text);
  const payload = data<{ credential: Credential; token: string }>(issued);
  assert.match(payload.credential.id, /^itok_[a-f0-9]{32}$/);
  assert.equal(payload.credential.consumer, consumer);
  assert.equal(payload.credential.scope_type, 'organization');
  assert.equal(payload.credential.scope_id, ORG_ID);
  assert.equal(payload.credential.scope_name, ORG_NAME);
  assert.equal(payload.credential.organization_name, ORG_NAME);
  assert.equal(payload.credential.status, 'active');
  assert.equal(payload.credential.revoked_at, null);
  assert.ok(payload.token.length >= 40, 'token acak harus cukup panjang');
  assert.ok(!('token_hash' in payload.credential), 'respons tidak boleh memuat hash token');

  const read = await integrationGet(surveyDataPath(SURVEY_ID), payload.token);
  assert.equal(read.status, 200, read.text);
  assert.equal(read.json.schema_version, 2);

  const stored = await get<{ id: string; token_hash: string; revoked_at: string | null }>(
    'SELECT id, token_hash, revoked_at FROM integration_token_scopes WHERE id = ?',
    payload.credential.id,
  );
  assert.equal(stored?.token_hash, tokenHash(payload.token), 'basis data tetap menyimpan hash, bukan token mentah');
  assert.equal(stored?.revoked_at, null);

  const audit = await get<{ actor: string; outcome: string; metadata: string | null }>(
    "SELECT actor, outcome, metadata FROM audit_logs WHERE action = 'Terbitkan token integrasi' AND object = ?",
    payload.credential.id,
  );
  assert.equal(audit?.outcome, 'berhasil');
  assert.ok(!JSON.stringify(audit).includes(payload.token), 'audit tidak boleh memuat token mentah');
  assert.ok(!JSON.stringify(audit).includes(tokenHash(payload.token)), 'audit tidak boleh memuat hash token');
});

test('test:admin-integration-tokens scope XOR ditegakkan dan token survei tidak membaca survei lain', async () => {
  const admin = await loginCached(ADMIN_EMAIL);
  const both = await issueToken(admin, {
    consumer: 'scope-dua-duanya',
    organization_id: ORG_ID,
    survey_id: SURVEY_ID,
    expires_at: futureDate(),
  });
  assert.equal(both.status, 422, both.text);

  const neither = await issueToken(admin, {
    consumer: 'scope-kosong',
    organization_id: null,
    survey_id: null,
    expires_at: futureDate(),
  });
  assert.equal(neither.status, 422, neither.text);

  const unknownOrganization = await issueToken(admin, {
    consumer: 'scope-org-tidak-ada',
    organization_id: 'org_tidak_ada',
    expires_at: futureDate(),
  });
  assert.equal(unknownOrganization.status, 422, unknownOrganization.text);

  const consumer = 'modul-15-ui-test-survey';
  const issued = await issueToken(admin, {
    consumer,
    survey_id: SURVEY_ID,
    expires_at: futureIso(30),
  });
  assert.equal(issued.status, 201, issued.text);
  const payload = data<{ credential: Credential; token: string }>(issued);
  assert.equal(payload.credential.scope_type, 'survey');
  assert.equal(payload.credential.scope_name, SURVEY_TITLE);
  assert.equal(payload.credential.survey_title, SURVEY_TITLE);

  const own = await integrationGet(surveyDataPath(SURVEY_ID), payload.token);
  assert.equal(own.status, 200, own.text);
  const other = await integrationGet(surveyDataPath('s_demo2'), payload.token);
  assert.equal(other.status, 404, other.text);
});

test('test:admin-integration-tokens daftar memuat nama cakupan dan status tanpa material token', async () => {
  const admin = await loginCached(ADMIN_EMAIL);
  const consumer = 'modul-15-ui-test-list';
  const issued = await issueToken(admin, {
    consumer,
    organization_id: ORG_ID,
    expires_at: futureDate(20),
  });
  assert.equal(issued.status, 201, issued.text);
  const created = data<{ credential: Credential; token: string }>(issued);

  const expiredToken = 'admin-ui-expired-token-0123456789abcdef';
  await run(
    `INSERT INTO integration_token_scopes (token_hash, organization_id, expires_at, created_at, consumer)
     VALUES (?, ?, ?, ?, ?)`,
    tokenHash(expiredToken),
    ORG_ID,
    '2020-01-01T00:00:00.000Z',
    nowIso(),
    'consumer-kedaluwarsa',
  );

  const listed = await request('/admin/integration/tokens', { cookie: admin });
  assert.equal(listed.status, 200, listed.text);
  const payload = data<{ tokens: Credential[] }>(listed);
  const row = payload.tokens.find((token) => token.id === created.credential.id);
  assert.ok(row, 'token yang baru diterbitkan harus tampil pada daftar');
  assert.equal(row.consumer, consumer);
  assert.equal(row.scope_name, ORG_NAME);
  assert.equal(row.status, 'active');
  assert.ok(row.created_at, 'daftar memuat created_at');
  assert.ok(row.expires_at, 'daftar memuat expires_at');
  assert.equal(payload.tokens.find((token) => token.consumer === 'consumer-kedaluwarsa')?.status, 'expired');
  assert.ok(!listed.text.includes(created.token), 'daftar tidak boleh memuat token mentah');
  assert.ok(!listed.text.includes(tokenHash(created.token)), 'daftar tidak boleh memuat hash token');
  assert.ok(!listed.text.includes('token_hash'), 'daftar tidak boleh membuka kolom hash');
});

test('test:admin-integration-tokens revoke membuat token langsung 401 dan teraudit', async () => {
  const admin = await loginCached(ADMIN_EMAIL);
  const consumer = 'modul-15-ui-test-revoke';
  const issued = await issueToken(admin, {
    consumer,
    organization_id: ORG_ID,
    expires_at: futureDate(15),
  });
  assert.equal(issued.status, 201, issued.text);
  const created = data<{ credential: Credential; token: string }>(issued);
  assert.equal((await integrationGet(surveyDataPath(SURVEY_ID), created.token)).status, 200);

  const revoked = await request(`/admin/integration/tokens/${encodeURIComponent(created.credential.id)}/revoke`, {
    method: 'POST',
    cookie: admin,
  });
  assert.equal(revoked.status, 200, revoked.text);
  const revokePayload = data<{ ok: boolean; credential: Credential }>(revoked);
  assert.equal(revokePayload.ok, true);
  assert.equal(revokePayload.credential.status, 'revoked');
  assert.ok(revokePayload.credential.revoked_at, 'respons revoke memuat revoked_at');

  const afterRevoke = await integrationGet(surveyDataPath(SURVEY_ID), created.token);
  assert.equal(afterRevoke.status, 401, afterRevoke.text);
  assert.equal(afterRevoke.json.code, 'unauthenticated_service');

  const listed = await request('/admin/integration/tokens', { cookie: admin });
  const tokens = data<{ tokens: Credential[] }>(listed).tokens;
  assert.equal(tokens.find((token) => token.id === created.credential.id)?.status, 'revoked');

  const audit = await get<{ outcome: string; metadata: string | null }>(
    "SELECT outcome, metadata FROM audit_logs WHERE action = 'Cabut token integrasi' AND object = ?",
    created.credential.id,
  );
  assert.equal(audit?.outcome, 'berhasil');
  assert.ok(!JSON.stringify(audit).includes(created.token), 'audit pencabutan tidak boleh memuat token mentah');
  assert.ok(!JSON.stringify(audit).includes(tokenHash(created.token)), 'audit pencabutan tidak boleh memuat hash token');

  const repeated = await request(`/admin/integration/tokens/${encodeURIComponent(created.credential.id)}/revoke`, {
    method: 'POST',
    cookie: admin,
  });
  assert.equal(repeated.status, 409, repeated.text);
});

test('test:admin-integration-tokens hapus hanya untuk token tercabut dan jejak auditnya tetap', async () => {
  const admin = await loginCached(ADMIN_EMAIL);
  const issued = await issueToken(admin, { consumer: 'modul-15-ui-test-delete', organization_id: ORG_ID, expires_at: futureDate(20) });
  assert.equal(issued.status, 201, issued.text);
  const { credential } = data<{ credential: Credential; token: string }>(issued);

  const whileActive = await request(`/admin/integration/tokens/${encodeURIComponent(credential.id)}`, { method: 'DELETE', cookie: admin });
  assert.equal(whileActive.status, 409, whileActive.text);
  assert.equal(whileActive.json.code, 'integration_token_not_revoked');

  const revoked = await request(`/admin/integration/tokens/${encodeURIComponent(credential.id)}/revoke`, { method: 'POST', cookie: admin });
  assert.equal(revoked.status, 200, revoked.text);

  const removed = await request(`/admin/integration/tokens/${encodeURIComponent(credential.id)}`, { method: 'DELETE', cookie: admin });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(data<{ ok: boolean; id: string }>(removed).id, credential.id);

  const rows = await all<{ id: string }>('SELECT id FROM integration_token_scopes WHERE id = ?', credential.id);
  assert.equal(rows.length, 0, 'baris token tercabut dihapus dari daftar');

  const listed = await request('/admin/integration/tokens', { cookie: admin });
  assert.ok(!data<{ tokens: Credential[] }>(listed).tokens.some((token) => token.id === credential.id));

  const audit = await get<{ outcome: string; metadata: string | null }>(
    "SELECT outcome, metadata FROM audit_logs WHERE action = 'Hapus token integrasi' AND object = ?",
    credential.id,
  );
  assert.equal(audit?.outcome, 'berhasil', 'jejak audit penghapusan tetap tersimpan');
  assert.ok(!JSON.stringify(audit).includes('token_hash'), 'audit penghapusan tidak memuat material token');
});

test('test:admin-integration-tokens CLI integration:issue tetap bekerja dengan id default migrasi', async () => {
  const consumer = 'cli-legacy-ui-test';
  const runScript = await runIssueScript([
    '--consumer',
    consumer,
    '--survey',
    SURVEY_ID,
    '--expires',
    futureDate(10),
  ]);
  assert.equal(runScript.status, 0, `${runScript.stdout}\n${runScript.stderr}`);
  const token = runScript.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^[A-Za-z0-9_-]{40,80}$/.test(line));
  assert.ok(token, `token mentah harus dicetak CLI:\n${runScript.stdout}`);

  const row = await get<{ id: string; consumer: string }>(
    'SELECT id, consumer FROM integration_token_scopes WHERE token_hash = ?',
    tokenHash(token),
  );
  assert.equal(row?.consumer, consumer);
  assert.match(row?.id ?? '', /^itok_[a-f0-9]{32}$/, 'baris CLI tetap mendapat id publik dari DEFAULT');

  const read = await integrationGet(surveyDataPath(SURVEY_ID), token);
  assert.equal(read.status, 200, read.text);
});
