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

async function insertOrgAdmin(id: string, email: string, organizationId: string | null = 'org_smk', role = 'org_admin'): Promise<void> {
  const source = await get<{ password_hash: string }>('SELECT password_hash FROM accounts WHERE id = ?', 'u_orgadmin');
  assert.ok(source, 'akun sumber hash seed harus ada');
  await run(
    'INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at, organization_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    email,
    `Admin ${id}`,
    role,
    'active',
    source.password_hash,
    new Date().toISOString(),
    organizationId,
  );
}

async function memberPost(cookie: string, id: string, action: 'demote' | 'remove') {
  return api(`/org/members/${encodeURIComponent(id)}/${action}`, { method: 'POST', cookie });
}

async function setStatus(cookie: string, id: string, status: 'active' | 'suspended') {
  return api(`/org/members/${encodeURIComponent(id)}`, { method: 'PATCH', cookie, body: { status } });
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

test('org_admin tidak dapat mengelola akun sendiri, admin organisasi lain tetap lintas-organisasi tidak terlihat, dan role non-anggota ditolak', async () => {
  const actor = await login('orgadmin@svara.local');
  await insertOrgAdmin('u_admin_lintas', 'admin-lintas@svara.local', 'org_perpus');
  await insertOrgAdmin('u_platform_org', 'platform-org@svara.local', 'org_smk', 'super_admin');

  for (const action of ['demote', 'remove'] as const) {
    const self = await memberPost(actor, 'u_orgadmin', action);
    assert.equal(self.status, 403, `${action} diri sendiri harus ditolak`);
    assert.equal(self.json?.code, 'forbidden_self_action');

    const crossOrg = await memberPost(actor, 'u_admin_lintas', action);
    assert.equal(crossOrg.status, 404, `${action} lintas organisasi tidak boleh membocorkan akun`);

    const nonMemberRole = await memberPost(actor, 'u_platform_org', action);
    assert.equal(nonMemberRole.status, 403);
    assert.equal(nonMemberRole.json?.code, 'forbidden_member_role');
  }

  // PATCH status main hanya menerima creator; org_admin (termasuk diri sendiri) ditolak lewat peran.
  const selfStatus = await setStatus(actor, 'u_orgadmin', 'suspended');
  assert.equal(selfStatus.status, 403);
  assert.equal(selfStatus.json?.code, 'forbidden_member_role');

  const crossStatus = await setStatus(actor, 'u_admin_lintas', 'suspended');
  assert.equal(crossStatus.status, 404);

  const nonMemberStatus = await setStatus(actor, 'u_platform_org', 'suspended');
  assert.equal(nonMemberStatus.status, 403);
  assert.equal(nonMemberStatus.json?.code, 'forbidden_member_role');

  const unchanged = await get<{ role: string; status: string; organization_id: string | null }>(
    'SELECT role, status, organization_id FROM accounts WHERE id = ?',
    'u_orgadmin',
  );
  assert.deepEqual(unchanged, { role: 'org_admin', status: 'active', organization_id: 'org_smk' });
});

test('org_admin lain dapat diturunkan menjadi creator dan langsung kehilangan akses admin', async () => {
  const actor = await login('orgadmin@svara.local');
  await insertOrgAdmin('u_admin_demote', 'admin-demote@svara.local');
  const target = await login('admin-demote@svara.local');

  const before = await api('/org/members', { cookie: target });
  assert.equal(before.status, 200, 'target awalnya memang admin organisasi');

  const demoted = await memberPost(actor, 'u_admin_demote', 'demote');
  assert.equal(demoted.status, 200, demoted.text);
  const member = (demoted.json as { data: { member: { role: string; status: string } } }).data.member;
  assert.equal(member.role, 'creator');
  assert.equal(member.status, 'active');

  const row = await get<{ role: string; status: string; organization_id: string | null }>(
    'SELECT role, status, organization_id FROM accounts WHERE id = ?',
    'u_admin_demote',
  );
  assert.deepEqual(row, { role: 'creator', status: 'active', organization_id: 'org_smk' });

  const after = await api('/org/members', { cookie: target });
  assert.equal(after.status, 403, 'perubahan role berlaku pada permintaan berikutnya tanpa login ulang');
  assert.equal(after.json?.code, 'forbidden_role');

  const audit = await get<{ action: string; object: string; outcome: string; organization_id: string | null }>(
    `SELECT action, object, outcome, organization_id FROM audit_logs
      WHERE action = 'Turunkan admin organisasi' AND object = 'u_admin_demote'
      ORDER BY at DESC LIMIT 1`,
  );
  assert.deepEqual(audit, {
    action: 'Turunkan admin organisasi',
    object: 'u_admin_demote',
    outcome: 'berhasil',
    organization_id: 'org_smk',
  });
});

test('dua org_admin yang saling menurunkan secara paralel tidak boleh menghabiskan org_admin organisasi', async () => {
  const actor = await login('orgadmin@svara.local');
  await insertOrgAdmin('u_admin_mutual', 'admin-mutual@svara.local');
  const other = await login('admin-mutual@svara.local');

  // actor menurunkan u_admin_mutual; u_admin_mutual menurunkan actor — bersamaan.
  const [a, b] = await Promise.all([
    memberPost(actor, 'u_admin_mutual', 'demote'),
    memberPost(other, 'u_orgadmin', 'demote'),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 403], 'tepat satu penurunan menang, yang lain ditolak oleh baca ulang actor');

  const remaining = await get<{ n: string }>(
    `SELECT COUNT(*)::int AS n FROM accounts WHERE organization_id = 'org_smk' AND role = 'org_admin'`,
  );
  assert.ok(Number(remaining?.n) >= 1, 'organisasi tidak boleh kehilangan org_admin terakhir');
});

test('mengeluarkan org_admin mencabut keanggotaan sekaligus menurunkannya menjadi creator individual', async () => {
  const actor = await login('orgadmin@svara.local');
  await insertOrgAdmin('u_admin_remove', 'admin-remove@svara.local');
  const target = await login('admin-remove@svara.local');

  const removed = await memberPost(actor, 'u_admin_remove', 'remove');
  assert.equal(removed.status, 200, removed.text);
  const member = (removed.json as { data: { member: { role: string; status: string } } }).data.member;
  assert.equal(member.role, 'creator');
  assert.equal(member.status, 'active');

  const row = await get<{ role: string; status: string; organization_id: string | null }>(
    'SELECT role, status, organization_id FROM accounts WHERE id = ?',
    'u_admin_remove',
  );
  assert.deepEqual(row, { role: 'creator', status: 'active', organization_id: null });

  const orgMembers = await api('/org/members', { cookie: target });
  assert.equal(orgMembers.status, 403, 'mantan admin tetap bisa login tetapi tidak lagi mengakses organisasi');
  assert.equal(orgMembers.json?.code, 'forbidden_role');

  const audit = await get<{ action: string; object: string; outcome: string; organization_id: string | null; metadata: string | null }>(
    `SELECT action, object, outcome, organization_id, metadata FROM audit_logs
      WHERE action = 'Keluarkan anggota organisasi' AND object = 'u_admin_remove'
      ORDER BY at DESC LIMIT 1`,
  );
  assert.equal(audit?.action, 'Keluarkan anggota organisasi');
  assert.equal(audit?.outcome, 'berhasil');
  assert.equal(audit?.organization_id, 'org_smk');
  const metadata = JSON.parse(audit?.metadata ?? '{}') as { previous_role?: string; role?: string };
  assert.equal(metadata.previous_role, 'org_admin', 'audit mencatat penurunan peran yang menyertai pengeluaran');
  assert.equal(metadata.role, 'creator');
});

test('dua org_admin yang saling mengeluarkan secara paralel tidak boleh menghabiskan org_admin organisasi', async () => {
  const actor = await login('orgadmin@svara.local');
  await insertOrgAdmin('u_admin_mutual_rm', 'admin-mutual-rm@svara.local');
  const other = await login('admin-mutual-rm@svara.local');

  const [a, b] = await Promise.all([
    memberPost(actor, 'u_admin_mutual_rm', 'remove'),
    memberPost(other, 'u_orgadmin', 'remove'),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 403], 'tepat satu pengeluaran menang, yang lain ditolak oleh baca ulang actor');

  const remaining = await get<{ n: string }>(
    `SELECT COUNT(*)::int AS n FROM accounts WHERE organization_id = 'org_smk' AND role = 'org_admin'`,
  );
  assert.ok(Number(remaining?.n) >= 1, 'organisasi tidak boleh kehilangan org_admin terakhir');
});