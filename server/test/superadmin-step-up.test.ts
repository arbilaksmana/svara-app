import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { all, get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { resetRateLimits, hashPassword } = await import('../security.ts');
const { insertCredentialAccount } = await import('../account-store.ts');

const DEMO_PASSWORD = 'SvaraDemo123!';
const WRONG_PASSWORD = 'SandiSalah123!';

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
let base = '';

interface Result {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
}

async function login(email: string, password = DEMO_PASSWORD): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, `login ${email}: ${await response.text()}`);
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function patchAccount(cookie: string, accountId: string, body: Record<string, unknown>): Promise<Result> {
  const response = await fetch(`${base}/admin/accounts/${accountId}`, {
    method: 'PATCH',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? JSON.parse(text) as Record<string, unknown> : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function auditRowsFor(accountId: string): Promise<Array<{ outcome: string; metadata: string | null }>> {
  return all<{ outcome: string; metadata: string | null }>(
    "SELECT outcome, metadata FROM audit_logs WHERE action = 'Ubah akun' AND object = ? ORDER BY at, id",
    accountId,
  );
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  process.env.SEED_PASSWORD = DEMO_PASSWORD;
  unlockTestDatabase = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

beforeEach(() => {
  resetRateLimits();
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

test('step-up wajib untuk role/status: tanpa sandi 403, sandi salah 403, sandi benar berhasil, dan sandi tidak bocor ke audit', async () => {
  const admin = await login('admin@svara.local');

  const missing = await patchAccount(admin, 'u_creator_b', { status: 'suspended' });
  assert.equal(missing.status, 403, missing.text);
  assert.equal((missing.json as { code?: string }).code, 'step_up_required');

  const wrong = await patchAccount(admin, 'u_creator_b', { status: 'suspended', step_up_password: WRONG_PASSWORD });
  assert.equal(wrong.status, 403, wrong.text);
  assert.equal((wrong.json as { code?: string }).code, 'step_up_invalid');

  const correct = await patchAccount(admin, 'u_creator_b', { status: 'suspended', step_up_password: DEMO_PASSWORD });
  assert.equal(correct.status, 200, correct.text);
  assert.equal((correct.json as { data?: { status?: string } }).data?.status, 'suspended');
  const stored = await get<{ status: string }>('SELECT status FROM accounts WHERE id = ?', 'u_creator_b');
  assert.equal(stored?.status, 'suspended');

  const rows = await auditRowsFor('u_creator_b');
  assert.equal(rows.filter((row) => row.outcome === 'gagal').length, 2, 'dua penolakan step-up teraudit');
  assert.equal(rows.filter((row) => row.outcome === 'berhasil').length, 1, 'mutasi berhasil teraudit');
  const serialized = JSON.stringify(rows);
  assert.ok(!serialized.includes('step_up_password'), 'nama field sandi step-up tidak boleh masuk audit');
  assert.ok(!serialized.includes(DEMO_PASSWORD), 'sandi benar tidak boleh masuk audit');
  assert.ok(!serialized.includes(WRONG_PASSWORD), 'sandi salah tidak boleh masuk audit');
});

test('kehadiran key role/status memicu step-up walau nilainya tidak berubah', async () => {
  const admin = await login('admin@svara.local');
  const sameRole = await patchAccount(admin, 'u_creator_b', { role: 'creator' });
  assert.equal(sameRole.status, 403, sameRole.text);
  assert.equal((sameRole.json as { code?: string }).code, 'step_up_required');
});

test('PATCH display_name saja tidak memerlukan step-up dan nama tersimpan', async () => {
  const admin = await login('admin@svara.local');
  const renamed = await patchAccount(admin, 'u_creator_b', { display_name: 'Sinta Maharani Baru' });
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal((renamed.json as { data?: { display_name?: string } }).data?.display_name, 'Sinta Maharani Baru');
  const stored = await get<{ display_name: string; status: string }>('SELECT display_name, status FROM accounts WHERE id = ?', 'u_creator_b');
  assert.equal(stored?.display_name, 'Sinta Maharani Baru');
});

test('aktor tanpa credential password mendapat 403 step_up_unavailable', async () => {
  await insertCredentialAccount({
    id: 'u_google_stepup',
    email: 'google.stepup@svara.local',
    displayName: 'Super Google',
    role: 'super_admin',
    passwordHash: await hashPassword(DEMO_PASSWORD),
  });
  const cookie = await login('google.stepup@svara.local');
  try {
    await run("DELETE FROM account WHERE provider_id = 'credential' AND user_id = ?", 'u_google_stepup');
    const response = await patchAccount(cookie, 'u_creator_b', { status: 'active', step_up_password: DEMO_PASSWORD });
    assert.equal(response.status, 403, response.text);
    assert.equal((response.json as { code?: string }).code, 'step_up_unavailable');
  } finally {
    // Jangan biarkan super admin tambahan mengubah hasil guard super admin terakhir di tes lain.
    await run("UPDATE accounts SET role = 'creator', status = 'suspended', updated_at = CURRENT_TIMESTAMP WHERE id = ?", 'u_google_stepup');
    await run('DELETE FROM session WHERE user_id = ?', 'u_google_stepup');
  }
});

test('step-up dibatasi lima verifikasi: percobaan keenam 429 rate_limited', async () => {
  const admin = await login('admin@svara.local');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await patchAccount(admin, 'u_creator_b', { status: 'active', step_up_password: WRONG_PASSWORD });
    assert.equal(response.status, 403, `percobaan ${attempt + 1}: ${response.text}`);
    assert.equal((response.json as { code?: string }).code, 'step_up_invalid');
  }
  const limited = await patchAccount(admin, 'u_creator_b', { status: 'active', step_up_password: WRONG_PASSWORD });
  assert.equal(limited.status, 429, limited.text);
  assert.equal((limited.json as { code?: string }).code, 'rate_limited');
});

test('regresi invariant: super admin terakhir tetap tidak dapat diturunkan setelah step-up valid', async () => {
  const admin = await login('admin@svara.local');
  const demote = await patchAccount(admin, 'u_admin', { role: 'creator', step_up_password: DEMO_PASSWORD });
  assert.equal(demote.status, 409, demote.text);
  assert.equal((demote.json as { code?: string }).code, 'last_super_admin');
  const stored = await get<{ role: string; status: string }>('SELECT role, status FROM accounts WHERE id = ?', 'u_admin');
  assert.deepEqual(stored, { role: 'super_admin', status: 'active' });
});
