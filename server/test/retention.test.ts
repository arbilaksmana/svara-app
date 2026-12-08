import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Readable } from 'node:stream';
import { closeTestDatabase, resetAndAttachTestDatabase } from './test-db.ts';
import { all, run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import { purgeExpiredResponses, retentionScopes } from '../retention.ts';
import { guardianEvidenceKey } from '../guardian-evidence.ts';
import type { ObjectStorage } from '../storage.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const NOW = new Date('2026-11-24T12:00:00.000Z');
const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

async function setRetention(source: 'organization' | 'platform', id: string, days: number | null): Promise<void> {
  if (source === 'organization') {
    await run('UPDATE organizations SET retention_days = ? WHERE id = ?', days, id);
  } else {
    await run('UPDATE platform_profile SET retention_days = ? WHERE id = ?', days, id);
  }
}

/** Draf tanpa versi (s_demo3) mendapat versi sendiri agar dapat menampung baris seperti pengiriman nyata. */
async function versionFor(surveyId: string): Promise<string> {
  const rows = await all<{ id: string }>(
    'SELECT id FROM survey_versions WHERE survey_id = ? ORDER BY number DESC LIMIT 1',
    surveyId,
  );
  const versionId = rows[0]?.id ?? `v_${surveyId}_retention`;
  if (!rows[0]) {
    await run(
      `INSERT INTO survey_versions (id, survey_id, number, status, notice_version, published_at, closed_at)
       VALUES (?, ?, 1, 'draft', '1.0', NULL, NULL)`,
      versionId,
      surveyId,
    );
  }
  return versionId;
}

async function insertResponse(surveyId: string, id: string, submittedAt: string): Promise<void> {
  await run(
    `INSERT INTO responses (id, survey_id, version_id, assignment_id, respondent_id, collection_mode, identity_source, submitted_at, idempotency_key)
     VALUES (?, ?, ?, NULL, ?, 'web', 'self', ?, ?)`,
    id,
    surveyId,
    await versionFor(surveyId),
    `p_${id}`,
    submittedAt,
    `retention-${id}`,
  );
  await run(
    `INSERT INTO answers (id, response_id, question_id, question_code, option_id, value, text, skipped)
     VALUES (?, ?, ?, 'q1', NULL, 4, NULL, 0)`,
    `ans_${id}`,
    id,
    `q_${surveyId}`,
  );
}

async function insertConsent(surveyId: string, id: string, recordedAt: string, responseId: string | null = null): Promise<void> {
  await run(
    `INSERT INTO consent_records (id, survey_id, version_id, notice_version, basis, status, recorded_at,
       respondent_click, guardian_evidence_status, guardian_evidence_ref, invitation_id, response_id)
     VALUES (?, ?, ?, '1.0', 'consent', 'granted', ?, 1, 'tidak_berlaku', NULL, NULL, ?)`,
    id,
    surveyId,
    await versionFor(surveyId),
    recordedAt,
    responseId,
  );
}


type MemoryStorage = ObjectStorage & { objects: Map<string, Buffer>; failures: Set<string> };

/** Object storage in-memory; kegagalan sengaja membawa pesan sensitif untuk membuktikan hanya kode aman yang dicatat. */
function memoryStorage(failures = new Set<string>()): MemoryStorage {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    failures,
    async put(key, body) {
      if (Buffer.isBuffer(body)) objects.set(key, body);
      else {
        const chunks: Buffer[] = [];
        for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        objects.set(key, Buffer.concat(chunks));
      }
    },
    async get(key) {
      const body = objects.get(key);
      return body ? { body: Readable.from(body), size: body.length, contentType: null } : null;
    },
    async delete(key) {
      if (failures.has(key)) {
        const error = new Error('rahasia-endpoint-token-path tidak boleh tercatat') as Error & { code: string };
        error.code = 'EACCES';
        throw error;
      }
      objects.delete(key);
    },
    async exists(key) {
      return objects.has(key);
    },
  };
}

async function insertEvidenceConsent(surveyId: string, id: string, recordedAt: string, responseId: string | null): Promise<void> {
  await insertConsent(surveyId, id, recordedAt, responseId);
  await run(
    `UPDATE consent_records
        SET consent_required = 'wajib_upload', guardian_evidence_status = 'self_attested',
            guardian_evidence_file = ?, guardian_evidence_mime = 'image/png', guardian_evidence_size = 8,
            guardian_evidence_uploaded_at = ?
      WHERE id = ?`,
    `bukti-${id}.png`,
    recordedAt,
    id,
  );
}

async function putEvidence(storage: MemoryStorage, consentId: string): Promise<string> {
  const key = guardianEvidenceKey(consentId);
  await storage.put(key, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return key;
}

async function ids(table: 'responses' | 'consent_records'): Promise<string[]> {
  return (await all<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)).map((row) => row.id);
}

async function retentionAudits(): Promise<Array<{ actor: string; object: string; outcome: string; metadata: Record<string, unknown> }>> {
  return (
    await all<{ actor: string; object: string; outcome: string; metadata: string | null }>(
      "SELECT actor, object, outcome, metadata FROM audit_logs WHERE action = 'Retensi data' ORDER BY at, id",
    )
  ).map((row) => ({ ...row, metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : {} }));
}

before(async () => {
  await resetAndAttachTestDatabase();
  await seedDemoIfEmpty();
});

after(async () => {
  await closeTestDatabase();
});

beforeEach(async () => {
  // Titik nol fail-closed: setiap skenario memasang sendiri kebijakan yang diuji.
  await run('UPDATE organizations SET retention_days = NULL');
  await run('UPDATE platform_profile SET retention_days = NULL');
  await run('DELETE FROM responses');
  await run('DELETE FROM consent_records');
  await run("DELETE FROM audit_logs WHERE action = 'Retensi data'");
  await run('DELETE FROM retention_file_deletions');
});

test('retentionScopes: NULL dan 0 dilewati, isi positif diambil apa adanya', async () => {
  await setRetention('organization', 'org_smk', 30);
  await setRetention('organization', 'org_perpus', 0);
  await setRetention('platform', 'platform', 90);
  // s_demo3 (draf tanpa organisasi) dijadikan survei platform supaya platform punya penampung baris.
  await run("UPDATE surveys SET organization_id = NULL WHERE id = 's_demo3'");
  assert.deepEqual(
    (await retentionScopes()).map((scope) => [scope.source, scope.id, scope.days]),
    [
      ['organization', 'org_smk', 30],
      ['platform', 'platform', 90],
    ],
  );
  await setRetention('platform', 'platform', -5);
  assert.deepEqual((await retentionScopes()).map((scope) => scope.id), ['org_smk'], 'negatif juga dilewati');
});

test('retention_days NULL: tidak ada yang dihapus, hitungan 0', async () => {
  await insertResponse('s_demo1', 'r_null_lama', daysAgo(400));
  await insertConsent('s_demo1', 'c_null_lama', daysAgo(400), 'r_null_lama');

  const result = await purgeExpiredResponses({ dryRun: false, now: NOW });
  assert.deepEqual(result.scopes, []);
  assert.equal(result.dryRun, false);
  assert.deepEqual(await ids('responses'), ['r_null_lama']);
  assert.deepEqual(await ids('consent_records'), ['c_null_lama']);
  assert.deepEqual(await retentionAudits(), [], 'tanpa kebijakan tidak ada batch');
});

test('retention_days = 30: respons 40 hari lalu terhapus, 10 hari lalu tetap (cascade answers)', async () => {
  await setRetention('organization', 'org_smk', 30);
  await insertResponse('s_demo1', 'r_40', daysAgo(40));
  await insertResponse('s_demo1', 'r_10', daysAgo(10));

  const result = await purgeExpiredResponses({ dryRun: false, now: NOW });
  assert.deepEqual(result.scopes, [{ scope: { source: 'organization', id: 'org_smk', days: 30 }, responses: 1, consents: 0, filesTotal: 0, filesDeleted: 0, filesFailed: 0 }]);
  assert.deepEqual(await ids('responses'), ['r_10']);
  assert.deepEqual(
    (await all<{ id: string }>('SELECT id FROM answers ORDER BY id')).map((row) => row.id),
    ['ans_r_10'],
  );
});

test('consent_records ikut terhapus dengan batas yang sama', async () => {
  await setRetention('organization', 'org_smk', 30);
  await insertConsent('s_demo1', 'c_40', daysAgo(40));
  await insertConsent('s_demo1', 'c_10', daysAgo(10));

  const result = await purgeExpiredResponses({ dryRun: false, now: NOW });
  assert.equal(result.scopes[0]?.consents, 1);
  assert.deepEqual(await ids('consent_records'), ['c_10']);
});

test('dryRun: hitungan sama dengan run nyata, baris tetap ada, audit bertanda dryRun', async () => {
  await setRetention('organization', 'org_smk', 30);
  await insertResponse('s_demo1', 'r_40', daysAgo(40));
  await insertResponse('s_demo1', 'r_10', daysAgo(10));
  await insertConsent('s_demo1', 'c_40', daysAgo(40));
  await insertConsent('s_demo1', 'c_10', daysAgo(10));

  const dry = await purgeExpiredResponses({ dryRun: true, now: NOW });
  assert.deepEqual(dry.scopes, [{ scope: { source: 'organization', id: 'org_smk', days: 30 }, responses: 1, consents: 1, filesTotal: 0, filesDeleted: 0, filesFailed: 0 }]);
  assert.equal(dry.dryRun, true);
  assert.deepEqual(await ids('responses'), ['r_10', 'r_40']);
  assert.deepEqual(await ids('consent_records'), ['c_10', 'c_40']);
  const dryAudits = await retentionAudits();
  assert.equal(dryAudits.length, 1);
  assert.equal(dryAudits[0]!.metadata.dryRun, true);
  // dryRun bukan penghapusan: outcome audit berbeda agar penyaring tidak mengira ada data terhapus.
  assert.equal(dryAudits[0]!.outcome, 'diperiksa');

  const real = await purgeExpiredResponses({ dryRun: false, now: NOW });
  const realAudits = await retentionAudits();
  assert.equal(realAudits.at(-1)!.outcome, 'berhasil', 'run nyata tetap berhasil');
  assert.deepEqual(real.scopes, dry.scopes);
  assert.deepEqual(await ids('responses'), ['r_10']);
  assert.deepEqual(await ids('consent_records'), ['c_10']);
});

test('audit per batch tanpa identitas; idempoten pada run kedua', async () => {
  await setRetention('organization', 'org_smk', 30);
  await insertResponse('s_demo1', 'r_40', daysAgo(40));
  await insertConsent('s_demo1', 'c_40', daysAgo(40), 'r_40');

  const first = await purgeExpiredResponses({ dryRun: false, now: NOW });
  assert.equal(first.scopes[0]?.responses, 1);

  const audits = await retentionAudits();
  assert.equal(audits.length, 1);
  assert.equal(audits[0]!.outcome, 'berhasil');
  assert.equal(audits[0]!.actor, 'sistem');
  assert.deepEqual(audits[0]!.metadata, {
    source: 'organization',
    id: 'org_smk',
    days: 30,
    responses: 1,
    consents: 1,
    filesTotal: 0,
    filesDeleted: 0,
    filesFailed: 0,
    dryRun: false,
  });
  assert.doesNotMatch(JSON.stringify(audits), /r_40|c_40|p_r_40|ans_|q1/, 'audit tidak memuat ID jawaban/responden');
  assert.doesNotMatch(JSON.stringify(audits), /@|0[89]\d{2}/, 'audit tidak memuat kontak');

  const second = await purgeExpiredResponses({ dryRun: false, now: NOW });
  assert.equal(second.scopes[0]?.responses, 0);
  assert.equal(second.scopes[0]?.consents, 0);
  assert.equal((await retentionAudits()).length, 2, 'run kedua tetap meninggalkan jejak batch kosong');
  assert.deepEqual(await ids('responses'), []);
});

test('sumber kebijakan mengikuti survei: organisasi pemilik vs platform', async () => {
  await setRetention('organization', 'org_smk', 30);
  await setRetention('platform', 'platform', 200);
  // s_demo3 tanpa organisasi memakai platform_profile — aturan yang sama dengan surveyProfileFor.
  await run("UPDATE surveys SET organization_id = NULL WHERE id = 's_demo3'");
  await insertResponse('s_demo1', 'r_org_40', daysAgo(40));
  await insertResponse('s_demo3', 'r_plat_40', daysAgo(40));
  await insertResponse('s_demo3', 'r_plat_100', daysAgo(100));

  const result = await purgeExpiredResponses({ dryRun: false, now: NOW });
  assert.deepEqual(result.scopes, [
    { scope: { source: 'organization', id: 'org_smk', days: 30 }, responses: 1, consents: 0, filesTotal: 0, filesDeleted: 0, filesFailed: 0 },
    { scope: { source: 'platform', id: 'platform', days: 200 }, responses: 0, consents: 0, filesTotal: 0, filesDeleted: 0, filesFailed: 0 },
  ]);
  assert.deepEqual(await ids('responses'), ['r_plat_100', 'r_plat_40'], '200 hari belum lewat untuk survei platform');
});

test('retensi menghapus berkas bukti persetujuan dari storage bersama baris yang kedaluwarsa', async () => {
  await setRetention('organization', 'org_smk', 30);
  const storage = memoryStorage();
  await insertResponse('s_demo1', 'r_file_40', daysAgo(40));
  await insertResponse('s_demo1', 'r_file_10', daysAgo(10));
  await insertEvidenceConsent('s_demo1', 'c_file40', daysAgo(40), 'r_file_40');
  await insertEvidenceConsent('s_demo1', 'c_file10', daysAgo(10), 'r_file_10');
  const expiredKey = await putEvidence(storage, 'c_file40');
  const keptKey = await putEvidence(storage, 'c_file10');

  const result = await purgeExpiredResponses({ dryRun: false, now: NOW, storage });
  assert.equal(storage.objects.has(expiredKey), false, 'berkas kedaluwarsa dihapus dari object storage');
  assert.equal(storage.objects.has(keptKey), true, 'berkas yang belum kedaluwarsa tetap ada');
  assert.equal(result.scopes[0]?.filesTotal, 1);
  assert.equal(result.scopes[0]?.filesDeleted, 1);
  assert.equal(result.scopes[0]?.filesFailed, 0);

  const audits = await retentionAudits();
  assert.equal(audits.at(-1)?.metadata.filesTotal, 1);
  assert.equal(audits.at(-1)?.metadata.filesDeleted, 1);
  assert.equal(audits.at(-1)?.metadata.filesFailed, 0);
  assert.doesNotMatch(JSON.stringify(audits), /c_file40|guardian-evidence\//, 'audit tidak memuat key atau ID consent');
});

test('kegagalan object storage tidak memblokir penghapusan baris dan antrean berkas dicoba lagi run berikutnya', async () => {
  await setRetention('organization', 'org_smk', 30);
  const key = guardianEvidenceKey('c_retry40');
  const storage = memoryStorage(new Set([key]));
  await insertResponse('s_demo1', 'r_retry_40', daysAgo(40));
  await insertEvidenceConsent('s_demo1', 'c_retry40', daysAgo(40), 'r_retry_40');
  await putEvidence(storage, 'c_retry40');

  const first = await purgeExpiredResponses({ dryRun: false, now: NOW, storage });
  assert.equal(first.scopes[0]?.responses, 1, 'baris respons tetap terhapus');
  assert.equal(first.scopes[0]?.consents, 1, 'baris consent tetap terhapus');
  assert.equal(first.scopes[0]?.filesDeleted, 0);
  assert.equal(first.scopes[0]?.filesFailed, 1);
  assert.equal(storage.objects.has(key), true, 'berkas yang gagal dihapus masih ada');
  assert.deepEqual(await ids('responses'), []);
  assert.deepEqual(await ids('consent_records'), []);

  const queued = await all<{ storage_key: string; attempts: number; last_error: string | null }>(
    'SELECT storage_key, attempts, last_error FROM retention_file_deletions WHERE storage_key = ?',
    key,
  );
  assert.equal(queued.length, 1, 'key masuk antrean retry');
  assert.equal(queued[0]?.attempts, 1);
  assert.equal(queued[0]?.last_error, 'EACCES', 'hanya kode galat aman yang disimpan');
  assert.doesNotMatch(JSON.stringify(queued), /rahasia-endpoint-token-path/, 'pesan galat mentah tidak disimpan');

  storage.failures.delete(key);
  const second = await purgeExpiredResponses({ dryRun: false, now: NOW, storage });
  assert.equal(second.scopes[0]?.filesDeleted, 1, 'retry berikutnya menghapus berkas tertunda');
  assert.equal(second.scopes[0]?.filesFailed, 0);
  assert.equal(storage.objects.has(key), false);
  assert.deepEqual(await all('SELECT storage_key FROM retention_file_deletions WHERE storage_key = ?', key), [], 'antrean dibersihkan setelah berhasil');

  const audits = await retentionAudits();
  assert.equal(audits.length, 2);
  assert.equal(audits[0]?.metadata.filesDeleted, 0);
  assert.equal(audits[0]?.metadata.filesFailed, 1);
  assert.equal(audits[1]?.metadata.filesDeleted, 1);
  assert.equal(audits[1]?.metadata.filesFailed, 0);
  assert.doesNotMatch(JSON.stringify(audits), /c_retry40|guardian-evidence\//, 'audit tetap bebas key/ID consent');
});

test('dryRun menghitung kandidat berkas tetapi tidak menghapus objek maupun mengisi antrean', async () => {
  await setRetention('organization', 'org_smk', 30);
  const storage = memoryStorage();
  await insertResponse('s_demo1', 'r_dry_file', daysAgo(40));
  await insertEvidenceConsent('s_demo1', 'c_dryfile', daysAgo(40), 'r_dry_file');
  const key = await putEvidence(storage, 'c_dryfile');

  const dry = await purgeExpiredResponses({ dryRun: true, now: NOW, storage });
  assert.equal(dry.scopes[0]?.filesTotal, 1);
  assert.equal(dry.scopes[0]?.filesDeleted, 0);
  assert.equal(dry.scopes[0]?.filesFailed, 0);
  assert.equal(storage.objects.has(key), true, 'dryRun tidak menghapus objek');
  assert.deepEqual(await ids('consent_records'), ['c_dryfile']);
  assert.deepEqual(await all('SELECT storage_key FROM retention_file_deletions'), [], 'dryRun tidak mengisi antrean retry');
});
