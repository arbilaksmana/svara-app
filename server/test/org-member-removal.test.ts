import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { get, run } = await import('../db.ts');

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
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
  unlockTestDatabase = await lockTestDatabase();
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
  await unlockTestDatabase?.();
});

test('penolakan remove member: creator, organisasi lain, akun sendiri, dan akun tidak dikenal', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  const creator = await login('creator.a@svara.local');

  const byCreator = await removeMember(creator, 'u_petugas');
  assert.equal(byCreator.status, 403);
  assert.equal(byCreator.json?.code, 'forbidden_role');

  const crossOrg = await removeMember(orgAdmin, 'u_creator_b');
  assert.equal(crossOrg.status, 404, 'anggota organisasi lain tidak boleh terlihat');

  const self = await removeMember(orgAdmin, 'u_orgadmin');
  assert.equal(self.status, 403);
  assert.equal(self.json?.code, 'forbidden_self_action');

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
  // BR-11: owner_id saja tidak lagi cukup untuk survei organisasi setelah keanggotaan dicabut;
  // survei individual tetap terlihat, sedangkan survei organisasi hanya bisa tampil lewat grant aktif.
  assert.equal(visible.includes('s_demo1'), false, 'survei organisasi lama tidak tampil hanya karena owner_id');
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

  // Seed main tidak memberi grant ke u_creator_a; tanpa grant, audit tidak memuat revoked_grants (pola PATCH).

  const orgAdminDetail = await api('/surveys/s_demo1', { cookie: orgAdmin });
  assert.equal(orgAdminDetail.status, 200, 'org_admin tetap mengelola survei milik organisasi');

  const audit = await get<{ action: string; object: string; outcome: string; organization_id: string | null; metadata: string | null }>(
    `SELECT action, object, outcome, organization_id, metadata FROM audit_logs
      WHERE action = 'Keluarkan anggota organisasi' AND object = 'u_creator_a'
      ORDER BY at DESC LIMIT 1`,
  );
  assert.equal(audit?.action, 'Keluarkan anggota organisasi');
  assert.equal(audit?.outcome, 'berhasil');
  assert.equal(audit?.organization_id, 'org_smk', 'audit pengeluaran tetap terlingkup organisasi asal');
  const metadata = JSON.parse(audit?.metadata ?? '{}') as {
    previous_role?: string; role?: string; status?: string;
    revoked_grants?: Array<{ survey_id: string; can_read_individual: boolean; can_export: boolean; can_read_free_text: boolean; purpose: string | null; expires_at: string | null; granted_by: string | null }>;
  };
  assert.equal(metadata.previous_role, 'creator');
  assert.equal(metadata.role, 'creator');
  assert.equal(metadata.status, 'active');
  assert.equal(metadata.revoked_grants, undefined, 'tanpa grant, audit tidak memuat daftar kosong');
});

test('remove anggota ber-grant mencabut grant dengan audit rinci dan tidak mengubah status suspended', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  // g_02 seed: u_petugas punya grant aktif pada s_demo1 (organisasi SMK).
  await run("UPDATE accounts SET status = 'suspended' WHERE id = 'u_petugas'");

  const removed = await removeMember(orgAdmin, 'u_petugas');
  assert.equal(removed.status, 200, removed.text);

  const account = await get<{ organization_id: string | null; status: string }>(
    'SELECT organization_id, status FROM accounts WHERE id = ?',
    'u_petugas',
  );
  assert.deepEqual(account, { organization_id: null, status: 'suspended' }, 'status suspended yang sudah ada tidak diubah');

  const grant = await get<{ id: string }>('SELECT id FROM access_grants WHERE id = ?', 'g_02');
  assert.equal(grant, undefined, 'grant survei organisasi dicabut saat pengeluaran');

  const audit = await get<{ metadata: string | null }>(
    `SELECT metadata FROM audit_logs
      WHERE action = 'Keluarkan anggota organisasi' AND object = 'u_petugas'
      ORDER BY at DESC LIMIT 1`,
  );
  const metadata = JSON.parse(audit?.metadata ?? '{}') as {
    revoked_grants?: Array<{ survey_id: string; can_read_individual: boolean; can_export: boolean; can_read_free_text: boolean; purpose: string | null; expires_at: string | null; granted_by: string | null }>;
  };
  assert.ok(metadata.revoked_grants && metadata.revoked_grants.length === 1, 'audit merinci grant yang dicabut, bukan sekadar jumlah');
  const detail = metadata.revoked_grants[0]!;
  assert.equal(detail.survey_id, 's_demo1');
  assert.equal(detail.can_read_individual, true);
  assert.equal(detail.can_export, true);
  assert.equal(detail.can_read_free_text, true);
  assert.equal(detail.purpose, 'Pendampingan pengisian kelas uji');
  assert.ok(detail.expires_at, 'rincian memuat masa berlaku grant');
  assert.ok(detail.granted_by, 'rincian memuat pemberi grant');
});