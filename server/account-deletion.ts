import { randomBytes } from 'node:crypto';
import { all, get, nowIso, run, withTx } from './db.ts';
import { fail, newId, sha256Hex, type SurveyRow } from './http.ts';
import { encryptLinkToken } from './link-token-crypto.ts';
import { enqueueEmail } from './email-queue.ts';
import {
  ACCOUNT_DELETION_EXPORT_TTL_MS,
  createExportArtifact,
  enqueueExportArtifactEmail,
} from './export-artifacts.ts';
import { guardianEvidenceKey } from './guardian-evidence.ts';
import { ACCOUNT_DELETION_URL_PLACEHOLDER, accountDeletionEmail } from './mailer.ts';
import { verifyPassword } from './password.ts';
import { objectStorage } from './storage.ts';
import { cleanupUnreferencedImageObjects } from './survey-images.ts';
import type { AccountRow } from './security.ts';
import { buildIndividualSurveyCsvContent } from './routes/surveys.ts';

export const ACCOUNT_DELETION_REQUEST_TTL_MS = 60 * 60 * 1000;

export type AccountDeletionMode = 'delete_now' | 'export_first';

export interface AccountDeletionBlocker {
  organization_id: string;
  organization_name: string;
  surveys: number;
}

export interface AccountDeletionSummary {
  individual_surveys: number;
  organization_surveys: number;
  responses: number;
  can_delete: boolean;
  /** Alasan utama bila penghapusan ditolak sebelum memeriksa blocker organisasi. */
  reason?: 'super_admin';
  blockers: AccountDeletionBlocker[];
}

interface DeletionRequestRow {
  id: string;
  account_id: string;
  mode: AccountDeletionMode;
  status: 'pending' | 'consumed' | 'cancelled';
  expires_at: string;
  created_at: string;
}

interface DeletionAccountRow {
  id: string;
  email: string;
  display_name: string;
  role: AccountRow['role'];
  status: AccountRow['status'];
  organization_id: string | null;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/u;

function isExpired(iso: string, now = Date.now()): boolean {
  const at = Date.parse(iso);
  return !Number.isFinite(at) || at <= now;
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const visible = local.slice(0, 1);
  return `${visible}${local.length > 1 ? '***' : ''}@${email.slice(at + 1)}`;
}

/**
 * Ringkasan dampak hapus akun. Survei individu dihapus; survei organisasi harus punya org_admin
 * aktif lain di organisasi yang sama sebelum akun boleh hilang.
 */
export async function accountDeletionSummary(account: Pick<AccountRow, 'id' | 'role'>): Promise<AccountDeletionSummary> {
  const counts = await get<{ individual_surveys: number; organization_surveys: number }>(
    `SELECT
       SUM(CASE WHEN organization_id IS NULL THEN 1 ELSE 0 END)::int AS individual_surveys,
       SUM(CASE WHEN organization_id IS NOT NULL THEN 1 ELSE 0 END)::int AS organization_surveys
     FROM surveys WHERE owner_id = ?`,
    account.id,
  );
  const individualSurveys = counts?.individual_surveys ?? 0;
  const organizationSurveys = counts?.organization_surveys ?? 0;
  const responses = individualSurveys === 0
    ? 0
    : (await get<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM responses
          WHERE survey_id IN (SELECT id FROM surveys WHERE owner_id = ? AND organization_id IS NULL)`,
        account.id,
      ))?.n ?? 0;
  const blockers = await all<{ organization_id: string; organization_name: string; surveys: number }>(
    `SELECT s.organization_id, o.name AS organization_name, COUNT(*)::int AS surveys
       FROM surveys s
       JOIN organizations o ON o.id = s.organization_id
      WHERE s.owner_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM accounts a
           WHERE a.id <> ?
             AND a.organization_id = s.organization_id
             AND a.role = 'org_admin'
             AND a.status = 'active'
        )
      GROUP BY s.organization_id, o.name
      ORDER BY o.name, s.organization_id`,
    account.id,
    account.id,
  );
  const superAdmin = account.role === 'super_admin';
  return {
    individual_surveys: individualSurveys,
    organization_surveys: organizationSurveys,
    responses,
    can_delete: !superAdmin && blockers.length === 0,
    ...(superAdmin ? { reason: 'super_admin' as const } : {}),
    blockers: blockers.map((row) => ({
      organization_id: row.organization_id,
      organization_name: row.organization_name,
      surveys: row.surveys,
    })),
  };
}

function normalizeMode(raw: unknown): AccountDeletionMode {
  return raw === 'export_first' ? 'export_first' : 'delete_now';
}

/**
 * Buat permintaan baru dan ganti tautan pending lama. Password diverifikasi bila akun punya
 * kredensial email+sandi; akun yang hanya memakai Google tetap terlindungi oleh sesi dan
 * konfirmasi email. Response hanya mengembalikan email tersamarkan.
 */
export async function requestAccountDeletion(
  account: AccountRow,
  input: { mode?: unknown; currentPassword?: unknown },
): Promise<{ request_id: string; email_masked: string; mode: AccountDeletionMode; expires_at: string; summary: AccountDeletionSummary }> {
  if (account.role === 'super_admin') {
    fail(403, 'super_admin_delete_forbidden', 'Akun super admin tidak dapat dihapus dari layanan mandiri. Hubungi operator platform.');
  }
  const mode = normalizeMode(input.mode);
  const summary = await accountDeletionSummary(account);
  if (!summary.can_delete) {
    fail(409, 'account_deletion_blocked', 'Penghapusan akun belum dapat dilakukan. Selesaikan penghalang berikut lebih dulu.', {
      blockers: summary.blockers,
    });
  }

  const credential = await get<{ password: string }>(
    "SELECT password FROM account WHERE provider_id = 'credential' AND user_id = ?",
    account.id,
  );
  if (credential) {
    const password = typeof input.currentPassword === 'string' ? input.currentPassword : '';
    if (!password) {
      fail(422, 'current_password_required', 'Kata sandi saat ini wajib diisi untuk mengonfirmasi penghapusan akun.');
    }
    if (!(await verifyPassword(password, credential.password))) {
      fail(403, 'invalid_current_password', 'Kata sandi saat ini tidak cocok.');
    }
  }

  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const tokenCiphertext = encryptLinkToken(token);
  if (!tokenCiphertext) {
    fail(500, 'deletion_token_unavailable', 'Tautan konfirmasi tidak dapat dibuat dengan aman. Hubungi operator platform.');
  }
  const now = nowIso();
  const expiresAt = new Date(Date.now() + ACCOUNT_DELETION_REQUEST_TTL_MS).toISOString();
  const requestId = newId('del');

  await withTx(async () => {
    const locked = await get<{ id: string }>('SELECT id FROM accounts WHERE id = ? FOR UPDATE', account.id);
    if (!locked) fail(401, 'unauthenticated', 'Sesi tidak ditemukan. Masuk kembali untuk melanjutkan.');
    const fresh = await accountDeletionSummary(account);
    if (!fresh.can_delete) {
      fail(409, 'account_deletion_blocked', 'Penghapusan akun belum dapat dilakukan. Selesaikan penghalang berikut lebih dulu.', {
        blockers: fresh.blockers,
      });
    }
    await run("UPDATE account_deletion_requests SET status = 'cancelled' WHERE account_id = ? AND status = 'pending'", account.id);
    await run(
      `INSERT INTO account_deletion_requests
         (id, account_id, token_hash, token_ciphertext, mode, status, created_at, expires_at, consumed_at,
          survey_count, response_count, export_artifact_count)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, NULL, ?, ?, 0)`,
      requestId,
      account.id,
      tokenHash,
      tokenCiphertext,
      mode,
      now,
      expiresAt,
      fresh.individual_surveys + fresh.organization_surveys,
      fresh.responses,
    );
    const content = accountDeletionEmail({ mode, expiresAt, deletionUrl: ACCOUNT_DELETION_URL_PLACEHOLDER });
    await enqueueEmail({
      recipientEmail: account.email,
      subject: content.subject,
      text: content.text,
      html: content.html,
      kind: 'account_deletion',
      accountDeletionRequestId: requestId,
    });
  });

  return {
    request_id: requestId,
    email_masked: maskEmail(account.email),
    mode,
    expires_at: expiresAt,
    summary,
  };
}

async function requestForToken(token: string): Promise<{ request: DeletionRequestRow; account: DeletionAccountRow }> {
  if (!TOKEN_RE.test(token)) {
    fail(404, 'deletion_request_invalid', 'Tautan konfirmasi tidak berlaku atau sudah kedaluwarsa. Minta tautan baru dari akun Anda.');
  }
  const request = await get<DeletionRequestRow>(
    `SELECT id, account_id, mode, status, expires_at, created_at
       FROM account_deletion_requests WHERE token_hash = ?`,
    sha256Hex(token),
  );
  if (!request || request.status !== 'pending' || isExpired(request.expires_at)) {
    fail(404, 'deletion_request_invalid', 'Tautan konfirmasi tidak berlaku atau sudah kedaluwarsa. Minta tautan baru dari akun Anda.');
  }
  const account = await get<DeletionAccountRow>(
    'SELECT id, email, display_name, role, status, organization_id FROM accounts WHERE id = ?',
    request.account_id,
  );
  if (!account) {
    fail(404, 'deletion_request_invalid', 'Tautan konfirmasi tidak berlaku atau sudah kedaluwarsa. Minta tautan baru dari akun Anda.');
  }
  return { request, account };
}

/** Pratinjau publik dari token email; tidak membutuhkan sesi karena token itu sendiri adalah bukti akses. */
export async function accountDeletionPreview(token: string): Promise<{
  email_masked: string;
  mode: AccountDeletionMode;
  expires_at: string;
  summary: AccountDeletionSummary;
}> {
  const { request, account } = await requestForToken(token);
  const summary = await accountDeletionSummary(account);
  return {
    email_masked: maskEmail(account.email),
    mode: request.mode,
    expires_at: request.expires_at,
    summary,
  };
}

async function deleteOrphanRespondents(respondentIds: string[]): Promise<void> {
  if (respondentIds.length === 0) return;
  const marks = respondentIds.map(() => '?').join(',');
  await run(
    `DELETE FROM respondents p
      WHERE p.id IN (${marks})
        AND NOT EXISTS (SELECT 1 FROM responses r WHERE r.respondent_id = p.id)`,
    ...respondentIds,
  );
}

interface DeletedSurveyObjects {
  imageKeys: string[];
  evidenceConsentIds: string[];
}

/**
 * Urutan hapus mengikuti FK NO ACTION yang tidak ikut cascade: respons/consent/undangan/tautan
 * harus hilang sebelum versi, assignment, dan parent-nya. `respondents` tidak punya FK sehingga
 * baris yatim dibersihkan eksplisit.
 */
async function deleteSurveyRecords(survey: SurveyRow): Promise<{ respondents: string[]; objects: DeletedSurveyObjects }> {
  const respondentIds = (await all<{ respondent_id: string }>(
    'SELECT DISTINCT respondent_id FROM responses WHERE survey_id = ?',
    survey.id,
  )).map((row) => row.respondent_id);
  const imageKeys = (await all<{ storage_key: string }>(
    'SELECT storage_key FROM survey_images WHERE survey_id = ?',
    survey.id,
  )).map((row) => row.storage_key);
  const evidenceConsentIds = (await all<{ id: string }>(
    `SELECT id FROM consent_records
      WHERE survey_id = ? AND guardian_evidence_file IS NOT NULL`,
    survey.id,
  )).map((row) => row.id);

  await run('DELETE FROM responses WHERE survey_id = ?', survey.id);
  await deleteOrphanRespondents(respondentIds);
  await run('DELETE FROM consent_records WHERE survey_id = ?', survey.id);
  await run('DELETE FROM invitations WHERE survey_id = ?', survey.id);
  await run('DELETE FROM public_links WHERE survey_id = ?', survey.id);
  await run('DELETE FROM assignments WHERE survey_id = ?', survey.id);
  await run('DELETE FROM survey_images WHERE survey_id = ?', survey.id);
  await run('DELETE FROM surveys WHERE id = ?', survey.id);
  return { respondents: respondentIds, objects: { imageKeys, evidenceConsentIds } };
}

async function cleanupDeletedSurveyObjects(objects: DeletedSurveyObjects): Promise<void> {
  await cleanupUnreferencedImageObjects(objects.imageKeys);
  for (const consentId of objects.evidenceConsentIds) {
    try {
      await objectStorage().delete(guardianEvidenceKey(consentId));
    } catch (error) {
      const candidate = error && typeof error === 'object' ? error as { code?: unknown; name?: unknown } : {};
      const code = typeof candidate.code === 'string' && candidate.code
        ? candidate.code
        : typeof candidate.name === 'string' && candidate.name
          ? candidate.name
          : 'storage_error';
      // Key tidak pernah dicatat: key memuat ID consent.
      console.error(`[account-deletion] berkas bukti wali gagal dihapus error_code=${code}`);
    }
  }
}

/**
 * Ekspor CSV bertoken selalu dibuat sebelum akun/survei dihapus. Kegagalan ekspor membatalkan
 * penghapusan agar pengguna tidak kehilangan data tanpa salinan; artefak yang sudah terlanjur
 * dibuat tetap aman dan kedaluwarsa sendiri.
 */
async function createDeletionArtifacts(account: AccountRow, requestId: string): Promise<number> {
  const surveys = await all<SurveyRow>(
    'SELECT * FROM surveys WHERE owner_id = ? AND organization_id IS NULL ORDER BY created_at, id',
    account.id,
  );
  let count = 0;
  for (const survey of surveys) {
    const csv = await buildIndividualSurveyCsvContent(survey);
    if (!csv) continue;
    const artifact = await createExportArtifact({
      surveyId: survey.id,
      deletionRequestId: requestId,
      purpose: 'account_deletion',
      filename: csv.filename,
      content: csv.content,
      createdBy: account.id,
      ttlMs: ACCOUNT_DELETION_EXPORT_TTL_MS,
    });
    await enqueueExportArtifactEmail({
      recipientEmail: account.email,
      surveyId: null,
      surveyTitle: survey.title,
      artifact,
      deletionCopy: true,
    });
    count += 1;
  }
  return count;
}

interface Reassignment {
  surveyId: string;
  organizationId: string;
  newOwnerId: string;
}

/** Escape karakter pola LIKE memakai escape `!` yang eksplisit, bukan default bergantung driver. */
function escapeLikePattern(value: string): string {
  return value.replace(/[!%_]/g, '!$&');
}

function replacePiiTerms(value: string, terms: string[]): string {
  let next = value;
  for (const term of terms) next = next.split(term).join('[dihapus]');
  return next;
}

function scrubJsonStrings(value: unknown, terms: string[]): { value: unknown; changed: boolean } {
  if (typeof value === 'string') {
    const next = replacePiiTerms(value, terms);
    return { value: next, changed: next !== value };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const scrubbed = scrubJsonStrings(item, terms);
      changed ||= scrubbed.changed;
      return scrubbed.value;
    });
    return { value: next, changed };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const next = Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => {
        const scrubbed = scrubJsonStrings(item, terms);
        changed ||= scrubbed.changed;
        return [key, scrubbed.value];
      }),
    );
    return { value: next, changed };
  }
  return { value, changed: false };
}

/**
 * Kandidat dicari kasar di SQL agar tabel audit tidak dipindai penuh di aplikasi, lalu JSON diparse
 * dan hanya nilai string yang benar-benar memuat email/nama akun yang ditulis ulang.
 */
async function scrubAuditMetadataPii(account: Pick<DeletionAccountRow, 'email' | 'display_name'>): Promise<void> {
  const terms = [...new Set([account.email, account.display_name].filter((term) => term.length > 0))];
  if (terms.length === 0) return;
  const where = terms.map(() => "metadata LIKE ? ESCAPE '!'").join(' OR ');
  const candidates = await all<{ id: string; metadata: string }>(
    `SELECT id, metadata FROM audit_logs WHERE metadata IS NOT NULL AND (${where})`,
    ...terms.map((term) => `%${escapeLikePattern(term)}%`),
  );
  for (const row of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.metadata);
    } catch {
      // Metadata lama tidak dijamin JSON; baris seperti itu sengaja dibiarkan byte-for-byte.
      continue;
    }
    const scrubbed = scrubJsonStrings(parsed, terms);
    if (!scrubbed.changed) continue;
    await run('UPDATE audit_logs SET metadata = ? WHERE id = ?', JSON.stringify(scrubbed.value), row.id);
  }
}

async function planOrganizationReassignments(accountId: string): Promise<Reassignment[]> {
  const surveys = await all<{ id: string; organization_id: string }>(
    'SELECT id, organization_id FROM surveys WHERE owner_id = ? AND organization_id IS NOT NULL ORDER BY id',
    accountId,
  );
  const reassignments: Reassignment[] = [];
  for (const survey of surveys) {
    const target = await get<{ id: string }>(
      `SELECT id FROM accounts
        WHERE organization_id = ? AND role = 'org_admin' AND status = 'active' AND id <> ?
        ORDER BY created_at, id LIMIT 1`,
      survey.organization_id,
      accountId,
    );
    if (!target) {
      const organization = await get<{ name: string }>('SELECT name FROM organizations WHERE id = ?', survey.organization_id);
      fail(409, 'account_deletion_blocked_org_admin', 'Penghapusan akun ditolak karena ada survei organisasi yang tidak memiliki admin pengganti.', {
        blockers: [{
          organization_id: survey.organization_id,
          organization_name: organization?.name ?? 'Organisasi',
          surveys: 1,
        }],
      });
    }
    reassignments.push({ surveyId: survey.id, organizationId: survey.organization_id, newOwnerId: target.id });
  }
  return reassignments;
}

export interface AccountDeletionResult {
  surveys_deleted: number;
  responses_deleted: number;
  surveys_reassigned: number;
  export_artifacts: number;
}

/** Konfirmasi final. Token dianggap sekali pakai; baris request ikut hilang saat akun cascade. */
export async function confirmAccountDeletion(token: string): Promise<AccountDeletionResult> {
  const { request, account } = await requestForToken(token);
  if (account.role === 'super_admin') {
    fail(403, 'super_admin_delete_forbidden', 'Akun super admin tidak dapat dihapus dari layanan mandiri.');
  }
  const summary = await accountDeletionSummary(account);
  if (!summary.can_delete) {
    fail(409, 'account_deletion_blocked', 'Penghapusan akun belum dapat dilakukan. Selesaikan penghalang berikut lebih dulu.', {
      blockers: summary.blockers,
    });
  }
  if (account.status !== 'active') {
    fail(403, 'account_inactive', 'Akun ini tidak aktif.');
  }

  const exportArtifacts = request.mode === 'export_first' ? await createDeletionArtifacts(account, request.id) : 0;

  const result = await withTx(async (): Promise<AccountDeletionResult & { objects: DeletedSurveyObjects[] }> => {
    const lockedRequest = await get<DeletionRequestRow>(
      'SELECT id, account_id, mode, status, expires_at, created_at FROM account_deletion_requests WHERE id = ? FOR UPDATE',
      request.id,
    );
    const lockedAccount = await get<DeletionAccountRow>(
      'SELECT id, email, display_name, role, status, organization_id FROM accounts WHERE id = ? FOR UPDATE',
      account.id,
    );
    if (!lockedRequest || lockedRequest.status !== 'pending' || isExpired(lockedRequest.expires_at) || !lockedAccount) {
      fail(409, 'deletion_request_consumed', 'Tautan konfirmasi sudah dipakai atau kedaluwarsa. Minta tautan baru dari akun Anda.');
    }
    if (lockedAccount.role === 'super_admin') {
      fail(403, 'super_admin_delete_forbidden', 'Akun super admin tidak dapat dihapus dari layanan mandiri.');
    }

    const reassignments = await planOrganizationReassignments(lockedAccount.id);
    const individualSurveys = await all<SurveyRow>(
      'SELECT * FROM surveys WHERE owner_id = ? AND organization_id IS NULL ORDER BY created_at, id',
      lockedAccount.id,
    );
    const responsesDeleted = individualSurveys.length === 0
      ? 0
      : (await get<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM responses
            WHERE survey_id IN (${individualSurveys.map(() => '?').join(',')})`,
          ...individualSurveys.map((survey) => survey.id),
        ))?.n ?? 0;

    for (const reassignment of reassignments) {
      const updated = await run(
        'UPDATE surveys SET owner_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
        reassignment.newOwnerId,
        nowIso(),
        reassignment.surveyId,
        lockedAccount.id,
      );
      if (updated !== 1) {
        fail(409, 'deletion_conflict', 'Survei berubah saat penghapusan diproses. Muat ulang lalu coba lagi.');
      }
    }

    const deletedObjects: DeletedSurveyObjects[] = [];
    for (const survey of individualSurveys) {
      const deleted = await deleteSurveyRecords(survey);
      deletedObjects.push(deleted.objects);
    }

    await run('DELETE FROM verification WHERE lower(identifier) = lower(?)', lockedAccount.email);
    await run(
      `DELETE FROM email_outbox
        WHERE lower(recipient_email) = lower(?) AND kind <> 'export_artifact'`,
      lockedAccount.email,
    );
    await scrubAuditMetadataPii(lockedAccount);
    await run('UPDATE audit_logs SET actor = ? WHERE actor = ? OR account_id = ?', 'akun-dihapus', lockedAccount.id, lockedAccount.id);
    await run('DELETE FROM accounts WHERE id = ?', lockedAccount.id);
    await run(
      `INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id, organization_id)
       VALUES (?, 'sistem', 'Hapus akun', 'akun', 'berhasil', ?, ?, NULL, NULL)`,
      newId('log'),
      nowIso(),
      JSON.stringify({
        request_id: lockedRequest.id,
        mode: lockedRequest.mode,
        surveys_deleted: individualSurveys.length,
        responses_deleted: responsesDeleted,
        surveys_reassigned: reassignments.length,
        export_artifacts: exportArtifacts,
        organization_ids: [...new Set(reassignments.map((row) => row.organizationId))],
      }),
    );

    return {
      surveys_deleted: individualSurveys.length,
      responses_deleted: responsesDeleted,
      surveys_reassigned: reassignments.length,
      export_artifacts: exportArtifacts,
      objects: deletedObjects,
    };
  });

  const { objects, ...publicResult } = result;
  for (const item of objects) await cleanupDeletedSurveyObjects(item);
  return publicResult;
}

/**
 * Bersihkan permintaan/token kedaluwarsa dan email yang tidak akan pernah bisa dikirim lagi.
 * Dipanggil job retensi; hitungan saja yang dikembalikan.
 */
export async function cleanupExpiredAccountDeletionRequests(now = new Date()): Promise<{ requests: number; emails: number }> {
  const iso = now.toISOString();
  const cancelledBefore = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const stale = `SELECT id FROM account_deletion_requests
                  WHERE (status = 'pending' AND expires_at <= ?)
                     OR (status = 'cancelled' AND created_at <= ?)`;
  const emails = await run(
    `DELETE FROM email_outbox WHERE account_deletion_request_id IN (${stale})`,
    iso,
    cancelledBefore,
  );
  const requests = await run(
    `DELETE FROM account_deletion_requests
      WHERE (status = 'pending' AND expires_at <= ?)
         OR (status = 'cancelled' AND created_at <= ?)`,
    iso,
    cancelledBefore,
  );
  return { requests, emails };
}
