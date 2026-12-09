import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';

const { app } = await import('../app.ts');
const { all, get, nowIso, run } = await import('../db.ts');
const { hashPassword } = await import('../password.ts');
const { insertCredentialAccount } = await import('../account-store.ts');
const { resetRateLimits } = await import('../security.ts');
const { provisionPlatformDefaults } = await import('../notice-provisioning.ts');

const PASSWORD = 'SandiOrgMandiri123!';

let server: Server;
let unlock: (() => Promise<void>) | undefined;
let origin = '';

before(async () => {
  unlock = await lockTestDatabase();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  origin = `http://127.0.0.1:${address.port}`;
});

beforeEach(async () => {
  resetRateLimits();
  await resetTestDatabase();
});

after(async () => {
  if (server) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
    await promise;
  }
  await closeTestDatabase();
  await unlock?.();
});

interface Reply {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  cookies: string[];
}

async function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string; origin?: boolean } = {},
): Promise<Reply> {
  const headers = new Headers({
    Accept: 'application/json',
    'User-Agent': 'org-self-service-test',
    'X-Svara-Client': 'web',
  });
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.origin) headers.set('Origin', origin);
  const response = await fetch(`${origin}${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'manual',
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return {
    status: response.status,
    json,
    text,
    cookies: response.headers.getSetCookie(),
  };
}

function sessionCookie(reply: Reply): string {
  const raw = reply.cookies.find((cookie) => cookie.startsWith('svara_session='));
  assert.ok(raw, `cookie sesi tidak ada: ${reply.cookies.join(' | ')}`);
  return raw.split(';')[0]!;
}

async function login(email: string, password = PASSWORD): Promise<Reply> {
  return request('/api/v1/auth/login', { body: { email, password } });
}

async function seedCreator(
  id: string,
  email: string,
  organizationId: string | null = null,
  role: 'creator' | 'org_admin' | 'super_admin' = 'creator',
): Promise<string> {
  await insertCredentialAccount({
    id,
    email,
    displayName: `Pengguna ${id}`,
    role,
    organizationId,
    passwordHash: await hashPassword(PASSWORD),
  });
  const signed = await login(email);
  assert.equal(signed.status, 200, signed.text);
  return sessionCookie(signed);
}

async function seedOrg(id: string, name = 'Organisasi Lama'): Promise<void> {
  await run(
    `INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, notice_version, created_at)
     VALUES (?, ?, 'school', '/privacy', '/terms', '1.0', ?)`,
    id,
    name,
    nowIso(),
  );
}

async function seedPlatformDefaults(): Promise<void> {
  await provisionPlatformDefaults();
}

function createOrganization(cookie: string, body: unknown): Promise<Reply> {
  return request('/api/v1/auth/organization/create', { body, cookie });
}

function responseAccount(reply: Reply): Record<string, unknown> {
  return ((reply.json as { data?: { account?: Record<string, unknown> } }).data?.account ?? {});
}

test('sukses: organisasi dan notice terbuat, akun menjadi org_admin, audit dan respons membawa akun terbaru', async () => {
  await seedPlatformDefaults();
  const cookie = await seedCreator('u_self_success', 'self-success@example.test');

  const reply = await createOrganization(cookie, {
    name: '  Yayasan Swadaya Nusantara  ',
    type: 'community',
  });
  assert.equal(reply.status, 201, reply.text);

  const account = responseAccount(reply);
  assert.equal(account.id, 'u_self_success');
  assert.equal(account.role, 'org_admin');
  assert.equal(account.status, 'active');
  assert.equal(account.invite_onboarding_dismissed_at, null);
  const organizationId = account.organization_id;
  assert.equal(typeof organizationId, 'string');
  assert.match(String(organizationId), /^org_[0-9a-f]{16}$/);

  const organization = await get<{
    id: string;
    name: string;
    organization_type: string;
    policy_url: string;
    terms_url: string;
    retention_days: number | null;
    data_request_contact: string | null;
    cross_border_transfer: number | null;
    notice_version: string;
  }>(
    `SELECT id, name, organization_type, policy_url, terms_url, retention_days,
            data_request_contact, cross_border_transfer, notice_version
       FROM organizations WHERE id = ?`,
    String(organizationId),
  );
  assert.ok(organization, 'organisasi harus tersimpan di basis data');
  assert.equal(organization.name, 'Yayasan Swadaya Nusantara', 'nama harus ter-trim');
  assert.equal(organization.organization_type, 'community');
  assert.equal(organization.policy_url, '/privacy');
  assert.equal(organization.terms_url, '/terms');
  assert.equal(organization.retention_days, null);
  assert.equal(organization.data_request_contact, null);
  assert.equal(organization.cross_border_transfer, null);
  const platform = await get<{ notice_version: string }>("SELECT notice_version FROM platform_profile WHERE id = 'platform'");
  assert.equal(organization.notice_version, platform?.notice_version);

  const dbAccount = await get<{ role: string; organization_id: string | null }>(
    'SELECT role, organization_id FROM accounts WHERE id = ?',
    'u_self_success',
  );
  assert.equal(dbAccount?.role, 'org_admin');
  assert.equal(dbAccount?.organization_id, organizationId);

  const me = await request('/api/v1/auth/me', { cookie });
  assert.equal(me.status, 200, me.text);
  assert.equal(responseAccount(me).role, 'org_admin', 'sesi yang sama harus membaca role terbaru tanpa logout-login');
  assert.equal(responseAccount(me).organization_id, organizationId);

  const noticeCount = await get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM organization_notices WHERE organization_id = ? AND version = ?',
    String(organizationId),
    organization.notice_version,
  );
  assert.equal(Number(noticeCount?.count ?? 0), 1, 'notice platform versi aktif harus tersalin untuk organisasi baru');

  const audits = await all<{
    actor: string;
    action: string;
    object: string;
    outcome: string;
    account_id: string | null;
    organization_id: string | null;
    metadata: string | null;
  }>(
    "SELECT actor, action, object, outcome, account_id, organization_id, metadata FROM audit_logs WHERE action = 'Buat organisasi mandiri'",
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.actor, 'u_self_success');
  assert.equal(audits[0]?.account_id, 'u_self_success');
  assert.equal(audits[0]?.organization_id, organizationId);
  assert.equal(audits[0]?.object, organizationId);
  assert.equal(audits[0]?.outcome, 'berhasil');
  const metadata = JSON.parse(audits[0]?.metadata ?? '{}') as Record<string, unknown>;
  assert.equal(metadata.organization_id, organizationId);
  assert.equal(metadata.organization_type, 'community');
  assert.equal(metadata.self_service, true);
});

test('tanpa sesi 401, non-creator 403, dan akun yang sudah berorganisasi 409', async () => {
  await seedOrg('org_existing_self');
  const orgAdminCookie = await seedCreator('u_self_org_admin', 'self-org-admin@example.test', 'org_existing_self', 'org_admin');
  const orgAdminTanpaOrgCookie = await seedCreator('u_self_org_admin_free', 'self-org-admin-free@example.test', null, 'org_admin');
  const superAdminCookie = await seedCreator('u_self_super_admin', 'self-super-admin@example.test', null, 'super_admin');
  const memberCookie = await seedCreator('u_self_member', 'self-member@example.test', 'org_existing_self', 'creator');
  const body = { name: 'Organisasi Baru', type: 'school' };

  const guest = await createOrganization('', body);
  assert.equal(guest.status, 401, guest.text);
  assert.equal(guest.json?.code, 'unauthenticated');

  const asOrgAdmin = await createOrganization(orgAdminCookie, body);
  assert.equal(asOrgAdmin.status, 409, asOrgAdmin.text);
  assert.equal(asOrgAdmin.json?.code, 'already_in_organization');

  const asOrgAdminTanpaOrg = await createOrganization(orgAdminTanpaOrgCookie, body);
  assert.equal(asOrgAdminTanpaOrg.status, 403, asOrgAdminTanpaOrg.text);
  assert.equal(asOrgAdminTanpaOrg.json?.code, 'forbidden_role');

  const asSuperAdmin = await createOrganization(superAdminCookie, body);
  assert.equal(asSuperAdmin.status, 403, asSuperAdmin.text);
  assert.equal(asSuperAdmin.json?.code, 'forbidden_role');

  const alreadyMember = await createOrganization(memberCookie, body);
  assert.equal(alreadyMember.status, 409, alreadyMember.text);
  assert.equal(alreadyMember.json?.code, 'already_in_organization');

  const organizations = await all<{ id: string }>("SELECT id FROM organizations WHERE name = 'Organisasi Baru'");
  assert.equal(organizations.length, 0, 'penolakan akses tidak boleh membuat organisasi');
});

test('validasi 422 memberi pesan Indonesia per isian name dan type', async () => {
  const cookie = await seedCreator('u_self_invalid', 'self-invalid@example.test');
  const cases: Array<{ body: Record<string, unknown>; field: 'name' | 'type'; message: string }> = [
    { body: { name: '   ', type: 'school' }, field: 'name', message: 'Nama organisasi wajib diisi.' },
    { body: { name: 'x'.repeat(201), type: 'school' }, field: 'name', message: 'Nama organisasi maksimal 200 karakter.' },
    { body: { name: 'Organisasi Valid' }, field: 'type', message: 'Tipe organisasi wajib dipilih.' },
    { body: { name: 'Organisasi Valid', type: 'hospital' }, field: 'type', message: 'Tipe organisasi tidak valid.' },
  ];

  for (const item of cases) {
    const reply = await createOrganization(cookie, item.body);
    assert.equal(reply.status, 422, `${item.message}: ${reply.text}`);
    assert.equal(reply.json?.code, 'validation_error');
    const details = reply.json?.details as { fields?: Record<string, string> } | undefined;
    assert.equal(details?.fields?.[item.field], item.message);
    assert.equal(reply.json?.error, item.message);
  }

  const account = await get<{ role: string; organization_id: string | null }>(
    'SELECT role, organization_id FROM accounts WHERE id = ?',
    'u_self_invalid',
  );
  assert.equal(account?.role, 'creator');
  assert.equal(account?.organization_id, null);
});

test('rate limit ketat: percobaan ke-6 untuk akun+IP yang sama ditolak 429', async () => {
  const cookie = await seedCreator('u_self_rate', 'self-rate@example.test');
  let last: Reply | undefined;
  for (let i = 0; i < 6; i += 1) {
    last = await createOrganization(cookie, { name: '', type: 'school' });
    if (i < 5) assert.equal(last.status, 422, `percobaan ke-${i + 1} harus masih divalidasi, bukan dilimit`);
  }
  assert.equal(last?.status, 429, last?.text ?? '');
  assert.equal(last?.json?.code, 'rate_limited');
});

test('rollback: kegagalan penyalinan notice membatalkan organisasi dan perubahan role akun', async () => {
  await seedPlatformDefaults();
  const cookie = await seedCreator('u_self_rollback', 'self-rollback@example.test');
  await run('DELETE FROM platform_notices');

  const reply = await createOrganization(cookie, { name: 'Organisasi Gagal Notice', type: 'company' });
  assert.equal(reply.status, 422, reply.text);
  assert.equal(reply.json?.code, 'notice_version_unavailable');

  const organization = await get<{ id: string }>("SELECT id FROM organizations WHERE name = 'Organisasi Gagal Notice'");
  assert.equal(organization, undefined, 'INSERT organizations harus ikut rollback');
  const account = await get<{ role: string; organization_id: string | null }>(
    'SELECT role, organization_id FROM accounts WHERE id = ?',
    'u_self_rollback',
  );
  assert.equal(account?.role, 'creator', 'role akun tidak boleh berubah bila transaksi gagal');
  assert.equal(account?.organization_id, null, 'organization_id tidak boleh terpasang bila transaksi gagal');
  const audits = await all<{ id: string }>("SELECT id FROM audit_logs WHERE action = 'Buat organisasi mandiri'");
  assert.equal(audits.length, 0, 'audit tidak boleh tersimpan dari transaksi yang rollback');
});

test('dua akun paralel dapat membuat dua organisasi dengan nama sama tanpa saling merusak', async () => {
  await seedPlatformDefaults();
  const cookieA = await seedCreator('u_self_parallel_a', 'self-parallel-a@example.test');
  const cookieB = await seedCreator('u_self_parallel_b', 'self-parallel-b@example.test');
  const body = { name: 'Nama Organisasi Sama', type: 'higher_education' };

  const [replyA, replyB] = await Promise.all([
    createOrganization(cookieA, body),
    createOrganization(cookieB, body),
  ]);
  assert.equal(replyA.status, 201, `A: ${replyA.text}`);
  assert.equal(replyB.status, 201, `B: ${replyB.text}`);

  const idA = responseAccount(replyA).organization_id;
  const idB = responseAccount(replyB).organization_id;
  assert.equal(typeof idA, 'string');
  assert.equal(typeof idB, 'string');
  assert.notEqual(idA, idB, 'nama boleh sama tetapi id organisasi harus berbeda');

  const organizations = await all<{ id: string }>('SELECT id FROM organizations WHERE name = ?', body.name);
  assert.equal(organizations.length, 2, 'nama organisasi tidak wajib unik');
  const accounts = await all<{ id: string; role: string; organization_id: string | null }>(
    "SELECT id, role, organization_id FROM accounts WHERE id IN ('u_self_parallel_a', 'u_self_parallel_b') ORDER BY id",
  );
  assert.deepEqual(
    accounts.map((account) => [account.id, account.role, account.organization_id]),
    [
      ['u_self_parallel_a', 'org_admin', idA],
      ['u_self_parallel_b', 'org_admin', idB],
    ],
  );
  const notices = await get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM organization_notices WHERE organization_id IN (?, ?)',
    String(idA),
    String(idB),
  );
  assert.equal(Number(notices?.count ?? 0), 2, 'masing-masing organisasi harus mendapat salinan notice aktifnya');
});
