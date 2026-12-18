/**
 * Runner manual/scheduler untuk semua job retensi yang tersedia.
 * Output sengaja hanya memuat hitungan dan kebijakan, bukan identitas responden atau pemohon.
 */
import { closePool } from '../db.ts';
import { anonymizeExpiredDataRequests } from '../data-request-retention.ts';
import { purgeExpiredResponses, type PurgeResult } from '../retention.ts';
import { cleanupExpiredExportArtifacts } from '../export-artifacts.ts';
import { cleanupExpiredAccountDeletionRequests } from '../account-deletion.ts';

export interface RetentionRunSummary {
  dataRequests: { days: number; anonymized: number };
  responses: PurgeResult;
  exportArtifacts: { artifacts: number; filesFailed: number };
  accountDeletion: { requests: number; emails: number };
}

export async function runRetentionJobs(): Promise<RetentionRunSummary> {
  const dataRequests = await anonymizeExpiredDataRequests();
  const responses = await purgeExpiredResponses({ dryRun: false });
  const exportArtifacts = await cleanupExpiredExportArtifacts();
  const accountDeletion = await cleanupExpiredAccountDeletionRequests();
  return { dataRequests, responses, exportArtifacts, accountDeletion };
}

export function logRetentionSummary(summary: RetentionRunSummary): void {
  console.log(
    `[retensi] ${summary.dataRequests.anonymized} permintaan data dianonimkan ` +
      `(masa simpan ${summary.dataRequests.days} hari).`,
  );
  console.log(
    `[retensi] ${summary.exportArtifacts.artifacts} artifact ekspor kedaluwarsa dihapus; ` +
      `${summary.exportArtifacts.filesFailed} penghapusan berkas gagal.`,
  );
  console.log(
    `[retensi] ${summary.accountDeletion.requests} permintaan hapus akun kedaluwarsa dihapus; ` +
      `${summary.accountDeletion.emails} email terkait dibersihkan.`,
  );
  if (summary.responses.scopes.length === 0) {
    console.log('[retensi] tidak ada sumber kebijakan dengan masa simpan respons aktif.');
    return;
  }
  for (const batch of summary.responses.scopes) {
    console.log(
      `[retensi] ${batch.scope.source}:${batch.scope.id} (${batch.scope.days} hari): ` +
        `${batch.responses} respons dan ${batch.consents} persetujuan dihapus; ` +
        `${batch.filesDeleted}/${batch.filesTotal} berkas bukti terhapus, ${batch.filesFailed} gagal dan diantrekan ulang.`,
    );
  }
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/run-retention.ts')) {
  runRetentionJobs()
    .then((summary) => logRetentionSummary(summary))
    .catch((error) => {
      console.error('[retensi]', error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
