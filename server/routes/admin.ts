import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'express';
import { all, get, nowIso, run, withTx } from '../db.ts';
import { DATA_REQUEST_COLUMNS } from '../data-requests.ts';
import { ORGANIZATION_TYPE_SET, ORGANIZATION_TYPES } from '../organization-types.ts';
import { noticeVersionForNewOrganization, provisionNoticesForNewOrganization } from '../notice-provisioning.ts';
import type { AuthedRequest } from '../security.ts';
import { hashPassword, passwordPolicyError, rateLimit, redactAuditRow, requireRole, revokeSessionsOnStatusChange, verifyPassword } from '../security.ts';
import { insertCredentialAccount } from '../account-store.ts';
import { enqueueDataRequestOutcomeEmail, enqueueDataRequestRejectionEmail } from '../email-events.ts';
import { integrationEventsPage, normalizeIntegrationEvent, type IntegrationEventRecord } from '../integration-events-page.ts';
import { recipientEmailOrNull } from '../mailer.ts';
import { statsChartSql, statsRange } from '../stats-chart.ts';
import {
  asBoolean,
  asString,
  audit,
  fail,
  insertAudit,
  newId,
  parseLimit,
  pathParam,
  rejectSelfGrant,
  sendError,
  sha256Hex,
} from '../http.ts';

interface AccountRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  organization_id: string | null;
}

interface GrantInput {
  survey_id: string | null;
  can_read_individual: boolean;
  can_export: boolean;
  can_read_free_text: boolean;
  /** BR-06: wajib diisi untuk grant baru; NULL hanya dapat diwarisi dari baris lama (pra-migrasi 021). */
  purpose: string | null;
  expires_at: string | null;
  /** Pemberi asli dipertahankan bila baris tidak berubah; NULL untuk baris lama tanpa pemberi. */
  granted_by: string | null;
}

/**
 * BR-06: `expires_at` masa lalu ditolak â€” super admin yang ingin mencabut grant menghapus barisnya.
 * Nilai tak-terurai atau tanpa zona waktu ditolak agar kedaluwarsa tidak ambigu antar zona.
 */
function grantExpiry(raw: unknown, allowPast = false): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = typeof raw === 'string' ? raw.trim() : '';
  const at = Date.parse(value);
  if (!value || Number.isNaN(at) || !/[zZ]|[+-]\d{2}:?\d{2}$/u.test(value)) {
    fail(422, 'validation_error', 'expires_at harus waktu ISO-8601 dengan zona waktu, atau null.');
  }
  // Kedaluwarsa yang tidak berubah dari baris yang sudah ada bukan pemberian izin baru: replace
  // semantics menulis ulang seluruh baris, jadi menolaknya di sini membuat grant kedaluwarsa mustahil disunting.
  if (!allowPast && at <= Date.now()) fail(422, 'validation_error', 'expires_at harus di masa depan; hapus grant untuk mencabutnya.');
  return value;
}

interface EventRow {
  id: string;
  event_id: string;
  type: string;
  target: string;
  status: string;
  attempts: number;
  response_id: string | null;
  last_error: string | null;
}

export const adminRouter = Router();
adminRouter.use(requireRole(['super_admin']));

async function activeSuperAdmins(): Promise<number> {
  return (
    (
      await get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM accounts WHERE role = 'super_admin' AND status = 'active'",
      )
    )?.count ?? 0
  );
}

interface IntegrationTokenRow {
  id: string;
  consumer: string | null;
  organization_id: string | null;
  survey_id: string | null;
  organization_name: string | null;
  survey_title: string | null;
  expires_at: string | null;
  created_at: string | null;
  revoked_at: string | null;
}

interface IntegrationTokenResponse {
  id: string;
  consumer: string;
  organization_id: string | null;
  survey_id: string | null;
  organization_name: string | null;
  survey_title: string | null;
  scope_type: 'organization' | 'survey';
  scope_id: string;
  scope_name: string;
  expires_at: string | null;
  created_at: string | null;
  revoked_at: string | null;
  status: 'active' | 'revoked' | 'expired';
}

const LEGACY_INTEGRATION_CONSUMER_LABEL = 'layanan-integrasi';

const INTEGRATION_TOKEN_SELECT = `
  SELECT t.id, t.consumer, t.organization_id, t.survey_id,
         o.name AS organization_name, s.title AS survey_title,
         t.expires_at, t.created_at, t.revoked_at
    FROM integration_token_scopes t
    LEFT JOIN organizations o ON o.id = t.organization_id
    LEFT JOIN surveys s ON s.id = t.survey_id
`;

function hasControlChars(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function integrationTokenConsumer(raw: unknown): string {
  const consumer = asString(raw ?? '', 'consumer', 120);
  if (!consumer) fail(422, 'validation_error', 'consumer wajib diisi.', { field: 'consumer' });
  if (hasControlChars(consumer)) {
    fail(422, 'validation_error', 'consumer tidak boleh memuat karakter kontrol.', { field: 'consumer' });
  }
  return consumer;
}

function optionalIntegrationScopeId(raw: unknown, field: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  return asString(raw, field, 200) || null;
}

/** Sama dengan parser CLI: tanggal saja berarti akhir hari UTC; waktu wajib membawa zona. */
const INTEGRATION_TOKEN_EXPIRY = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2})))?$/;
const INTEGRATION_TOKEN_EXPIRY_ERROR = 'expires_at harus tanggal YYYY-MM-DD atau tanggal-waktu ISO-8601 dengan zona waktu.';

function integrationTokenExpiry(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = typeof raw === 'string' ? raw.trim() : '';
  const match = INTEGRATION_TOKEN_EXPIRY.exec(value);
  if (!match) fail(422, 'validation_error', INTEGRATION_TOKEN_EXPIRY_ERROR, { field: 'expires_at' });
  const part = (index: number) => Number(match[index] ?? 0);
  const day = new Date(Date.UTC(part(1), part(2) - 1, part(3)));
  const real =
    day.getUTCFullYear() === part(1) && day.getUTCMonth() === part(2) - 1 && day.getUTCDate() === part(3) &&
    part(4) <= 23 && part(5) <= 59 && part(6) <= 59 && part(7) <= 23 && part(8) <= 59;
  const at = Date.parse(match[4] === undefined ? `${value}T23:59:59.000Z` : value);
  if (!real || Number.isNaN(at)) fail(422, 'validation_error', INTEGRATION_TOKEN_EXPIRY_ERROR, { field: 'expires_at' });
  if (at <= Date.now()) {
    fail(422, 'validation_error', 'expires_at harus di masa depan.', { field: 'expires_at' });
  }
  return new Date(at).toISOString();
}

function integrationTokenExpired(expiresAt: string | null, now = Date.now()): boolean {
  if (expiresAt === null) return false;
  const at = Date.parse(expiresAt);
  return !Number.isFinite(at) || at <= now;
}

function serializeIntegrationToken(row: IntegrationTokenRow): IntegrationTokenResponse {
  const scopeType = row.organization_id ? 'organization' : 'survey';
  const scopeId = row.organization_id ?? row.survey_id ?? '';
  const scopeName = row.organization_id ? row.organization_name : row.survey_title;
  return {
    id: row.id,
    consumer: row.consumer?.trim() || LEGACY_INTEGRATION_CONSUMER_LABEL,
    organization_id: row.organization_id,
    survey_id: row.survey_id,
    organization_name: row.organization_name,
    survey_title: row.survey_title,
    scope_type: scopeType,
    scope_id: scopeId,
    scope_name: scopeName ?? scopeId,
    expires_at: row.expires_at,
    created_at: row.created_at,
    revoked_at: row.revoked_at,
    status: row.revoked_at ? 'revoked' : integrationTokenExpired(row.expires_at) ? 'expired' : 'active',
  };
}

function integrationTokenAuditMetadata(row: IntegrationTokenResponse): Record<string, unknown> {
  return {
    consumer: row.consumer,
    scope_type: row.scope_type,
    scope_id: row.scope_id,
    scope_name: row.scope_name,
    expires_at: row.expires_at,
  };
}

adminRouter.get('/admin/accounts', async (req: AuthedRequest, res: Response) => {
  try {
    const accounts = await all<AccountRow & { created_at: string }>(
      'SELECT id, email, display_name, role, status, organization_id, created_at FROM accounts ORDER BY display_name',
    );
    // Grant ikut lingkup akun penerima: creator/super_admin hanya melihat grant yang berlaku untuknya.
    // Penerima grant adalah akun non-super_admin, jadi penyaring `g.account_id` tidak menghilangkan grant
    // milik akun lain bagi super admin (`g.account_id = g.account_id`).
    const grants = await all<Record<string, unknown>>(
      `SELECT g.*, s.title AS survey_title
         FROM access_grants g
         LEFT JOIN surveys s ON s.id = g.survey_id
         LEFT JOIN accounts a ON a.id = g.account_id
        WHERE a.role <> 'super_admin'
          AND (g.account_id = ? OR ? = 'super_admin')
        ORDER BY g.account_id, g.survey_id`,
      req.account!.id,
      req.account!.role,
    );
    res.json({ data: { accounts, grants } });
  } catch (error) {
    sendError(res, error);
  }
});

async function auditStepUpFailure(req: AuthedRequest, object: string, reason: string): Promise<void> {
  await audit(req, 'Ubah akun', object, 'gagal', { reason });
}

/**
 * Mutasi role/status adalah tindakan berdampak tinggi: selain sesi super admin, aktor wajib
 * membuktikan ulang sandi credential-nya pada setiap request. Kegagalan pra-verifikasi tidak
 * menghitung rate limit; percobaan yang benar-benar menjalankan verifikasi dibatasi agar endpoint
 * ini tidak menjadi oracle brute-force sandi super admin.
 */
async function requireStepUpPassword(req: AuthedRequest, body: Record<string, unknown>, object: string): Promise<void> {
  const supplied = body.step_up_password;
  if (typeof supplied !== 'string' || supplied.length === 0) {
    await auditStepUpFailure(req, object, 'step_up_required');
    fail(403, 'step_up_required', 'Perubahan peran atau status akun wajib dikonfirmasi dengan kata sandi Anda.');
  }
  const credential = await get<{ password: string | null }>(
    "SELECT password FROM account WHERE provider_id = 'credential' AND user_id = ?",
    req.account!.id,
  );
  if (!credential?.password) {
    await auditStepUpFailure(req, object, 'step_up_unavailable');
    fail(403, 'step_up_unavailable', 'Akun Anda tidak memiliki kata sandi. Keluar, lalu pilih "Lupa kata sandi?" di halaman masuk untuk mengatur kata sandi.');
  }
  if (!rateLimit({ key: `stepup:${req.account!.id}`, limit: 5, windowMs: 15 * 60 * 1000 })) {
    await auditStepUpFailure(req, object, 'rate_limited');
    fail(429, 'rate_limited', 'Terlalu banyak percobaan konfirmasi kata sandi. Coba lagi beberapa menit lagi.');
  }
  if (!(await verifyPassword(supplied, credential.password))) {
    await auditStepUpFailure(req, object, 'step_up_invalid');
    fail(403, 'step_up_invalid', 'Kata sandi Anda tidak cocok. Perubahan peran atau status dibatalkan.');
  }
}

adminRouter.patch('/admin/accounts/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hasRole = Object.prototype.hasOwnProperty.call(body, 'role');
    const hasStatus = Object.prototype.hasOwnProperty.call(body, 'status');
    const hasDisplayName = Object.prototype.hasOwnProperty.call(body, 'display_name');
    if (hasRole && (typeof body.role !== 'string' || !['super_admin', 'org_admin', 'creator'].includes(body.role))) {
      fail(422, 'validation_error', 'Peran akun tidak dikenal.');
    }
    if (hasStatus && (typeof body.status !== 'string' || !['active', 'suspended'].includes(body.status))) {
      fail(422, 'validation_error', 'Status akun tidak dikenal.');
    }
    let displayName: string | null = null;
    if (hasDisplayName) {
      if (typeof body.display_name !== 'string') fail(422, 'validation_error', 'display_name harus berupa teks.');
      displayName = body.display_name.replace(/\s+/g, ' ').trim();
      if (displayName.length < 2 || displayName.length > 120) {
        fail(422, 'validation_error', 'display_name harus 2-120 karakter.');
      }
    }
    if (hasRole || hasStatus) await requireStepUpPassword(req, body, pathParam(req, 'id'));

    let updated!: AccountRow;
    await withTx(async () => {
      // Mutasi akun diserialkan dengan advisory lock transaksi: guard "super admin terakhir" membaca
      // jumlah yang tidak bisa berubah di tengah jalan oleh PATCH akun lain. Row target tetap dikunci
      // agar role/status/organization_id final dihitung dari keadaan terbaru, bukan snapshot luar transaksi.
      await get('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', 'admin.accounts.patch');
      const account = await get<AccountRow>('SELECT * FROM accounts WHERE id = ? FOR UPDATE', pathParam(req, 'id'));
      if (!account) fail(404, 'account_not_found', 'Akun tidak ditemukan.');
      const role = typeof req.body?.role === 'string' ? req.body.role : account.role;
      const status = typeof req.body?.status === 'string' ? req.body.status : account.status;
      if (!['super_admin', 'org_admin', 'creator'].includes(role)) {
        fail(422, 'validation_error', 'Peran akun tidak dikenal.');
      }
      if (!['active', 'suspended'].includes(status)) {
        fail(422, 'validation_error', 'Status akun tidak dikenal.');
      }
      // Lingkup akun menentukan organisasi survei yang dibuatnya dan akses /org/*.
      let organizationId = account.organization_id;
      if (req.body?.organization_id !== undefined) {
        const raw = req.body.organization_id;
        if (raw === null || raw === '') {
          organizationId = null;
        } else if (typeof raw !== 'string') {
          fail(422, 'validation_error', 'organization_id harus berupa id organisasi atau null.');
        } else {
          const organization = await get<{ id: string }>('SELECT id FROM organizations WHERE id = ?', raw);
          if (!organization) fail(422, 'unknown_organization', 'Organisasi tidak dikenal.');
          organizationId = organization.id;
        }
      }
      if (role === 'org_admin' && !organizationId) {
        fail(422, 'organization_required', 'Akun org_admin harus terikat organisasi.');
      }
      if (role === 'super_admin' && organizationId) {
        fail(422, 'super_admin_scope', 'Lepas organisasi akun sebelum menjadikannya super_admin.');
      }
      if (account.role === 'super_admin' && (role !== 'super_admin' || status !== 'active') && (await activeSuperAdmins()) <= 1) {
        fail(409, 'last_super_admin', 'Tidak dapat menonaktifkan super admin terakhir.');
      }
      const leavesOrganization = account.organization_id !== null && account.organization_id !== organizationId;
      const promotedToSuperAdmin = account.role !== 'super_admin' && role === 'super_admin';
      const nextDisplayName = hasDisplayName ? displayName! : account.display_name;
      await run(
        'UPDATE accounts SET role = ?, status = ?, organization_id = ?, display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        role,
        status,
        organizationId,
        nextDisplayName,
        account.id,
      );
      const revoked = new Map<string, StoredGrantRow>();
      if (leavesOrganization) {
        const rows = await all<StoredGrantRow>(
          `SELECT g.id, g.survey_id, g.purpose, g.expires_at, g.granted_by,
                  g.can_read_individual, g.can_export, g.can_read_free_text
             FROM access_grants g JOIN surveys s ON s.id = g.survey_id
            WHERE g.account_id = ? AND s.organization_id = ?`,
          account.id,
          account.organization_id,
        );
        for (const row of rows) revoked.set(row.id, row);
      }
      if (promotedToSuperAdmin) {
        const rows = await all<StoredGrantRow>(
          `SELECT id, survey_id, purpose, expires_at, granted_by,
                  can_read_individual, can_export, can_read_free_text
             FROM access_grants WHERE account_id = ?`,
          account.id,
        );
        for (const row of rows) revoked.set(row.id, row);
      }
      const revokedRows = [...revoked.values()];
      if (revokedRows.length > 0) {
        await run(
          `DELETE FROM access_grants WHERE id IN (${revokedRows.map(() => '?').join(',')})`,
          ...revokedRows.map((row) => row.id),
        );
      }
      await revokeSessionsOnStatusChange(account.id, account.status, status);
      await audit(req, 'Ubah akun', account.id, 'berhasil', {
        role,
        status,
        organization_id: organizationId,
        ...(hasDisplayName ? { display_name: nextDisplayName } : {}),
        ...(revokedRows.length > 0
          ? {
              revoked_grants: revokedRows.map(storedGrantAuditRow),
              revoked_grant_reasons: [
                ...(leavesOrganization ? ['organization_exit'] : []),
                ...(promotedToSuperAdmin ? ['super_admin_promotion'] : []),
              ],
            }
          : {}),
      });
      updated = { ...account, role, status, organization_id: organizationId, display_name: nextDisplayName };
    });
    res.json({ data: updated });
  } catch (error) {
    sendError(res, error);
  }
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Onboarding satu langkah: organisasi baru langsung dengan admin pertamanya.
 * Akun hasil pembuatan di sini belum menyetujui kebijakan (consent_version NULL);
 * persetujuan dicatat saat pemiliknya mendaftar atau menerima ulang kebijakan.
 */
adminRouter.post('/admin/organizations', async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = asString(body.name ?? '', 'name', 200);
    if (!name) fail(422, 'validation_error', 'name wajib diisi.');
    const organizationType = asString(body.organization_type ?? '', 'organization_type', 50);
    if (!ORGANIZATION_TYPE_SET.has(organizationType)) {
      fail(422, 'validation_error', `organization_type harus salah satu: ${ORGANIZATION_TYPES.join(', ')}.`);
    }
    const policyUrl =
      body.policy_url === undefined ? '/privacy' : asString(body.policy_url, 'policy_url', 500);
    if (!policyUrl) fail(422, 'validation_error', 'policy_url wajib diisi.');
    const termsUrl =
      body.terms_url === undefined ? '/terms' : asString(body.terms_url, 'terms_url', 500);
    if (!termsUrl) fail(422, 'validation_error', 'terms_url wajib diisi.');
    const requestedNoticeVersion =
      body.notice_version === undefined ? null : asString(body.notice_version, 'notice_version', 20);
    if (requestedNoticeVersion === '') fail(422, 'validation_error', 'notice_version wajib diisi.');

    let retentionDays: number | null = null;
    if (body.retention_days !== undefined && body.retention_days !== null) {
      const value = body.retention_days;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        fail(422, 'validation_error', 'retention_days harus bilangan bulat >= 0.');
      }
      retentionDays = value;
    }
    let crossBorder: number | null = null;
    if (body.cross_border_transfer !== undefined && body.cross_border_transfer !== null) {
      if (typeof body.cross_border_transfer !== 'boolean') {
        fail(422, 'validation_error', 'cross_border_transfer harus boolean.');
      }
      crossBorder = body.cross_border_transfer ? 1 : 0;
    }
    const contact =
      body.data_request_contact === undefined || body.data_request_contact === null
        ? null
        : asString(body.data_request_contact, 'data_request_contact', 200) || null;

    const admin = (body.admin ?? {}) as Record<string, unknown>;
    const adminName = asString(admin.display_name ?? '', 'admin.display_name', 120).replace(/\s+/g, ' ');
    if (adminName.length < 2) {
      fail(422, 'validation_error', 'admin.display_name harus 2-120 karakter.');
    }
    const adminEmail = asString(admin.email ?? '', 'admin.email', 254).toLowerCase();
    if (!EMAIL_RE.test(adminEmail)) fail(422, 'validation_error', 'admin.email tidak valid.');
    const adminPassword = typeof admin.password === 'string' ? admin.password : '';
    const passwordError = passwordPolicyError(adminPassword);
    if (passwordError) fail(422, 'weak_password', passwordError);

    if (await get<{ id: string }>('SELECT id FROM accounts WHERE email = ?', adminEmail)) {
      fail(409, 'email_taken', 'Email sudah terdaftar. Tautkan akun itu ke organisasi lewat tabel akun, atau pakai email lain.');
    }

    // Notice awal berasal dari profil legacy hanya bila notice_profile_name dikirim; tanpa itu (payload UI)
    // organisasi mendapat salinan notice platform. Nama organisasi tidak dicocokkan ke profil legacy.
    const noticeProfile =
      body.notice_profile_name === undefined || body.notice_profile_name === null
        ? null
        : asString(body.notice_profile_name, 'notice_profile_name', 200) || null;
    const noticeVersion = requestedNoticeVersion ?? (await noticeVersionForNewOrganization(noticeProfile));

    const organizationId = newId('org');
    const accountId = newId('u');
    const createdAt = nowIso();
    const provisioned = await withTx(async () => {
      await run(
        `INSERT INTO organizations (id, name, organization_type, policy_url, terms_url, retention_days,
                                    data_request_contact, cross_border_transfer, notice_version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        organizationId,
        name,
        organizationType,
        policyUrl,
        termsUrl,
        retentionDays,
        contact,
        crossBorder,
        noticeVersion,
        createdAt,
      );
      await insertCredentialAccount({
        id: accountId,
        email: adminEmail,
        displayName: adminName,
        role: 'org_admin',
        organizationId,
        passwordHash: await hashPassword(adminPassword),
        passwordChangeRequired: true,
      });
      // Tanpa notice, survei publik organisasi baru gagal notice_version_unavailable; provisioning
      // berjalan dalam transaksi yang sama agar organisasi tanpa notice tidak pernah terlihat.
      return provisionNoticesForNewOrganization(organizationId, noticeVersion, noticeProfile);
    });
    await audit(req, 'Buat organisasi', organizationId, 'berhasil', {
      organization_id: organizationId,
      admin_account_id: accountId,
      organization_type: organizationType,
      notice_version: noticeVersion,
      notice_source: provisioned.source,
      notice_count: provisioned.organization_notices,
    });
    res.status(201).json({
      data: {
        organization: await get<Record<string, unknown>>('SELECT * FROM organizations WHERE id = ?', organizationId),
        account: await get<AccountRow>('SELECT id, email, display_name, role, status, organization_id FROM accounts WHERE id = ?', accountId),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

const PLATFORM_COLUMNS = `id, organization_name, organization_type, policy_url, terms_url, retention_days,
  data_request_contact, cross_border_transfer, notice_version, updated_at`;

/** Profil platform dipakai akun tanpa organisasi; sebelumnya hanya bisa dibaca lewat /org/profile. */
adminRouter.get('/admin/platform-profile', async (_req: AuthedRequest, res: Response) => {
  try {
    const profile = await get<Record<string, unknown>>(
      `SELECT ${PLATFORM_COLUMNS} FROM platform_profile WHERE id = 'platform'`,
    );
    if (!profile) fail(404, 'profile_missing', 'Profil platform belum dikonfigurasi.');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { profile } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.put('/admin/platform-profile', async (req: AuthedRequest, res: Response) => {
  try {
    const current = await get<Record<string, unknown>>(
      `SELECT ${PLATFORM_COLUMNS} FROM platform_profile WHERE id = 'platform'`,
    );
    if (!current) fail(404, 'profile_missing', 'Profil platform belum dikonfigurasi.');
    const body = (req.body ?? {}) as Record<string, unknown>;
    /** Field yang tidak dikirim mempertahankan nilai tersimpan. */
    const merged = (key: string, stored: unknown, max: number): string =>
      body[key] === undefined ? String(stored ?? '') : asString(body[key], key, max);
    const required = (key: string, max: number): string => {
      const value = merged(key, current[key], max);
      if (!value) fail(422, 'validation_error', `${key} wajib diisi.`);
      return value;
    };

    let retentionDays: number | null = current.retention_days as number | null;
    if (body.retention_days !== undefined) {
      const value = body.retention_days;
      if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0)) {
        fail(422, 'validation_error', 'retention_days harus bilangan bulat >= 0.');
      }
      retentionDays = value as number | null;
    }
    let crossBorder: number | null = current.cross_border_transfer as number | null;
    if (body.cross_border_transfer !== undefined) {
      if (typeof body.cross_border_transfer !== 'boolean') {
        fail(422, 'validation_error', 'cross_border_transfer harus boolean.');
      }
      crossBorder = body.cross_border_transfer ? 1 : 0;
    }
    const organizationName = required('organization_name', 200);
    const organizationType = required('organization_type', 50);
    const policyUrl = required('policy_url', 500);
    const termsUrl = required('terms_url', 500);
    await run(
      `UPDATE platform_profile
          SET organization_name = ?, organization_type = ?, policy_url = ?, terms_url = ?,
              retention_days = ?, data_request_contact = ?, cross_border_transfer = ?, updated_at = ?
        WHERE id = 'platform'`,
      organizationName,
      organizationType,
      policyUrl,
      termsUrl,
      retentionDays,
      merged('data_request_contact', current.data_request_contact, 200) || null,
      crossBorder,
      nowIso(),
    );
    await audit(req, 'Ubah profil platform', 'platform', 'berhasil', {
      organization_type: organizationType,
    });
    res.json({
      data: {
        profile: await get<Record<string, unknown>>(
          `SELECT ${PLATFORM_COLUMNS} FROM platform_profile WHERE id = 'platform'`,
        ),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

/** Baris audit izin (SEC-14): per grant, siapa memberi, untuk apa, dan sampai kapan. */
function grantAuditRows(rows: GrantInput[]): Array<Record<string, unknown>> {
  return rows.map((grant) => ({
    survey_id: grant.survey_id,
    can_read_individual: grant.can_read_individual,
    can_export: grant.can_export,
    can_read_free_text: grant.can_read_free_text,
    purpose: grant.purpose,
    expires_at: grant.expires_at,
    granted_by: grant.granted_by,
  }));
}

/** Baris grant tersimpan, dibaca sebelum replace semantics menghapusnya, untuk audit pencabutan. */
interface StoredGrantRow {
  id: string;
  survey_id: string | null;
  purpose: string | null;
  expires_at: string | null;
  granted_by: string | null;
  can_read_individual: number;
  can_export: number;
  can_read_free_text: number;
}

async function storedGrantsFor(accountIds: string[]): Promise<Map<string, StoredGrantRow[]>> {
  const map = new Map<string, StoredGrantRow[]>();
  if (accountIds.length === 0) return map;
  const rows = await all<StoredGrantRow & { account_id: string }>(
    `SELECT id, account_id, survey_id, purpose, expires_at, granted_by,
            can_read_individual, can_export, can_read_free_text
       FROM access_grants
      WHERE account_id IN (${accountIds.map(() => '?').join(',')})`,
    ...accountIds,
  );
  for (const { account_id, ...row } of rows) {
    const list = map.get(account_id) ?? [];
    list.push(row);
    map.set(account_id, list);
  }
  return map;
}

/**
 * Grant lama yang tidak lagi ada pada payload masuk berarti tercabut (replace semantics:
 * baris dihapus lalu daftar masuk ditulis ulang). Pencabutan dicatat terpisah dari `grants`
 * supaya jejak "siapa memberi, untuk apa, sampai kapan" tidak ikut hilang.
 */
function removedGrantRows(
  stored: StoredGrantRow[],
  incoming: GrantInput[],
): Array<Record<string, unknown>> {
  const kept = new Set(incoming.map((grant) => grant.survey_id ?? ''));
  return stored
    .filter((row) => !kept.has(row.survey_id ?? ''))
    .map((row) => ({
      survey_id: row.survey_id,
      purpose: row.purpose,
      expires_at: row.expires_at,
      granted_by: row.granted_by,
      can_read_individual: row.can_read_individual === 1,
      can_export: row.can_export === 1,
      can_read_free_text: row.can_read_free_text === 1,
    }));
}

function storedGrantAuditRow(row: StoredGrantRow): Record<string, unknown> {
  return {
    survey_id: row.survey_id,
    can_read_individual: row.can_read_individual === 1,
    can_export: row.can_export === 1,
    can_read_free_text: row.can_read_free_text === 1,
    purpose: row.purpose,
    expires_at: row.expires_at,
    granted_by: row.granted_by,
  };
}

function assertUniqueGrantSurveys(grants: Array<Pick<GrantInput, 'survey_id'>>, accountId: string): void {
  const seen = new Set<string>();
  for (const grant of grants) {
    const key = grant.survey_id ?? '';
    if (seen.has(key)) {
      fail(422, 'duplicate_grant_survey', `Akun ${accountId} memiliki grant ganda untuk survei yang sama.`);
    }
    seen.add(key);
  }
}

/**
 * Grant baru tidak boleh meniru hak kelola yang sudah dimiliki pemilik survei atau org_admin
 * organisasi survei. Baris existing sengaja dikecualikan: edit/cabut grant lintas-organisasi
 * lama tetap mungkin sesuai keputusan produk, sedangkan replace semantics menulis ulang baris itu.
 */
async function assertNewGrantScope(accountId: string, grants: GrantInput[], stored: StoredGrantRow[]): Promise<void> {
  const account = await get<{ id: string; role: string; organization_id: string | null }>(
    'SELECT id, role, organization_id FROM accounts WHERE id = ?',
    accountId,
  );
  if (!account) return;
  const existing = new Set(stored.map((row) => row.survey_id ?? ''));
  for (const grant of grants) {
    if (!grant.survey_id || existing.has(grant.survey_id)) continue;
    const survey = await get<{ id: string; owner_id: string; organization_id: string | null }>(
      'SELECT id, owner_id, organization_id FROM surveys WHERE id = ?',
      grant.survey_id,
    );
    if (!survey) fail(422, 'survey_not_found', `Survei ${grant.survey_id} tidak ditemukan.`);
    if (survey.owner_id === accountId) {
      fail(422, 'grant_owner_redundant', 'Pemilik survei sudah mengelola surveinya; grant baru tidak diperlukan.');
    }
    if (
      account.role === 'org_admin' &&
      account.organization_id !== null &&
      survey.organization_id === account.organization_id
    ) {
      fail(422, 'grant_org_admin_redundant', 'org_admin organisasi survei sudah mengelola survei ini; grant baru tidak diperlukan.');
    }
  }
}

async function replaceGrants(accountId: string, grants: GrantInput[], grantedBy: string): Promise<void> {
  const account = await get<{ id: string; role: string }>('SELECT id, role FROM accounts WHERE id = ?', accountId);
  if (!account) fail(404, 'account_not_found', 'Akun tidak ditemukan.');
  rejectSelfGrant(account.id, grantedBy, account.role);
  assertUniqueGrantSurveys(grants, accountId);
  for (const grant of grants) {
    if (grant.survey_id) {
      const survey = await get<{ id: string }>('SELECT id FROM surveys WHERE id = ?', grant.survey_id);
      if (!survey) fail(422, 'survey_not_found', `Survei ${grant.survey_id} tidak ditemukan.`);
    }
  }
  await withTx(async () => {
    await run('DELETE FROM access_grants WHERE account_id = ?', accountId);
    for (const grant of grants) {
      await run(
        `INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text,
                                    purpose, expires_at, granted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newId('g'),
        accountId,
        grant.survey_id,
        grant.can_read_individual ? 1 : 0,
        grant.can_export ? 1 : 0,
        grant.can_read_free_text ? 1 : 0,
        grant.purpose,
        grant.expires_at,
        grant.granted_by,
      );
    }
  });
}

/**
 * `grantedBy` adalah super admin pemanggil: pemberi grant tidak dapat dipalsukan lewat payload.
 * `storedFor` memetakan survey_id ke baris grant yang tersimpan. Replace semantics menulis ulang
 * seluruh baris, jadi baris yang dikirim identik dengan yang tersimpan mewarisi purpose NULL
 * warisan (pra-migrasi 021) dan granted_by aslinya â€” data lama tidak mengunci akun dan provenance
 * tidak tertimpa setiap kali izin akun disentuh. `survey_id` NULL hanya diterima bila memang sudah
 * tersimpan: grant tanpa survei tidak memberi akses apa pun, jadi baris baru semacam itu ditolak.
 */
function parseGrant(
  raw: unknown,
  grantedBy: string,
  storedFor?: (surveyId: string | null) => StoredGrantRow | undefined,
): GrantInput {
  if (!raw || typeof raw !== 'object') fail(422, 'validation_error', 'Data izin tidak valid.');
  const row = raw as Record<string, unknown>;
  const surveyId = typeof row.survey_id === 'string' && row.survey_id ? row.survey_id : null;
  const stored = storedFor?.(surveyId);
  if (surveyId === null && stored === undefined) {
    fail(422, 'validation_error', 'survey_id grant wajib diisi.');
  }
  let purpose: string | null;
  const purposeInherited = row.purpose === null || row.purpose === undefined;
  if (purposeInherited) {
    if (stored === undefined) {
      fail(422, 'validation_error', 'purpose grant wajib diisi 3-300 karakter.');
    }
    purpose = stored.purpose;
  } else {
    purpose = typeof row.purpose === 'string' ? row.purpose.trim() : '';
    if (purpose.length < 3 || purpose.length > 300) {
      fail(422, 'validation_error', 'purpose grant wajib diisi 3-300 karakter.');
    }
  }
  const canReadIndividual = asBoolean(row.can_read_individual, false);
  const canExport = asBoolean(row.can_export, false);
  const canReadFreeText = asBoolean(row.can_read_free_text, false);
  // Kedaluwarsa yang tidak berubah dari baris yang sudah ada bukan pemberian izin baru: replace
  // semantics menulis ulang seluruh baris, jadi menolaknya di sini membuat grant kedaluwarsa mustahil disunting.
  const expiryUnchanged =
    stored !== undefined &&
    typeof row.expires_at === 'string' &&
    row.expires_at.trim() === (stored.expires_at ?? '');
  const expiresAt = grantExpiry(row.expires_at, expiryUnchanged);
  const rowUnchanged =
    stored !== undefined &&
    purpose === stored.purpose &&
    expiresAt === stored.expires_at &&
    canReadIndividual === (stored.can_read_individual === 1) &&
    canExport === (stored.can_export === 1) &&
    canReadFreeText === (stored.can_read_free_text === 1);
  if (purposeInherited && stored?.purpose === null && !rowUnchanged) {
    fail(422, 'validation_error', 'Perubahan izin atau masa berlaku pada grant warisan wajib mengisi purpose 3-300 karakter.');
  }
  return {
    survey_id: surveyId,
    can_read_individual: canReadIndividual,
    can_export: canExport,
    can_read_free_text: canReadFreeText,
    purpose,
    expires_at: expiresAt,
    granted_by: rowUnchanged && stored ? stored.granted_by : grantedBy,
  };
}

adminRouter.put('/admin/grants/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const grantedBy = req.account!.id;
    const accountId = pathParam(req, 'id');
    if (!Array.isArray(req.body?.grants)) {
      fail(422, 'validation_error', 'grants wajib berupa array; payload tanpa array tidak mencabut izin apa pun.');
    }
    const raw = req.body.grants as unknown[];
    const stored = (await storedGrantsFor([accountId])).get(accountId) ?? [];
    const storedBySurvey = new Map(
      stored.map((row) => [row.survey_id ?? '', row] as const),
    );
    const grants = raw.map((item) =>
      parseGrant(item, grantedBy, (surveyId) => storedBySurvey.get(surveyId ?? '')),
    );
    await assertNewGrantScope(accountId, grants, stored);
    await withTx(async () => {
      await replaceGrants(accountId, grants, grantedBy);
      const removed = removedGrantRows(stored, grants);
      await audit(req, 'Ubah izin akses', pathParam(req, 'id'), 'berhasil', {
        grants: grantAuditRows(grants),
        ...(removed.length > 0 ? { removed } : {}),
      });
    });
    res.json({ data: { ok: true, grants } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.put('/admin/grants', async (req: AuthedRequest, res: Response) => {
  try {
    const grantedBy = req.account!.id;
    if (!Array.isArray(req.body?.grants)) {
      fail(422, 'validation_error', 'grants wajib berupa array; payload tanpa array tidak mencabut izin apa pun.');
    }
    const raw = req.body.grants as unknown[];
    const rawByAccount = new Map<string, unknown[]>();
    for (const item of raw) {
      if (!item || typeof item !== 'object') fail(422, 'validation_error', 'Data izin tidak valid.');
      const row = item as Record<string, unknown>;
      const accountId = asString(row.account_id ?? '', 'account_id', 100);
      if (!accountId) fail(422, 'validation_error', 'account_id wajib diisi.');
      const list = rawByAccount.get(accountId) ?? [];
      list.push(item);
      rawByAccount.set(accountId, list);
    }
    const accountIds = [...rawByAccount.keys()];
    // SEC-15 diperiksa sebelum bentuk payload lain: balasan harus menyebut aturannya, bukan field pertama
    // yang kebetulan kosong.
    const known = accountIds.length
      ? await all<{ id: string; role: string }>(
          `SELECT id, role FROM accounts WHERE id IN (${accountIds.map(() => '?').join(',')})`,
          ...accountIds,
        )
      : [];
    for (const account of known) rejectSelfGrant(account.id, grantedBy, account.role);
    const stored = await storedGrantsFor(accountIds);
    const storedByAccount = new Map(
      [...stored.entries()].map(([accountId, rows]) => [
        accountId,
        new Map(rows.map((row) => [row.survey_id ?? '', row] as const)),
      ]),
    );
    const byAccount = new Map<string, GrantInput[]>(
      [...rawByAccount].map(([accountId, items]) => [
        accountId,
        items.map((item) =>
          parseGrant(item, grantedBy, (surveyId) => storedByAccount.get(accountId)?.get(surveyId ?? '')),
        ),
      ] as const),
    );
    for (const [accountId, accountGrants] of byAccount) {
      assertUniqueGrantSurveys(accountGrants, accountId);
      await assertNewGrantScope(accountId, accountGrants, stored.get(accountId) ?? []);
    }
    await withTx(async () => {
      // Hanya akun yang disebut pada payload yang izinnya diganti; izin akun lain tetap utuh.
      if (accountIds.length > 0) {
        if (known.length !== accountIds.length) {
          const knownIds = new Set(known.map((row) => row.id));
          fail(422, 'account_not_found', `Akun ${accountIds.find((id) => !knownIds.has(id))} tidak ditemukan.`);
        }
        await run(
          `DELETE FROM access_grants WHERE account_id IN (${accountIds.map(() => '?').join(',')})`,
          ...accountIds,
        );
      }
      for (const [accountId, grants] of byAccount) {
        for (const grant of grants) {
          if (grant.survey_id && !(await get<{ id: string }>('SELECT id FROM surveys WHERE id = ?', grant.survey_id))) {
            fail(422, 'survey_not_found', `Survei ${grant.survey_id} tidak ditemukan.`);
          }
          await run(
            `INSERT INTO access_grants (id, account_id, survey_id, can_read_individual, can_export, can_read_free_text,
                                        purpose, expires_at, granted_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            newId('g'),
            accountId,
            grant.survey_id,
            grant.can_read_individual ? 1 : 0,
            grant.can_export ? 1 : 0,
            grant.can_read_free_text ? 1 : 0,
            grant.purpose,
            grant.expires_at,
            grant.granted_by,
          );
        }
      }
      const detail = [...byAccount.entries()].flatMap(([accountId, grants]) =>
        grants.map((grant) => ({ account_id: accountId, ...grantAuditRows([grant])[0] })),
      );
      const removed = [...byAccount.entries()].flatMap(([accountId, grants]) =>
        removedGrantRows(stored.get(accountId) ?? [], grants).map((row) => ({
          account_id: accountId,
          ...row,
        })),
      );
      await audit(req, 'Ubah izin akses', accountIds.join(', ') || 'tidak ada akun', 'berhasil', {
        grants: detail,
        ...(removed.length > 0 ? { removed } : {}),
      });
    });
    res.json({ data: { ok: true } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.get('/admin/audit', async (req: AuthedRequest, res: Response) => {
  try {
    const limit = parseLimit(req.query.limit, 100, 500);
    const rows = await all<{ object: string; metadata: string | null }>('SELECT * FROM audit_logs ORDER BY at DESC LIMIT ?', limit);
    res.json({ data: rows.map(redactAuditRow) });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.get('/admin/integration/tokens', async (_req: AuthedRequest, res: Response) => {
  try {
    const rows = await all<IntegrationTokenRow>(
      `${INTEGRATION_TOKEN_SELECT} ORDER BY t.created_at DESC NULLS LAST, t.id`,
    );
    res.json({ data: { tokens: rows.map(serializeIntegrationToken) } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.post('/admin/integration/tokens', async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const consumer = integrationTokenConsumer(body.consumer);
    const organizationId = optionalIntegrationScopeId(body.organization_id, 'organization_id');
    const surveyId = optionalIntegrationScopeId(body.survey_id, 'survey_id');
    if ((organizationId === null) === (surveyId === null)) {
      fail(422, 'validation_error', 'Pilih tepat satu cakupan: organization_id atau survey_id.', {
        field: 'scope',
      });
    }
    const expiresAt = integrationTokenExpiry(body.expires_at);

    if (organizationId) {
      const organization = await get<{ id: string }>('SELECT id FROM organizations WHERE id = ?', organizationId);
      if (!organization) fail(422, 'unknown_organization', 'Organisasi cakupan tidak ditemukan.');
    }
    if (surveyId) {
      const survey = await get<{ id: string }>('SELECT id FROM surveys WHERE id = ?', surveyId);
      if (!survey) fail(422, 'survey_not_found', 'Survei cakupan tidak ditemukan.');
    }

    const token = randomBytes(32).toString('base64url');
    const createdAt = nowIso();
    const inserted = await withTx(async () => {
      const row = await get<{ id: string }>(
        `INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, expires_at, created_at, consumer)
         VALUES (?, ?, ?, ?, ?, ?)
         RETURNING id`,
        sha256Hex(token),
        organizationId,
        surveyId,
        expiresAt,
        createdAt,
        consumer,
      );
      if (!row) throw new Error('Penerbitan token integrasi tidak mengembalikan identitas baris.');
      const stored = await get<IntegrationTokenRow>(`${INTEGRATION_TOKEN_SELECT} WHERE t.id = ?`, row.id);
      if (!stored) throw new Error('Token integrasi yang baru diterbitkan tidak dapat dibaca kembali.');
      await audit(req, 'Terbitkan token integrasi', row.id, 'berhasil', integrationTokenAuditMetadata(serializeIntegrationToken(stored)));
      return row;
    });

    const stored = await get<IntegrationTokenRow>(`${INTEGRATION_TOKEN_SELECT} WHERE t.id = ?`, inserted.id);
    if (!stored) throw new Error('Token integrasi yang baru diterbitkan tidak dapat dibaca kembali.');
    // Token mentah hanya ada pada respons penerbitan ini; basis data dan respons daftar hanya memakai hash/identitas baris.
    res.status(201).json({ data: { credential: serializeIntegrationToken(stored), token } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.post('/admin/integration/tokens/:id/revoke', async (req: AuthedRequest, res: Response) => {
  try {
    const id = pathParam(req, 'id');
    const existing = await get<IntegrationTokenRow>(`${INTEGRATION_TOKEN_SELECT} WHERE t.id = ?`, id);
    if (!existing) fail(404, 'integration_token_not_found', 'Token integrasi tidak ditemukan.');

    const revokedAt = nowIso();
    const updated = await withTx(async () => {
      const count = await run(
        'UPDATE integration_token_scopes SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
        revokedAt,
        id,
      );
      if (count === 0) fail(409, 'integration_token_already_revoked', 'Token integrasi sudah dicabut.');
      const stored = await get<IntegrationTokenRow>(`${INTEGRATION_TOKEN_SELECT} WHERE t.id = ?`, id);
      if (!stored) throw new Error('Token integrasi yang dicabut tidak dapat dibaca kembali.');
      const credential = serializeIntegrationToken(stored);
      await audit(req, 'Cabut token integrasi', id, 'berhasil', integrationTokenAuditMetadata(credential));
      return credential;
    });
    res.json({ data: { ok: true, credential: updated } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.delete('/admin/integration/tokens/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const id = pathParam(req, 'id');
    const existing = await get<IntegrationTokenRow>(`${INTEGRATION_TOKEN_SELECT} WHERE t.id = ?`, id);
    if (!existing) fail(404, 'integration_token_not_found', 'Token integrasi tidak ditemukan.');
    // Hanya token yang sudah dicabut boleh dihapus: baris aktif wajib dicabut lebih dulu agar
    // akses consumer tidak berhenti tanpa dialog pencabutan dan jejaknya.
    if (!existing.revoked_at) {
      fail(409, 'integration_token_not_revoked', 'Cabut token sebelum menghapusnya.');
    }
    const credential = serializeIntegrationToken(existing);
    await withTx(async () => {
      await run('DELETE FROM integration_token_scopes WHERE id = ? AND revoked_at IS NOT NULL', id);
      await audit(req, 'Hapus token integrasi', id, 'berhasil', integrationTokenAuditMetadata(credential));
    });
    res.json({ data: { ok: true, id } });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.get('/admin/integration', async (req: AuthedRequest, res: Response) => {
  try {
    if (req.query.cursor !== undefined && typeof req.query.cursor !== 'string') {
      fail(422, 'invalid_cursor', 'Cursor pagination integrasi tidak valid.');
    }
    const limit = parseLimit(req.query.limit, 250, 250);
    const page = await integrationEventsPage(limit, typeof req.query.cursor === 'string' ? req.query.cursor : undefined);
    res.json({ data: page });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.post('/admin/integration/:id/retry', async (req: AuthedRequest, res: Response) => {
  try {
    const event = await get<EventRow>(
      'SELECT * FROM integration_events WHERE id = ? OR event_id = ?',
      pathParam(req, 'id'),
      pathParam(req, 'id'),
    );
    if (!event) fail(404, 'event_not_found', 'Event integrasi tidak ditemukan.');
    if (event.type === 'survey.submitted') {
      const response = event.response_id
        ? await get<{ id: string }>('SELECT id FROM responses WHERE id = ?', event.response_id)
        : undefined;
      if (!response) {
        await run(
          "UPDATE integration_events SET attempts = attempts + 1, status = 'failed', last_error = ? WHERE id = ?",
          'Respons sumber tidak ditemukan; event tidak dijalankan ulang.',
          event.id,
        );
        await audit(req, 'Retry integrasi', event.event_id, 'gagal', { reason: 'response_missing' });
        const updated = await get<IntegrationEventRecord>('SELECT * FROM integration_events WHERE id = ?', event.id);
        fail(409, 'response_missing', 'Retry tidak dapat dilakukan karena respons sumber tidak ada.', {
          event: updated ? normalizeIntegrationEvent(updated) : null,
        });
      }
      await run(
        "UPDATE integration_events SET attempts = attempts + 1, status = 'delivered', last_error = NULL WHERE id = ?",
        event.id,
      );
      await audit(req, 'Retry integrasi', event.event_id, 'berhasil', { target: event.target, response_id: response.id });
      const updated = await get<IntegrationEventRecord>('SELECT * FROM integration_events WHERE id = ?', event.id);
      res.json({ data: { ok: true, status: 'delivered', event: updated ? normalizeIntegrationEvent(updated) : null } });
      return;
    }
    await run(
      "UPDATE integration_events SET attempts = attempts + 1, status = 'failed', last_error = ? WHERE id = ?",
      'Tipe event ini hanya jejak pembacaan; ulangi dari endpoint integrasi, bukan dari layar ini.',
      event.id,
    );
    await audit(req, 'Ulangi event integrasi', event.event_id, 'gagal', { reason: 'not_a_delivery_event' });
    const updated = await get<IntegrationEventRecord>('SELECT * FROM integration_events WHERE id = ?', event.id);
    fail(409, 'not_delivery_event', 'Event baca-schema tidak dapat ditandai terkirim lewat retry. Gunakan endpoint integrasi.', {
      event: updated ? normalizeIntegrationEvent(updated) : null,
    });
  } catch (error) {
    sendError(res, error);
  }
});

/** Keputusan notifikasi pemohon; dibentuk di dalam transaksi, diantrekan sesudah commit. */
interface DataRequestNotification {
  notifyAttempted: boolean;
  rejected: boolean;
  requestId: string;
  type: string;
  outcomeNote: string | null;
  organizationId: string | null;
  recipientEmail?: string;
  responderName?: string;
}

const NOTIFY_FAILED_ACTION = 'Pemberitahuan permintaan data tidak terkirim';

/**
 * Antrekan email tindak lanjut permintaan data. `decision.recipientEmail` hanya terisi untuk transisi
 * yang perlu memberitahu pemohon; kontak non-email atau antrean gagal dicatat di audit agar
 * pengelola tahu pemohon belum diberi tahu.
 */
async function settleDataRequestNotification(decision: DataRequestNotification): Promise<boolean> {
  if (!decision.notifyAttempted) return false;
  if (!decision.recipientEmail) {
    await insertAudit('sistem', null, decision.organizationId, NOTIFY_FAILED_ACTION, decision.requestId, 'gagal', {
      reason: 'contact_not_email',
    });
    return false;
  }
  const payload = { ...decision, recipientEmail: decision.recipientEmail, responderName: decision.responderName ?? 'Svara' };
  try {
    if (decision.rejected) await enqueueDataRequestRejectionEmail(payload);
    else await enqueueDataRequestOutcomeEmail(payload);
    return true;
  } catch (error) {
    await insertAudit('sistem', null, decision.organizationId, NOTIFY_FAILED_ACTION, decision.requestId, 'gagal', {
      reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
    });
    return false;
  }
}

adminRouter.get('/admin/data-requests', async (_req: AuthedRequest, res: Response) => {
  try {
    res.json({ data: await all<Record<string, unknown>>(`SELECT ${DATA_REQUEST_COLUMNS} FROM data_requests ORDER BY created_at DESC LIMIT 250`) });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.patch('/admin/data-requests/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const status = typeof req.body?.status === 'string' ? req.body.status : 'handled';
    const note = typeof req.body?.outcome_note === 'string' ? req.body.outcome_note.trim() : null;
    const responseChannel = asString(req.body?.response_channel ?? '', 'response_channel', 80).trim();
    const at = await withTx(async () => {
      const row = await get<{ id: string; status: string; type: string; contact: string; organization_id: string | null }>(
        'SELECT id, status, type, contact, organization_id FROM data_requests WHERE id = ? FOR UPDATE',
        pathParam(req, 'id'),
      );
      if (!row) fail(404, 'request_not_found', 'Permintaan data tidak ditemukan.');
      if (!['pending', 'in_progress', 'handled', 'rejected'].includes(status)) {
        fail(422, 'validation_error', 'Status permintaan tidak dikenal.');
      }
      // Verifikasi pemohon = balasan pengelola ke kontak yang diberikan; tanpa bukti balasan
      // status 'handled' tidak boleh diklaim.
      if (status === 'handled' && !responseChannel) {
        fail(422, 'response_evidence_required', 'Status handled wajib mencatat response_channel sebagai bukti balasan.');
      }
      const recipient = status === 'handled' || status === 'rejected' ? recipientEmailOrNull(row.contact) : null;
      if (status === 'handled' && !recipient) {
        fail(422, 'validation_error', 'Kontak permintaan bukan alamat email yang valid, sehingga bukti balasan email tidak dapat dicatat.');
      }
      const now = nowIso();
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
        now,
        responseChannel,
        now,
        responseChannel,
        actor,
        responseChannel,
        responseChannel,
        row.id,
      );
      await audit(req, 'Tangani permintaan data', row.id, 'berhasil', { status, response_channel: responseChannel });
      // Kembalikan keputusan email ke luar transaksi: antrean email tidak boleh menahan kunci baris.
      // Selesai membutuhkan kanal balasan; ditolak selalu memberi tahu bila kontak berupa email.
      const firstTransition = row.status !== status;
      const decision: DataRequestNotification = {
        notifyAttempted: firstTransition && (status === 'handled' || status === 'rejected'),
        rejected: status === 'rejected',
        requestId: row.id,
        type: row.type,
        outcomeNote: note,
        organizationId: row.organization_id,
      };
      if (decision.notifyAttempted && recipient) {
        const platformName = (await get<{ organization_name: string }>(
          "SELECT organization_name FROM platform_profile WHERE id = 'platform'",
        ))?.organization_name.trim() || 'Svara';
        const organizationName = row.organization_id
          ? (await get<{ name: string }>('SELECT name FROM organizations WHERE id = ?', row.organization_id))?.name.trim()
          : undefined;
        decision.recipientEmail = recipient;
        decision.responderName = organizationName ? `${organizationName} melalui ${platformName}` : platformName;
      }
      return { at: now, decision };
    });
    const outcomeAt = at.at;
    // Selesai dan ditolak sama-sama memberi tahu pemohon lewat email; keputusan kanal dibuat di
    // dalam transaksi (recipientEmail hanya terisi untuk transisi yang memang perlu mengirim).
    // Kegagalan antrean tidak boleh mengubah status yang sudah tersimpan; dicatat ke audit.
    const notified = await settleDataRequestNotification(at.decision);
    res.json({
      data: {
        ok: true,
        status,
        responded_at: responseChannel ? outcomeAt : null,
        response_channel: responseChannel || null,
        rejection_notified: status === 'rejected' ? notified : undefined,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

adminRouter.get('/admin/stats', async (req: AuthedRequest, res: Response) => {
  try {
    const range = statsRange(req.query.range);
    const count = async (sql: string) => Number((await get<{ count: number }>(sql))?.count ?? 0);
    res.json({
      data: {
        accounts: await count('SELECT COUNT(*) AS count FROM accounts'),
        surveys: await count('SELECT COUNT(*) AS count FROM surveys'),
        responses: await count('SELECT COUNT(*) AS count FROM responses'),
        pendingRequests: await count("SELECT COUNT(*) AS count FROM data_requests WHERE status = 'pending'"),
        chart: await all<{ point: string; responses: number }>(statsChartSql(range)),
        perCreator: await all<{ id: string; display_name: string; email: string | null; surveys: number; responses: number }>(
          `SELECT a.id, a.display_name, a.email,
                  COUNT(DISTINCT s.id) AS surveys,
                  COUNT(DISTINCT r.id) AS responses
             FROM accounts a
             LEFT JOIN surveys s ON s.owner_id = a.id
             LEFT JOIN responses r ON r.survey_id = s.id
             WHERE a.role = 'creator'
            GROUP BY a.id, a.display_name, a.email
            ORDER BY a.display_name`,
        ),
        perSurvey: await all<{ id: string; title: string; owner: string; versions: number; responses: number }>(
          `SELECT s.id, s.title, a.display_name AS owner,
                  COUNT(DISTINCT v.id) AS versions,
                  COUNT(DISTINCT r.id) AS responses
             FROM surveys s
             LEFT JOIN accounts a ON a.id = s.owner_id
             LEFT JOIN survey_versions v ON v.survey_id = s.id
             LEFT JOIN responses r ON r.survey_id = s.id
            GROUP BY s.id, s.title, s.updated_at, a.display_name
            ORDER BY s.updated_at DESC`,
        ),
        recentEvents: (
          await all<IntegrationEventRecord>(
            `SELECT * FROM integration_events
              ORDER BY at::timestamptz DESC, id DESC
              LIMIT 5`,
          )
        ).map((event) => ({ ...normalizeIntegrationEvent(event), simulated: Boolean(event.simulated) })),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});
