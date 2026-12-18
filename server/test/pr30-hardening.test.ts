import { spawn, type ChildProcess } from 'node:child_process';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
// test-db harus dievaluasi sebelum security/db agar DATABASE_URL dipaksa ke basis data uji sebelum pool dibuat.
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';
import { hashPassword } from '../security.ts';
import { insertCredentialAccount } from '../account-store.ts';

const PORT = 3291;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
let server: ChildProcess | undefined;
let stopping = false;

interface Result { status: number; json: Record<string, unknown> | null; text: string; headers: Headers }
async function call(path: string, options: { method?: string; body?: unknown; cookie?: string } = {}): Promise<Result> {
  const headers = new Headers({ 'X-Svara-Client': 'web', Accept: 'application/json' });
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${BASE}${path}`, {
    method: options.method ?? 'GET', headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try { json = text ? JSON.parse(text) as Record<string, unknown> : null; } catch { json = null; }
  return { status: response.status, json, text, headers: response.headers };
}
function data<T>(result: Result): T {
  assert.ok(result.status < 400, result.text);
  return (result.json as { data: T }).data;
}
async function login(email: string): Promise<string> {
  const result = await call('/auth/login', { method: 'POST', body: { email, password: 'SvaraDemo123!' } });
  assert.equal(result.status, 200, result.text);
  return (result.headers.get('set-cookie') ?? '').split(';')[0]!;
}
const sessions = new Map<string, Promise<string>>();
function session(email: string): Promise<string> {
  if (!sessions.has(email)) sessions.set(email, login(email));
  return sessions.get(email)!;
}
async function db<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try { return (await client.query(sql, params)).rows as T[]; } finally { await client.end(); }
}
async function waitForServer(child: ChildProcess): Promise<void> {
  let output = '';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server uji tidak siap: ${output}`)), 15_000);
    const onData = (chunk: unknown) => {
      output += String(chunk);
      if (output.includes('Svara berjalan')) { clearTimeout(timer); resolve(); }
    };
    child.stdout?.on('data', onData); child.stderr?.on('data', onData);
    child.once('exit', (code) => { if (!stopping) reject(new Error(`server uji berhenti ${code}: ${output}`)); });
  });
}
async function insertCreator(id: string, email: string, organizationId: string | null): Promise<void> {
  await insertCredentialAccount({
    id,
    email,
    displayName: id,
    role: 'creator',
    organizationId,
    passwordHash: await hashPassword('SvaraDemo123!'),
  });
}
async function insertGrant(id: string, accountId: string, surveyId: string, purpose: string | null = 'Uji hardening'): Promise<void> {
  await db(
    `INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text, purpose, expires_at, granted_by)
     VALUES ($1,$2,$3,1,0,0,$4,NULL,'u_admin')`, [id, accountId, surveyId, purpose],
  );
}

before(async () => {
  await resetTestDatabase();
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: databaseUrl, COOKIE_SECURE: '0', ENABLE_HSTS: '0', NODE_ENV: 'test', SEED_DEMO: '1', SEED_PASSWORD: 'SvaraDemo123!' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForServer(server);
});
after(async () => {
  stopping = true;
  server?.kill('SIGTERM');
  await closeTestDatabase();
});

test('grant integrity: array wajib, duplikat 422, purpose warisan, rollback, dan audit tiga flag', async () => {
  const admin = await session('admin@svara.local');
  const beforeRows = await db<{ id: string }>('SELECT id FROM access_grants WHERE account_id=$1', ['u_petugas']);
  for (const body of [{}, { grants: 'bukan-array' }]) {
    const result = await call('/admin/grants/u_petugas', { method: 'PUT', cookie: admin, body });
    assert.equal(result.status, 422, result.text);
  }
  assert.equal((await db('SELECT id FROM access_grants WHERE account_id=$1', ['u_petugas'])).length, beforeRows.length);

  const duplicate = await call('/admin/grants/u_petugas', {
    method: 'PUT', cookie: admin,
    body: { grants: [
      { survey_id: 's_demo1', can_read_individual: true, can_export: false, can_read_free_text: false, purpose: 'Tujuan valid' },
      { survey_id: 's_demo1', can_read_individual: false, can_export: true, can_read_free_text: false, purpose: 'Tujuan valid' },
    ] },
  });
  assert.equal(duplicate.status, 422, duplicate.text);
  assert.equal((duplicate.json as { code?: string }).code, 'duplicate_grant_survey');

  await insertGrant('g_legacy_null', 'u_personal', 's_demo1', null);
  const legacyChanged = await call('/admin/grants/u_personal', {
    method: 'PUT', cookie: admin,
    body: { grants: [{ survey_id: 's_demo1', can_read_individual: false, can_export: false, can_read_free_text: false }] },
  });
  assert.equal(legacyChanged.status, 422, legacyChanged.text);

  await db(`CREATE OR REPLACE FUNCTION fail_pr30_grant_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'forced insert failure'; END $$`);
  await db(`CREATE TRIGGER trg_fail_pr30_grant BEFORE INSERT ON access_grants FOR EACH ROW EXECUTE FUNCTION fail_pr30_grant_insert()`);
  try {
    const failed = await call('/admin/grants/u_petugas', {
      method: 'PUT', cookie: admin,
      body: { grants: [{ survey_id: 's_demo1', can_read_individual: true, can_export: true, can_read_free_text: true, purpose: 'Tujuan valid rollback' }] },
    });
    assert.ok(failed.status >= 500, failed.text);
    const survived = await db<{ can_export: number }>('SELECT can_export FROM access_grants WHERE id=$1', ['g_02']);
    assert.equal(survived.length, 1, 'replace yang gagal harus rollback dan mempertahankan grant lama');
  } finally {
    await db('DROP TRIGGER IF EXISTS trg_fail_pr30_grant ON access_grants');
  }

  const saved = await call('/admin/grants/u_petugas', {
    method: 'PUT', cookie: admin,
    body: { grants: [{ survey_id: 's_demo1', can_read_individual: true, can_export: false, can_read_free_text: true, purpose: 'Tujuan valid audit' }] },
  });
  assert.equal(saved.status, 200, saved.text);
  const audit = await db<{ metadata: string }>(`SELECT metadata FROM audit_logs WHERE action='Ubah izin akses' ORDER BY at DESC LIMIT 1`);
  assert.match(audit[0]?.metadata ?? '', /can_read_individual/);
  assert.match(audit[0]?.metadata ?? '', /can_read_free_text/);

  const ownerGrant = await call('/admin/grants/u_creator_a', {
    method: 'PUT', cookie: admin,
    body: { grants: [{ survey_id: 's_demo1', can_read_individual: true, can_export: false, can_read_free_text: false, purpose: 'Tujuan valid owner' }] },
  });
  assert.equal(ownerGrant.status, 422, ownerGrant.text);
  assert.equal((ownerGrant.json as { code?: string }).code, 'grant_owner_redundant');

  const orgAdminGrant = await call('/admin/grants/u_orgadmin', {
    method: 'PUT', cookie: admin,
    body: { grants: [{ survey_id: 's_demo1', can_read_individual: true, can_export: false, can_read_free_text: false, purpose: 'Tujuan valid org admin' }] },
  });
  assert.equal(orgAdminGrant.status, 422, orgAdminGrant.text);
  assert.equal((orgAdminGrant.json as { code?: string }).code, 'grant_org_admin_redundant');

  const existingCrossOrg = await call('/admin/grants/u_creator_b', {
    method: 'PUT', cookie: admin,
    body: { grants: [{ survey_id: 's_demo1', can_read_individual: true, can_export: true, can_read_free_text: false, purpose: 'Tinjauan mutu lintas sekolah', expires_at: '2026-01-01T00:00:00Z' }] },
  });
  assert.equal(existingCrossOrg.status, 200, existingCrossOrg.text);
});

test('bulk grants: satu akun invalid membatalkan seluruh batch tanpa menulis akun lain', async () => {
  const admin = await session('admin@svara.local');
  const before = await db<{ can_export: number; can_read_free_text: number }>(
    'SELECT can_export, can_read_free_text FROM access_grants WHERE id=$1', ['g_02'],
  );
  const result = await call('/admin/grants', {
    method: 'PUT', cookie: admin,
    body: { grants: [
      {
        account_id: 'u_petugas', survey_id: 's_demo1',
        can_read_individual: true, can_export: true, can_read_free_text: false,
        purpose: 'Perubahan yang harus rollback', expires_at: '2027-12-31T00:00:00Z',
      },
      {
        account_id: 'u_creator_a', survey_id: 's_demo1',
        can_read_individual: true, can_export: false, can_read_free_text: false,
        purpose: 'Owner redundan', expires_at: null,
      },
    ] },
  });
  assert.equal(result.status, 422, result.text);
  assert.equal((result.json as { code?: string }).code, 'grant_owner_redundant');
  const after = await db<{ can_export: number; can_read_free_text: number }>(
    'SELECT can_export, can_read_free_text FROM access_grants WHERE id=$1', ['g_02'],
  );
  assert.deepEqual(after, before, 'validasi akun kedua tidak boleh meninggalkan perubahan akun pertama');
});

test('invariant akses: keluar organisasi dan promosi super_admin mencabut grant lama dengan audit', async () => {
  const admin = await session('admin@svara.local');
  const orgAdmin = await session('orgadmin@svara.local');
  await insertCreator('u_exit_org', 'exit-org@test.local', 'org_smk');
  await insertGrant('g_exit_org', 'u_exit_org', 's_demo1');
  const removed = await call('/org/members/u_exit_org', { method: 'PATCH', cookie: orgAdmin, body: { organization_id: null } });
  assert.equal(removed.status, 200, removed.text);
  assert.equal((await db('SELECT id FROM access_grants WHERE id=$1', ['g_exit_org'])).length, 0);
  const orgAudit = await db<{ metadata: string }>(`SELECT metadata FROM audit_logs WHERE action='Keluarkan anggota organisasi' ORDER BY at DESC LIMIT 1`);
  assert.match(orgAudit[0]?.metadata ?? '', /can_read_individual/);

  await insertCreator('u_promote', 'promote@test.local', null);
  await insertGrant('g_promote', 'u_promote', 's_demo1');
  const promoted = await call('/admin/accounts/u_promote', { method: 'PATCH', cookie: admin, body: { role: 'super_admin', step_up_password: 'SvaraDemo123!' } });
  assert.equal(promoted.status, 200, promoted.text);
  assert.equal((await db('SELECT id FROM access_grants WHERE id=$1', ['g_promote'])).length, 0);
  const promoteAudit = await db<{ metadata: string }>(`SELECT metadata FROM audit_logs WHERE action='Ubah akun' AND object='u_promote' ORDER BY at DESC LIMIT 1`);
  assert.match(promoteAudit[0]?.metadata ?? '', /super_admin_promotion/);
  assert.match(promoteAudit[0]?.metadata ?? '', /can_read_individual/);
});

test('concurrency akun: patch paralel digabung dari row terkunci dan super admin terakhir tidak hilang', async () => {
  const admin = await session('admin@svara.local');
  const [suspend, move] = await Promise.all([
    call('/admin/accounts/u_petugas', { method: 'PATCH', cookie: admin, body: { status: 'suspended', step_up_password: 'SvaraDemo123!' } }),
    call('/admin/accounts/u_petugas', { method: 'PATCH', cookie: admin, body: { organization_id: 'org_perpus' } }),
  ]);
  assert.equal(suspend.status, 200, suspend.text);
  assert.equal(move.status, 200, move.text);
  const petugas = await db<{ status: string; organization_id: string | null }>(
    'SELECT status, organization_id FROM accounts WHERE id=$1', ['u_petugas'],
  );
  assert.equal(petugas[0]?.status, 'suspended', 'patch organisasi paralel tidak boleh membatalkan suspend');
  assert.equal(petugas[0]?.organization_id, 'org_perpus', 'patch suspend paralel tidak boleh membatalkan perubahan organisasi');

  // Uji invariant sebelumnya menaikkan u_promote menjadi super_admin; kembalikan agar tepat dua
  // super admin aktif berpartisipasi dalam balapan guard terakhir.
  await db("UPDATE accounts SET role='creator' WHERE id='u_promote'");
  await insertCredentialAccount({
    id: 'u_super2',
    email: 'super2@test.local',
    displayName: 'Super Kedua',
    role: 'super_admin',
    organizationId: null,
    passwordHash: await hashPassword('SvaraDemo123!'),
  });
  try {
    const demote = await Promise.all([
      call('/admin/accounts/u_admin', { method: 'PATCH', cookie: admin, body: { role: 'creator', step_up_password: 'SvaraDemo123!' } }),
      call('/admin/accounts/u_super2', { method: 'PATCH', cookie: admin, body: { role: 'creator', step_up_password: 'SvaraDemo123!' } }),
    ]);
    assert.deepEqual(demote.map((row) => row.status).sort((a, b) => a - b), [200, 409], demote.map((row) => row.text).join(' / '));
    const active = await db<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM accounts WHERE role='super_admin' AND status='active' AND id IN ('u_admin','u_super2')",
    );
    assert.equal(active[0]?.count, 1, 'dua demosi paralel tidak boleh meninggalkan nol super admin aktif');
  } finally {
    await db("UPDATE accounts SET role='super_admin', status='active' WHERE id IN ('u_admin','u_super2')");
  }
});

test('bootstrap invariant: pemilik yang keluar organisasi tidak menerima operasional survei organisasi', async () => {
  const admin = await session('admin@svara.local');
  const patched = await call('/admin/accounts/u_creator_a', { method: 'PATCH', cookie: admin, body: { organization_id: null } });
  assert.equal(patched.status, 200, patched.text);
  const creator = await session('creator.a@svara.local');
  const boot = data<{
    invitations: Array<{ survey_id: string }>; publicLinks: Array<{ survey_id: string }>; assignments: Array<{ survey_id: string }>;
  }>(await call('/bootstrap', { cookie: creator }));
  assert.equal(boot.invitations.some((row) => row.survey_id === 's_demo1'), false);
  assert.equal(boot.publicLinks.some((row) => row.survey_id === 's_demo1'), false);
  assert.equal(boot.assignments.some((row) => row.survey_id === 's_demo1'), false);
});

test('bootstrap super admin membawa metadata pagination yang konsisten dengan halaman pertama integration events', async () => {
  const admin = await session('admin@svara.local');
  await db(`INSERT INTO integration_events (id,event_id,type,target,status,attempts,at,simulated)
    SELECT 'pg_' || g, 'ev_pg_' || g, 'survey.submitted', 'module_13', 'pending', 0, '2019-01-01T00:00:00Z', 1
    FROM generate_series(1, 251) AS g`);
  const boot = data<{ integrationEvents: Array<{ id: string }>; integrationEventsNextCursor: string | null; integrationEventsHasMore: boolean }>(
    await call('/bootstrap', { cookie: admin }),
  );
  const page = data<{ events: Array<{ id: string }>; next_cursor: string | null; has_more: boolean }>(
    await call('/admin/integration', { cookie: admin }),
  );
  assert.equal(boot.integrationEvents.length, 250);
  assert.equal(boot.integrationEventsHasMore, true);
  assert.equal(boot.integrationEventsHasMore, page.has_more);
  assert.equal(boot.integrationEventsNextCursor, page.next_cursor);
  assert.deepEqual(boot.integrationEvents.map((row) => row.id), page.events.map((row) => row.id));
});

test('integration events: cursor deterministik untuk timestamp kembar, invalid cursor 422, retry event lama mengembalikan row', async () => {
  const admin = await session('admin@svara.local');
  const at = '2027-01-01T00:00:00.000Z';
  for (const id of ['zz_a', 'zz_b', 'zz_c']) {
    await db(`INSERT INTO integration_events (id,event_id,type,target,status,attempts,at,simulated,response_id) VALUES ($1,$2,'survey.submitted','module_13','pending',0,$3,1,'r_demo01')`, [id, `ev_${id}`, at]);
  }
  await db(`INSERT INTO integration_events (id,event_id,type,target,status,attempts,at,simulated,response_id) VALUES ('zz_old','ev_zz_old','survey.submitted','module_13','pending',4,'2020-01-01T00:00:00Z',1,'r_demo01')`);

  const firstResult = await call('/admin/integration?limit=2', { cookie: admin });
  assert.equal(firstResult.status, 200, firstResult.text);
  const first = data<{ events: Array<{ id: string }>; next_cursor: string | null; has_more: boolean }>(firstResult);
  assert.deepEqual(first.events.map((row) => row.id), ['zz_c', 'zz_b']);
  assert.equal(first.has_more, true);
  assert.ok(first.next_cursor);
  const second = data<{ events: Array<{ id: string }> }>(
    await call(`/admin/integration?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`, { cookie: admin }),
  );
  assert.equal(second.events[0]?.id, 'zz_a');
  assert.equal(first.events.some((row) => second.events.some((next) => next.id === row.id)), false);

  const invalid = await call('/admin/integration?cursor=kursor-rusak', { cookie: admin });
  assert.equal(invalid.status, 422, invalid.text);
  assert.equal((invalid.json as { code?: string }).code, 'invalid_cursor');

  const retry = await call('/admin/integration/ev_zz_old/retry', { method: 'POST', cookie: admin });
  assert.equal(retry.status, 200, retry.text);
  const payload = data<{ event: { id: string; event_id: string; status: string; attempts: number; at: string } | null }>(retry);
  assert.equal(payload.event?.event_id, 'ev_zz_old');
  assert.equal(payload.event?.status, 'delivered');
  assert.equal(payload.event?.attempts, 5);

  await db(`INSERT INTO integration_events (id,event_id,type,target,status,attempts,at,simulated) VALUES ('zz_read','ev_zz_read','survey-data.read','module_15','failed',1,$1,0)`, [at]);
  const failed = await call('/admin/integration/ev_zz_read/retry', { method: 'POST', cookie: admin });
  assert.equal(failed.status, 409, failed.text);
  const details = (failed.json as { details?: { event?: { id: string; status: string; attempts: number } } }).details;
  assert.equal(details?.event?.id, 'zz_read');
  assert.equal(details?.event?.status, 'failed');
  assert.equal(details?.event?.attempts, 2, 'error retry harus membawa event yang sudah berubah agar UI tidak basi');
});
