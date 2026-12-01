import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { get, run } = await import('../db.ts');
const { createDataRequest, trackingCodeHash } = await import('../data-requests.ts');
const { anonymizeExpiredDataRequests } = await import('../data-request-retention.ts');

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
let base = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  unlockTestDatabase = await lockTestDatabase();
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
  await unlockTestDatabase?.();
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
  assert.match(code, /^TD-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/, 'format TD-XXXX-XXXX tanpa karakter ambigu');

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


test('database menyimpan hash SHA-256 kode, bukan plaintext; audit publik tidak membawa rahasia', async () => {
  const created = await fetch(`${base}/data-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ type: 'access', contact: 'hash@contoh.id', note: 'rahasia pemohon', organization_id: 'org_smk' }),
  });
  assert.equal(created.status, 201);
  const payload = (await created.json()) as { data: { id: string; tracking_code: string } };
  const row = await get<Record<string, unknown>>('SELECT * FROM data_requests WHERE id = ?', payload.data.id);
  assert.equal(row?.tracking_code_hash, trackingCodeHash(payload.data.tracking_code));
  assert.equal(row?.tracking_code_hash?.toString().length, 64);
  assert.ok(!Object.keys(row ?? {}).includes('tracking_code'), 'tidak ada kolom plaintext kode');
  assert.notEqual(row?.tracking_code_hash, payload.data.tracking_code);

  const audit = await get<{ metadata: string | null }>(
    "SELECT metadata FROM audit_logs WHERE action = 'Permintaan data' AND object = ? ORDER BY at DESC LIMIT 1",
    payload.data.id,
  );
  const metadata = audit?.metadata ?? '';
  assert.ok(!metadata.includes('hash@contoh.id'));
  assert.ok(!metadata.includes('rahasia pemohon'));
  assert.ok(!metadata.includes(payload.data.tracking_code));
  assert.ok(!metadata.includes('org_smk'), 'organization_id tidak masuk audit publik');
});

test('collision index unik diulang dengan kode baru alih-alih gagal', async () => {
  const fixed = 'TD-AAAA-AAAA';
  const first = await createDataRequest(
    { type: 'access', contact: 'satu@contoh.id', note: null, organizationId: null },
    () => fixed,
  );
  assert.equal(first.tracking_code, fixed);
  const generated = [fixed, 'TD-BBBB-BBBB'];
  const second = await createDataRequest(
    { type: 'access', contact: 'dua@contoh.id', note: null, organizationId: null },
    () => generated.shift() ?? 'TD-CCCC-CCCC',
  );
  assert.equal(second.tracking_code, 'TD-BBBB-BBBB', 'kode kedua adalah hasil retry setelah collision');
  assert.notEqual(second.id, first.id);
});

test('retensi membersihkan hash pelacakan dan kode lama menjadi 404 seragam', async () => {
  const created = await createDataRequest({ type: 'deletion', contact: 'lama@contoh.id', note: 'lama', organizationId: null });
  const oldAt = new Date(Date.now() - 400 * 86_400_000).toISOString();
  await run('UPDATE data_requests SET created_at = ?, updated_at = ? WHERE id = ?', oldAt, oldAt, created.id);
  const before = await fetch(`${base}/data-requests/track/${created.tracking_code}`);
  assert.equal(before.status, 200, 'sebelum retensi kode masih dapat dilacak');
  const result = await anonymizeExpiredDataRequests({ days: 365, now: new Date() });
  assert.ok(result.anonymized >= 1);
  const row = await get<{ tracking_code_hash: string | null; anonymized_at: string | null }>(
    'SELECT tracking_code_hash, anonymized_at FROM data_requests WHERE id = ?',
    created.id,
  );
  assert.equal(row?.tracking_code_hash, null, 'hash ikut dibersihkan saat anonimisasi');
  assert.ok(row?.anonymized_at);
  const after = await fetch(`${base}/data-requests/track/${created.tracking_code}`);
  assert.equal(after.status, 404, 'setelah retensi kode tidak lagi mengungkap metadata');
  const secondRun = await anonymizeExpiredDataRequests({ days: 365, now: new Date() });
  assert.equal(secondRun.anonymized, 0, 'job tetap idempoten setelah hash dibersihkan');
});
