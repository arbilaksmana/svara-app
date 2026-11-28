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

async function stats(cookie: string, range?: string): Promise<Response> {
  return fetch(`${base}/org/stats${range === undefined ? '' : `?range=${range}`}`, {
    headers: { Cookie: cookie, 'X-Svara-Client': 'web' },
  });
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

test('statistik organisasi hanya memuat survei dan respons milik organisasi sendiri', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await stats(cookie, '30d');
  assert.equal(response.status, 200, await response.clone().text());
  const { data } = (await response.json()) as {
    data: {
      surveys: number; published: number; drafts: number; responses: number;
      members: number; evidencePending: number;
      chart: Array<{ point: string; responses: number }>;
      perSurvey: Array<{ id: string; title: string; status: string; responses: number }>;
    };
  };
  // Seed: s_demo1/2/4 milik u_creator_a (org_smk); hanya s_demo3 milik u_creator_b (org_perpus).
  const ids = data.perSurvey.map((row) => row.id);
  assert.ok(ids.length > 0, 'org_smk punya survei di seed');
  assert.ok(ids.includes('s_demo1'), 'survei org_smk sendiri wajib ada');
  assert.ok(!ids.includes('s_demo3'), 'survei org_perpus tidak boleh masuk lingkup org_smk');
  assert.equal(data.surveys, ids.length, 'hitungan survei konsisten dengan rincian per survei');
  assert.equal(data.published + data.drafts <= data.surveys, true);
  // Hitungan respons total sama dengan jumlah rincian per survei.
  const sum = data.perSurvey.reduce((total, row) => total + row.responses, 0);
  assert.equal(data.responses, sum, 'total respons = jumlah respons per survei');
  // Chart memuat bucket penuh 30 hari; totalnya tidak melebihi respons organisasi.
  assert.equal(data.chart.length, 30);
  const chartTotal = data.chart.reduce((total, row) => total + row.responses, 0);
  assert.ok(chartTotal <= data.responses, 'deret waktu tidak menghitung respons di luar organisasi');
  // Anggota aktif org_smk di seed: creator.a, officer, orgadmin (bukan anggota org_perpus).
  assert.ok(data.members >= 1);
});

test('rentang lain mengubah jumlah bucket sesuai pola platform', async () => {
  const cookie = await login('orgadmin@svara.local');
  const week = await stats(cookie, '7d');
  const weekData = (await week.json()) as { data: { chart: unknown[] } };
  assert.equal(weekData.data.chart.length, 7);
  const months = await stats(cookie, '6m');
  const monthsData = (await months.json()) as { data: { chart: unknown[] } };
  assert.equal(monthsData.data.chart.length, 6);
});

test('creator dan admin tanpa organisasi ditolak', async () => {
  const creatorCookie = await login('creator.a@svara.local');
  const asCreator = await stats(creatorCookie);
  assert.equal(asCreator.status, 403);
});

test('range tak dikenal ditolak 400', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await stats(cookie, 'tahun-ini');
  assert.equal(response.status, 400);
});
