import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, lockTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';

const { app } = await import('../app.ts');
const { all, get, nowIso, run } = await import('../db.ts');
const { hashPassword } = await import('../password.ts');
const { insertCredentialAccount } = await import('../account-store.ts');
const { resetRateLimits } = await import('../security.ts');
const { invitationExpiry } = await import('../organization-invitations.ts');

const PASSWORD = 'SandiOnboarding123!';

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
    'User-Agent': 'invite-onboarding-test',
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

async function seedOrg(id = 'org_onboard', name = 'SMA Nusantara'): Promise<void> {
  await run(
    `INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, notice_version, created_at)
     VALUES (?, ?, 'school', '/privacy', '/terms', '1.0', ?)`,
    id,
    name,
    nowIso(),
  );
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

async function seedInvite(options: {
  id: string;
  organizationId: string;
  code: string;
  createdBy: string;
  expiresAt?: string;
  revokedAt?: string | null;
  usedAt?: string | null;
  usedBy?: string | null;
}): Promise<void> {
  const createdAt = nowIso();
  await run(
    `INSERT INTO organization_invitations (id, organization_id, code, created_by, created_at, expires_at, revoked_at, used_at, used_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    options.id,
    options.organizationId,
    options.code,
    options.createdBy,
    createdAt,
    options.expiresAt ?? invitationExpiry(createdAt),
    options.revokedAt ?? null,
    options.usedAt ?? null,
    options.usedBy ?? null,
  );
}

test('redeem berhasil memasang organization_id, mengonsumsi kode atomik, dan mencatat audit tanpa kode mentah', async () => {
  await seedOrg('org_alpha');
  await seedCreator('u_org_issuer', 'issuer@example.test', 'org_alpha', 'org_admin');
  const cookie = await seedCreator('u_creator_1', 'creator1@example.test');
  await seedInvite({
    id: 'oi_valid_1',
    organizationId: 'org_alpha',
    code: 'ORG-ALPHA-2026',
    createdBy: 'u_org_issuer',
  });

  const reply = await request('/api/v1/auth/organization-invite/redeem', {
    body: { code: '  org-alpha-2026  ' },
    cookie,
  });
  assert.equal(reply.status, 200, reply.text);
  const account = (reply.json as { data?: { account?: Record<string, unknown> } }).data?.account;
  assert.equal(account?.id, 'u_creator_1');
  assert.equal(account?.organization_id, 'org_alpha');
  assert.equal(account?.invite_onboarding_dismissed_at, null);

  const dbAccount = await get<{ organization_id: string | null }>('SELECT organization_id FROM accounts WHERE id = ?', 'u_creator_1');
  assert.equal(dbAccount?.organization_id, 'org_alpha');

  const dbInvite = await get<{ used_at: string | null; used_by: string | null }>(
    'SELECT used_at, used_by FROM organization_invitations WHERE id = ?',
    'oi_valid_1',
  );
  assert.ok(dbInvite?.used_at, 'used_at harus terisi');
  assert.equal(dbInvite?.used_by, 'u_creator_1');

  const audits = await all<{ actor: string; action: string; outcome: string; metadata: string | null; organization_id: string | null }>(
    "SELECT actor, action, outcome, metadata, organization_id FROM audit_logs WHERE action = 'Gabung organisasi via undangan'",
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.outcome, 'berhasil');
  assert.equal(audits[0]?.organization_id, 'org_alpha', 'audit redeem berhasil harus masuk lingkup organisasi tujuan');
  assert.ok(!JSON.stringify(audits[0]).includes('ORG-ALPHA-2026'), 'audit tidak boleh menyimpan kode undangan mentah');
});

test('registrasi dengan kode undangan mengaudit registrasi pada lingkup organisasi tanpa kode mentah', async () => {
  await seedOrg('org_register');
  await seedCreator('u_register_issuer', 'register-issuer@example.test', 'org_register', 'org_admin');
  await seedInvite({
    id: 'oi_register_1',
    organizationId: 'org_register',
    code: 'ORG-REGISTER-2026',
    createdBy: 'u_register_issuer',
  });

  const reply = await request('/api/v1/auth/register', {
    body: {
      name: 'Anggota Undangan',
      email: 'anggota-undangan@example.test',
      password: PASSWORD,
      acceptTerms: true,
      invite_code: 'org-register-2026',
    },
  });
  assert.equal(reply.status, 201, reply.text);
  const account = (reply.json as { data?: { account?: Record<string, unknown> } }).data?.account;
  assert.equal(account?.organization_id, 'org_register');
  const accountId = account?.id;
  assert.ok(typeof accountId === 'string', 'respons registrasi harus membawa id akun');

  const audits = await all<{ account_id: string | null; outcome: string; metadata: string | null; organization_id: string | null }>(
    "SELECT account_id, outcome, metadata, organization_id FROM audit_logs WHERE action = 'Registrasi' AND account_id = ?",
    accountId,
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.outcome, 'berhasil');
  assert.equal(audits[0]?.organization_id, 'org_register', 'audit registrasi undangan harus masuk lingkup organisasi tujuan');
  assert.ok(!JSON.stringify(audits[0]).includes('ORG-REGISTER-2026'), 'audit tidak boleh menyimpan kode undangan mentah');
});

test('kode invalid, terpakai, dicabut, atau kedaluwarsa semuanya mengembalikan 422 dengan pesan sama', async () => {
  await seedOrg('org_beta');
  await seedCreator('u_beta_admin', 'beta-admin@example.test', 'org_beta', 'org_admin');
  const cookie = await seedCreator('u_beta_creator', 'beta-creator@example.test');

  const past = new Date(Date.now() - 60_000).toISOString();
  await seedInvite({ id: 'oi_used', organizationId: 'org_beta', code: 'ORG-USED', createdBy: 'u_beta_admin', usedAt: past, usedBy: 'u_beta_admin' });
  await seedInvite({ id: 'oi_revoked', organizationId: 'org_beta', code: 'ORG-REVOKED', createdBy: 'u_beta_admin', revokedAt: past });
  await seedInvite({ id: 'oi_expired', organizationId: 'org_beta', code: 'ORG-EXPIRED', createdBy: 'u_beta_admin', expiresAt: past });

  const cases = ['', 'ORG-TIDAK-ADA', 'ORG-USED', 'ORG-REVOKED', 'ORG-EXPIRED'];
  const messages = new Set<string>();
  for (const code of cases) {
    const reply = await request('/api/v1/auth/organization-invite/redeem', { body: { code }, cookie });
    assert.equal(reply.status, 422, `kode "${code}" harus 422: ${reply.text}`);
    assert.equal(reply.json?.code, 'invalid_invite_code');
    assert.equal(typeof reply.json?.error, 'string');
    messages.add(String(reply.json?.error));
  }
  assert.equal(messages.size, 1, 'semua kondisi kode tidak berlaku harus memakai pesan identik');
});

test('akun yang sudah berorganisasi ditolak 409 already_in_organization', async () => {
  await seedOrg('org_one');
  await seedOrg('org_two', 'SMA Dua');
  await seedCreator('u_two_admin', 'two-admin@example.test', 'org_two', 'org_admin');
  const cookie = await seedCreator('u_already_org', 'already@example.test', 'org_one');
  await seedInvite({ id: 'oi_two', organizationId: 'org_two', code: 'ORG-TWO', createdBy: 'u_two_admin' });

  const reply = await request('/api/v1/auth/organization-invite/redeem', { body: { code: 'ORG-TWO' }, cookie });
  assert.equal(reply.status, 409, reply.text);
  assert.equal(reply.json?.code, 'already_in_organization');

  const invite = await get<{ used_at: string | null }>('SELECT used_at FROM organization_invitations WHERE id = ?', 'oi_two');
  assert.equal(invite?.used_at, null, 'kode tidak boleh terpakai saat 409');
});

test('bukan creator ditolak 403 dan tanpa sesi ditolak 401', async () => {
  await seedOrg('org_roles');
  const orgAdminCookie = await seedCreator('u_org_admin', 'org-admin@example.test', 'org_roles', 'org_admin');
  const superAdminCookie = await seedCreator('u_super_admin', 'super-admin@example.test', null, 'super_admin');

  const guest = await request('/api/v1/auth/organization-invite/redeem', { body: { code: 'ORG-ANY' } });
  assert.equal(guest.status, 401, guest.text);

  const guestDismiss = await request('/api/v1/auth/organization-invite/dismiss', { method: 'POST' });
  assert.equal(guestDismiss.status, 401, guestDismiss.text);

  const asOrgAdmin = await request('/api/v1/auth/organization-invite/redeem', { body: { code: 'ORG-ANY' }, cookie: orgAdminCookie });
  assert.equal(asOrgAdmin.status, 403, asOrgAdmin.text);

  const asSuperAdmin = await request('/api/v1/auth/organization-invite/redeem', { body: { code: 'ORG-ANY' }, cookie: superAdminCookie });
  assert.equal(asSuperAdmin.status, 403, asSuperAdmin.text);
});

test('race sekali-pakai: dua redeem paralel kode sama menghasilkan tepat satu berhasil dan satu 422', async () => {
  await seedOrg('org_race');
  await seedCreator('u_race_admin', 'race-admin@example.test', 'org_race', 'org_admin');
  const cookieA = await seedCreator('u_race_a', 'race-a@example.test');
  const cookieB = await seedCreator('u_race_b', 'race-b@example.test');
  await seedInvite({ id: 'oi_race', organizationId: 'org_race', code: 'ORG-RACE-1', createdBy: 'u_race_admin' });

  const [resA, resB] = await Promise.all([
    request('/api/v1/auth/organization-invite/redeem', { body: { code: 'ORG-RACE-1' }, cookie: cookieA }),
    request('/api/v1/auth/organization-invite/redeem', { body: { code: 'ORG-RACE-1' }, cookie: cookieB }),
  ]);
  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 422], `hasil paralel harus satu 200 dan satu 422, dapat: ${resA.status}, ${resB.status}`);

  const members = await all<{ id: string }>(
    "SELECT id FROM accounts WHERE id IN ('u_race_a', 'u_race_b') AND organization_id = 'org_race'",
  );
  assert.equal(members.length, 1, 'tepat satu akun yang tergabung ke organisasi');
  const invite = await get<{ used_by: string | null }>('SELECT used_by FROM organization_invitations WHERE id = ?', 'oi_race');
  assert.equal(invite?.used_by, members[0]?.id);

  const loserId = members[0]?.id === 'u_race_a' ? 'u_race_b' : 'u_race_a';
  const loserAudits = await all<{ outcome: string }>(
    "SELECT outcome FROM audit_logs WHERE action = 'Gabung organisasi via undangan' AND actor = ?",
    loserId,
  );
  assert.equal(loserAudits.length, 1, 'pihak yang kalah race tetap wajib punya jejak audit kegagalan');
  assert.equal(loserAudits[0]?.outcome, 'gagal');
});

test('rate limit redeem menolak 429 setelah melewati ambang per akun+IP', async () => {
  const cookie = await seedCreator('u_rate_creator', 'rate-creator@example.test');
  let last: Reply | undefined;
  for (let i = 0; i < 21; i += 1) {
    last = await request('/api/v1/auth/organization-invite/redeem', { body: { code: `ORG-GUESS-${i}` }, cookie });
    if (i < 20) assert.equal(last.status, 422, `percobaan ke-${i + 1} belum boleh kena limit`);
  }
  assert.equal(last?.status, 429, last?.text ?? '');
  assert.equal(last?.json?.code, 'rate_limited');
});

test('race dismiss paralel menghasilkan tepat satu baris audit', async () => {
  const cookie = await seedCreator('u_dismiss_race', 'dismiss-race@example.test');

  // Kunci baris akun lebih dulu agar kedua request pasti menyelesaikan requireAuth
  // (membaca dismissed_at NULL) sebelum salah satu UPDATE diizinkan berjalan.
  const locker = new Client({ connectionString: databaseUrl });
  await locker.connect();
  let first: Reply | undefined;
  let second: Reply | undefined;
  try {
    await locker.query('BEGIN');
    await locker.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', ['u_dismiss_race']);
    const pending = [
      request('/api/v1/auth/organization-invite/dismiss', { method: 'POST', cookie }),
      request('/api/v1/auth/organization-invite/dismiss', { method: 'POST', cookie }),
    ];

    await new Promise((resolve) => setTimeout(resolve, 500));
    await locker.query('COMMIT');
    [first, second] = await Promise.all(pending);
  } finally {
    await locker.end();
  }

  assert.equal(first?.status, 200, first?.text ?? '');
  assert.equal(second?.status, 200, second?.text ?? '');

  const firstTimestamp = (first?.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } } | null)?.data?.account?.invite_onboarding_dismissed_at;
  const secondTimestamp = (second?.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } } | null)?.data?.account?.invite_onboarding_dismissed_at;
  assert.equal(secondTimestamp, firstTimestamp, 'kedua respons race harus membawa stempel dismiss pertama');

  const dismissAudits = await all<{ outcome: string }>(
    "SELECT outcome FROM audit_logs WHERE action = 'Lewati onboarding organisasi' AND actor = ?",
    'u_dismiss_race',
  );
  assert.equal(dismissAudits.length, 1, 'dua dismiss paralel tidak boleh menulis audit ganda');
  assert.equal(dismissAudits[0]?.outcome, 'berhasil');
});

test('dismiss bersifat idempoten dan invite_onboarding_dismissed_at terbawa di login, me, dan bootstrap', async () => {
  const cookie = await seedCreator('u_dismiss', 'dismiss@example.test');

  const meBefore = await request('/api/v1/auth/me', { cookie });
  assert.equal(meBefore.status, 200);
  assert.equal((meBefore.json as { data?: { account?: { invite_onboarding_dismissed_at?: unknown } } }).data?.account?.invite_onboarding_dismissed_at, null);

  const first = await request('/api/v1/auth/organization-invite/dismiss', { method: 'POST', cookie });
  assert.equal(first.status, 200, first.text);
  const firstTimestamp = (first.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } }).data?.account?.invite_onboarding_dismissed_at;
  assert.equal(typeof firstTimestamp, 'string');

  const second = await request('/api/v1/auth/organization-invite/dismiss', { method: 'POST', cookie });
  assert.equal(second.status, 200, second.text);
  const secondTimestamp = (second.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } }).data?.account?.invite_onboarding_dismissed_at;
  assert.equal(secondTimestamp, firstTimestamp, 'dismiss kedua harus idempoten dan mempertahankan stempel waktu pertama');

  const dismissAudits = await all<{ outcome: string }>(
    "SELECT outcome FROM audit_logs WHERE action = 'Lewati onboarding organisasi' AND actor = ?",
    'u_dismiss',
  );
  assert.equal(dismissAudits.length, 1, 'dismiss pertama wajib teraudit; panggilan idempoten tidak menambah baris');
  assert.equal(dismissAudits[0]?.outcome, 'berhasil');

  const meAfter = await request('/api/v1/auth/me', { cookie });
  assert.equal(meAfter.status, 200);
  assert.equal(
    (meAfter.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } }).data?.account?.invite_onboarding_dismissed_at,
    firstTimestamp,
  );

  const bootstrapAfter = await request('/api/v1/bootstrap', { cookie });
  assert.equal(bootstrapAfter.status, 200);
  assert.equal(
    (bootstrapAfter.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } }).data?.account?.invite_onboarding_dismissed_at,
    firstTimestamp,
  );

  const relogin = await login('dismiss@example.test');
  assert.equal(relogin.status, 200);
  assert.equal(
    (relogin.json as { data?: { account?: { invite_onboarding_dismissed_at?: string | null } } }).data?.account?.invite_onboarding_dismissed_at,
    firstTimestamp,
  );
});

test('POST /api/auth/update-user tidak dapat menulis invite_onboarding_dismissed_at atau organization_id', async () => {
  await seedOrg('org_target');
  const cookie = await seedCreator('u_no_escalate', 'no-escalate@example.test');

  const attempt = (body: Record<string, unknown>) =>
    request('/api/auth/update-user', { body, cookie, origin: true });

  const tryDismiss = await attempt({ invite_onboarding_dismissed_at: '2026-12-09T00:00:00.000Z' });
  assert.notEqual(tryDismiss.status, 200, `kolom invite_onboarding_dismissed_at wajib ditolak: ${tryDismiss.text}`);

  const tryOrg = await attempt({ organization_id: 'org_target' });
  assert.notEqual(tryOrg.status, 200, `kolom organization_id wajib ditolak: ${tryOrg.text}`);

  const tryCombined = await attempt({
    name: 'Nama Valid',
    invite_onboarding_dismissed_at: '2026-12-09T00:00:00.000Z',
    organization_id: 'org_target',
  });
  // Better Auth mengabaikan field input:false bila dikirim bersama field sah `name`,
  // tetapi nilai di DB tetap tidak boleh berubah.
  assert.ok([200, 400, 403, 422].includes(tryCombined.status), tryCombined.text);

  const row = await get<{ organization_id: string | null; invite_onboarding_dismissed_at: string | null }>(
    'SELECT organization_id, invite_onboarding_dismissed_at FROM accounts WHERE id = ?',
    'u_no_escalate',
  );
  assert.equal(row?.organization_id, null, 'organization_id tidak boleh berubah lewat update-user');
  assert.equal(row?.invite_onboarding_dismissed_at, null, 'invite_onboarding_dismissed_at tidak boleh berubah lewat update-user');
});
