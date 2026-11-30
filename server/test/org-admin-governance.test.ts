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

  const selfStatus = await setStatus(actor, 'u_orgadmin', 'suspended');
  assert.equal(selfStatus.status, 403);
  assert.equal(selfStatus.json?.code, 'forbidden_self_action');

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

test('org_admin lain dapat dinonaktifkan lalu diaktifkan kembali dengan pencabutan sesi', async () => {
  const actor = await login('orgadmin@svara.local');
  await insertOrgAdmin('u_admin_suspend', 'admin-suspend@svara.local');
  const target = await login('admin-suspend@svara.local');

  const suspended = await setStatus(actor, 'u_admin_suspend', 'suspended');
  assert.equal(suspended.status, 200, suspended.text);

  const blocked = await api('/org/members', { cookie: target });
  assert.equal(blocked.status, 401, 'sesi admin yang ditangguhkan langsung dicabut');
  assert.equal(blocked.json?.code, 'unauthenticated');

  const reactivated = await setStatus(actor, 'u_admin_suspend', 'active');
  assert.equal(reactivated.status, 200, reactivated.text);
  const row = await get<{ role: string; status: string; organization_id: string | null }>(
    'SELECT role, status, organization_id FROM accounts WHERE id = ?',
    'u_admin_suspend',
  );
  assert.deepEqual(row, { role: 'org_admin', status: 'active', organization_id: 'org_smk' });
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

  const audit = await get<{ action: string; object: string; outcome: string; organization_id: string | null }>(
    `SELECT action, object, outcome, organization_id FROM audit_logs
      WHERE action = 'Keluarkan anggota organisasi' AND object = 'u_admin_remove'
      ORDER BY at DESC LIMIT 1`,
  );
  assert.deepEqual(audit, {
    action: 'Keluarkan anggota organisasi',
    object: 'u_admin_remove',
    outcome: 'berhasil',
    organization_id: 'org_smk',
  });
});
