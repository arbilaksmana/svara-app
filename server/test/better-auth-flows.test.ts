import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import { resetTokenFromEmail, verificationTokenFromEmail, waitForAuthEmail } from './auth-email.ts';

process.env.NODE_ENV = 'test';
process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
process.env.GOOGLE_CLIENT_ID = 'google-test-client';
process.env.GOOGLE_CLIENT_SECRET = 'google-test-secret';

const { app } = await import('../app.ts');
const { auth } = await import('../auth.ts');
const { all, get, run } = await import('../db.ts');
const { hashPassword } = await import('../password.ts');
const { insertCredentialAccount } = await import('../account-store.ts');
const { resetRateLimits } = await import('../security.ts');

const PASSWORD = 'SandiLama123!';
const NEW_PASSWORD = 'SandiBaru123!';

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
  location: string | null;
}

async function request(path: string, options: { method?: string; body?: unknown; cookie?: string; csrf?: boolean; origin?: boolean } = {}): Promise<Reply> {
  const headers = new Headers({ Accept: 'application/json', 'User-Agent': 'better-auth-flow-test' });
  if (options.csrf !== false) headers.set('X-Svara-Client', 'web');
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
    json = text ? JSON.parse(text) as Record<string, unknown> : null;
  } catch {
    json = null;
  }
  return {
    status: response.status,
    json,
    text,
    cookies: response.headers.getSetCookie(),
    location: response.headers.get('location'),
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

async function auditRows(action?: string): Promise<Array<{ actor: string; action: string; outcome: string; account_id: string | null }>> {
  return all(
    `SELECT actor, action, outcome, account_id FROM audit_logs
      WHERE ($1::text IS NULL OR action = $1) AND action IN ('Masuk', 'Keluar', 'Registrasi')
      ORDER BY at, id`,
    action ?? null,
  );
}

async function auditActionRows(action: string): Promise<Array<{ actor: string; action: string; outcome: string; account_id: string | null; metadata: string | null }>> {
  return all(
    'SELECT actor, action, outcome, account_id, metadata FROM audit_logs WHERE action = ? ORDER BY at, id',
    action,
  );
}

async function verifyEmail(email: string): Promise<void> {
  const mail = await waitForAuthEmail(process.env.TEST_DATABASE_URL!, email, 'Verifikasi email');
  assert.match(mail.text_body, /callbackURL=%2Fauth%2Flogin%3Fverified%3D1/u, 'tautan email harus kembali ke login dengan status verifikasi');
  // T25: masa berlaku di email mengikuti setelan, dan ada pada HTML maupun teks biasa.
  assert.equal(auth.options.emailVerification.expiresIn, 3600);
  for (const body of [mail.text_body, mail.html_body]) assert.match(body, /berlaku 1 jam, sampai /u);
  const token = verificationTokenFromEmail(mail.text_body);
  const verified = await request(`/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent('/auth/login?verified=1')}`);
  assert.equal(verified.status, 302, `verifikasi: ${verified.text}`);
  assert.equal(verified.location, '/auth/login?verified=1');
}

test('token verifikasi tidak valid kembali ke login dengan galat yang jelas', async () => {
  const invalid = await request(`/api/auth/verify-email?token=token-tidak-valid&callbackURL=${encodeURIComponent('/auth/login?verified=1')}`);
  assert.equal(invalid.status, 302, invalid.text);
  assert.equal(invalid.location, '/auth/login?verified=1&error=INVALID_TOKEN');
});

test('sandi scrypt lama tetap login, audit masuk/keluar lengkap, dan cookie legacy tidak berlaku', async () => {
  await insertCredentialAccount({
    id: 'u_legacy',
    email: 'legacy@example.test',
    displayName: 'Legacy',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });

  const wrong = await login('legacy@example.test', 'SalahTotal123!');
  assert.equal(wrong.status, 401);
  assert.equal((wrong.json as { code?: string }).code, 'invalid_credentials');

  const legacyCookie = 'svara_session=token-legacy-buatan-lama';
  assert.equal((await request('/api/v1/auth/me', { cookie: legacyCookie })).status, 401, 'sesi Postgres lama tidak dipertahankan');
  const legacyTable = await get<{ exists: boolean }>("SELECT to_regclass('public.sessions') IS NOT NULL AS exists");
  assert.equal(legacyTable?.exists, false, 'tabel sessions legacy dihapus migrasi 040');

  const ok = await login('legacy@example.test');
  assert.equal(ok.status, 200, ok.text);
  const cookie = sessionCookie(ok);
  assert.equal((await request('/api/v1/auth/me', { cookie })).status, 200);

  const out = await request('/api/v1/auth/logout', { method: 'POST', cookie });
  assert.equal(out.status, 200, out.text);
  assert.equal((await request('/api/v1/auth/me', { cookie })).status, 401);

  const rows = await auditRows();
  assert.deepEqual(rows.map((row) => [row.actor, row.action, row.outcome]), [
    ['legacy@example.test', 'Masuk', 'gagal'],
    ['u_legacy', 'Masuk', 'berhasil'],
    ['u_legacy', 'Keluar', 'berhasil'],
  ]);
});

test('registrasi email menolak bypass consent, mewajibkan verifikasi, dapat kirim ulang, lalu login', async () => {
  const direct = await request('/api/auth/sign-up/email', {
    body: { name: 'Tanpa Consent', email: 'direct@example.test', password: PASSWORD },
  });
  assert.equal(direct.status, 422, direct.text);
  assert.equal((direct.json as { code?: string }).code, 'terms_required');

  const email = 'baru@example.test';
  const registered = await request('/api/v1/auth/register', {
    body: { name: 'Creator Baru', email, password: PASSWORD, acceptTerms: true },
  });
  assert.equal(registered.status, 201, registered.text);
  assert.equal(registered.cookies.length, 0);

  const before = await login(email);
  assert.equal(before.status, 403);
  assert.equal((before.json as { code?: string }).code, 'email_not_verified');

  const resend = await request('/api/auth/send-verification-email', {
    body: { email, callbackURL: '/auth/login?verified=1' },
  });
  assert.equal(resend.status, 200, resend.text);
  await verifyEmail(email);

  const after = await login(email);
  assert.equal(after.status, 200, after.text);
  const account = await get<{ email_verified: boolean; role: string; organization_id: string | null }>(
    'SELECT email_verified, role, organization_id FROM accounts WHERE email = ?',
    email,
  );
  assert.deepEqual(account, { email_verified: true, role: 'creator', organization_id: null });
  const rows = await auditRows('Registrasi');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.outcome, 'berhasil');
});

test('token verifikasi email hanya satu kali pakai dan peristiwa verifikasi diaudit tanpa token', async () => {
  const email = 'replay-verify@example.test';
  const registered = await request('/api/v1/auth/register', {
    body: { name: 'Replay Verify', email, password: PASSWORD, acceptTerms: true },
  });
  assert.equal(registered.status, 201, registered.text);

  const mail = await waitForAuthEmail(process.env.TEST_DATABASE_URL!, email, 'Verifikasi email');
  const token = verificationTokenFromEmail(mail.text_body);
  const callback = encodeURIComponent('/auth/login?verified=1');
  const first = await request(`/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${callback}`);
  assert.equal(first.status, 302, first.text);
  assert.equal(first.location, '/auth/login?verified=1');

  const replay = await request(`/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${callback}`);
  assert.equal(replay.status, 302, replay.text);
  assert.notEqual(replay.location, '/auth/login?verified=1', 'token verifikasi tidak boleh sukses saat direplay');
  assert.match(replay.location ?? '', /error=EMAIL_ALREADY_VERIFIED/u);

  const sent = await auditActionRows('Kirim verifikasi email');
  assert.ok(sent.some((row) => row.outcome === 'berhasil' && row.actor === email), 'pengiriman verifikasi diaudit');
  const rows = await auditActionRows('Verifikasi email');
  assert.deepEqual(rows.map((row) => row.outcome), ['berhasil', 'gagal']);
  assert.ok(rows.every((row) => !JSON.stringify(row).includes(token)), 'audit tidak boleh memuat token verifikasi');
});

test('permintaan dan reset sandi diaudit berhasil/gagal tanpa token atau sandi', async () => {
  await insertCredentialAccount({
    id: 'u_reset_audit',
    email: 'reset-audit@example.test',
    displayName: 'Reset Audit',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });

  const invalid = await request('/api/auth/reset-password', { body: { token: 'token-reset-tidak-valid', newPassword: NEW_PASSWORD } });
  assert.equal(invalid.status, 400, invalid.text);
  assert.match((invalid.json as { message?: string }).message ?? '', /Tautan tidak berlaku|sudah digunakan/u);
  const requested = await request('/api/auth/request-password-reset', {
    body: { email: 'reset-audit@example.test', redirectTo: '/auth/reset-password' },
  });
  assert.equal(requested.status, 200, requested.text);
  const mail = await waitForAuthEmail(process.env.TEST_DATABASE_URL!, 'reset-audit@example.test', 'Atur ulang');
  assert.equal(auth.options.emailAndPassword.resetPasswordTokenExpiresIn, 3600);
  for (const body of [mail.text_body, mail.html_body]) assert.match(body, /berlaku 1 jam, sampai /u);
  const token = resetTokenFromEmail(mail.text_body);
  const reset = await request('/api/auth/reset-password', { body: { token, newPassword: NEW_PASSWORD } });
  assert.equal(reset.status, 200, reset.text);

  assert.ok((await auditActionRows('Minta reset sandi')).some((row) => row.outcome === 'berhasil' && row.actor === 'reset-audit@example.test'));
  const rows = await auditActionRows('Reset sandi');
  assert.deepEqual(rows.map((row) => row.outcome), ['gagal', 'berhasil']);
  assert.equal(rows.find((row) => row.outcome === 'berhasil')?.account_id, 'u_reset_audit');
  for (const row of rows) {
    assert.ok(!JSON.stringify(row).includes(token), 'audit tidak boleh memuat token reset');
    assert.ok(!JSON.stringify(row).includes(NEW_PASSWORD), 'audit tidak boleh memuat sandi baru');
  }
});

test('update-user dan pencabutan sesi native diaudit tanpa token sesi', async () => {
  await insertCredentialAccount({
    id: 'u_profile_audit',
    email: 'profile-audit@example.test',
    displayName: 'Profile Audit',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });
  const firstCookie = sessionCookie(await login('profile-audit@example.test', PASSWORD));
  const secondCookie = sessionCookie(await login('profile-audit@example.test', PASSWORD));

  const empty = await request('/api/auth/update-user', { body: {}, cookie: firstCookie, origin: true });
  assert.equal(empty.status, 400, empty.text);
  const changed = await request('/api/auth/update-user', { body: { name: 'Nama Audit Baru' }, cookie: firstCookie, origin: true });
  assert.equal(changed.status, 200, changed.text);
  const revoked = await request('/api/auth/revoke-other-sessions', { method: 'POST', cookie: firstCookie, origin: true });
  assert.equal(revoked.status, 200, revoked.text);
  assert.equal((await request('/api/v1/auth/me', { cookie: secondCookie })).status, 401);

  assert.deepEqual((await auditActionRows('Ubah profil')).map((row) => row.outcome), ['gagal', 'berhasil']);
  const revokeRows = await auditActionRows('Cabut sesi');
  assert.ok(revokeRows.some((row) => row.outcome === 'berhasil' && row.account_id === 'u_profile_audit'));
  assert.ok(revokeRows.every((row) => !JSON.stringify(row).includes(firstCookie)), 'audit tidak boleh memuat token/cookie sesi');
});

test('registrasi kompatibilitas untuk email yang sudah ada generik dan tidak membuat akun kedua', async () => {
  const input = { name: 'Creator Generik', email: 'generik@example.test', password: PASSWORD, acceptTerms: true };
  const first = await request('/api/v1/auth/register', { body: input });
  assert.equal(first.status, 201, first.text);
  const duplicate = await request('/api/v1/auth/register', { body: input });
  assert.equal(duplicate.status, 201, duplicate.text);
  assert.equal((duplicate.json as { code?: string }).code, undefined);
  const firstData = (first.json as { data?: Record<string, unknown> }).data ?? {};
  const duplicateData = (duplicate.json as { data?: Record<string, unknown> }).data ?? {};
  assert.deepEqual(Object.keys(duplicateData).sort(), Object.keys(firstData).sort());
  assert.equal((duplicateData.account as { email?: string }).email, input.email);
  assert.equal(duplicateData.verificationRequired, true);
  const count = await get<{ count: number }>('SELECT COUNT(*)::int AS count FROM accounts WHERE email = ?', input.email);
  assert.equal(count?.count, 1);
});

test('pesan rate limit autentikasi memakai bahasa Indonesia sesuai konteks', async () => {
  let resetLimited: Reply | undefined;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    resetLimited = await request('/api/auth/request-password-reset', {
      body: { email: `reset-limit-${attempt}@example.test`, redirectTo: '/auth/reset-password' },
    });
  }
  assert.equal(resetLimited?.status, 429, resetLimited?.text ?? '');
  assert.match((resetLimited?.json as { message?: string }).message ?? '', /atur ulang kata sandi/u);
  assert.doesNotMatch((resetLimited?.json as { message?: string }).message ?? '', /Too many requests|percobaan masuk/iu);

  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  try {
    resetRateLimits();
    let registerLimited: Reply | undefined;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      registerLimited = await request('/api/v1/auth/register', {
        body: { name: `Batas Daftar ${attempt}`, email: `register-limit-${attempt}@example.test`, password: PASSWORD, acceptTerms: true },
      });
    }
    assert.equal(registerLimited?.status, 429, registerLimited?.text ?? '');
    assert.match((registerLimited?.json as { error?: string }).error ?? '', /pendaftaran/u);
    assert.doesNotMatch((registerLimited?.json as { error?: string }).error ?? '', /percobaan masuk/iu);
  } finally {
    process.env.NODE_ENV = previousEnv;
  }
});

test('lupa sandi memakai email_outbox, token berkedaluwarsa satu kali, dan sandi baru berlaku', async () => {
  await insertCredentialAccount({
    id: 'u_reset',
    email: 'reset@example.test',
    displayName: 'Reset',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });
  const unknown = await request('/api/auth/request-password-reset', {
    body: { email: 'tidakada@example.test', redirectTo: '/auth/reset-password' },
  });
  assert.equal(unknown.status, 200, 'respons akun tak dikenal tetap generik');
  const known = await request('/api/auth/request-password-reset', {
    body: { email: 'reset@example.test', redirectTo: '/auth/reset-password' },
  });
  assert.equal(known.status, 200, known.text);

  const existing = sessionCookie(await login('reset@example.test', PASSWORD));
  assert.equal((await request('/api/v1/auth/me', { cookie: existing })).status, 200);
  const mail = await waitForAuthEmail(process.env.TEST_DATABASE_URL!, 'reset@example.test', 'Atur ulang');
  const token = resetTokenFromEmail(mail.text_body);
  const weak = await request('/api/auth/reset-password', { body: { token, newPassword: 'pendek' } });
  assert.equal(weak.status, 422, weak.text);
  const reset = await request('/api/auth/reset-password', { body: { token, newPassword: NEW_PASSWORD } });
  assert.equal(reset.status, 200, reset.text);
  const replay = await request('/api/auth/reset-password', { body: { token, newPassword: NEW_PASSWORD } });
  assert.equal(replay.status, 400, 'token reset hanya berlaku sekali');
  assert.equal((await login('reset@example.test', PASSWORD)).status, 401);
  assert.equal((await login('reset@example.test', NEW_PASSWORD)).status, 200);
  assert.equal((await request('/api/v1/auth/me', { cookie: existing })).status, 401, 'reset sandi mencabut sesi lama');
});

test('update-user native tidak dapat mengubah peran, status, organisasi, atau consent', async () => {
  await insertCredentialAccount({
    id: 'u_escalate',
    email: 'escalate@example.test',
    displayName: 'Eskalasi',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });
  const cookie = sessionCookie(await login('escalate@example.test', PASSWORD));
  const attempt = (body: Record<string, unknown>) => fetch(`${origin}/api/auth/update-user`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web', Origin: origin, Cookie: cookie },
    body: JSON.stringify(body),
  });
  for (const body of [{ role: 'super_admin' }, { status: 'suspended' }, { organization_id: 'org_tidak_ada' }]) {
    const privileged = await attempt(body);
    assert.notEqual(privileged.status, 200, `kolom privilese ditolak: ${JSON.stringify(body)}`);
  }
  const consent = await attempt({ consent_version: 'palsu', consent_accepted_at: '2026-01-01T00:00:00.000Z' });
  assert.notEqual(consent.status, 200, 'kolom persetujuan ditolak');
  const harmless = await attempt({ name: 'Nama Baru' });
  assert.equal(harmless.status, 200, 'pembaruan profil biasa tetap jalan');
  const row = await get<{ role: string; status: string; organization_id: string | null; consent_version: string | null }>(
    'SELECT role, status, organization_id, consent_version FROM accounts WHERE id = ?',
    'u_escalate',
  );
  assert.equal(row?.role, 'creator');
  assert.equal(row?.status, 'active');
  assert.equal(row?.organization_id, null);
  assert.notEqual(row?.consent_version, 'palsu');
  assert.equal((await request('/api/v1/admin/accounts', { cookie })).status, 403);
});

test('akun suspended ditolak login dan sesi aktifnya tidak lagi dipercaya', async () => {
  await insertCredentialAccount({
    id: 'u_suspended',
    email: 'suspended@example.test',
    displayName: 'Suspended',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });
  const ok = await login('suspended@example.test');
  assert.equal(ok.status, 200);
  const cookie = sessionCookie(ok);
  assert.equal((await request('/api/v1/auth/me', { cookie })).status, 200);

  await run("UPDATE accounts SET status = 'suspended', updated_at = CURRENT_TIMESTAMP WHERE id = 'u_suspended'");
  assert.equal((await request('/api/v1/auth/me', { cookie })).status, 401, 'attachSession wajib menolak akun suspended walau sesi DB masih ada');
  const again = await login('suspended@example.test');
  assert.equal(again.status, 401, again.text);
  assert.equal((again.json as { code?: string }).code, 'invalid_credentials', 'penolakan suspended tidak membocorkan status akun');
});

test('endpoint native change-password dimatikan agar tidak melewati audit dan pencabutan sesi Svara', async () => {
  const response = await request('/api/auth/change-password', {
    body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
  });
  assert.equal(response.status, 404, response.text);
});

test('endpoint Better Auth mutasi tetap dilindungi x-svara-client', async () => {
  const missing = await request('/api/auth/sign-in/email', {
    body: { email: 'x@example.test', password: PASSWORD },
    csrf: false,
  });
  assert.equal(missing.status, 403);
  assert.equal((missing.json as { code?: string }).code, 'csrf_rejected');
  const present = await request('/api/auth/sign-in/email', {
    body: { email: 'x@example.test', password: PASSWORD },
  });
  assert.notEqual(present.status, 403, 'header client yang sah diteruskan ke Better Auth');
});

const googleKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const googleJwk = {
  ...googleKeys.publicKey.export({ format: 'jwk' }),
  kid: 'google-test-key',
  alg: 'RS256',
  use: 'sig',
};

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function googleIdToken(email: string, verified: boolean, name: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: 'google-test-key', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    iss: 'https://accounts.google.com',
    aud: 'google-test-client',
    sub: `google-${email}`,
    email,
    email_verified: verified,
    name,
    picture: null,
    iat: now,
    exp: now + 3600,
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(googleKeys.privateKey).toString('base64url')}`;
}

async function withMockedGoogle<T>(email: string, fn: () => Promise<T>, verified = true): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({
        access_token: 'google-access-token',
        expires_in: 3600,
        token_type: 'Bearer',
        id_token: googleIdToken(email, verified, 'Pengguna Google'),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return new Response(JSON.stringify({ keys: [googleJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function googleCallback(email: string, verified = true): Promise<Reply> {
  return withMockedGoogle(email, async () => {
    const start = await request('/api/auth/sign-in/social', {
      body: { provider: 'google', callbackURL: '/creator' },
    });
    assert.equal(start.status, 200, start.text);
    const url = (start.json as { url?: string }).url;
    assert.ok(url, `authorization URL tidak ada: ${start.text}`);
    const state = new URL(url).searchParams.get('state');
    assert.ok(state);
    const cookie = start.cookies.map((value) => value.split(';')[0]).join('; ');
    return request(`/api/auth/callback/google?code=google-code&state=${encodeURIComponent(state)}`, { cookie });
  }, verified);
}

test('Google callback mock: akun baru menjadi creator personal terverifikasi tanpa verifikasi Svara kedua', async () => {
  const callback = await googleCallback('google.baru@example.test');
  assert.equal(callback.status, 302, callback.text);
  assert.equal(callback.location, '/creator');
  const account = await get<{ email: string; role: string; status: string; organization_id: string | null; email_verified: boolean }>(
    'SELECT email, role, status, organization_id, email_verified FROM accounts WHERE email = ?',
    'google.baru@example.test',
  );
  assert.deepEqual(account, {
    email: 'google.baru@example.test',
    role: 'creator',
    status: 'active',
    organization_id: null,
    email_verified: true,
  });
  const providers = await all<{ provider_id: string }>('SELECT provider_id FROM account WHERE user_id = (SELECT id FROM accounts WHERE email = ?)', 'google.baru@example.test');
  assert.deepEqual(providers.map((row) => row.provider_id), ['google']);
  const cookie = sessionCookie(callback);
  assert.equal((await request('/api/v1/auth/me', { cookie })).status, 200);
  const audit = await get<{ action: string; outcome: string }>(
    "SELECT action, outcome FROM audit_logs WHERE account_id = (SELECT id FROM accounts WHERE email = ?) AND action = 'Masuk'",
    'google.baru@example.test',
  );
  assert.deepEqual(audit, { action: 'Masuk', outcome: 'berhasil' }, 'login Google tercatat di audit');
});

test('Google dengan email tidak terverifikasi ditolak dan tidak membuat akun/sesi', async () => {
  const callback = await googleCallback('google.unverified@example.test', false);
  assert.notEqual(callback.location, '/creator', `callback tidak boleh masuk: ${callback.status} ${callback.location}`);
  assert.equal(callback.cookies.some((cookie) => cookie.startsWith('svara_session=')), false, 'tidak ada sesi untuk email Google yang belum terverifikasi');
  assert.equal(await get('SELECT id FROM accounts WHERE email = ?', 'google.unverified@example.test'), undefined);
  const audit = await get<{ action: string; outcome: string; metadata: string | null }>(
    "SELECT action, outcome, metadata FROM audit_logs WHERE action = 'Masuk' AND outcome = 'gagal' ORDER BY at DESC, id DESC LIMIT 1",
  );
  assert.equal(audit?.action, 'Masuk');
  assert.match(audit?.metadata ?? '', /"provider":"google"/u, 'kegagalan OAuth Google diaudit dengan provider tanpa token');
});

test('Google idToken mengikuti penolakan email belum terverifikasi dan audit login Google', async () => {
  const unverifiedEmail = 'google-id-unverified@example.test';
  const unverified = await withMockedGoogle(unverifiedEmail, async () => request('/api/auth/sign-in/social', {
    body: { provider: 'google', idToken: { token: googleIdToken(unverifiedEmail, false, 'Pengguna Google') } },
  }), false);
  assert.notEqual(unverified.status, 200, `idToken belum terverifikasi tidak boleh masuk: ${unverified.text}`);
  assert.equal(unverified.cookies.some((cookie) => cookie.startsWith('svara_session=')), false);
  assert.equal(await get('SELECT id FROM accounts WHERE email = ?', unverifiedEmail), undefined);

  const verifiedEmail = 'google-id-verified@example.test';
  const verified = await withMockedGoogle(verifiedEmail, async () => request('/api/auth/sign-in/social', {
    body: { provider: 'google', idToken: { token: googleIdToken(verifiedEmail, true, 'Pengguna Google') } },
  }), true);
  assert.equal(verified.status, 200, verified.text);
  assert.equal((await request('/api/v1/auth/me', { cookie: sessionCookie(verified) })).status, 200);
  const audit = await get<{ action: string; outcome: string }>(
    "SELECT action, outcome FROM audit_logs WHERE account_id = (SELECT id FROM accounts WHERE email = ?) AND action = 'Masuk'",
    verifiedEmail,
  );
  assert.deepEqual(audit, { action: 'Masuk', outcome: 'berhasil' }, 'login Google idToken tercatat di audit');
});

test('Google dengan email sama ditautkan ke akun lama, bukan membuat akun kedua', async () => {
  await insertCredentialAccount({
    id: 'u_linked',
    email: 'linked@example.test',
    displayName: 'Linked Legacy',
    role: 'creator',
    passwordHash: await hashPassword(PASSWORD),
  });
  const callback = await googleCallback('linked@example.test');
  assert.equal(callback.status, 302, callback.text);
  const users = await all<{ id: string; display_name: string }>('SELECT id, display_name FROM accounts WHERE email = ?', 'linked@example.test');
  assert.equal(users.length, 1, 'email terverifikasi Google tidak boleh membuat akun kedua');
  assert.equal(users[0]?.id, 'u_linked');
  assert.equal(users[0]?.display_name, 'Linked Legacy', 'profil Svara tidak ditimpa OAuth');
  const providers = await all<{ provider_id: string }>(
    "SELECT provider_id FROM account WHERE user_id = 'u_linked' ORDER BY provider_id",
  );
  assert.deepEqual(providers.map((row) => row.provider_id), ['credential', 'google']);
  assert.equal((await login('linked@example.test')).status, 200, 'sandi lama tetap berlaku setelah penautan Google');
  const linkAudit = await get<{ action: string; outcome: string; account_id: string }>(
    "SELECT action, outcome, account_id FROM audit_logs WHERE action = 'Tautkan akun Google' ORDER BY at DESC, id DESC LIMIT 1",
  );
  assert.deepEqual(linkAudit, { action: 'Tautkan akun Google', outcome: 'berhasil', account_id: 'u_linked' });
});
