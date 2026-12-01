import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

const { app } = await import('../app.ts');
const { run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

let server: Server | undefined;
let base = '';
let unlockTestDatabase: (() => Promise<void>) | undefined;

async function login(email: string, password = 'SvaraDemo123!'): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function insertConsent(id: string, evidenceStatus: string, recordedAt: string): Promise<void> {
  await run(
    `INSERT INTO consent_records (id, survey_id, version_id, notice_version, basis, status, recorded_at, respondent_click, guardian_evidence_status, guardian_evidence_ref)
     VALUES (?, 's_demo1', 'v_demo1_1', '1.0', 'Persetujuan wali', 'granted', ?, 1, ?, ?)`,
    id,
    recordedAt,
    evidenceStatus,
    evidenceStatus === 'verified' || evidenceStatus === 'rejected' ? `ref-${id}` : null,
  );
}

interface EvidencePayload {
  evidence: Array<{ consent_id: string; guardian_evidence_status: string }>;
  counts: { self_attested: number; verified: number; rejected: number; pending: number; all: number };
}

async function evidence(cookie: string, status: string): Promise<EvidencePayload> {
  const response = await fetch(`${base}/org/guardian-evidence?status=${encodeURIComponent(status)}`, {
    headers: { Cookie: cookie, 'X-Svara-Client': 'web' },
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return ((await response.json()) as { data: EvidencePayload }).data;
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  unlockTestDatabase = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  await insertConsent('c_scope_not_required', 'not_required', '2026-11-11T01:00:00Z');
  await insertConsent('c_scope_verified', 'verified', '2026-11-11T02:00:00Z');
  await insertConsent('c_scope_rejected', 'rejected', '2026-11-11T03:00:00Z');
  await insertConsent('c_scope_revoked', 'revoked', '2026-11-11T04:00:00Z');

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

test('filter semua bukti mengecualikan not_required dan revoked tetapi mempertahankan pending', async () => {
  const cookie = await login('orgadmin@svara.local');
  const data = await evidence(cookie, 'all');
  const ids = new Set(data.evidence.map((row) => row.consent_id));

  assert.ok(ids.has('c_demo01'), 'self_attested seed tetap masuk himpunan semua');
  assert.ok(ids.has('c_demo02'), 'pending tetap masuk sebagai Belum diunggah');
  assert.ok(ids.has('c_scope_verified'));
  assert.ok(ids.has('c_scope_rejected'));
  assert.ok(!ids.has('c_scope_not_required'), 'not_required bukan antrean bukti dan tidak boleh memenuhi daftar');
  assert.ok(!ids.has('c_scope_revoked'), 'revoked tidak lagi menjadi bukti aktif');
});

test('counts evidence dilaporkan per status dan all konsisten dengan himpunan evidence-relevan', async () => {
  const cookie = await login('orgadmin@svara.local');
  const data = await evidence(cookie, 'self_attested');

  assert.deepEqual(data.counts, {
    self_attested: 1,
    verified: 1,
    rejected: 1,
    pending: 1,
    all: 4,
  });
  assert.deepEqual(data.evidence.map((row) => row.consent_id), ['c_demo01'], 'filter individual self_attested tidak berubah');

  const pendingResponse = await fetch(`${base}/org/guardian-evidence?status=pending`, {
    headers: { Cookie: cookie, 'X-Svara-Client': 'web' },
  });
  assert.equal(pendingResponse.status, 422, 'filter individual tidak berubah: pending tetap hanya bagian dari semua');
});
