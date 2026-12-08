import { Router } from 'express';
import type { Response } from 'express';
import { auth, googleSignInEnabled } from '../auth.ts';
import { get, nowIso, run, withTx } from '../db.ts';
import type { AuthedRequest } from '../security.ts';
import {
  PASSWORD_MAX_LENGTH,
  rateLimitRefund,
  clientIp,
  hashPassword,
  passwordPolicyError,
  rateLimit,
  requireAuth,
  requireRole,
  secureCookie,
  verifyPassword,
} from '../security.ts';
import { buildBootstrap } from '../bootstrap.ts';
import { ApiError, newId, sendError } from '../http.ts';
import {
  ORGANIZATION_INVITATION_COLUMNS,
  invitationStatus,
  type OrganizationInvitationRow,
} from '../organization-invitations.ts';

export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX_LENGTH = 254;
const LOGIN_RATE_LIMITED = 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.';
const CURRENT_CONSENT_VERSION = '2026-11-19';

function validEmail(email: string): boolean {
  return email.length <= EMAIL_MAX_LENGTH && EMAIL_RE.test(email);
}

function headersForAuth(req: AuthedRequest): Headers {
  const headers = new Headers();
  headers.set('x-svara-client', 'web');
  headers.set('x-forwarded-for', clientIp(req));
  if (req.headers.cookie) headers.set('cookie', req.headers.cookie);
  if (req.headers['user-agent']) headers.set('user-agent', req.headers['user-agent']);
  const origin = req.get('origin');
  if (origin) headers.set('origin', origin);
  return headers;
}

function copySetCookies(req: AuthedRequest, res: Response, headers: Headers | undefined): void {
  if (!headers) return;
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const secure = secureCookie(req);
  const cookies = withGetSetCookie.getSetCookie?.() ?? [];
  for (const original of cookies) {
    let cookie = original.replace(/;\s*Secure(?=;|$)/gi, '');
    if (secure) cookie += '; Secure';
    res.append('Set-Cookie', cookie);
  }
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return null;
}

interface BetterAuthFailure {
  statusCode?: number;
  status?: number;
  code?: string;
  message?: string;
  body?: { code?: string; message?: string };
}

function sendBetterAuthError(res: Response, error: unknown): void {
  const failure = error as BetterAuthFailure;
  const status = failure.statusCode ?? failure.status ?? 500;
  const rawCode = failure.body?.code ?? failure.code ?? 'auth_error';
  if (rawCode === 'INVALID_EMAIL_OR_PASSWORD' || rawCode === 'FAILED_TO_CREATE_SESSION') {
    res.status(401).json({ error: 'Email atau kata sandi tidak cocok.', code: 'invalid_credentials' });
    return;
  }
  if (rawCode === 'EMAIL_NOT_VERIFIED') {
    res.status(403).json({ error: 'Email belum diverifikasi. Buka tautan verifikasi di email Anda atau kirim ulang tautan.', code: 'email_not_verified' });
    return;
  }
  if (rawCode === 'INVALID_PASSWORD') {
    res.status(403).json({ error: 'Kata sandi saat ini tidak cocok.', code: 'invalid_current_password' });
    return;
  }
  if (rawCode === 'PASSWORD_TOO_SHORT' || rawCode === 'PASSWORD_TOO_LONG') {
    res.status(422).json({ error: 'Kata sandi harus 12-256 karakter.', code: 'weak_password' });
    return;
  }
  if (rawCode === 'INVALID_EMAIL') {
    res.status(422).json({ error: 'Email atau kata sandi tidak valid.', code: 'validation_error' });
    return;
  }
  if (rawCode === 'rate_limited' || status === 429) {
    const message = failure.message && failure.message !== 'Too many requests. Please try again later.'
      ? failure.message
      : LOGIN_RATE_LIMITED;
    res.status(429).json({ error: message, code: 'rate_limited' });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: failure.body?.message ?? failure.message ?? 'Permintaan autentikasi ditolak.', code: rawCode.toString().toLowerCase() });
    return;
  }
  sendError(res, error);
}

async function auditAuth(actor: string, action: string, outcome: 'berhasil' | 'gagal', accountId: string | null, metadata: unknown = null): Promise<void> {
  await run(
    'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    newId('log'),
    actor,
    action,
    'akun',
    outcome,
    nowIso(),
    metadata ? JSON.stringify(metadata) : null,
    accountId,
  );
}

authRouter.get('/auth/config', (_req: AuthedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { googleSignInEnabled: googleSignInEnabled() } });
});

authRouter.get('/bootstrap', async (req: AuthedRequest, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: await buildBootstrap(req.account) });
  } catch (error) {
    sendError(res, error);
  }
});

authRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { account: req.account } });
});

authRouter.post('/auth/login', async (req: AuthedRequest, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  try {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) throw new ApiError(422, 'validation_error', 'Email dan kata sandi wajib diisi.');
    if (!validEmail(email) || password.length > PASSWORD_MAX_LENGTH) {
      throw new ApiError(422, 'validation_error', 'Email atau kata sandi tidak valid.');
    }
    const broadKey = `login-ip:${clientIp(req)}`;
    if (!rateLimit({ key: broadKey, limit: 200, windowMs: 15 * 60 * 1000 })) {
      throw new ApiError(429, 'rate_limited', LOGIN_RATE_LIMITED);
    }
    const result = await (async () => {
      try {
        return await auth.api.signInEmail({
          body: { email, password },
          headers: headersForAuth(req),
          returnHeaders: true,
        });
      } catch (error) {
        const failure = error as BetterAuthFailure;
        const rawCode = failure.body?.code ?? failure.code;
        if (!['INVALID_EMAIL_OR_PASSWORD', 'FAILED_TO_CREATE_SESSION', 'EMAIL_NOT_VERIFIED'].includes(rawCode ?? '')) {
          rateLimitRefund(broadKey);
        }
        throw error;
      }
    })();
    rateLimitRefund(broadKey);
    copySetCookies(req, res, result.headers);
    const user = result.response.user;
    const session = await get<{ expires_at: Date | string }>('SELECT expires_at FROM session WHERE token = ?', result.response.token);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        account: {
          id: user.id,
          email: user.email,
          display_name: user.name,
          role: (user as typeof user & { role?: string }).role,
          status: (user as typeof user & { status?: string }).status,
          organization_id: (user as typeof user & { organization_id?: string | null }).organization_id ?? null,
          invite_onboarding_dismissed_at: (user as typeof user & { invite_onboarding_dismissed_at?: string | null }).invite_onboarding_dismissed_at ?? null,
        },
        expiresAt: iso(session?.expires_at),
      },
    });
  } catch (error) {
    sendBetterAuthError(res, error);
  }
});

authRouter.post('/auth/register', async (req: AuthedRequest, res: Response) => {
  try {
    const displayName = typeof req.body?.name === 'string' ? req.body.name.replace(/\s+/g, ' ').trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const acceptTerms = req.body?.acceptTerms === true;
    if (displayName.length < 2 || displayName.length > 120) throw new ApiError(422, 'validation_error', 'Nama harus 2-120 karakter.');
    if (!validEmail(email)) throw new ApiError(422, 'validation_error', 'Alamat email tidak valid.');
    if (!acceptTerms) throw new ApiError(422, 'terms_required', 'Persetujuan kebijakan privasi dan ketentuan layanan wajib dicentang.');
    const passwordError = passwordPolicyError(password);
    if (passwordError) throw new ApiError(422, 'weak_password', passwordError);
    if (!rateLimit({ key: `register:${clientIp(req)}`, limit: process.env.NODE_ENV === 'test' ? 50 : 5, windowMs: 15 * 60 * 1000 })) {
      throw new ApiError(429, 'rate_limited', 'Terlalu banyak pendaftaran dari alamat ini. Coba lagi beberapa menit lagi.');
    }

    const inviteCode = typeof req.body?.invite_code === 'string' ? req.body.invite_code.trim().toUpperCase() : '';
    const invitation = inviteCode
      ? await get<OrganizationInvitationRow>(`SELECT ${ORGANIZATION_INVITATION_COLUMNS} FROM organization_invitations WHERE code = ?`, inviteCode)
      : undefined;
    if (inviteCode && (!invitation || invitationStatus(invitation, nowIso()) !== 'active')) {
      throw new ApiError(422, 'invalid_invite_code', 'Kode undangan organisasi tidak berlaku.');
    }

    const acceptedAt = nowIso();
    const existingAccount = await get<{ id: string }>('SELECT id FROM accounts WHERE lower(email) = lower(?)', email);
    if (existingAccount) {
      // Better Auth sengaja mengembalikan user sintetis untuk email yang sudah ada. Jalur kompatibilitas
      // merespons dengan bentuk yang sama tanpa memakai id sintetis itu untuk audit/undangan/database.
      await hashPassword(password);
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        data: {
          account: {
            id: newId('u'),
            email,
            display_name: displayName,
            role: 'creator',
            status: 'active',
            organization_id: invitation?.organization_id ?? null,
            invite_onboarding_dismissed_at: null,
          },
          verificationRequired: true,
        },
      });
      return;
    }
    const result = await auth.api.signUpEmail({
      body: {
        name: displayName,
        email,
        password,
        consent_version: CURRENT_CONSENT_VERSION,
        consent_accepted_at: acceptedAt,
      },
      headers: headersForAuth(req),
      returnHeaders: true,
    });
    const user = result.response.user;

    if (invitation) {
      await withTx(async () => {
        await run('UPDATE accounts SET organization_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', invitation.organization_id, user.id);
        const consumed = await run(
          `UPDATE organization_invitations SET used_at = ?, used_by = ?
             WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
          acceptedAt,
          user.id,
          invitation.id,
          acceptedAt,
        );
        if (consumed === 0) throw new ApiError(422, 'invalid_invite_code', 'Kode undangan organisasi tidak berlaku.');
      });
    }

    await auditAuth(user.id, 'Registrasi', 'berhasil', user.id, { consentVersion: CURRENT_CONSENT_VERSION, acceptedAt });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      data: {
        account: {
          id: user.id,
          email: user.email,
          display_name: user.name,
          role: 'creator',
          status: 'active',
          organization_id: invitation?.organization_id ?? null,
          invite_onboarding_dismissed_at: null,
        },
        verificationRequired: true,
      },
    });
  } catch (error) {
    sendBetterAuthError(res, error);
  }
});

authRouter.post('/auth/logout', async (req: AuthedRequest, res: Response) => {
  try {
    const result = await auth.api.signOut({
      headers: headersForAuth(req),
      returnHeaders: true,
    });
    copySetCookies(req, res, result.headers);
    res.json({ data: { ok: true, success: result.response.success } });
  } catch (error) {
    sendBetterAuthError(res, error);
  }
});

authRouter.post('/auth/change-password', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
    if (!currentPassword) throw new ApiError(422, 'validation_error', 'Kata sandi saat ini wajib diisi.');
    if (!newPassword || newPassword.length > PASSWORD_MAX_LENGTH) throw new ApiError(422, 'validation_error', 'Kata sandi baru wajib diisi.');
    const passwordError = passwordPolicyError(newPassword);
    if (passwordError) throw new ApiError(422, 'weak_password', passwordError);
    const account = req.account;
    if (!account) throw new ApiError(401, 'unauthenticated', 'Sesi tidak ditemukan.');
    // Batas per akun+IP diverifikasi sebelum scrypt agar brute-force sandi lama tidak menjadi oracle waktu.
    if (!rateLimit({ key: `change:${clientIp(req)}:${account.id}`, limit: 8, windowMs: 15 * 60 * 1000 })) {
      throw new ApiError(429, 'rate_limited', 'Terlalu banyak percobaan ganti kata sandi. Coba lagi beberapa menit lagi.');
    }
    const credential = await get<{ password: string }>(
      "SELECT password FROM account WHERE provider_id = 'credential' AND user_id = ?",
      account.id,
    );
    if (!credential || !(await verifyPassword(currentPassword, credential.password))) {
      throw new ApiError(403, 'invalid_current_password', 'Kata sandi saat ini tidak cocok.');
    }
    const newHash = await hashPassword(newPassword);
    // Hash, pencabutan sesi lain, dan audit harus satu transaksi. Ini adalah alasan endpoint kompatibilitas
    // menulis langsung ke skema Better Auth, bukan memanggil auth.api.changePassword yang menjalankan
    // transaksi internal terpisah dari audit Svara.
    await withTx(async () => {
      const changed = await run(
        "UPDATE account SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE provider_id = 'credential' AND user_id = ?",
        newHash,
        account.id,
      );
      if (changed !== 1) throw new ApiError(409, 'credential_conflict', 'Kredensial akun berubah bersamaan. Muat ulang lalu coba lagi.');
      if (req.authSessionToken) {
        await run('DELETE FROM session WHERE user_id = ? AND token <> ?', account.id, req.authSessionToken);
      } else {
        await run('DELETE FROM session WHERE user_id = ?', account.id);
      }
      await auditAuth(account.id, 'Ganti kata sandi', 'berhasil', account.id);
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { ok: true } });
  } catch (error) {
    sendBetterAuthError(res, error);
  }
});

const INVALID_INVITE_MESSAGE = 'Kode undangan organisasi tidak berlaku.';

authRouter.post('/auth/organization-invite/redeem', requireAuth, requireRole(['creator']), async (req: AuthedRequest, res: Response) => {
  try {
    const account = req.account;
    if (!account) throw new ApiError(401, 'unauthenticated', 'Sesi tidak ditemukan.');
    if (!rateLimit({
      key: `org-invite-redeem:${clientIp(req)}:${account.id}`,
      limit: process.env.NODE_ENV === 'test' ? 20 : 10,
      windowMs: 15 * 60 * 1000,
    })) {
      throw new ApiError(429, 'rate_limited', 'Terlalu banyak percobaan kode undangan. Coba lagi beberapa menit lagi.');
    }
    if (account.organization_id) {
      throw new ApiError(409, 'already_in_organization', 'Akun ini sudah tergabung dalam organisasi.');
    }

    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const redeemedAt = nowIso();
    const invitation = code
      ? await get<OrganizationInvitationRow>(
          `SELECT ${ORGANIZATION_INVITATION_COLUMNS} FROM organization_invitations WHERE code = ?`,
          code,
        )
      : undefined;
    if (!code || !invitation || invitationStatus(invitation, redeemedAt) !== 'active') {
      await auditAuth(account.id, 'Gabung organisasi via undangan', 'gagal', account.id, { reason: 'invalid_invite_code' });
      throw new ApiError(422, 'invalid_invite_code', INVALID_INVITE_MESSAGE);
    }

    await withTx(async () => {
      const attached = await run(
        'UPDATE accounts SET organization_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id IS NULL',
        invitation.organization_id,
        account.id,
      );
      if (attached === 0) {
        throw new ApiError(409, 'already_in_organization', 'Akun ini sudah tergabung dalam organisasi.');
      }
      const consumed = await run(
        `UPDATE organization_invitations SET used_at = ?, used_by = ?
           WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
        redeemedAt,
        account.id,
        invitation.id,
        redeemedAt,
      );
      if (consumed === 0) {
        throw new ApiError(422, 'invalid_invite_code', INVALID_INVITE_MESSAGE);
      }
      await auditAuth(account.id, 'Gabung organisasi via undangan', 'berhasil', account.id, {
        organizationId: invitation.organization_id,
        invitationId: invitation.id,
      });
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        account: {
          id: account.id,
          email: account.email,
          display_name: account.display_name,
          role: account.role,
          status: account.status,
          organization_id: invitation.organization_id,
          invite_onboarding_dismissed_at: account.invite_onboarding_dismissed_at ?? null,
        },
      },
    });
  } catch (error) {
    sendBetterAuthError(res, error);
  }
});

authRouter.post('/auth/organization-invite/dismiss', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const account = req.account;
    if (!account) throw new ApiError(401, 'unauthenticated', 'Sesi tidak ditemukan.');
    const now = nowIso();
    if (!account.invite_onboarding_dismissed_at) {
      await run(
        'UPDATE accounts SET invite_onboarding_dismissed_at = COALESCE(invite_onboarding_dismissed_at, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        now,
        account.id,
      );
    }
    const row = await get<{ invite_onboarding_dismissed_at: string | null }>(
      'SELECT invite_onboarding_dismissed_at FROM accounts WHERE id = ?',
      account.id,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        account: {
          id: account.id,
          email: account.email,
          display_name: account.display_name,
          role: account.role,
          status: account.status,
          organization_id: account.organization_id,
          invite_onboarding_dismissed_at: row?.invite_onboarding_dismissed_at ?? now,
        },
      },
    });
  } catch (error) {
    sendBetterAuthError(res, error);
  }
});
