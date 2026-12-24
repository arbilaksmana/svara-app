import express, { Router } from 'express';
import type { Response } from 'express';
import { all, get, nowIso, run, withTx } from '../db.ts';
import { GUARDIAN_EVIDENCE_ALLOWED_MIME, readGuardianEvidence } from '../guardian-evidence.ts';
import { DATA_REQUEST_COLUMNS } from '../data-requests.ts';
import {
  ORG_PRIVACY_MAX_BYTES, ORG_PRIVACY_MAX_TEXT, orgPrivacyFileExists, orgPrivacyHash,
  readOrgPrivacyFile, removeOrgPrivacyFileIfPresent, sanitizeOrgPrivacyFileName,
  validateOrgPrivacyPdf, writeOrgPrivacyFile,
} from '../org-privacy.ts';
import { redactAuditRow, revokeSessionsOnStatusChange, type AuthedRequest } from '../security.ts';
import { enqueueDataRequestOutcomeEmail, enqueueDataRequestRejectionEmail } from '../email-events.ts';
import { recipientEmailOrNull } from '../mailer.ts';
import { asString, audit, csvDocument, fail, insertAudit, newId, pathParam, sendError } from '../http.ts';
import { ORGANIZATION_TYPE_SET, ORGANIZATION_TYPES } from '../organization-types.ts';
import { withNewInvitationCode } from '../invitation-codes.ts';
import { statsChartSql, statsRange } from '../stats-chart.ts';
import {
  INVITATION_LIST_LIMIT, INVITATION_TTL_DAYS,
  ORGANIZATION_INVITATION_COLUMNS,
  invitationExpiry,
  invitationStatus,
  type OrganizationInvitationRow,
} from '../organization-invitations.ts';

/** Profil kebijakan organisasi (nama, kontak, retensi, notice). Kebutuhan bukti persetujuan bukan bagian profil: itu milik survei (`surveys.consent_required`). */
export const orgRouter = Router();

interface OrgProfileRow {
  id: string;
  organization_name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
}

interface PlatformProfileRow {
  id: string;
  organization_name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  updated_at: string;
}

const ORG_COLUMNS = `id, name AS organization_name, organization_type,
  policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version`;
const PLATFORM_COLUMNS = `id, organization_name, organization_type, policy_url, terms_url, retention_days,
  data_request_contact, cross_border_transfer, notice_version, updated_at`;


interface OrgPrivacyDocumentRow {
  id: string; organization_id: string; version: number; kind: 'text' | 'file';
  content_text: string | null; file_name: string | null; file_mime: string | null;
  file_sha256: string; file_size: number | null; created_by: string | null; created_at: string;
}
const ORG_PRIVACY_DOCUMENT_COLUMNS = `id, organization_id, version, kind, content_text, file_name, file_mime,
  file_sha256, file_size, created_by, created_at`;

async function activeOrgPrivacyDocument(organizationId: string): Promise<OrgPrivacyDocumentRow | undefined> {
  const active = await get<{ privacy_document_id: string | null }>(
    'SELECT privacy_document_id FROM organizations WHERE id = ?', organizationId,
  );
  if (!active?.privacy_document_id) return undefined;
  return get<OrgPrivacyDocumentRow>(
    `SELECT ${ORG_PRIVACY_DOCUMENT_COLUMNS} FROM organization_privacy_documents WHERE id = ? AND organization_id = ?`,
    active.privacy_document_id, organizationId,
  );
}

async function orgPrivacyDocumentPayload(row: OrgPrivacyDocumentRow) {
  return {
    id: row.id, version: row.version, kind: row.kind,
    text: row.kind === 'text' ? row.content_text : null,
    file_name: row.kind === 'file' ? row.file_name : null,
    file_mime: row.kind === 'file' ? row.file_mime : null,
    sha256: row.file_sha256, file_size: row.file_size,
    updated_at: row.created_at, created_by: row.created_by,
    file_available: row.kind === 'file' ? await orgPrivacyFileExists(row.organization_id, row.id) : null,
  };
}

async function orgProfileWithPrivacy(organizationId: string) {
  const row = await get<OrgProfileRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ?`, organizationId);
  if (!row) return undefined;
  const privacy = await activeOrgPrivacyDocument(organizationId);
  return { ...row, privacy_document: privacy ? await orgPrivacyDocumentPayload(privacy) : null };
}

interface NoticeDraftChange {
  from: string; to: string; drafts_followed: string[];
  drafts_kept: Array<{ version_id: string; survey_id: string; responses: number }>;
}

async function followDraftsToNotice(organizationId: string, fromVersion: string, toVersion: string): Promise<NoticeDraftChange | null> {
  if (toVersion === fromVersion) return null;
  const drafts = await all<{ id: string; survey_id: string; responses: number }>(
    `SELECT v.id, v.survey_id, (SELECT COUNT(*) FROM responses r WHERE r.version_id = v.id) AS responses
       FROM survey_versions v JOIN surveys s ON s.id = v.survey_id
      WHERE s.organization_id = ? AND v.status = 'draft' ORDER BY v.survey_id, v.number`,
    organizationId,
  );
  const followed: string[] = [];
  const kept: Array<{ version_id: string; survey_id: string; responses: number }> = [];
  for (const draft of drafts) {
    if (Number(draft.responses) > 0) {
      kept.push({ version_id: draft.id, survey_id: draft.survey_id, responses: Number(draft.responses) });
      continue;
    }
    await run('UPDATE survey_versions SET notice_version = ? WHERE id = ?', toVersion, draft.id);
    followed.push(draft.id);
  }
  return { from: fromVersion, to: toVersion, drafts_followed: followed, drafts_kept: kept };
}

function nextNoticeVersion(versions: string[]): string {
  let major = 0; let minor = -1;
  for (const version of versions) {
    const match = /^(\d+)\.(\d+)$/u.exec(version.trim());
    if (!match) continue;
    const mj = Number(match[1]); const mn = Number(match[2]);
    if (mj > major || (mj === major && mn > minor)) { major = mj; minor = mn; }
  }
  return minor < 0 ? '1.0' : `${major}.${minor + 1}`;
}

/**
 * Statistik lingkup organisasi untuk halaman Ringkasan org_admin: agregat hitungan dan deret waktu
 * respons atas survei milik organisasi. Hanya agregat — tidak ada jawaban individual di sini, dan
 * org_admin memang sudah berhak membaca seluruh respons survei organisasinya sehingga tidak ada
 * kebocoran baru. Filter organisasi disuntik sebagai fragmen SQL konstan dengan id berparameter.
 */
orgRouter.get('/org/stats', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const range = statsRange(req.query.range);
    const orgFilter = ' AND survey_id IN (SELECT id FROM surveys WHERE organization_id = ?)';
    const scoped = async (sql: string) =>
      Number((await get<{ count: number }>(sql, organizationId))?.count ?? 0);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        surveys: await scoped('SELECT COUNT(*) AS count FROM surveys WHERE organization_id = ?'),
        published: await scoped("SELECT COUNT(*) AS count FROM surveys WHERE organization_id = ? AND status = 'published'"),
        drafts: await scoped("SELECT COUNT(*) AS count FROM surveys WHERE organization_id = ? AND status = 'draft'"),
        responses: await scoped(
          'SELECT COUNT(*) AS count FROM responses WHERE survey_id IN (SELECT id FROM surveys WHERE organization_id = ?)',
        ),
        members: await scoped("SELECT COUNT(*) AS count FROM accounts WHERE organization_id = ? AND status = 'active'"),
        evidencePending: await scoped(
          `SELECT COUNT(*) AS count FROM consent_records
            WHERE guardian_evidence_status = 'self_attested'
              AND survey_id IN (SELECT id FROM surveys WHERE organization_id = ?)`,
        ),
        chart: await all<{ point: string; responses: number }>(statsChartSql(range, orgFilter), organizationId),
        perSurvey: await all<{ id: string; title: string; status: string; responses: number }>(
          `SELECT s.id, s.title, s.status, COUNT(r.id)::int AS responses
             FROM surveys s
             LEFT JOIN responses r ON r.survey_id = s.id
            WHERE s.organization_id = ?
            GROUP BY s.id, s.title, s.status, s.updated_at
            ORDER BY s.updated_at DESC`,
          organizationId,
        ),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.get('/org/profile', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    const row = req.account.organization_id
      ? await orgProfileWithPrivacy(req.account.organization_id)
      : await get<PlatformProfileRow>(`SELECT ${PLATFORM_COLUMNS} FROM platform_profile WHERE id = 'platform'`);
    if (!row) fail(404, 'profile_missing', 'Profil organisasi belum dikonfigurasi.');
    // Katalog versi notice yang sah untuk notice_version: organisasi membaca salinannya sendiri,
    // pemilik profil platform membaca katalog platform. Teks notice tidak dibocorkan di sini; daftar
    // ini hanya memuat versi + tanggal efektif untuk pemilih di formulir profil.
    const noticeColumns = `version, effective_date, purpose, data_categories, module15_usage,
      retention_text, recipients, contact, rights, child_data_text, cross_border_text`;
    const notices = req.account.organization_id
      ? await all<Record<string, string>>(
          `SELECT ${noticeColumns} FROM organization_notices WHERE organization_id = ? ORDER BY version`,
          req.account.organization_id,
        )
      : await all<Record<string, string>>(
          `SELECT ${noticeColumns} FROM platform_notices ORDER BY version`,
        );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { source: req.account.organization_id ? 'organization' : 'platform', profile: row, notices } });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.put('/org/profile', async (req: AuthedRequest, res: Response) => {
  try {
    if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
    if (req.account.role !== 'org_admin') fail(403, 'forbidden_role', 'Hanya admin organisasi yang dapat mengubah profil.');
    const organizationId = req.account.organization_id;
    if (!organizationId) fail(403, 'no_organization', 'Akun ini tidak terikat organisasi.');

    const body = (req.body ?? {}) as Record<string, unknown>;
    const noticeChange = await withTx(async () => {
      // Kunci row organisasi sebelum membaca nilai campuran. SELECT FOR UPDATE di READ COMMITTED
      // menunggu transaksi lain dan membaca versi terbaru sesudah lock diperoleh, sehingga update
      // parsial paralel tidak saling menimpa (lost update) dan audit ikut commit/rollback atomik.
      const current = await get<OrgProfileRow>(
        `SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ? FOR UPDATE`,
        organizationId,
      );
      if (!current) fail(404, 'profile_missing', 'Profil organisasi belum dikonfigurasi.');

      const text = (key: string, max: number): string => asString(body[key] ?? '', key, max);
      /** Field yang tidak dikirim mempertahankan nilai tersimpan pada row yang sudah terkunci. */
      const merged = (key: string, stored: string, max: number): string =>
        body[key] === undefined ? stored : text(key, max);
      const required = (key: string, stored: string, max: number): string => {
        const value = merged(key, stored, max);
        if (!value) fail(422, 'validation_error', `${key} wajib diisi.`);
        return value;
      };

      const organizationType = required('organization_type', current.organization_type, 50);
      if (!ORGANIZATION_TYPE_SET.has(organizationType)) {
        fail(422, 'validation_error', `organization_type harus salah satu: ${ORGANIZATION_TYPES.join(', ')}.`);
      }

      let retentionDays: number | null = current.retention_days;
      if (body.retention_days !== undefined) {
        const value = body.retention_days;
        if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0)) {
          fail(422, 'validation_error', 'retention_days harus bilangan bulat >= 0.');
        }
        const next = value as number | null;
        // BF-06: retensi memakai kebijakan TERKINI, jadi memperpendek masa simpan langsung menghapus data
        // yang dikumpulkan di bawah kebijakan lama pada run retensi berikutnya. Wajib dikonfirmasi eksplisit.
        const shortened = next !== null && (current.retention_days === null || next < current.retention_days);
        if (shortened && body.confirm_retention_shrink !== true) {
          fail(409, 'retention_shrink_confirmation_required', 'Memperpendek retention_days akan menghapus data yang lebih tua dari batas baru saat pembersihan data berikutnya. Kirim confirm_retention_shrink: true untuk melanjutkan.');
        }
        retentionDays = next;
      }
      let crossBorder: number | null = current.cross_border_transfer;
      if (body.cross_border_transfer !== undefined) {
        if (typeof body.cross_border_transfer !== 'boolean') {
          fail(422, 'validation_error', 'cross_border_transfer harus boolean.');
        }
        crossBorder = body.cross_border_transfer ? 1 : 0;
      }
      // BF-05: naik versi notice hanya boleh ke teks yang sudah ada di katalog organisasi; tidak ada
      // teks yang dikarang atau fallback ke versi lain. Bila field tidak dikirim, nilai hasil row
      // terkunci dipakai apa adanya — termasuk perubahan request lain yang sudah commit lebih dulu.
      const requestedNotice = body.notice_version === undefined ? null : asString(body.notice_version, 'notice_version', 20);
      if (requestedNotice === '') fail(422, 'validation_error', 'notice_version wajib diisi.');
      const noticeVersion = requestedNotice ?? current.notice_version;
      if (!(await get<{ ok: number }>(
        'SELECT 1 AS ok FROM organization_notices WHERE organization_id = ? AND version = ?',
        organizationId,
        noticeVersion,
      ))) {
        const versions = (await all<{ version: string }>(
          'SELECT version FROM organization_notices WHERE organization_id = ? ORDER BY version',
          organizationId,
        )).map((row) => row.version);
        fail(
          422,
          'notice_version_unavailable',
          `Notice organisasi versi ${noticeVersion} belum tersedia. ` +
            (versions.length ? `Versi yang tersedia: ${versions.join(', ')}.` : 'Belum ada notice organisasi sama sekali.'),
          { notice_version: noticeVersion, available_versions: versions },
        );
      }

      await run(
        `UPDATE organizations
            SET name = ?, organization_type = ?, policy_url = ?, terms_url = ?, retention_days = ?,
                data_request_contact = ?, cross_border_transfer = ?, notice_version = ?
          WHERE id = ?`,
        required('organization_name', current.organization_name, 200),
        organizationType,
        required('policy_url', current.policy_url, 500),
        required('terms_url', current.terms_url, 500),
        retentionDays,
        merged('data_request_contact', current.data_request_contact ?? '', 200) || null,
        crossBorder,
        noticeVersion,
        organizationId,
      );
      const change = await followDraftsToNotice(organizationId, current.notice_version, noticeVersion);
      await audit(req, 'Ubah profil organisasi', organizationId, 'berhasil', {
        notice_version: noticeVersion,
        drafts_followed: change?.drafts_followed.length ?? 0,
        drafts_kept: change?.drafts_kept.length ?? 0,
      });
      return change;
    });
    res.json({
      data: {
        source: 'organization',
        profile: await orgProfileWithPrivacy(organizationId),
        notice_change: noticeChange,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

const NOTICE_TEXT_FIELDS = [
  'purpose', 'data_categories', 'module15_usage', 'retention_text',
  'recipients', 'contact', 'rights', 'child_data_text', 'cross_border_text',
] as const;

/** Versi notice baru; versi lama immutable karena consent terikat pada teks yang dibaca responden. */
orgRouter.post('/org/notices', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const values: Record<string, string> = {};
    for (const field of NOTICE_TEXT_FIELDS) {
      const value = asString(body[field] ?? '', field, 2000).trim();
      if (!value) fail(422, 'validation_error', `${field} wajib diisi.`, { field });
      values[field] = value;
    }
    const now = nowIso();
    const id = newId('on');
    const { version, noticeChange } = await withTx(async () => {
      // SELECT FOR UPDATE adalah serialisasi per organisasi: publish paralel menunggu satu sama lain
      // sebelum membaca daftar versi dan menghitung nomor berikutnya. Unique(org,version) tetap pagar
      // integritas, bukan mekanisme utama yang membuat satu request gagal.
      const current = await get<{ notice_version: string }>(
        'SELECT notice_version FROM organizations WHERE id = ? FOR UPDATE',
        organizationId,
      );
      if (!current) fail(404, 'profile_missing', 'Profil organisasi belum dikonfigurasi.');
      const existing = (await all<{ version: string }>(
        'SELECT version FROM organization_notices WHERE organization_id = ?',
        organizationId,
      )).map((row) => row.version);
      const version = nextNoticeVersion(existing);
      await run(
        `INSERT INTO organization_notices (id, organization_id, version, effective_date, purpose, data_categories,
           module15_usage, retention_text, recipients, contact, rights, child_data_text, cross_border_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, organizationId, version, now.slice(0, 10), values.purpose, values.data_categories,
        values.module15_usage, values.retention_text, values.recipients, values.contact,
        values.rights, values.child_data_text, values.cross_border_text, now,
      );
      await run('UPDATE organizations SET notice_version = ? WHERE id = ?', version, organizationId);
      await audit(req, 'Terbitkan versi notice organisasi', version, 'berhasil', {});
      const noticeChange = await followDraftsToNotice(organizationId, current.notice_version, version);
      return { version, noticeChange };
    });
    res.status(201).json({ data: { notice: { version, effective_date: now.slice(0, 10), ...values }, notice_change: noticeChange } });
  } catch (error) {
    sendError(res, error);
  }
});

async function createOrgPrivacyDocument(
  req: AuthedRequest,
  organizationId: string,
  input:
    | { kind: 'text'; text: string }
    | { kind: 'file'; fileName: string | null; size: number; sha256: string; documentId: string },
): Promise<void> {
  const documentId = input.kind === 'file' ? input.documentId : newId('opd');
  const createdAt = nowIso();
  await withTx(async () => {
    await get('SELECT pg_advisory_xact_lock(hashtext(?))', `org-privacy:${organizationId}`);
    const version = Number((await get<{ next: number }>(
      'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM organization_privacy_documents WHERE organization_id = ?',
      organizationId,
    ))?.next ?? 1);
    const sha256 = input.kind === 'text' ? orgPrivacyHash(input.text) : input.sha256;
    await run(
      `INSERT INTO organization_privacy_documents (id, organization_id, version, kind, content_text, file_name,
         file_mime, file_sha256, file_size, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      documentId, organizationId, version, input.kind,
      input.kind === 'text' ? input.text : null,
      input.kind === 'file' ? input.fileName : null,
      input.kind === 'file' ? 'application/pdf' : null,
      sha256,
      input.kind === 'file' ? input.size : null,
      req.account!.id,
      createdAt,
    );
    await run('UPDATE organizations SET privacy_document_id = ? WHERE id = ?', documentId, organizationId);
    await audit(req, 'Simpan kebijakan privasi organisasi', organizationId, 'berhasil', {
      document_id: documentId, version, kind: input.kind, sha256,
    });
  });
}

/** Teks atau penghapusan dokumen privasi. PDF bukan JSON agar tidak terkena parser global 512 KB. */
orgRouter.put('/org/privacy', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode = asString(body.mode, 'mode');
    if (mode === 'text') {
      const text = asString(body.text ?? '', 'text', ORG_PRIVACY_MAX_TEXT);
      if (!text.trim()) fail(422, 'validation_error', 'Isi kebijakan privasi tidak boleh kosong.', { field: 'text' });
      await createOrgPrivacyDocument(req, organizationId, { kind: 'text', text });
    } else if (mode === 'clear') {
      const current = await activeOrgPrivacyDocument(organizationId);
      await withTx(async () => {
        await run('UPDATE organizations SET privacy_document_id = NULL WHERE id = ?', organizationId);
        await audit(req, 'Hapus kebijakan privasi organisasi', organizationId, 'berhasil', {
          previous_document_id: current?.id ?? null,
          previous_version: current?.version ?? null,
          previous_sha256: current?.file_sha256 ?? null,
        });
      });
    } else if (mode === 'file') {
      fail(422, 'privacy_file_raw_required', 'Unggah PDF sebagai application/pdf ke /org/privacy/file, bukan JSON.', { field: 'file' });
    } else {
      fail(422, 'validation_error', 'mode wajib text atau clear.', { field: 'mode' });
    }
    res.json({ data: { profile: await orgProfileWithPrivacy(organizationId) } });
  } catch (error) {
    sendError(res, error);
  }
});

/** Parser raw khusus route: batas eksplisit 10 MB, lalu MIME, ukuran, header PDF, dan EOF divalidasi. */
orgRouter.put(
  '/org/privacy/file',
  express.raw({ type: () => true, limit: ORG_PRIVACY_MAX_BYTES }),
  async (req: AuthedRequest, res: Response) => {
    let cleanup: (() => Promise<void>) | null = null;
    try {
      const organizationId = requireOrgScope(req, 'org_admin');
      const contentType = (req.get('content-type') ?? '').split(';', 1)[0]!.trim().toLowerCase();
      if (contentType !== 'application/pdf') {
        fail(422, 'validation_error', 'Unggahan kebijakan harus memakai Content-Type application/pdf.', { field: 'file' });
      }
      if (!Buffer.isBuffer(req.body)) fail(422, 'validation_error', 'Isi berkas kebijakan tidak dapat dibaca.', { field: 'file' });
      validateOrgPrivacyPdf(req.body);
      const filenameValue = req.query.file_name ?? req.query.filename;
      const fileName = sanitizeOrgPrivacyFileName(typeof filenameValue === 'string' ? filenameValue : undefined);
      const documentId = newId('opd');
      await writeOrgPrivacyFile(organizationId, documentId, req.body);
      cleanup = () => removeOrgPrivacyFileIfPresent(organizationId, documentId);
      await createOrgPrivacyDocument(req, organizationId, {
        kind: 'file', fileName, size: req.body.length, sha256: orgPrivacyHash(req.body), documentId,
      });
      // Metadata sudah commit: berkas kini milik versi dokumen yang sah. Kegagalan saat membaca
      // profil atau menulis respons sesudah titik ini tidak boleh menghapusnya lagi.
      cleanup = null;
      res.status(201).json({ data: { profile: await orgProfileWithPrivacy(organizationId) } });
    } catch (error) {
      if (cleanup) await cleanup().catch(() => undefined);
      sendError(res, error);
    }
  },
);

async function activePrivacyFileOrFail(organizationId: string): Promise<{ row: OrgPrivacyDocumentRow; buffer: Buffer }> {
  const row = await activeOrgPrivacyDocument(organizationId);
  if (!row || row.kind !== 'file') fail(404, 'privacy_file_not_found', 'Berkas kebijakan belum diunggah.');
  const buffer = await readOrgPrivacyFile(organizationId, row.id);
  if (!buffer || orgPrivacyHash(buffer) !== row.file_sha256) {
    console.error(`[api] berkas kebijakan ${row.id} ${buffer ? 'tidak cocok dengan hash tersimpan' : 'tidak ada di penyimpanan'}`);
    fail(buffer ? 409 : 404, buffer ? 'privacy_file_mismatch' : 'privacy_file_missing', 'Berkas kebijakan tidak dapat dibuka. Unggah ulang berkasnya.');
  }
  return { row, buffer };
}

/** Pratinjau/unduhan PDF aktif milik organisasi sendiri untuk org_admin yang masuk. */
orgRouter.get('/org/privacy/file', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const { row, buffer } = await activePrivacyFileOrFail(organizationId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', attachmentDisposition(row.file_name ?? `kebijakan-privasi-v${row.version}.pdf`));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Lingkup organisasi selalu diambil dari sesi; body/query tidak pernah menentukan organisasi.
 * Akun tanpa organisasi ditolak sebelum menyentuh data apa pun.
 */
function requireOrgScope(req: AuthedRequest, role?: 'org_admin'): string {
  if (!req.account) fail(401, 'unauthenticated', 'Masuk kembali untuk melanjutkan.');
  if (role && req.account.role !== role) fail(403, 'forbidden_role', 'Hanya admin organisasi yang dapat melakukan tindakan ini.');
  if (!req.account.organization_id) fail(403, 'no_organization', 'Akun ini tidak terikat organisasi.');
  return req.account.organization_id;
}

const MEMBER_COLUMNS = 'id, email, display_name, role, status, created_at';

orgRouter.get('/org/members', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const rows = await all<Record<string, unknown>>(
      `SELECT ${MEMBER_COLUMNS} FROM accounts WHERE organization_id = ? ORDER BY display_name`,
      organizationId,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { members: rows } });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Grant akun pada survei organisasi yang dicabut saat keluar organisasi, dengan rincian untuk
 * audit. Wajib dipanggil di dalam transaksi yang sama dengan pelepasan keanggotaan.
 */
async function revokeOrgSurveyGrants(accountId: string, organizationId: string) {
  const rows = await all<{
    id: string; survey_id: string | null; purpose: string | null; expires_at: string | null; granted_by: string | null;
    can_read_individual: number; can_export: number; can_read_free_text: number;
  }>(
    `SELECT g.id, g.survey_id, g.purpose, g.expires_at, g.granted_by,
            g.can_read_individual, g.can_export, g.can_read_free_text
       FROM access_grants g JOIN surveys s ON s.id = g.survey_id
      WHERE g.account_id = ? AND s.organization_id = ?`,
    accountId,
    organizationId,
  );
  if (rows.length > 0) {
    await run(
      `DELETE FROM access_grants WHERE id IN (${rows.map(() => '?').join(',')})`,
      ...rows.map((row) => row.id),
    );
  }
  return rows.map((row) => ({
    survey_id: row.survey_id,
    can_read_individual: row.can_read_individual === 1,
    can_export: row.can_export === 1,
    can_read_free_text: row.can_read_free_text === 1,
    purpose: row.purpose,
    expires_at: row.expires_at,
    granted_by: row.granted_by,
  }));
}

/**
 * Mutasi peran/keanggotaan anggota organisasi diserialisasi per organisasi lewat kunci advisory
 * (pola admin.accounts.patch): penurunan/pengeluaran paralel tidak boleh membuat organisasi
 * kehilangan org_admin terakhir. Actor dibaca ulang setelah kunci agar role/org yang berubah
 * sejak attachSession tidak dipakai lagi.
 */
async function lockOrgRoleMutation(req: AuthedRequest, organizationId: string): Promise<void> {
  await get('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', `org.members.role:${organizationId}`);
  const actor = await get<{ role: string; organization_id: string | null }>(
    'SELECT role, organization_id FROM accounts WHERE id = ?',
    req.account!.id,
  );
  if (!actor || actor.role !== 'org_admin' || actor.organization_id !== organizationId) {
    fail(403, 'forbidden_role', 'Hanya admin organisasi yang dapat melakukan tindakan ini.');
  }
}

/** Status anggota creator dan pengeluaran creator hanya dalam organisasi sendiri; perubahan peran memakai endpoint promote/demote/remove. */
orgRouter.patch('/org/members/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const member = await get<{ id: string; role: string; status: string; organization_id: string | null }>(
      'SELECT id, role, status, organization_id FROM accounts WHERE id = ?',
      pathParam(req, 'id'),
    );
    // 404 untuk akun di luar organisasi: jangan membocorkan keberadaan akun organisasi lain.
    if (!member || member.organization_id !== organizationId) fail(404, 'member_not_found', 'Anggota tidak ditemukan.');
    if (member.role !== 'creator') {
      fail(403, 'forbidden_member_role', 'Hanya pembuat survei di organisasi ini yang dapat diubah.');
    }

    if (req.body?.organization_id !== undefined) {
      if (req.body.organization_id !== null) fail(422, 'validation_error', 'org_admin hanya dapat mengeluarkan anggota dengan organization_id null.');
      await withTx(async () => {
        await run('UPDATE accounts SET organization_id = NULL WHERE id = ?', member.id);
        const revoked = await revokeOrgSurveyGrants(member.id, organizationId);
        await audit(req, 'Keluarkan anggota organisasi', member.id, 'berhasil', {
          organization_id: null,
          ...(revoked.length > 0 ? { revoked_grants: revoked } : {}),
        });
      });
      const row = await get<Record<string, unknown>>(`SELECT ${MEMBER_COLUMNS} FROM accounts WHERE id = ?`, member.id);
      res.json({ data: { member: row } });
      return;
    }

    const status = typeof req.body?.status === 'string' ? req.body.status : '';
    if (!['active', 'suspended'].includes(status)) {
      fail(422, 'validation_error', 'Status harus active atau suspended.');
    }
    await withTx(async () => {
      await run('UPDATE accounts SET status = ? WHERE id = ?', status, member.id);
      await revokeSessionsOnStatusChange(member.id, member.status, status);
      await audit(req, 'Ubah status anggota', member.id, 'berhasil', { status });
    });
    const row = await get<Record<string, unknown>>(`SELECT ${MEMBER_COLUMNS} FROM accounts WHERE id = ?`, member.id);
    res.json({ data: { member: row } });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.post('/org/members/:id/promote', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const member = await get<{ id: string; role: string; status: string; organization_id: string | null }>(
      'SELECT id, role, status, organization_id FROM accounts WHERE id = ?',
      pathParam(req, 'id'),
    );
    // 404 untuk akun di luar organisasi: jangan membocorkan keberadaan akun organisasi lain.
    if (!member || member.organization_id !== organizationId) fail(404, 'member_not_found', 'Anggota tidak ditemukan.');
    if (member.role !== 'creator') {
      fail(403, 'forbidden_member_role', 'Hanya pembuat survei di organisasi ini yang dapat diangkat menjadi admin organisasi.');
    }
    if (member.status !== 'active') {
      fail(409, 'invalid_member_status', 'Aktifkan akun pembuat survei terlebih dahulu sebelum mengangkatnya menjadi admin organisasi.');
    }
    // UPDATE kondisional atomik: bila peran/status berubah sejak dibaca, 409 alih-alih menimpa.
    // Promosi + audit satu transaksi (pola PR30); tanpa advisory lock karena promote menambah
    // org_admin dan tidak mengancam invariant, race tetap aman lewat UPDATE kondisional.
    await withTx(async () => {
      const promoted = await run(
        "UPDATE accounts SET role = 'org_admin' WHERE id = ? AND organization_id = ? AND role = 'creator' AND status = 'active'",
        member.id,
        organizationId,
      );
      if (!promoted) fail(409, 'member_role_changed', 'Peran atau status anggota berubah sebelum promosi selesai. Muat ulang daftar anggota.');
      await audit(req, 'Promosikan anggota organisasi', member.id, 'berhasil', {
        organization_id: organizationId,
        previous_role: 'creator',
        role: 'org_admin',
        status: member.status,
      });
    });
    const row = await get<Record<string, unknown>>(`SELECT ${MEMBER_COLUMNS} FROM accounts WHERE id = ?`, member.id);
    res.json({ data: { member: row } });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.post('/org/members/:id/demote', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const member = await get<{ id: string; role: string; status: string; organization_id: string | null }>(
      'SELECT id, role, status, organization_id FROM accounts WHERE id = ?',
      pathParam(req, 'id'),
    );
    if (!member || member.organization_id !== organizationId) fail(404, 'member_not_found', 'Anggota tidak ditemukan.');
    if (member.role !== 'org_admin') {
      fail(403, 'forbidden_member_role', 'Hanya admin organisasi lain yang dapat diturunkan menjadi pembuat survei.');
    }
    if (member.id === req.account!.id) {
      fail(403, 'forbidden_self_action', 'Anda tidak dapat menurunkan peran akun Anda sendiri.');
    }
    // Self-demote dilarang, tetapi dua org_admin bisa saling menurunkan secara paralel; kunci
    // per organisasi + baca ulang actor membuat yang kedua menolak, sehingga minimal satu
    // org_admin (actor yang menang) selalu tersisa.
    await withTx(async () => {
      await lockOrgRoleMutation(req, organizationId);
      const demoted = await run(
        "UPDATE accounts SET role = 'creator' WHERE id = ? AND organization_id = ? AND role = 'org_admin'",
        member.id,
        organizationId,
      );
      if (!demoted) fail(409, 'member_role_changed', 'Peran anggota berubah sebelum penurunan selesai. Muat ulang daftar anggota.');
      await audit(req, 'Turunkan admin organisasi', member.id, 'berhasil', {
        organization_id: organizationId,
        previous_role: 'org_admin',
        role: 'creator',
        status: member.status,
      });
    });
    const row = await get<Record<string, unknown>>(`SELECT ${MEMBER_COLUMNS} FROM accounts WHERE id = ?`, member.id);
    res.json({ data: { member: row } });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.post('/org/members/:id/remove', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const member = await get<{ id: string; role: string; status: string; organization_id: string | null }>(
      'SELECT id, role, status, organization_id FROM accounts WHERE id = ?',
      pathParam(req, 'id'),
    );
    if (!member || member.organization_id !== organizationId) fail(404, 'member_not_found', 'Anggota tidak ditemukan.');
    if (!['creator', 'org_admin'].includes(member.role)) {
      fail(403, 'forbidden_member_role', 'Hanya pembuat survei atau admin organisasi di organisasi ini yang dapat dikeluarkan.');
    }
    if (member.id === req.account!.id) {
      fail(403, 'forbidden_self_action', 'Anda tidak dapat mengeluarkan akun Anda sendiri dari organisasi.');
    }
    // org_admin tanpa organisasi bukan keadaan valid; keluar dari organisasi berarti kembali menjadi creator individual.
    const nextRole = member.role === 'org_admin' ? 'creator' : member.role;
    await withTx(async () => {
      await lockOrgRoleMutation(req, organizationId);
      const removed = await run(
        'UPDATE accounts SET organization_id = NULL, role = ? WHERE id = ? AND organization_id = ? AND role = ?',
        nextRole,
        member.id,
        organizationId,
        member.role,
      );
      if (!removed) fail(409, 'member_state_changed', 'Peran atau keanggotaan anggota berubah sebelum pengeluaran selesai. Muat ulang daftar anggota.');
      // Audit rinci mengikuti pola PATCH organization_id:null; role ikut tercatat karena
      // pengeluaran org_admin sekaligus menurunkannya.
      const revoked = await revokeOrgSurveyGrants(member.id, organizationId);
      await audit(req, 'Keluarkan anggota organisasi', member.id, 'berhasil', {
        organization_id: null,
        previous_role: member.role,
        role: nextRole,
        status: member.status,
        ...(revoked.length > 0 ? { revoked_grants: revoked } : {}),
      });
    });
    const row = await get<Record<string, unknown>>(`SELECT ${MEMBER_COLUMNS} FROM accounts WHERE id = ?`, member.id);
    res.json({ data: { member: row } });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.get('/org/invitations', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const now = nowIso();
    const rows = await all<OrganizationInvitationRow>(
      `SELECT ${ORGANIZATION_INVITATION_COLUMNS} FROM organization_invitations
        WHERE organization_id = ? ORDER BY created_at DESC, id DESC LIMIT ${INVITATION_LIST_LIMIT}`,
      organizationId,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        invitations: rows.map((row) => ({ ...row, status: invitationStatus(row, now) })),
        ttl_days: INVITATION_TTL_DAYS,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.post('/org/invitations', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const id = newId('oi');
    const createdAt = nowIso();
    const expiresAt = invitationExpiry(createdAt);
    const code = await withNewInvitationCode('ORG', async (code) => {
      await run(
        'INSERT INTO organization_invitations (id, organization_id, code, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        organizationId,
        code,
        req.account!.id,
        createdAt,
        expiresAt,
      );
      return code;
    });
    await audit(req, 'Buat undangan organisasi', id, 'berhasil', { expires_at: expiresAt });
    res.status(201).json({
      data: {
        invitation: {
          id,
          organization_id: organizationId,
          code,
          created_at: createdAt,
          expires_at: expiresAt,
          revoked_at: null,
          used_at: null,
          used_by: null,
          status: 'active',
        },
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.delete('/org/invitations/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const id = pathParam(req, 'id');
    const row = await get<OrganizationInvitationRow>(
      `SELECT ${ORGANIZATION_INVITATION_COLUMNS} FROM organization_invitations WHERE id = ? AND organization_id = ?`,
      id,
      organizationId,
    );
    // 404 untuk kode organisasi lain: jangan membocorkan keberadaannya.
    if (!row) fail(404, 'invitation_not_found', 'Kode undangan tidak ditemukan.');
    if (row.used_at) {
      fail(409, 'invitation_used', 'Kode undangan sudah dipakai dan tidak dapat dicabut.');
    }
    if (!row.revoked_at) {
      const revokedAt = nowIso();
      const changed = await run(
        'UPDATE organization_invitations SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL',
        revokedAt,
        id,
      );
      if (changed === 0) {
        fail(409, 'invitation_used', 'Kode undangan sudah dipakai dan tidak dapat dicabut.');
      }
      await audit(req, 'Cabut undangan organisasi', id, 'berhasil');
      row.revoked_at = revokedAt;
    }
    res.json({ data: { invitation: { ...row, status: invitationStatus(row, nowIso()) } } });
  } catch (error) {
    sendError(res, error);
  }
});

interface OrgAuditRow {
  id: string;
  at: string;
  actor: string;
  action: string;
  object: string;
  outcome: string;
  metadata: string | null;
  integration_actor: boolean;
}

/**
 * Aktor integrasi adalah consumer token (account_id selalu NULL). Selain aksi yang sudah dikenal,
 * keanggotaan consumer pada integration_token_scopes ikut diperiksa agar aksi baru dari endpoint
 * integrasi tetap terlabeli tanpa menunggu daftar aksi diperbarui.
 */
const INTEGRATION_AUDIT_ACTOR_SQL = `
  a.account_id IS NULL
  AND a.actor NOT IN ('publik', 'sistem')
  AND (
    a.actor = 'layanan-integrasi'
    OR a.action IN (
      'Ambil data survei',
      'Ambil skema',
      'Buat undangan layanan',
      'Terbitkan ulang undangan layanan',
      'Akses integrasi di luar cakupan',
      'Kredensial integrasi kedaluwarsa',
      'Cakupan kredensial integrasi tidak sah',
      'Terbitkan token integrasi',
      'Cabut token integrasi',
      'Hapus token integrasi'
    )
    OR EXISTS (
      SELECT 1 FROM integration_token_scopes consumer_scope
      WHERE consumer_scope.consumer = a.actor
    )
  )
`;

function orgAuditColumns(includeMetadata: boolean): string {
  const metadataColumn = includeMetadata ? 'metadata' : 'NULL::text AS metadata';
  return `id, at, actor, action, object, outcome, ${metadataColumn}, (${INTEGRATION_AUDIT_ACTOR_SQL}) AS integration_actor`;
}

/**
 * Log org memuat baris yang memang ber-organization_id org ini, plus aktivitas integrasi yang
 * menyentuh survei/assignment org itu meskipun kolom organization_id belum terisi atau memuat org
 * pemilik token pada penolakan lintas cakupan. Penolakan yang tidak dapat dipetakan ke survei atau
 * assignment org tetap tidak masuk.
 */
async function orgAuditRows(organizationId: string, limit: number, includeMetadata = true): Promise<OrgAuditRow[]> {
  const columns = orgAuditColumns(includeMetadata);
  return all<OrgAuditRow>(
    `SELECT id, at, actor, action, object, outcome, metadata, integration_actor
       FROM (
         SELECT ${columns}
           FROM audit_logs a
          WHERE a.organization_id = ?
         UNION ALL
         SELECT ${columns}
           FROM audit_logs a
          WHERE a.organization_id IS DISTINCT FROM ?
            AND ${INTEGRATION_AUDIT_ACTOR_SQL}
            AND (
              EXISTS (
                SELECT 1
                  FROM surveys target_survey
                 WHERE target_survey.organization_id = ?
                   AND (
                     a.object = target_survey.id
                     OR strpos(a.object, target_survey.id || ' · ') = 1
                   )
              )
              OR EXISTS (
                SELECT 1
                  FROM assignments target_assignment
                  JOIN surveys target_survey ON target_survey.id = target_assignment.survey_id
                 WHERE target_survey.organization_id = ?
                   AND (
                     a.object = target_assignment.id
                     OR strpos(a.object, 'assignment ' || target_assignment.id) > 0
                     OR strpos(a.object, 'penugasan ' || target_assignment.id) > 0
                     OR strpos(a.object, ' · ' || target_assignment.id) > 0
                   )
              )
            )
       ) visible_audit
      ORDER BY at DESC, id DESC
      LIMIT ?`,
    organizationId,
    organizationId,
    organizationId,
    organizationId,
    limit,
  );
}

/** Audit organisasi: metadata ikut agar rincian peristiwa dapat diperiksa; semua baris tetap melewati redaksi audit. */
orgRouter.get('/org/audit', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const limit = Math.min(Math.max(Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '', 10) || 100, 1), 500);
    const rows = await orgAuditRows(organizationId, limit);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { rows: rows.map(redactAuditRow) } });
  } catch (error) {
    sendError(res, error);
  }
});

/** Ekspor log audit organisasi sebagai CSV — untuk kebutuhan audit eksternal/kepatuhan. */
orgRouter.get('/org/audit/export', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const rows = await orgAuditRows(organizationId, 5000, false);
    // Masking yang sama dengan tampilan UI: kode undangan tidak boleh keluar lewat jalur ekspor.
    const redacted = rows.map(redactAuditRow);
    const document = csvDocument([
      ['waktu', 'aktor', 'tindakan', 'objek', 'hasil'],
      ...redacted.map((row) => [row.at, row.actor, row.action, row.object, row.outcome]),
    ]);
    await audit(req, 'Ekspor log audit organisasi', 'audit', 'berhasil', { rows: redacted.length });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="log-audit-organisasi.csv"');
    res.send(document);
  } catch (error) {
    sendError(res, error);
  }
});

/* ---------- Moderasi bukti persetujuan wali (SEC-04/BF-03) ---------- */

interface GuardianEvidenceRow {
  consent_id: string;
  survey_id: string;
  survey_title: string;
  basis: string;
  recorded_at: string;
  guardian_evidence_status: string;
  guardian_evidence_ref: string | null;
  guardian_evidence_file: string | null;
  guardian_evidence_mime: string | null;
  guardian_evidence_size: number | null;
  guardian_evidence_uploaded_at: string | null;
  guardian_evidence_reviewed_by: string | null;
  guardian_evidence_reviewed_at: string | null;
  guardian_evidence_review_note: string | null;
}

const EVIDENCE_LIST_LIMIT = 100;
const EVIDENCE_STATUS = ['self_attested', 'verified', 'rejected', 'all'] as const;
const EVIDENCE_COLUMNS = `cr.id AS consent_id, cr.survey_id, COALESCE(v.title, s.title) AS survey_title, cr.basis, cr.recorded_at,
  cr.guardian_evidence_status, cr.guardian_evidence_ref, cr.guardian_evidence_file, cr.guardian_evidence_mime,
  cr.guardian_evidence_size, cr.guardian_evidence_uploaded_at, cr.guardian_evidence_reviewed_by,
  cr.guardian_evidence_reviewed_at, cr.guardian_evidence_review_note`;
// Judul mengikuti versi yang disetujui, bukan draf pembuat.
const EVIDENCE_SOURCE = `consent_records cr JOIN surveys s ON s.id = cr.survey_id JOIN survey_versions v ON v.id = cr.version_id`;

/** Lingkup selalu lewat surveys.organization_id milik sesi; ID lain tidak pernah dijangkau. */
async function evidenceForOrg(organizationId: string, consentId: string): Promise<GuardianEvidenceRow | undefined> {
  return get<GuardianEvidenceRow>(
    `SELECT ${EVIDENCE_COLUMNS}
       FROM ${EVIDENCE_SOURCE}
      WHERE cr.id = ? AND s.organization_id = ?`,
    consentId,
    organizationId,
  );
}

function withFileFlag(row: GuardianEvidenceRow): GuardianEvidenceRow & { has_file: boolean } {
  return { ...row, has_file: row.guardian_evidence_file !== null };
}

/** Header unduhan/pratinjau aman: nama asli di-encode RFC 5987, fallback ASCII tanpa tanda kutip atau kontrol. */
function contentDisposition(kind: 'attachment' | 'inline', name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]/gu, '_').replace(/["\\]/gu, '_').slice(0, 100) || 'bukti-wali';
  const encoded = encodeURIComponent(name).replace(/[!'()*]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function attachmentDisposition(name: string): string {
  return contentDisposition('attachment', name);
}

orgRouter.get('/org/guardian-evidence', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const requested = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : 'self_attested';
    if (!EVIDENCE_STATUS.includes(requested as (typeof EVIDENCE_STATUS)[number])) {
      fail(422, 'validation_error', 'status harus self_attested, verified, rejected, atau all.');
    }
    const rows = requested === 'all'
      ? await all<GuardianEvidenceRow>(
        `SELECT ${EVIDENCE_COLUMNS}
           FROM ${EVIDENCE_SOURCE}
          WHERE s.organization_id = ?
            AND cr.guardian_evidence_status IN ('self_attested', 'verified', 'rejected', 'pending')
          ORDER BY cr.recorded_at DESC, cr.id DESC LIMIT ${EVIDENCE_LIST_LIMIT}`,
        organizationId,
      )
      : await all<GuardianEvidenceRow>(
        `SELECT ${EVIDENCE_COLUMNS}
           FROM ${EVIDENCE_SOURCE}
          WHERE s.organization_id = ? AND cr.guardian_evidence_status = ?
          ORDER BY cr.recorded_at DESC, cr.id DESC LIMIT ${EVIDENCE_LIST_LIMIT}`,
        organizationId,
        requested,
      );
    const aggregate = await get<{
      self_attested: number;
      verified: number;
      rejected: number;
      pending: number;
      total: number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE cr.guardian_evidence_status = 'self_attested')::int AS self_attested,
         COUNT(*) FILTER (WHERE cr.guardian_evidence_status = 'verified')::int AS verified,
         COUNT(*) FILTER (WHERE cr.guardian_evidence_status = 'rejected')::int AS rejected,
         COUNT(*) FILTER (WHERE cr.guardian_evidence_status = 'pending')::int AS pending,
         COUNT(*) FILTER (WHERE cr.guardian_evidence_status IN ('self_attested', 'verified', 'rejected', 'pending'))::int AS total
       FROM consent_records cr JOIN surveys s ON s.id = cr.survey_id
       WHERE s.organization_id = ?`,
      organizationId,
    );
    const counts = {
      self_attested: aggregate?.self_attested ?? 0,
      verified: aggregate?.verified ?? 0,
      rejected: aggregate?.rejected ?? 0,
      pending: aggregate?.pending ?? 0,
      all: aggregate?.total ?? 0,
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { evidence: rows.map(withFileFlag), counts } });
  } catch (error) {
    sendError(res, error);
  }
});

/** Berkas hanya disajikan untuk sesi org_admin pemilik organisasi; tidak ada URL publik yang bisa ditebak. */
orgRouter.get('/org/guardian-evidence/:consentId/file', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const consentId = pathParam(req, 'consentId');
    const row = await evidenceForOrg(organizationId, consentId);
    if (!row || !row.guardian_evidence_file) fail(404, 'evidence_not_found', 'Bukti wali tidak ditemukan.');
    const buffer = await readGuardianEvidence(consentId);
    if (!buffer) fail(404, 'evidence_not_found', 'Berkas bukti wali tidak ditemukan.');
    res.setHeader('Cache-Control', 'no-store');
    const mime = row.guardian_evidence_mime ?? 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    const preview = req.query.preview === '1' && GUARDIAN_EVIDENCE_ALLOWED_MIME.includes(mime);
    res.setHeader('Content-Disposition', contentDisposition(preview ? 'inline' : 'attachment', row.guardian_evidence_file));
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.patch('/org/guardian-evidence/:consentId', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const consentId = pathParam(req, 'consentId');
    const row = await evidenceForOrg(organizationId, consentId);
    // 404 untuk organisasi lain: keberadaan bukti organisasi lain tidak dibocorkan.
    if (!row) fail(404, 'evidence_not_found', 'Bukti wali tidak ditemukan.');
    const decision = req.body?.decision;
    if (decision !== 'verified' && decision !== 'rejected') {
      fail(422, 'validation_error', 'decision harus verified atau rejected.');
    }
    const rawNote = req.body?.note;
    const note = rawNote === undefined || rawNote === null ? null : asString(rawNote, 'note', 500) || null;
    const reviewedAt = nowIso();
    const outcome = decision === 'verified' ? 'berhasil' : 'ditolak';
    await withTx(async () => {
      await run(
        `UPDATE consent_records
            SET guardian_evidence_status = ?, guardian_evidence_reviewed_by = ?,
                guardian_evidence_reviewed_at = ?, guardian_evidence_review_note = ?
          WHERE id = ?`,
        decision,
        req.account!.id,
        reviewedAt,
        note,
        consentId,
      );
      await audit(req, 'Verifikasi bukti wali', consentId, outcome, { decision });
    });
    const updated = await evidenceForOrg(organizationId, consentId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { evidence: updated ? withFileFlag(updated) : null } });
  } catch (error) {
    sendError(res, error);
  }
});


/* ---------- Permintaan data responden scoped organisasi ---------- */

const DATA_REQUEST_STATUSES = ['pending', 'in_progress', 'handled', 'rejected'] as const;
const DATA_REQUEST_LIST_LIMIT = 250;

orgRouter.get('/org/data-requests', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const rows = await all<Record<string, unknown>>(
      `SELECT ${DATA_REQUEST_COLUMNS} FROM data_requests
        WHERE organization_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
      organizationId,
      DATA_REQUEST_LIST_LIMIT,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: rows });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Ringkasan lencana navigasi organisasi. Dua agregat kecil ini no-store agar jumlah pending
 * tidak basi setelah petugas menindaklanjuti di tab lain.
 */
orgRouter.get('/org/pending-counts', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const evidence = await get<{ count: number }>(
      `SELECT COUNT(*) AS count
         FROM consent_records cr JOIN surveys s ON s.id = cr.survey_id
        WHERE s.organization_id = ? AND cr.guardian_evidence_status = 'self_attested'`,
      organizationId,
    );
    const requests = await get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM data_requests
        WHERE organization_id = ? AND status = 'pending'`,
      organizationId,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        evidencePending: evidence?.count ?? 0,
        dataRequestsPending: requests?.count ?? 0,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Tindak lanjut permintaan hanya untuk baris organisasi sesi. Baris milik organisasi lain atau
 * platform-level diperlakukan 404 agar keberadaannya tidak bocor. Lock baris, update, dan audit
 * berada dalam satu transaksi sehingga kegagalan audit tidak meninggalkan status setengah jadi.
 */
orgRouter.patch('/org/data-requests/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const updated = await withTx(async () => {
      const row = await get<{ id: string; status: string; type: string; contact: string }>(
        'SELECT id, status, type, contact FROM data_requests WHERE id = ? AND organization_id = ? FOR UPDATE',
        pathParam(req, 'id'),
        organizationId,
      );
      if (!row) fail(404, 'request_not_found', 'Permintaan data tidak ditemukan.');
      const status = typeof req.body?.status === 'string' ? req.body.status : 'handled';
      if (!DATA_REQUEST_STATUSES.includes(status as (typeof DATA_REQUEST_STATUSES)[number])) {
        fail(422, 'validation_error', 'Status permintaan tidak dikenal.');
      }
      const note = typeof req.body?.outcome_note === 'string' ? req.body.outcome_note.trim() : null;
      const responseChannel = asString(req.body?.response_channel ?? '', 'response_channel', 80).trim();
      if (status === 'handled' && !responseChannel) {
        fail(422, 'response_evidence_required', 'Status handled wajib mencatat response_channel sebagai bukti balasan.');
      }
      // Selesai dan ditolak sama-sama memberi tahu pemohon lewat email kontak yang ia berikan.
      const notifyAttempted = row.status !== status && (status === 'handled' || status === 'rejected');
      const at = nowIso();
      const actor = req.account!.id;
      const changed = await run(
        `UPDATE data_requests
            SET status = ?, outcome_note = ?, handled_by = ?, updated_at = ?,
                responded_at = CASE WHEN ? = '' THEN responded_at ELSE ? END,
                responded_by = CASE WHEN ? = '' THEN responded_by ELSE ? END,
                response_channel = CASE WHEN ? = '' THEN response_channel ELSE ? END
          WHERE id = ?`,
        status,
        note,
        actor,
        at,
        responseChannel,
        at,
        responseChannel,
        actor,
        responseChannel,
        responseChannel,
        row.id,
      );
      if (changed !== 1) fail(409, 'conflict', 'Permintaan data berubah saat diproses. Muat ulang dan coba lagi.');
      // Audit memuat status/kanal bukti, tetapi tidak contact/note/outcome_note pemohon.
      await audit(req, 'Tangani permintaan data', row.id, 'berhasil', { status, response_channel: responseChannel });
      return {
        notify:
          notifyAttempted
            ? {
                rejected: status === 'rejected',
                type: row.type,
                outcomeNote: note,
                recipientEmail: recipientEmailOrNull(row.contact),
              }
            : null,
        row: await get<Record<string, unknown>>(`SELECT ${DATA_REQUEST_COLUMNS} FROM data_requests WHERE id = ?`, row.id),
      };
    });
    // Antrean email di luar transaksi agar kegagalannya tidak membatalkan status yang sudah tersimpan.
    let notified: boolean | null = null;
    if (updated.notify) {
      const orgName = (await get<{ name: string }>('SELECT name FROM organizations WHERE id = ?', organizationId))?.name.trim();
      try {
        if (!updated.notify.recipientEmail) throw new Error('contact_not_email');
        const payload = { ...updated.notify, recipientEmail: updated.notify.recipientEmail, responderName: orgName || 'pengelola data' };
        if (updated.notify.rejected) await enqueueDataRequestRejectionEmail(payload);
        else await enqueueDataRequestOutcomeEmail(payload);
        notified = true;
      } catch (error) {
        notified = false;
        await insertAudit('sistem', null, organizationId, 'Pemberitahuan permintaan data tidak terkirim', String(updated.row?.id ?? pathParam(req, 'id')), 'gagal', {
          reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
        });
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: notified === null ? updated.row : { ...updated.row, rejection_notified: updated.notify?.rejected ? notified : undefined },
    });
  } catch (error) {
    sendError(res, error);
  }
});
