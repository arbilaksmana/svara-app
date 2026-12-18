/**
 * BF-06: retensi `responses` dan `consent_records` menurut `retention_days` milik sumber kebijakan survei.
 *
 * Sumber kebijakan mengikuti survei (aturan yang sama dengan `surveyProfileFor` di `http.ts`): survei
 * ber-`organization_id` memakai baris `organizations` itu, survei tanpa organisasi memakai
 * `platform_profile`. `retention_days` NULL (atau <= 0) berarti tidak ada penghapusan otomatis.
 * Penjadwalan bukan tanggung jawab modul ini (OPS-03).
 */
import { randomBytes } from 'node:crypto';
import { all, nowIso, run, withTx } from './db.ts';
import { guardianEvidenceKey } from './guardian-evidence.ts';
import { objectStorage, type ObjectStorage } from './storage.ts';

const MS_PER_DAY = 86_400_000;

export interface RetentionScope {
  source: 'organization' | 'platform';
  id: string;
  days: number;
}

export interface RetentionBatch {
  scope: RetentionScope;
  responses: number;
  consents: number;
  filesTotal: number;
  filesDeleted: number;
  filesFailed: number;
}

export interface PurgeResult {
  scopes: RetentionBatch[];
  dryRun: boolean;
}

interface QueuedFileRow {
  storage_key: string;
  attempts: number;
}

interface FileFailure {
  key: string;
  code: string;
}

interface FileCounts {
  filesTotal: number;
  filesDeleted: number;
  filesFailed: number;
}

/**
 * Kebijakan yang berlaku, per sumber dan bukan per organisasi akun: hanya organisasi yang punya survei
 * (yang menampung barisnya) dan platform bila ada survei tanpa organisasi. `retention_days` NULL atau
 * <= 0 tidak ikut — fail-closed, tanpa angka bawaan.
 */
export async function retentionScopes(): Promise<RetentionScope[]> {
  const scopes: RetentionScope[] = [];
  const organizations = await all<{ id: string; days: number }>(
    `SELECT DISTINCT o.id, o.retention_days AS days
       FROM organizations o
       JOIN surveys s ON s.organization_id = o.id
      WHERE o.retention_days > 0
      ORDER BY o.id`,
  );
  for (const row of organizations) scopes.push({ source: 'organization', id: row.id, days: row.days });
  const platform = await all<{ id: string; days: number }>(
    `SELECT p.id, p.retention_days AS days
       FROM platform_profile p
      WHERE p.id = 'platform' AND p.retention_days > 0
        AND EXISTS (SELECT 1 FROM surveys WHERE organization_id IS NULL)`,
  );
  for (const row of platform) scopes.push({ source: 'platform', id: row.id, days: row.days });
  return scopes;
}

/**
 * Hapus baris yang melewati masa simpan per sumber kebijakan, satu transaksi dan satu baris audit
 * `audit_logs` per batch. Berkas bukti persetujuan ikut dihapus lewat adapter object storage. Kegagalan
 * objek tidak membatalkan penghapusan baris: key deterministik disimpan di `retention_file_deletions`
 * dalam transaksi yang sama dan dicoba lagi pada run berikutnya. Metadata audit hanya memuat kebijakan
 * dan hitungan, tanpa identitas responden, key objek, atau isi jawaban. `dryRun` menghitung dengan
 * predikat yang sama dan tidak menyentuh objek maupun antrean penghapusan.
 */
export async function purgeExpiredResponses(options: { dryRun: boolean; now?: Date; storage?: ObjectStorage }): Promise<PurgeResult> {
  const ranAt = options.now ?? new Date();
  const storage = options.dryRun ? null : options.storage ?? objectStorage();
  const batches: RetentionBatch[] = [];
  for (const scope of await retentionScopes()) {
    const cutoff = new Date(ranAt.getTime() - scope.days * MS_PER_DAY).toISOString();
    const counts = await withTx(async (): Promise<Omit<RetentionBatch, 'scope'>> => {
      const pending = await queuedFiles(scope);
      const candidates = await expiredEvidenceConsentIds(scope, cutoff);
      const targets = deletionTargets(pending, candidates);
      const fileCounts: FileCounts = { filesTotal: targets.size, filesDeleted: 0, filesFailed: 0 };
      if (!options.dryRun && storage) {
        const failures = await deleteTargetFiles(targets, storage);
        fileCounts.filesDeleted = targets.size - failures.length;
        fileCounts.filesFailed = failures.length;
        await reconcileDeletionQueue(scope, targets, failures);
      }
      // dryRun menghitung predikat yang sama tetapi tidak menghapus.
      const result = options.dryRun ? await countExpired(scope, cutoff) : await deleteExpired(scope, cutoff);
      await run(
        'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id, organization_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        `log_${randomBytes(8).toString('hex')}`,
        'sistem',
        'Retensi data',
        scopeSummary(scope),
        // dryRun adalah pemeriksaan, bukan penghapusan: outcome berbeda agar penyaring audit tidak
        // mengira ada data yang benar-benar dihapus.
        options.dryRun ? 'diperiksa' : 'berhasil',
        nowIso(),
        JSON.stringify({ ...scope, ...result, ...fileCounts, dryRun: options.dryRun }),
        null,
        scope.source === 'organization' ? scope.id : null,
      );
      return { ...result, ...fileCounts };
    });
    batches.push({ scope, ...counts });
  }
  return { scopes: batches, dryRun: options.dryRun };
}

/** Predikat batas per sumber; dipakai delete dan hitung agar dryRun tidak menyimpang. */
function expiredClause(scope: RetentionScope, alias = ''): { where: string; params: string[] } {
  const column = alias ? `${alias}.survey_id` : 'survey_id';
  return scope.source === 'organization'
    ? {
        where: `${column} IN (SELECT id FROM surveys WHERE organization_id = ?)`,
        params: [scope.id],
      }
    : {
        where: `${column} IN (SELECT id FROM surveys WHERE organization_id IS NULL)`,
        params: [],
      };
}

function scopeSummary(scope: RetentionScope): string {
  return `${scope.source === 'organization' ? 'organisasi' : 'platform'}:${scope.id} (${scope.days} hari)`;
}

async function countExpired(
  scope: RetentionScope,
  cutoff: string,
): Promise<{ responses: number; consents: number }> {
  const clause = expiredClause(scope);
  const responses = await all<{ n: number }>(`SELECT COUNT(*) AS n FROM responses WHERE ${clause.where} AND submitted_at < ?`, ...clause.params, cutoff);
  const consents = await all<{ n: number }>(`SELECT COUNT(*) AS n FROM consent_records WHERE ${clause.where} AND recorded_at < ?`, ...clause.params, cutoff);
  return { responses: responses[0]!.n, consents: consents[0]!.n };
}

async function deleteExpired(
  scope: RetentionScope,
  cutoff: string,
): Promise<{ responses: number; consents: number }> {
  const clause = expiredClause(scope);
  // responses.respondent_id adalah referensi historis tanpa FK, jadi retensi harus membersihkan
  // respondent satu-kali-pakai secara eksplisit. Hanya id yang terhubung ke respons kedaluwarsa
  // yang dipertimbangkan; respondent yang masih dipakai respons lain tetap ada.
  const respondentIds = (await all<{ respondent_id: string }>(
    `SELECT DISTINCT respondent_id FROM responses WHERE ${clause.where} AND submitted_at < ?`,
    ...clause.params,
    cutoff,
  )).map((row) => row.respondent_id);
  const responses = await run(`DELETE FROM responses WHERE ${clause.where} AND submitted_at < ?`, ...clause.params, cutoff);
  if (respondentIds.length > 0) {
    const marks = respondentIds.map(() => '?').join(',');
    await run(
      `DELETE FROM respondents p
        WHERE p.id IN (${marks})
          AND NOT EXISTS (SELECT 1 FROM responses r WHERE r.respondent_id = p.id)`,
      ...respondentIds,
    );
  }
  const consents = await run(`DELETE FROM consent_records WHERE ${clause.where} AND recorded_at < ?`, ...clause.params, cutoff);
  return { responses, consents };
}

/** Antrean retry milik lingkup ini. Key tidak pernah disalin ke audit karena memuat ID consent. */
async function queuedFiles(scope: RetentionScope): Promise<QueuedFileRow[]> {
  return all<QueuedFileRow>(
    'SELECT storage_key, attempts FROM retention_file_deletions WHERE source = ? AND source_id = ? ORDER BY queued_at, storage_key',
    scope.source,
    scope.id,
  );
}

/**
 * Bukti yang harus hilang: consent yang sendirinya kedaluwarsa, atau consent yang masih muda tetapi
 * menautkan respons yang sudah melewati masa simpan. `guardian_evidence_file` adalah penanda unggahan;
 * key objek diturunkan dari ID consent, bukan nama berkas asli.
 */
async function expiredEvidenceConsentIds(scope: RetentionScope, cutoff: string): Promise<string[]> {
  const clause = expiredClause(scope, 'cr');
  const rows = await all<{ id: string }>(
    `SELECT DISTINCT cr.id
       FROM consent_records cr
       LEFT JOIN responses r ON r.id = cr.response_id
      WHERE cr.guardian_evidence_file IS NOT NULL
        AND ${clause.where}
        AND (cr.recorded_at < ? OR r.submitted_at < ?)
      ORDER BY cr.id`,
    ...clause.params,
    cutoff,
    cutoff,
  );
  return rows.map((row) => row.id);
}

function deletionTargets(pending: QueuedFileRow[], consentIds: string[]): Map<string, { queued: boolean }> {
  const targets = new Map<string, { queued: boolean }>();
  for (const row of pending) targets.set(row.storage_key, { queued: true });
  for (const consentId of consentIds) {
    try {
      const key = guardianEvidenceKey(consentId);
      if (!targets.has(key)) targets.set(key, { queued: false });
    } catch {
      // ID consent sah aplikasi selalu cocok dengan validasi key. Baris manual yang tidak cocok tidak
      // boleh menggagalkan retensi baris lain; object storage tetap menolak key yang tidak aman.
    }
  }
  return targets;
}

/** Hanya kode galat pendek yang boleh tersimpan; pesan error dapat memuat path, endpoint, atau rahasia. */
function storageErrorCode(error: unknown): string {
  const candidate = error && typeof error === 'object' ? error as { code?: unknown; name?: unknown } : {};
  const raw = typeof candidate.code === 'string' && candidate.code
    ? candidate.code
    : typeof candidate.name === 'string' && candidate.name
      ? candidate.name
      : 'storage_error';
  return /^[A-Za-z0-9_.-]{1,80}$/u.test(raw) ? raw : 'storage_error';
}

async function deleteTargetFiles(targets: Map<string, { queued: boolean }>, storage: ObjectStorage): Promise<FileFailure[]> {
  const failures: FileFailure[] = [];
  for (const key of targets.keys()) {
    try {
      await storage.delete(key);
    } catch (error) {
      failures.push({ key, code: storageErrorCode(error) });
    }
  }
  return failures;
}

/** Sinkronkan hasil objek dengan antrean durable dalam transaksi retensi yang sama. */
async function reconcileDeletionQueue(
  scope: RetentionScope,
  targets: Map<string, { queued: boolean }>,
  failures: FileFailure[],
): Promise<void> {
  const failed = new Map(failures.map((failure) => [failure.key, failure.code]));
  const succeededQueuedKeys = [...targets.entries()]
    .filter(([key, target]) => target.queued && !failed.has(key))
    .map(([key]) => key);
  for (const key of succeededQueuedKeys) {
    await run('DELETE FROM retention_file_deletions WHERE storage_key = ?', key);
  }
  const attemptedAt = nowIso();
  for (const failure of failures) {
    await run(
      `INSERT INTO retention_file_deletions (storage_key, source, source_id, queued_at, attempts, last_attempt_at, last_error)
       VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (storage_key) DO UPDATE
          SET attempts = retention_file_deletions.attempts + 1,
              last_attempt_at = EXCLUDED.last_attempt_at,
              last_error = EXCLUDED.last_error`,
      failure.key,
      scope.source,
      scope.id,
      attemptedAt,
      attemptedAt,
      failure.code,
    );
  }
}
