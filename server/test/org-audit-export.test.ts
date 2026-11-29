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

async function login(email: string): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password: 'SvaraDemo123!' }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function exportCsv(cookie: string): Promise<Response> {
  return fetch(`${base}/org/audit/export`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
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

test('ekspor CSV terlingkup organisasi dengan header dan baris data', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await exportCsv(cookie);
  assert.equal(response.status, 200, await response.clone().text());
  assert.match(response.headers.get('content-type') ?? '', /text\/csv/);
  assert.match(response.headers.get('content-disposition') ?? '', /attachment/);
  // Ekspor pertama bisa saja hanya berisi header: aksi ekspor dicatat setelah baris dibaca.
  // Ekspor kedua wajib memuat baris aksi ekspor pertama — membuktikan lingkup dan pencatatan.
  const second = await exportCsv(cookie);
  assert.equal(second.status, 200);
  const text = await second.text();
  const lines = text.trim().split(/\r?\n/);
  assert.ok(lines.length > 1, 'ekspor kedua memuat minimal aksi ekspor pertama');
  assert.ok(lines[0]!.includes('waktu') && lines[0]!.includes('tindakan'), 'header CSV Indonesia');
  assert.ok(text.includes('Ekspor log audit organisasi'), 'aksi ekspor pertama tercatat dalam CSV');
  // Aksi ekspor itu sendiri tercatat di audit organisasi.
  const auditResponse = await fetch(`${base}/org/audit?limit=10`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
  const { data } = (await auditResponse.json()) as { data: { rows: Array<{ action: string }> } };
  assert.ok(data.rows.some((row) => row.action === 'Ekspor log audit organisasi'), 'ekspor tercatat di audit');
});

test('peran selain org_admin dan anonim ditolak', async () => {
  assert.equal((await exportCsv('')).status, 401);
  const creatorCookie = await login('creator.a@svara.local');
  assert.equal((await exportCsv(creatorCookie)).status, 403);
});
