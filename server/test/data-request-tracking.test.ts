import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { get } = await import('../db.ts');

let server: Server | undefined;
let base = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('alamat server tidak tersedia');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  server?.close();
  await closeTestDatabase();
});

test('kode pelacakan: diterbitkan saat kirim, minim data, 404 seragam', async () => {
  const created = await fetch(`${base}/data-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ type: 'deletion', contact: 'pelacak@contoh.id', note: 'catatan rahasia' }),
  });
  assert.equal(created.status, 201);
  const payload = (await created.json()) as { data: { tracking_code: string } };
  const code = payload.data.tracking_code;
  assert.match(code, /^TD-[A-Z2-9]{4}-[A-Z2-9]{4}$/, 'format TD-XXXX-XXXX tanpa karakter ambigu');

  const tracked = await fetch(`${base}/data-requests/track/${code}`);
  assert.equal(tracked.status, 200);
  const row = (await tracked.json()) as { data: Record<string, unknown> };
  assert.equal(row.data.status, 'pending');
  assert.equal(row.data.type, 'deletion');
  assert.ok(!('contact' in row.data), 'kontak tidak boleh ikut');
  assert.ok(!('note' in row.data), 'catatan tidak boleh ikut');
  assert.ok(!('organization_id' in row.data), 'organisasi tidak boleh ikut');

  const lowercased = await fetch(`${base}/data-requests/track/${code.toLowerCase()}`);
  assert.equal(lowercased.status, 200, 'huruf kecil tetap dilacak');

  const missing = await fetch(`${base}/data-requests/track/TD-ZZZ2-ZZZ2`);
  assert.equal(missing.status, 404);
});

test('daftar organisasi publik hanya memuat id dan nama', async () => {
  const response = await fetch(`${base}/public/organizations`);
  assert.equal(response.status, 200);
  const payload = (await response.json()) as { data: Array<Record<string, unknown>> };
  assert.ok(Array.isArray(payload.data));
  const smk = payload.data.find((row) => row.id === 'org_smk');
  const perpus = payload.data.find((row) => row.id === 'org_perpus');
  assert.ok(smk, 'organisasi seed SMK tersedia untuk dipilih pemohon');
  assert.ok(perpus, 'organisasi seed Perpustakaan tersedia untuk dipilih pemohon');
  assert.equal(smk.name, 'SMK Nusantara (contoh)');
  assert.deepEqual(Object.keys(smk).sort(), ['id', 'name'], 'tidak ada metadata organisasi lain yang ikut');
});

test('pilihan organisasi pemohon menjadi organization_id; id asing jatuh ke platform', async () => {
  const created = await fetch(`${base}/data-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ type: 'access', contact: 'pemilih@contoh.id', organization_id: 'org_smk' }),
  });
  assert.equal(created.status, 201);
  const payload = (await created.json()) as { data: { id: string } };
  const row = await get<{ organization_id: string | null }>(
    'SELECT organization_id FROM data_requests WHERE id = ?',
    payload.data.id,
  );
  assert.equal(row?.organization_id, 'org_smk');

  const unknown = await fetch(`${base}/data-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ type: 'access', contact: 'asing@contoh.id', organization_id: 'org_tidak_ada' }),
  });
  assert.equal(unknown.status, 201, 'id organisasi asing tidak boleh menolak permintaan pemohon');
  const unknownPayload = (await unknown.json()) as { data: { id: string } };
  const unknownRow = await get<{ organization_id: string | null }>(
    'SELECT organization_id FROM data_requests WHERE id = ?',
    unknownPayload.data.id,
  );
  assert.equal(unknownRow?.organization_id, null);
});
