import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, databaseUrl, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import { resetTokenFromEmail, waitForAuthEmail } from './auth-email.ts';

process.env.NODE_ENV = 'test';
process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { hashPassword, resetRateLimits } = await import('../security.ts');
const { insertCredentialAccount } = await import('../account-store.ts');

const DEMO_PASSWORD = 'SvaraDemo123!';
const INITIAL_PASSWORD = 'SandiAwal123!';
const NEW_PASSWORD = 'SandiBaru123!';

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
let base = '';
let authBase = '';

interface Result {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  headers: Headers;
}

async function request(path: string, options: { method?: string; body?: unknown; cookie?: string; authPath?: boolean } = {}): Promise<Result> {
  const headers = new Headers({ Accept: 'application/json', 'X-Svara-Client': 'web' });
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${options.authPath ? authBase : base}${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? JSON.parse(text) as Record<string, unknown> : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

async function login(email: string, password: string): Promise<{ cookie: string; result: Result }> {
  const result = await request('/auth/login', { method: 'POST', body: { email, password } });
  return { cookie: (result.headers.get('set-cookie') ?? '').split(';')[0]!, result };
}

async function flagOf(accountId: string): Promise<boolean | undefined> {
  const row = await get<{ password_change_required: boolean }>(
    'SELECT password_change_required FROM accounts WHERE id = ?',
    accountId,
  );
  return row?.password_change_required;
}

before(async () => {
  process.env.SEED_DEMO = '1';
  process.env.SEED_PASSWORD = DEMO_PASSWORD;
  unlockTestDatabase = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  resetRateLimits();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  authBase = `http://127.0.0.1:${address.port}/api/auth`;
});

after(async () => {
  if (server) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
    await promise;
  }
  await closeTestDatabase();
  await unlockTestDatabase?.();
});

test('org admin provisioned berflag, login bisa, endpoint lain 403, dan change-password membersihkan flag', async () => {
  const admin = (await login('admin@svara.local', DEMO_PASSWORD)).cookie;
  const payload = {
    name: 'Yayasan Rotasi Sandi',
    organization_type: 'organization',
    admin: { display_name: 'Admin Rotasi', email: 'rotasi.admin@svara.local', password: INITIAL_PASSWORD },
  };
  const created = await request('/admin/organizations', { method: 'POST', cookie: admin, body: payload });
  assert.equal(created.status, 201, created.text);
  const account = (created.json as { data?: { account?: { id?: string } } }).data?.account;
  assert.ok(account?.id, 'akun admin organisasi dibuat');
  assert.equal(await flagOf(account.id), true, 'akun provisioned wajib ganti sandi');

  const fresh = await login('rotasi.admin@svara.local', INITIAL_PASSWORD);
  assert.equal(fresh.result.status, 200, `login akun berflag tetap boleh: ${fresh.result.text}`);
  const loginAccount = (fresh.result.json as { data?: { account?: { password_change_required?: boolean } } } | null)?.data?.account;
  assert.equal(loginAccount?.password_change_required, true, 'respons login membawa flag agar klien tidak memuat bootstrap yang pasti ditolak');
  const blocked = await request('/bootstrap', { cookie: fresh.cookie });
  assert.equal(blocked.status, 403, blocked.text);
  assert.equal((blocked.json as { code?: string }).code, 'password_change_required');
  assert.match((blocked.json as { error?: string }).error ?? '', /ganti kata sandi|ganti sandi/iu);

  const changed = await request('/auth/change-password', {
    method: 'POST',
    cookie: fresh.cookie,
    body: { current_password: INITIAL_PASSWORD, new_password: NEW_PASSWORD },
  });
  assert.equal(changed.status, 200, changed.text);
  assert.equal(await flagOf(account.id), false, 'change-password meng-clear flag');

  const allowed = await request('/bootstrap', { cookie: fresh.cookie });
  assert.equal(allowed.status, 200, `setelah flag bersih akses normal kembali: ${allowed.text}`);
});

test('reset-password Better Auth juga membersihkan password_change_required', async () => {
  await insertCredentialAccount({
    id: 'u_reset_forced',
    email: 'reset.forced@svara.local',
    displayName: 'Reset Forced',
    role: 'creator',
    passwordHash: await hashPassword(INITIAL_PASSWORD),
  });
  await run('UPDATE accounts SET password_change_required = true WHERE id = ?', 'u_reset_forced');
  assert.equal(await flagOf('u_reset_forced'), true);

  const requested = await request('/request-password-reset', {
    authPath: true,
    body: { email: 'reset.forced@svara.local', redirectTo: '/auth/reset-password' },
  });
  assert.equal(requested.status, 200, requested.text);
  const mail = await waitForAuthEmail(databaseUrl, 'reset.forced@svara.local', 'Atur ulang');
  const token = resetTokenFromEmail(mail.text_body);
  const reset = await request('/reset-password', {
    authPath: true,
    body: { token, newPassword: NEW_PASSWORD },
  });
  assert.equal(reset.status, 200, reset.text);
  assert.equal(await flagOf('u_reset_forced'), false, 'reset sandi meng-clear flag');
});

test('sign-up biasa dan insertCredentialAccount default tidak pernah berflag', async () => {
  const registered = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Creator Biasa', email: 'creator.biasa@svara.local', password: INITIAL_PASSWORD, acceptTerms: true },
  });
  assert.equal(registered.status, 201, registered.text);
  const signup = await get<{ id: string }>('SELECT id FROM accounts WHERE email = ?', 'creator.biasa@svara.local');
  assert.ok(signup?.id);
  assert.equal(await flagOf(signup.id), false, 'akun sign-up biasa tidak dipaksa rotasi');

  // insertCredentialAccount tanpa opsi adalah jalur yang dipakai seed dan bootstrap; defaultnya harus tetap false.
  await insertCredentialAccount({
    id: 'u_default_unflagged',
    email: 'default.unflagged@svara.local',
    displayName: 'Default Unflagged',
    role: 'org_admin',
    organizationId: 'org_smk',
    passwordHash: await hashPassword(INITIAL_PASSWORD),
  });
  assert.equal(await flagOf('u_default_unflagged'), false, 'jalur bootstrap/seed tidak berubah perilaku');
});
