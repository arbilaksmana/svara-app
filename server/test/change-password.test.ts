import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { resetRateLimits, verifyPassword } = await import('../security.ts');

const DEMO_PASSWORD = 'SvaraDemo123!';
const NEW_PASSWORD = 'SandiBaru!2026kuat';

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
let base = '';

async function login(email: string, password: string): Promise<{ status: number; cookie: string }> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password }),
  });
  return { status: response.status, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0]! };
}

async function changePassword(cookie: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${base}/auth/change-password`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify(body),
  });
}

async function me(cookie: string): Promise<number> {
  const response = await fetch(`${base}/auth/me`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
  return response.status;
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

after(async () => {
  if (server) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    await promise;
  }
  await closeTestDatabase();
  await unlockTestDatabase?.();
});

test('ganti sandi berhasil: sandi baru berlaku, sandi lama mati, sesi lain dicabut tetapi sesi aktif tetap hidup', async () => {
  const first = await login('officer@svara.local', DEMO_PASSWORD);
  assert.equal(first.status, 200);
  const second = await login('officer@svara.local', DEMO_PASSWORD);
  assert.equal(second.status, 200);

  const response = await changePassword(first.cookie, { current_password: DEMO_PASSWORD, new_password: NEW_PASSWORD });
  assert.equal(response.status, 200, await response.clone().text());
  const payload = (await response.json()) as { data: { ok: boolean } };
  assert.deepEqual(payload.data, { ok: true }, 'respons sukses minimal { ok: true }');

  assert.equal(await me(first.cookie), 200, 'sesi yang dipakai mengganti tetap hidup');
  assert.equal(await me(second.cookie), 401, 'sesi lain ikut dicabut');

  const oldLogin = await login('officer@svara.local', DEMO_PASSWORD);
  assert.equal(oldLogin.status, 401, 'sandi lama tidak lagi berlaku');
  const newLogin = await login('officer@svara.local', NEW_PASSWORD);
  assert.equal(newLogin.status, 200, 'sandi baru berlaku untuk masuk');

  const auditRow = await get<{ actor: string; outcome: string; account_id: string }>(
    "SELECT actor, outcome, account_id FROM audit_logs WHERE action = 'Ganti kata sandi'",
  );
  assert.ok(auditRow, 'aksi ganti sandi tercatat di audit');
  assert.equal(auditRow.actor, 'u_petugas');
  assert.equal(auditRow.account_id, 'u_petugas');
  assert.equal(auditRow.outcome, 'berhasil');
});

test('sandi lama salah ditolak 403 dan sandi tidak berubah', async () => {
  const session = await login('creator.b@svara.local', DEMO_PASSWORD);
  assert.equal(session.status, 200);
  const response = await changePassword(session.cookie, { current_password: 'salah-total', new_password: NEW_PASSWORD });
  assert.equal(response.status, 403);
  assert.equal(((await response.json()) as { code?: string }).code, 'invalid_current_password');
  const stillValid = await login('creator.b@svara.local', DEMO_PASSWORD);
  assert.equal(stillValid.status, 200, 'sandi lama tidak boleh berubah oleh percobaan gagal');
  assert.equal(await me(session.cookie), 200, 'percobaan gagal tidak boleh mencabut sesi');
});

test('sandi baru lemah ditolak 422 sebelum verifikasi sandi lama', async () => {
  const session = await login('orgadmin@svara.local', DEMO_PASSWORD);
  assert.equal(session.status, 200);
  // Sandi lama sengaja salah: kebijakan lemah wajib menolak lebih dulu (weak_password, bukan invalid_current_password).
  const response = await changePassword(session.cookie, { current_password: 'sandi-lama-salah', new_password: 'pendek' });
  assert.equal(response.status, 422);
  const payload = (await response.json()) as { code?: string };
  assert.equal(payload.code, 'weak_password');
});

test('tanpa sesi ditolak 401', async () => {
  const response = await changePassword('', { current_password: 'x', new_password: NEW_PASSWORD });
  assert.equal(response.status, 401);
  assert.equal(((await response.json()) as { code?: string }).code, 'unauthenticated');
});

test('kolom wajib dan batas panjang divalidasi 422 tanpa mengubah sandi', async () => {
  const session = await login('personal@svara.local', DEMO_PASSWORD);
  assert.equal(session.status, 200);

  const noCurrent = await changePassword(session.cookie, { new_password: NEW_PASSWORD });
  assert.equal(noCurrent.status, 422);
  assert.equal(((await noCurrent.json()) as { code?: string }).code, 'validation_error');

  const noNew = await changePassword(session.cookie, { current_password: DEMO_PASSWORD });
  assert.equal(noNew.status, 422);

  const tooLong = await changePassword(session.cookie, { current_password: DEMO_PASSWORD, new_password: `Aa1!${'x'.repeat(253)}` });
  assert.equal(tooLong.status, 422, 'sandi baru 257 karakter melewati PASSWORD_MAX_LENGTH');
  assert.equal(((await tooLong.json()) as { code?: string }).code, 'validation_error');

  const stillValid = await login('personal@svara.local', DEMO_PASSWORD);
  assert.equal(stillValid.status, 200);
});

test('percobaan kesembilan dalam jendela dibatasi 429 per akun+IP', async () => {
  resetRateLimits();
  try {
    const session = await login('creator.a@svara.local', DEMO_PASSWORD);
    assert.equal(session.status, 200);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await changePassword(session.cookie, { current_password: 'salah-total', new_password: NEW_PASSWORD });
      assert.equal(response.status, 403, `percobaan ${attempt + 1} masih diverifikasi`);
    }
    const ninth = await changePassword(session.cookie, { current_password: 'salah-total', new_password: NEW_PASSWORD });
    assert.equal(ninth.status, 429);
    assert.equal(((await ninth.json()) as { code?: string }).code, 'rate_limited');
  } finally {
    resetRateLimits();
  }
});

test('kegagalan COMMIT me-rollback hash baru dan pencabutan sesi (satu transaksi)', async () => {
  const active = await login('orgadmin@svara.local', DEMO_PASSWORD);
  assert.equal(active.status, 200);
  const other = await login('orgadmin@svara.local', DEMO_PASSWORD);
  assert.equal(other.status, 200);
  // FK audit_logs.account_id diarahkan sementara ke organizations(id) secara DEFERRABLE + NOT VALID:
  // INSERT audit (account_id = ID akun) lolos saat dijalankan dan baru gagal saat COMMIT.
  // UPDATE hash dan DELETE sesi lain sudah berjalan di transaksi yang sama — semuanya wajib
  // di-rollback bersama, bukan setengah jadi. Baris lama tidak divalidasi (NOT VALID).
  await run('ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_account_id_fkey');
  await run(`ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_account_id_fkey
    FOREIGN KEY (account_id) REFERENCES organizations(id) DEFERRABLE INITIALLY DEFERRED NOT VALID`);
  try {
    const response = await changePassword(active.cookie, { current_password: DEMO_PASSWORD, new_password: NEW_PASSWORD });
    assert.equal(response.status, 409, 'kegagalan COMMIT (FK 23503) menjadi galat terpetakan, bukan sukses palsu');
  } finally {
    await run('ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_account_id_fkey');
    await run('ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id)');
  }
  const account = await get<{ password: string }>("SELECT password FROM account WHERE provider_id = 'credential' AND user_id = ?", 'u_orgadmin');
  assert.ok(account && (await verifyPassword(DEMO_PASSWORD, account.password)), 'hash sandi di tabel credential Better Auth harus di-rollback');
  assert.equal(await me(active.cookie), 200, 'sesi aktif tetap hidup setelah rollback');
  assert.equal(await me(other.cookie), 200, 'sesi lain tidak boleh terhapus oleh transaksi yang gagal');
  const stillValid = await login('orgadmin@svara.local', DEMO_PASSWORD);
  assert.equal(stillValid.status, 200, 'sandi lama masih berlaku setelah rollback');
  const auditRow = await get<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM audit_logs WHERE action = 'Ganti kata sandi' AND account_id = 'u_orgadmin'",
  );
  assert.equal(auditRow?.count, 0, 'baris audit ikut di-rollback');
});
