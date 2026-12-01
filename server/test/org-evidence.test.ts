import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';
import type { GuardianEvidenceMime } from '../guardian-evidence.ts';

const evidenceDir = mkdtempSync(join(tmpdir(), 'svara-org-evidence-'));
process.env.GUARDIAN_EVIDENCE_DIR = evidenceDir;

const { app } = await import('../app.ts');
const { run } = await import('../db.ts');
const { decodeGuardianEvidence, writeGuardianEvidence } = await import('../guardian-evidence.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/Q842iQAAAABJRU5ErkJggg==',
  'base64',
);
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');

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

async function attachEvidenceFile(
  consentId: string,
  fileName: string,
  mime: GuardianEvidenceMime,
  buffer: Buffer,
): Promise<void> {
  const upload = decodeGuardianEvidence(buffer.toString('base64'), mime, fileName);
  await writeGuardianEvidence(consentId, upload);
  await run(
    `UPDATE consent_records
        SET guardian_evidence_file = ?, guardian_evidence_mime = ?, guardian_evidence_size = ?, guardian_evidence_uploaded_at = ?
      WHERE id = ?`,
    upload.fileName,
    upload.mime,
    upload.size,
    '2026-11-11T05:00:00Z',
    consentId,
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

function evidenceFile(cookie: string, consentId: string, query = ''): Promise<Response> {
  return fetch(`${base}/org/guardian-evidence/${encodeURIComponent(consentId)}/file${query}`, {
    headers: { Cookie: cookie, 'X-Svara-Client': 'web' },
  });
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  unlockTestDatabase = await lockTestDatabase();
  await resetTestDatabase();
  await seedDemoIfEmpty();
  await insertConsent('c_scopenotrequired', 'not_required', '2026-11-11T01:00:00Z');
  await insertConsent('c_scopeverified', 'verified', '2026-11-11T02:00:00Z');
  await insertConsent('c_scoperejected', 'rejected', '2026-11-11T03:00:00Z');
  await insertConsent('c_scoperevoked', 'revoked', '2026-11-11T04:00:00Z');
  await attachEvidenceFile('c_scopeverified', 'surat-bukti.png', 'image/png', PNG_BYTES);
  await attachEvidenceFile('c_scoperejected', 'surat-bukti.pdf', 'application/pdf', PDF_BYTES);
  await attachEvidenceFile('c_scoperevoked', 'lampiran.png', 'image/png', PNG_BYTES);
  await run(
    "UPDATE consent_records SET guardian_evidence_mime = 'image/svg+xml' WHERE id = ?",
    'c_scoperevoked',
  );

  const foreignStamp = '2026-11-11T06:00:00Z';
  await run(
    `INSERT INTO surveys (id, owner_id, profile_id, title, purpose, object_label, instructions, status,
       created_at, updated_at, current_version_id, organization_id)
     VALUES ('s_foreignpreview', 'u_creator_b', 'p_perpus', 'Survei bukti org lain', 'Uji silang organisasi.',
       'Peserta', '', 'published', ?, ?, 'v_foreignpreview', 'org_perpus')`,
    foreignStamp,
    foreignStamp,
  );
  await run(
    `INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, closed_at)
     VALUES ('v_foreignpreview', 's_foreignpreview', 1, 'published', '1.0', ?, NULL)`,
    foreignStamp,
  );
  await run(
    `INSERT INTO consent_records (id, survey_id, version_id, notice_version, basis, status, recorded_at,
       respondent_click, guardian_evidence_status, guardian_evidence_ref)
     VALUES ('c_foreignpreview', 's_foreignpreview', 'v_foreignpreview', '1.0', 'Persetujuan wali', 'granted', ?,
       1, 'self_attested', 'catatan org lain')`,
    foreignStamp,
  );
  await attachEvidenceFile('c_foreignpreview', 'surat-org-lain.png', 'image/png', PNG_BYTES);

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
  rmSync(evidenceDir, { recursive: true, force: true });
});

test('filter semua bukti mengecualikan not_required dan revoked tetapi mempertahankan pending', async () => {
  const cookie = await login('orgadmin@svara.local');
  const data = await evidence(cookie, 'all');
  const ids = new Set(data.evidence.map((row) => row.consent_id));

  assert.ok(ids.has('c_demo01'), 'self_attested seed tetap masuk himpunan semua');
  assert.ok(ids.has('c_demo02'), 'pending tetap masuk sebagai Belum diunggah');
  assert.ok(ids.has('c_scopeverified'));
  assert.ok(ids.has('c_scoperejected'));
  assert.ok(!ids.has('c_scopenotrequired'), 'not_required bukan antrean bukti dan tidak boleh memenuhi daftar');
  assert.ok(!ids.has('c_scoperevoked'), 'revoked tidak lagi menjadi bukti aktif');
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

test('preview=1 pada bukti gambar menyajikan inline dengan MIME sniffed dan nama berkas aman', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await evidenceFile(cookie, 'c_scopeverified', '?preview=1');

  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.match(response.headers.get('content-disposition') ?? '', /^inline; filename="surat-bukti\.png"/u);
  assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), PNG_BYTES), 0, 'isi pratinjau identik dengan berkas tersimpan');
});

test('tanpa preview berkas gambar tetap diunduh sebagai attachment', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await evidenceFile(cookie, 'c_scopeverified');

  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.match(response.headers.get('content-disposition') ?? '', /^attachment; filename="surat-bukti\.png"/u);
});

test('preview=1 pada PDF menyajikan inline untuk penampil PDF bawaan peramban', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await evidenceFile(cookie, 'c_scoperejected', '?preview=1');

  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.match(response.headers.get('content-disposition') ?? '', /^inline; filename="surat-bukti\.pdf"/u);
  assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), PDF_BYTES), 0, 'isi PDF identik dengan berkas tersimpan');
});

test('preview=1 tidak menginline-kan MIME di luar allowlist', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await evidenceFile(cookie, 'c_scoperevoked', '?preview=1');

  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('content-type'), 'image/svg+xml');
  assert.match(response.headers.get('content-disposition') ?? '', /^attachment; filename="lampiran\.png"/u);
});

test('preview=1 tetap 404 untuk bukti organisasi lain', async () => {
  const cookie = await login('orgadmin@svara.local');
  const response = await evidenceFile(cookie, 'c_foreignpreview', '?preview=1');

  assert.equal(response.status, 404, await response.clone().text());
  assert.equal(((await response.json()) as { code?: string }).code, 'evidence_not_found');
});
