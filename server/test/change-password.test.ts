import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

let server: Server | undefined;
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

const NEW_PASSWORD = 'SandiBaru!2026kuat';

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

test('ganti sandi berhasil: sandi baru berlaku, sandi lama mati, sesi lain dicabut tetapi sesi aktif tetap hidup', async () => {
  const first = await login('officer@svara.local', 'SvaraDemo123!');
  assert.equal(first.status, 200);
  const second = await login('officer@svara.local', 'SvaraDemo123!');
  assert.equal(second.status, 200);

  const response = await changePassword(first.cookie, { current_password: 'SvaraDemo123!', new_password: NEW_PASSWORD });
  assert.equal(response.status, 200, await response.clone().text());

  assert.equal(await me(first.cookie), 200, 'sesi yang dipakai mengganti tetap hidup');
  assert.equal(await me(second.cookie), 401, 'sesi lain ikut dicabut');

  const oldLogin = await login('officer@svara.local', 'SvaraDemo123!');
  assert.equal(oldLogin.status, 401, 'sandi lama tidak lagi berlaku');
  const newLogin = await login('officer@svara.local', NEW_PASSWORD);
  assert.equal(newLogin.status, 200, 'sandi baru berlaku untuk masuk');
});

test('sandi lama salah ditolak 403 dan sandi tidak berubah', async () => {
  const session = await login('creator.b@svara.local', 'SvaraDemo123!');
  assert.equal(session.status, 200);
  const response = await changePassword(session.cookie, { current_password: 'salah-total', new_password: NEW_PASSWORD });
  assert.equal(response.status, 403);
  const stillValid = await login('creator.b@svara.local', 'SvaraDemo123!');
  assert.equal(stillValid.status, 200, 'sandi lama tidak boleh berubah oleh percobaan gagal');
});

test('sandi baru lemah ditolak 422 sebelum verifikasi apa pun', async () => {
  const session = await login('orgadmin@svara.local', 'SvaraDemo123!');
  const response = await changePassword(session.cookie, { current_password: 'SvaraDemo123!', new_password: 'pendek' });
  assert.equal(response.status, 422);
  const payload = (await response.json()) as { code?: string };
  assert.equal(payload.code, 'weak_password');
});

test('tanpa sesi ditolak 401', async () => {
  const response = await changePassword('', { current_password: 'x', new_password: NEW_PASSWORD });
  assert.equal(response.status, 401);
});
