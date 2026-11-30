import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { get, run } = await import('../db.ts');

let server: Server | undefined;
let base = '';

async function login(email: string): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password: 'SvaraDemo123!' }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function api(
  path: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const headers: Record<string, string> = { 'X-Svara-Client': 'web', Accept: 'application/json' };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function removeMember(cookie: string, id: string) {
  return api(`/org/members/${encodeURIComponent(id)}/remove`, { method: 'POST', cookie });
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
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

test('penolakan remove member: creator, organisasi lain, non-creator, dan akun tidak dikenal', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  const creator = await login('creator.a@svara.local');

  const byCreator = await removeMember(creator, 'u_petugas');
  assert.equal(byCreator.status, 403);
  assert.equal(byCreator.json?.code, 'forbidden_role');

  const crossOrg = await removeMember(orgAdmin, 'u_creator_b');
  assert.equal(crossOrg.status, 404, 'anggota organisasi lain tidak boleh terlihat');

  const nonCreator = await removeMember(orgAdmin, 'u_orgadmin');
  assert.equal(nonCreator.status, 403);
  assert.equal(nonCreator.json?.code, 'forbidden_member_role');

  const missing = await removeMember(orgAdmin, 'u_tidak_ada');
  assert.equal(missing.status, 404);

  const stillThere = await get<{ organization_id: string | null }>(
    'SELECT organization_id FROM accounts WHERE id = ?',
    'u_petugas',
  );
  assert.equal(stillThere?.organization_id, 'org_smk', 'percobaan gagal tidak boleh mengubah keanggotaan');
});

test('remove member mencabut keanggotaan dan akses survei organisasi tanpa menonaktifkan akun', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  const creator = await login('creator.a@svara.local');

  const beforeDetail = await api('/surveys/s_demo1', { cookie: creator });
  assert.equal(beforeDetail.status, 200, 'pemilik awalnya masih anggota organisasi survei');

  const individualCreated = await api('/surveys', {
    method: 'POST',
    cookie: creator,
    body: { title: 'Survei individual milik Andi', owner_scope: 'individual' },
  });
  assert.equal(individualCreated.status, 201, individualCreated.text);
  const individualId = (individualCreated.json as { data: { survey: { id: string } } }).data.survey.id;

  const removed = await removeMember(orgAdmin, 'u_creator_a');
  assert.equal(removed.status, 200, removed.text);

  const account = await get<{ organization_id: string | null; status: string }>(
    'SELECT organization_id, status FROM accounts WHERE id = ?',
    'u_creator_a',
  );
  assert.deepEqual(account, { organization_id: null, status: 'active' });

  const members = await api('/org/members', { cookie: orgAdmin });
  assert.equal(members.status, 200);
  const rows = (members.json as { data: { members: Array<{ id: string }> } }).data.members;
  assert.ok(!rows.some((member) => member.id === 'u_creator_a'), 'anggota yang dikeluarkan hilang dari daftar organisasi');

  const creatorSurveys = await api('/surveys', { cookie: creator });
  assert.equal(creatorSurveys.status, 200, 'akun yang dikeluarkan tetap aktif dan sesinya tetap sah');
  const visible = (creatorSurveys.json as { data: Array<{ id: string }> }).data.map((survey) => survey.id);
  assert.ok(!visible.includes('s_demo1'), 'survei organisasi lama tidak lagi tampil di daftar creator');
  assert.ok(visible.includes(individualId), 'survei individual tetap terlihat oleh pemiliknya setelah keluar organisasi');

  const individualDetail = await api(`/surveys/${individualId}`, { cookie: creator });
  assert.equal(individualDetail.status, 200, 'survei individual tetap dapat dikelola pemiliknya');

  const creatorDetail = await api('/surveys/s_demo1', { cookie: creator });
  assert.equal(creatorDetail.status, 403, 'mantan anggota tidak lagi mengelola survei organisasi');

  const remainingGrant = await get<{ id: string }>(
    `SELECT g.id FROM access_grants g JOIN surveys s ON s.id = g.survey_id
      WHERE g.account_id = 'u_creator_a' AND s.organization_id = 'org_smk' LIMIT 1`,
  );
  assert.equal(remainingGrant, undefined, 'grant pada survei organisasi ikut dicabut saat anggota dikeluarkan');

  const orgAdminDetail = await api('/surveys/s_demo1', { cookie: orgAdmin });
  assert.equal(orgAdminDetail.status, 200, 'org_admin tetap mengelola survei milik organisasi');

  const audit = await get<{ action: string; object: string; outcome: string; organization_id: string | null }>(
    `SELECT action, object, outcome, organization_id FROM audit_logs
      WHERE action = 'Keluarkan anggota organisasi' AND object = 'u_creator_a'
      ORDER BY at DESC LIMIT 1`,
  );
  assert.deepEqual(audit, {
    action: 'Keluarkan anggota organisasi',
    object: 'u_creator_a',
    outcome: 'berhasil',
    organization_id: 'org_smk',
  });
});

test('remove member tidak mengubah status suspended yang sudah ada', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  await run("UPDATE accounts SET status = 'suspended' WHERE id = 'u_petugas'");

  const removed = await removeMember(orgAdmin, 'u_petugas');
  assert.equal(removed.status, 200, removed.text);

  const account = await get<{ organization_id: string | null; status: string }>(
    'SELECT organization_id, status FROM accounts WHERE id = ?',
    'u_petugas',
  );
  assert.deepEqual(account, { organization_id: null, status: 'suspended' });
});
