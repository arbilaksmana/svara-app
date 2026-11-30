import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'express';
import { all, get, nowIso, run, withTx } from '../db.ts';
import { GUARDIAN_EVIDENCE_ALLOWED_MIME, readGuardianEvidence } from '../guardian-evidence.ts';
import {
  ORG_PRIVACY_MAX_TEXT, decodeOrgPrivacyFile, deleteOrgPrivacyFile,
  readOrgPrivacyFile, writeOrgPrivacyFile,
} from '../org-privacy.ts';
import { redactAuditRow, revokeSessionsOnStatusChange, type AuthedRequest } from '../security.ts';
import { asString, audit, fail, newId, pathParam, sendError, csvDocument } from '../http.ts';
import { statsChartSql, statsRange } from '../stats-chart.ts';
import { ORGANIZATION_TYPE_SET, ORGANIZATION_TYPES } from '../organization-types.ts';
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
  privacy_text: string | null;
  privacy_file_name: string | null;
  privacy_file_mime: string | null;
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
  policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version,
  privacy_text, privacy_file_name, privacy_file_mime`;
const PLATFORM_COLUMNS = `id, organization_name, organization_type, policy_url, terms_url, retention_days,
  data_request_contact, cross_border_transfer, notice_version, updated_at`;

interface NoticeDraftChange {
  from: string;
  to: string;
  drafts_followed: string[];
  drafts_kept: Array<{ version_id: string; survey_id: string; responses: number }>;
}

/**
 * Draf tanpa jawaban belum pernah ditampilkan ke responden sehingga mengikuti notice baru; draf yang
 * sudah punya jawaban tetap pada versi yang disetujui respondennya (BF-05). Dipanggil di dalam withTx
 * oleh PUT /org/profile maupun POST /org/notices.
 */
async function followDraftsToNotice(organizationId: string, fromVersion: string, toVersion: string): Promise<NoticeDraftChange | null> {
  if (toVersion === fromVersion) return null;
  const drafts = await all<{ id: string; survey_id: string; responses: number }>(
    `SELECT v.id, v.survey_id,
            (SELECT COUNT(*) FROM responses r WHERE r.version_id = v.id) AS responses
       FROM survey_versions v JOIN surveys s ON s.id = v.survey_id
      WHERE s.organization_id = ? AND v.status = 'draft'
      ORDER BY v.survey_id, v.number`,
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

/** Versi berikutnya: minor tertinggi dinaikkan satu (1.2 -> 1.3); versi non-numerik diabaikan. */
function nextNoticeVersion(versions: string[]): string {
  let major = 0;
  let minor = -1;
  for (const version of versions) {
    const match = /^(\d+)\.(\d+)$/u.exec(version.trim());
    if (!match) continue;
    const mj = Number(match[1]);
    const mn = Number(match[2]);
    if (mj > major || (mj === major && mn > minor)) {
      major = mj;
      minor = mn;
    }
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
      ? await get<OrgProfileRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ?`, req.account.organization_id)
      : await get<PlatformProfileRow>(`SELECT ${PLATFORM_COLUMNS} FROM platform_profile WHERE id = 'platform'`);
    if (!row) fail(404, 'profile_missing', 'Profil organisasi belum dikonfigurasi.');
    // Katalog versi notice yang sah untuk notice_version: organisasi membaca salinannya sendiri,
    // pemilik profil platform membaca katalog platform. Isi teks ikut serta agar admin dapat membaca
    // persis apa yang tampil ke responden; teks ini memang publik di halaman pengantar survei.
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
    const current = await get<OrgProfileRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ?`, organizationId);
    if (!current) fail(404, 'profile_missing', 'Profil organisasi belum dikonfigurasi.');

    const body = (req.body ?? {}) as Record<string, unknown>;
    const text = (key: string, max: number): string => asString(body[key] ?? '', key, max);
    /** Field yang tidak dikirim mempertahankan nilai tersimpan. */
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
        fail(409, 'retention_shrink_confirmation_required', 'Memperpendek retention_days akan menghapus data yang lebih tua dari batas baru pada run retensi berikutnya. Kirim confirm_retention_shrink: true untuk melanjutkan.');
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
    // teks yang dikarang atau fallback ke versi lain.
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
    const noticeChange = await withTx(async () => {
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
      return followDraftsToNotice(organizationId, current.notice_version, noticeVersion);
    });
    await audit(req, 'Ubah profil organisasi', organizationId, 'berhasil', {
      notice_version: noticeVersion,
      drafts_followed: noticeChange?.drafts_followed.length ?? 0,
      drafts_kept: noticeChange?.drafts_kept.length ?? 0,
    });
    res.json({
      data: {
        source: 'organization',
        profile: await get<OrgProfileRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ?`, organizationId),
        notice_change: noticeChange,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Versi notice baru milik organisasi. Versi lama tidak pernah diubah — persetujuan responden terikat
 * pada teks persis yang mereka baca — jadi satu-satunya cara memperbarui teks adalah menerbitkan
 * versi baru. Versi baru langsung aktif dan draf tanpa jawaban mengikutinya (BF-05), dalam satu
 * transaksi dengan pencatatan audit.
 */
const NOTICE_TEXT_FIELDS = [
  'purpose', 'data_categories', 'module15_usage', 'retention_text',
  'recipients', 'contact', 'rights', 'child_data_text', 'cross_border_text',
] as const;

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
    const current = await get<{ notice_version: string }>('SELECT notice_version FROM organizations WHERE id = ?', organizationId);
    if (!current) fail(404, 'profile_missing', 'Profil organisasi belum dikonfigurasi.');
    const existing = (await all<{ version: string }>(
      'SELECT version FROM organization_notices WHERE organization_id = ?',
      organizationId,
    )).map((row) => row.version);
    const version = nextNoticeVersion(existing);
    const now = nowIso();
    const id = newId('on');

    const noticeChange = await withTx(async () => {
      await run(
        `INSERT INTO organization_notices (id, organization_id, version, effective_date, purpose, data_categories,
           module15_usage, retention_text, recipients, contact, rights, child_data_text, cross_border_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        organizationId,
        version,
        now.slice(0, 10),
        values.purpose,
        values.data_categories,
        values.module15_usage,
        values.retention_text,
        values.recipients,
        values.contact,
        values.rights,
        values.child_data_text,
        values.cross_border_text,
        now,
      );
      await run('UPDATE organizations SET notice_version = ? WHERE id = ?', version, organizationId);
      return followDraftsToNotice(organizationId, current.notice_version, version);
    });
    await audit(req, 'Terbitkan versi notice organisasi', version, 'berhasil', {
      drafts_followed: noticeChange?.drafts_followed.length ?? 0,
      drafts_kept: noticeChange?.drafts_kept.length ?? 0,
    });
    res.status(201).json({
      data: {
        notice: { version, effective_date: now.slice(0, 10), ...values },
        notice_change: noticeChange,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Dokumen kebijakan privasi organisasi menggantikan tautan `/privacy` bawaan platform: admin
 * organisasi menulis teks atau mengunggah PDF, dan responden survei organisasi membaca dokumen
 * itu lewat endpoint publik. Satu bentuk aktif pada satu waktu: mengunggah berkas mengosongkan
 * teks, menulis teks menghapus berkas di disk.
 */
orgRouter.put('/org/privacy', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode = asString(body.mode, 'mode');
    if (mode === 'text') {
      const text = asString(body.text, 'text');
      if (!text) fail(422, 'validation_error', 'Isi kebijakan privasi tidak boleh kosong.', { field: 'text' });
      if (text.length > ORG_PRIVACY_MAX_TEXT) {
        fail(422, 'validation_error', `Isi kebijakan maksimal ${ORG_PRIVACY_MAX_TEXT} karakter.`, { field: 'text' });
      }
      await run(
        'UPDATE organizations SET privacy_text = ?, privacy_file_name = NULL, privacy_file_mime = NULL WHERE id = ?',
        text, organizationId,
      );
      await deleteOrgPrivacyFile(organizationId);
      await audit(req, 'Simpan kebijakan privasi organisasi', organizationId, 'berhasil', { mode: 'text' });
    } else if (mode === 'file') {
      const upload = decodeOrgPrivacyFile(body.file, body.file_name);
      await writeOrgPrivacyFile(organizationId, upload.buffer);
      await run(
        'UPDATE organizations SET privacy_text = NULL, privacy_file_name = ?, privacy_file_mime = ? WHERE id = ?',
        upload.fileName, 'application/pdf', organizationId,
      );
      await audit(req, 'Simpan kebijakan privasi organisasi', organizationId, 'berhasil', { mode: 'file' });
    } else if (mode === 'clear') {
      await run(
        'UPDATE organizations SET privacy_text = NULL, privacy_file_name = NULL, privacy_file_mime = NULL WHERE id = ?',
        organizationId,
      );
      await deleteOrgPrivacyFile(organizationId);
      await audit(req, 'Hapus kebijakan privasi organisasi', organizationId, 'berhasil', {});
    } else {
      fail(422, 'validation_error', 'mode wajib text, file, atau clear.', { field: 'mode' });
    }
    res.json({
      data: {
        profile: await get<OrgProfileRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = ?`, organizationId),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

/** Pratinjau berkas PDF milik organisasi sendiri untuk admin organisasi yang masuk. */
orgRouter.get('/org/privacy/file', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const row = await get<{ privacy_file_name: string | null }>(
      'SELECT privacy_file_name FROM organizations WHERE id = ?', organizationId,
    );
    if (!row?.privacy_file_name) fail(404, 'privacy_file_not_found', 'Berkas kebijakan belum diunggah.');
    const buffer = await readOrgPrivacyFile(organizationId);
    if (!buffer) fail(404, 'privacy_file_not_found', 'Berkas kebijakan tidak ditemukan di penyimpanan.');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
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

/** Status creator dan org_admin lain dalam organisasi sendiri; akun sendiri tidak dapat diubah. */
orgRouter.patch('/org/members/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const status = typeof req.body?.status === 'string' ? req.body.status : '';
    if (!['active', 'suspended'].includes(status)) {
      fail(422, 'validation_error', 'Status harus active atau suspended.');
    }
    const member = await get<{ id: string; role: string; status: string; organization_id: string | null }>(
      'SELECT id, role, status, organization_id FROM accounts WHERE id = ?',
      pathParam(req, 'id'),
    );
    // 404 untuk akun di luar organisasi: jangan membocorkan keberadaan akun organisasi lain.
    if (!member || member.organization_id !== organizationId) fail(404, 'member_not_found', 'Anggota tidak ditemukan.');
    if (!['creator', 'org_admin'].includes(member.role)) {
      fail(403, 'forbidden_member_role', 'Hanya status creator atau admin organisasi di organisasi ini yang dapat diubah.');
    }
    if (member.id === req.account!.id) {
      fail(403, 'forbidden_self_action', 'Anda tidak dapat mengubah status akun Anda sendiri dari halaman ini.');
    }
    await withTx(async () => {
      await run('UPDATE accounts SET status = ? WHERE id = ?', status, member.id);
      await revokeSessionsOnStatusChange(member.id, member.status, status);
    });
    await audit(req, 'Ubah status anggota', member.id, 'berhasil', { status });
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
    if (!member || member.organization_id !== organizationId) fail(404, 'member_not_found', 'Anggota tidak ditemukan.');
    if (member.role !== 'creator') {
      fail(403, 'forbidden_member_role', 'Hanya creator di organisasi ini yang dapat diangkat menjadi admin organisasi.');
    }
    if (member.status !== 'active') {
      fail(409, 'invalid_member_status', 'Aktifkan creator terlebih dahulu sebelum mengangkatnya menjadi admin organisasi.');
    }
    const promoted = await run(
      'UPDATE accounts SET role = \'org_admin\' WHERE id = ? AND organization_id = ? AND role = \'creator\' AND status = \'active\'',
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
      fail(403, 'forbidden_member_role', 'Hanya admin organisasi lain yang dapat diturunkan menjadi creator.');
    }
    if (member.id === req.account!.id) {
      fail(403, 'forbidden_self_action', 'Anda tidak dapat menurunkan peran akun Anda sendiri.');
    }
    const demoted = await run(
      'UPDATE accounts SET role = \'creator\' WHERE id = ? AND organization_id = ? AND role = \'org_admin\'',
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
      fail(403, 'forbidden_member_role', 'Hanya creator atau admin organisasi di organisasi ini yang dapat dikeluarkan.');
    }
    if (member.id === req.account!.id) {
      fail(403, 'forbidden_self_action', 'Anda tidak dapat mengeluarkan akun Anda sendiri dari organisasi.');
    }
    // org_admin tanpa organisasi bukan keadaan valid; keluar dari organisasi berarti kembali menjadi creator individual.
    const nextRole = member.role === 'org_admin' ? 'creator' : member.role;
    let grantsRevoked = 0;
    await withTx(async () => {
      const removed = await run(
        'UPDATE accounts SET organization_id = NULL, role = ? WHERE id = ? AND organization_id = ? AND role = ?',
        nextRole,
        member.id,
        organizationId,
        member.role,
      );
      if (!removed) fail(409, 'member_state_changed', 'Peran atau keanggotaan anggota berubah sebelum pengeluaran selesai. Muat ulang daftar anggota.');
      grantsRevoked = await run(
        `DELETE FROM access_grants
          WHERE account_id = ?
            AND survey_id IN (SELECT id FROM surveys WHERE organization_id = ?)`,
        member.id,
        organizationId,
      );
    });
    await audit(req, 'Keluarkan anggota organisasi', member.id, 'berhasil', {
      organization_id: organizationId,
      status: member.status,
      previous_role: member.role,
      role: nextRole,
      grants_revoked: grantsRevoked,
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
    const code = `ORG-${randomBytes(9).toString('base64url').toUpperCase()}`;
    const id = newId('oi');
    const createdAt = nowIso();
    const expiresAt = invitationExpiry(createdAt);
    await run(
      'INSERT INTO organization_invitations (id, organization_id, code, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      organizationId,
      code,
      req.account!.id,
      createdAt,
      expiresAt,
    );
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

/** Audit organisasi: tanpa metadata mentah, hanya kolom yang aman ditampilkan. */
orgRouter.get('/org/audit', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const limit = Math.min(Math.max(Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '', 10) || 100, 1), 500);
    const rows = await all<{ id: string; at: string; actor: string; action: string; object: string; outcome: string }>(
      `SELECT id, at, actor, action, object, outcome FROM audit_logs
        WHERE organization_id = ? ORDER BY at DESC, id DESC LIMIT ?`,
      organizationId,
      limit,
    );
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
    const rows = await all<{ id: string; at: string; actor: string; action: string; object: string; outcome: string }>(
      `SELECT id, at, actor, action, object, outcome FROM audit_logs
        WHERE organization_id = ? ORDER BY at DESC, id DESC LIMIT 5000`,
      organizationId,
    );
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
  reviewer_name: string | null;
  guardian_evidence_reviewed_at: string | null;
  guardian_evidence_review_note: string | null;
}

const EVIDENCE_LIST_LIMIT = 100;
const EVIDENCE_STATUS = ['self_attested', 'verified', 'rejected', 'all'] as const;
const EVIDENCE_COLUMNS = `cr.id AS consent_id, cr.survey_id, s.title AS survey_title, cr.basis, cr.recorded_at,
  cr.guardian_evidence_status, cr.guardian_evidence_ref, cr.guardian_evidence_file, cr.guardian_evidence_mime,
  cr.guardian_evidence_size, cr.guardian_evidence_uploaded_at, cr.guardian_evidence_reviewed_by,
  rev.display_name AS reviewer_name,
  cr.guardian_evidence_reviewed_at, cr.guardian_evidence_review_note`;

/** Lingkup selalu lewat surveys.organization_id milik sesi; ID lain tidak pernah dijangkau. */
async function evidenceForOrg(organizationId: string, consentId: string): Promise<GuardianEvidenceRow | undefined> {
  return get<GuardianEvidenceRow>(
    `SELECT ${EVIDENCE_COLUMNS}
       FROM consent_records cr JOIN surveys s ON s.id = cr.survey_id
       LEFT JOIN accounts rev ON rev.id = cr.guardian_evidence_reviewed_by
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
           FROM consent_records cr JOIN surveys s ON s.id = cr.survey_id
           LEFT JOIN accounts rev ON rev.id = cr.guardian_evidence_reviewed_by
          WHERE s.organization_id = ?
            AND cr.guardian_evidence_status IN ('self_attested', 'verified', 'rejected')
          ORDER BY cr.recorded_at DESC, cr.id DESC LIMIT ${EVIDENCE_LIST_LIMIT}`,
        organizationId,
      )
      : await all<GuardianEvidenceRow>(
        `SELECT ${EVIDENCE_COLUMNS}
           FROM consent_records cr JOIN surveys s ON s.id = cr.survey_id
           LEFT JOIN accounts rev ON rev.id = cr.guardian_evidence_reviewed_by
          WHERE s.organization_id = ? AND cr.guardian_evidence_status = ?
          ORDER BY cr.recorded_at DESC, cr.id DESC LIMIT ${EVIDENCE_LIST_LIMIT}`,
        organizationId,
        requested,
      );
    const countRows = await all<{ guardian_evidence_status: string; n: number }>(
      `SELECT cr.guardian_evidence_status, COUNT(*)::int AS n
         FROM consent_records cr JOIN surveys s ON s.id = cr.survey_id
        WHERE s.organization_id = ?
        GROUP BY cr.guardian_evidence_status`,
      organizationId,
    );
    // Hitungan sejalan dengan isi tabel: hanya status pengajuan bukti. Consent yang tidak
    // mewajibkan bukti (not_required) atau belum mengunggah (pending) bukan bukti — tidak
    // ada yang bisa ditinjau maupun ditampilkan dari mereka.
    const counts: Record<string, number> = { self_attested: 0, verified: 0, rejected: 0 };
    let total = 0;
    for (const row of countRows) {
      if (row.guardian_evidence_status in counts) {
        counts[row.guardian_evidence_status] = row.n;
        total += row.n;
      }
    }
    counts.all = total;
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
    // Pratinjau inline hanya untuk tipe yang memang dibatasi saat unggah (JPEG/PNG/WebP/PDF
    // terverifikasi dari isi berkas) — selain itu selalu diunduh. Tanpa pembatasan ini,
    // berkas HTML/SVG berbahaya bisa dieksekusi inline di origin aplikasi.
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
orgRouter.get('/org/pending-counts', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const scoped = async (sql: string) =>
      Number((await get<{ count: number }>(sql, organizationId))?.count ?? 0);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        evidencePending: await scoped(
          `SELECT COUNT(*) AS count FROM consent_records
            WHERE guardian_evidence_status = 'self_attested'
              AND survey_id IN (SELECT id FROM surveys WHERE organization_id = ?)`,
        ),
        dataRequestsPending: await scoped(
          "SELECT COUNT(*) AS count FROM data_requests WHERE organization_id = ? AND status = 'pending'",
        ),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.get('/org/data-requests', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    const rows = await all<Record<string, unknown>>(
      'SELECT * FROM data_requests WHERE organization_id = ? ORDER BY created_at DESC LIMIT 250',
      organizationId,
    );
    res.json({ data: rows });
  } catch (error) {
    sendError(res, error);
  }
});

orgRouter.patch('/org/data-requests/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const organizationId = requireOrgScope(req, 'org_admin');
    // Lingkup ditegakkan di klausa WHERE: permintaan milik organisasi lain atau
    // platform-level (NULL) terbaca sebagai tidak ditemukan, bukan forbidden —
    // keberadaannya memang bukan urusan organisasi ini.
    const row = await get<{ id: string }>(
      'SELECT id FROM data_requests WHERE id = ? AND organization_id = ?',
      pathParam(req, 'id'),
      organizationId,
    );
    if (!row) fail(404, 'request_not_found', 'Permintaan data tidak ditemukan.');
    const status = typeof req.body?.status === 'string' ? req.body.status : 'handled';
    if (!['pending', 'in_progress', 'handled', 'rejected'].includes(status)) {
      fail(422, 'validation_error', 'Status permintaan tidak dikenal.');
    }
    const note = typeof req.body?.outcome_note === 'string' ? req.body.outcome_note.trim() : null;
    const responseChannel = asString(req.body?.response_channel ?? '', 'response_channel', 80).trim();
    // Verifikasi pemohon = balasan pengelola ke kontak yang diberikan; tanpa bukti balasan
    // status 'handled' tidak boleh diklaim (aturan yang sama dengan jalur super admin).
    if (status === 'handled' && !responseChannel) {
      fail(422, 'response_evidence_required', 'Status handled wajib mencatat response_channel sebagai bukti balasan.');
    }
    const at = nowIso();
    const actor = req.account?.id ?? null;
    await run(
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
    await audit(req, 'Tangani permintaan data', row.id, 'berhasil', { status, response_channel: responseChannel });
    res.json({ data: { ok: true, status, responded_at: responseChannel ? at : null, response_channel: responseChannel || null } });
  } catch (error) {
    sendError(res, error);
  }
});
