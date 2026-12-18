import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { all, get, nowIso, run } from './db.ts';
import { enqueueEmail } from './email-queue.ts';
import { fail, newId, sha256Hex } from './http.ts';
import { escapeHtml, EXPORT_ARTIFACT_URL_PLACEHOLDER } from './mailer.ts';
import { encryptLinkToken } from './link-token-crypto.ts';
import { objectStorage, storageObjectKey, type ObjectStorage } from './storage.ts';

export const EXPORT_ARTIFACT_DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCOUNT_DELETION_EXPORT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface ExportArtifactRow {
  id: string;
  survey_id: string | null;
  deletion_request_id: string | null;
  purpose: 'survey_export' | 'account_deletion';
  storage_key: string;
  filename: string;
  token_hash: string;
  token_ciphertext: string;
  size_bytes: number;
  sha256: string;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  downloaded_at: string | null;
}

export function exportArtifactMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.EXPORT_ARTIFACT_MAX_BYTES);
  if (!Number.isFinite(parsed)) return 10 * 1024 * 1024;
  return Math.min(100 * 1024 * 1024, Math.max(64 * 1024, Math.floor(parsed)));
}

function isExpired(iso: string, now = Date.now()): boolean {
  const time = Date.parse(iso);
  return Number.isFinite(time) && time <= now;
}

function plusMs(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function oneLine(value: string, max = 160): string {
  return value.replace(/\s+/gu, ' ').trim().slice(0, max) || 'survei';
}

function jakartaTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(date)} WIB`;
}

export function assertArtifactSize(sizeBytes: number, env: NodeJS.ProcessEnv = process.env): void {
  const max = exportArtifactMaxBytes(env);
  if (sizeBytes > max) {
    fail(422, 'export_artifact_too_large', 'Data ekspor terlalu besar untuk tautan email. Unduhan langsung tetap tersedia; untuk email, filter versi atau bagi data terlebih dahulu.', { max_bytes: max });
  }
}

export async function createExportArtifact(input: {
  surveyId: string | null;
  deletionRequestId?: string | null;
  purpose: 'survey_export' | 'account_deletion';
  filename: string;
  content: Buffer;
  createdBy: string | null;
  ttlMs?: number;
  storage?: ObjectStorage;
}): Promise<{ row: ExportArtifactRow; token: string; downloadPath: string }> {
  assertArtifactSize(input.content.length);
  const id = newId('exa');
  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const tokenCiphertext = encryptLinkToken(token);
  if (!tokenCiphertext) throw new Error('Token artifact ekspor tidak dapat disimpan dengan aman; periksa PUBLIC_LINK_TOKEN_KEY.');
  const storageKey = storageObjectKey('export-files', `${id}.csv`);
  const now = nowIso();
  const expiresAt = plusMs(input.ttlMs ?? EXPORT_ARTIFACT_DEFAULT_TTL_MS);
  const sha256 = createHash('sha256').update(input.content).digest('hex');
  const storage = input.storage ?? objectStorage();
  await storage.put(storageKey, input.content, { contentType: 'text/csv; charset=utf-8', overwrite: false });
  try {
    await run(
      `INSERT INTO export_artifacts (id, survey_id, deletion_request_id, purpose, storage_key, filename, token_hash,
         token_ciphertext, size_bytes, sha256, created_by, created_at, expires_at, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      id,
      input.surveyId,
      input.deletionRequestId ?? null,
      input.purpose,
      storageKey,
      input.filename,
      tokenHash,
      tokenCiphertext,
      input.content.length,
      sha256,
      input.createdBy,
      now,
      expiresAt,
    );
  } catch (error) {
    await storage.delete(storageKey).catch(() => undefined);
    throw error;
  }
  const row: ExportArtifactRow = {
    id,
    survey_id: input.surveyId,
    deletion_request_id: input.deletionRequestId ?? null,
    purpose: input.purpose,
    storage_key: storageKey,
    filename: input.filename,
    token_hash: tokenHash,
    token_ciphertext: tokenCiphertext,
    size_bytes: input.content.length,
    sha256,
    created_by: input.createdBy,
    created_at: now,
    expires_at: expiresAt,
    downloaded_at: null,
  };
  return { row, token, downloadPath: `/api/v1/export-artifacts/${encodeURIComponent(id)}/download?token=${encodeURIComponent(token)}` };
}

export function exportArtifactEmail(input: {
  surveyTitle: string;
  createdAt: string;
  expiresAt: string;
  downloadUrl: string;
  deletionCopy?: boolean;
}): { subject: string; text: string; html: string } {
  const title = oneLine(input.surveyTitle);
  const subject = (input.deletionCopy ? `Salinan data sebelum penghapusan akun: ${title}` : `Tautan unduh ekspor survei: ${title}`).slice(0, 200);
  const created = jakartaTime(input.createdAt);
  const expires = jakartaTime(input.expiresAt);
  const deletionText = input.deletionCopy
    ? 'Anda meminta salinan data sebelum akun dan data survei individu dihapus. Simpan berkas ini bila masih diperlukan.'
    : 'CSV ekspor survei individu yang Anda minta sudah siap diunduh.';
  const text = `Halo,

${deletionText}

Survei: ${title}
Dibuat: ${created}
Tautan kedaluwarsa: ${expires}

Unduh CSV: ${input.downloadUrl}

Email ini tidak memuat jawaban responden. Tautan hanya untuk berkas ekspor ini dan tidak dapat dipakai untuk masuk ke akun.`;
  const html = `<!doctype html>
<html lang="id"><body style="margin:0;padding:24px;background:#f7f7f7;font-family:Arial,Helvetica,sans-serif;color:#313131;line-height:1.5">
  <main style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dcdcdc;border-radius:12px;padding:24px">
    <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25">${escapeHtml(input.deletionCopy ? 'Salinan data akun' : 'Tautan unduh ekspor survei')}</h1>
    <p>${escapeHtml(deletionText)}</p>
    <p><strong>Survei:</strong> ${escapeHtml(title)}<br><strong>Dibuat:</strong> ${escapeHtml(created)}<br><strong>Tautan kedaluwarsa:</strong> ${escapeHtml(expires)}</p>
    <p style="margin:20px 0"><a href="${escapeHtml(input.downloadUrl)}" style="display:inline-block;background:#0064d2;color:#ffffff;text-decoration:none;border-radius:8px;padding:10px 18px;font-weight:700">Unduh CSV</a></p>
    <p>Email ini tidak memuat jawaban responden. Tautan hanya untuk berkas ekspor ini dan tidak dapat dipakai untuk masuk ke akun.</p>
  </main>
</body></html>`;
  return { subject, text, html };
}

export async function enqueueExportArtifactEmail(input: {
  recipientEmail: string;
  surveyId: string | null;
  surveyTitle: string;
  artifact: { row: ExportArtifactRow; downloadPath: string };
  deletionCopy?: boolean;
}): Promise<void> {
  const content = exportArtifactEmail({
    surveyTitle: input.surveyTitle,
    createdAt: input.artifact.row.created_at,
    expiresAt: input.artifact.row.expires_at,
    downloadUrl: EXPORT_ARTIFACT_URL_PLACEHOLDER,
    deletionCopy: input.deletionCopy,
  });
  await enqueueEmail({
    recipientEmail: input.recipientEmail,
    subject: content.subject,
    text: content.text,
    html: content.html,
    kind: 'export_artifact',
    surveyId: input.surveyId,
    exportArtifactId: input.artifact.row.id,
  });
}

function hashMatches(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(sha256Hex(token), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function safeAttachmentFilename(filename: string): string {
  return filename.replace(/["\r\n\\]/gu, '_').slice(0, 180) || 'export.csv';
}

export async function artifactForDownload(id: string, token: string): Promise<ExportArtifactRow | null> {
  const row = await get<ExportArtifactRow>('SELECT * FROM export_artifacts WHERE id = ?', id);
  if (!row || !token || !hashMatches(token, row.token_hash)) return null;
  return row;
}

export async function openArtifactForDownload(id: string, token: string, storage = objectStorage()): Promise<{ row: ExportArtifactRow; object: NonNullable<Awaited<ReturnType<ObjectStorage['get']>>> }> {
  const row = await artifactForDownload(id, token);
  if (!row) fail(404, 'export_artifact_not_found', 'Tautan unduh tidak berlaku. Periksa kembali tautan dari email atau minta ekspor baru.');
  if (isExpired(row.expires_at)) {
    fail(410, 'export_artifact_expired', 'Tautan unduh ini sudah kedaluwarsa. Buat ekspor baru bila data masih diperlukan.');
  }
  const object = await storage.get(row.storage_key);
  if (!object) fail(410, 'export_artifact_expired', 'Berkas unduhan ini sudah tidak tersedia. Buat ekspor baru bila data masih diperlukan.');
  return { row, object };
}

export function artifactDownloadHeaders(row: ExportArtifactRow): Record<string, string> {
  return {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeAttachmentFilename(row.filename)}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

export async function markArtifactDownloaded(id: string): Promise<void> {
  await run('UPDATE export_artifacts SET downloaded_at = COALESCE(downloaded_at, ?) WHERE id = ?', nowIso(), id);
}

export async function cleanupExpiredExportArtifacts(options: { now?: Date; storage?: ObjectStorage } = {}): Promise<{ artifacts: number; filesFailed: number }> {
  const now = (options.now ?? new Date()).toISOString();
  const storage = options.storage ?? objectStorage();
  const rows = await all<ExportArtifactRow>('SELECT * FROM export_artifacts WHERE expires_at <= ? ORDER BY expires_at, id', now);
  let filesFailed = 0;
  let artifacts = 0;
  for (const row of rows) {
    try {
      await storage.delete(row.storage_key);
      await run('DELETE FROM export_artifacts WHERE id = ?', row.id);
      artifacts += 1;
    } catch {
      filesFailed += 1;
    }
  }
  return { artifacts, filesFailed };
}
