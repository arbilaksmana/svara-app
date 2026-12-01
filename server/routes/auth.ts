import { Router } from 'express';
import type { Response } from 'express';
import { get, nowIso, run, withTx } from '../db.ts';
import type { AccountRow, AuthedRequest } from '../security.ts';
import {
  PASSWORD_MAX_LENGTH,
  SESSION_COOKIE,
  clearSessionCookie,
  clientIp,
  createSession,
  destroySession,
  hashPassword,
  parseCookies,
  passwordPolicyError,
  rateLimit,
  rateLimitRefund,
  requireAuth,
  secureCookie,
  sessionCookie,
  sha256,
  verifyPassword,
} from '../security.ts';
import { buildBootstrap } from '../bootstrap.ts';
import { ApiError, audit, newId, sendError } from '../http.ts';
import {
  ORGANIZATION_INVITATION_COLUMNS,
  invitationStatus,
  type OrganizationInvitationRow,
} from '../organization-invitations.ts';

interface LoginRow extends AccountRow {
  password_hash: string;
}

export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX_LENGTH = 254;

/** Panjang dicek lebih dulu agar regex tidak pernah menelusuri string raksasa. */
function validEmail(email: string): boolean {
  return email.length <= EMAIL_MAX_LENGTH && EMAIL_RE.test(email);
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_RATE_LIMITED = 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.';

/**
 * Kuota kredensial salah per 15 menit dari satu alamat klien, di samping batas 8 per alamat+email. Batas per
 * alamat+email inilah yang menahan brute-force satu akun; batas 200 per alamat hanya pengaman kasar agar banjir
 * lintas akun dari satu alamat tidak membebani hashing/audit, tanpa mengunci akun lain dari NAT/kantor.
 * Kuota dipotong sebelum verifikasi agar permintaan paralel ikut terhitung, lalu dikembalikan bila login berhasil,
 * ditolak batas per email (tanpa verifikasi), atau gagal karena galat server.
 */
const LOGIN_FAILURES_PER_IP = 200;

async function failLogin(actor: string): Promise<void> {
  await run(
    'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    newId('log'),
    actor,
    'Masuk',
    'akun',
    'gagal',
    nowIso(),
    null,
    null,
  );
}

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
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      throw new ApiError(422, 'validation_error', 'Email dan kata sandi wajib diisi.');
    }
    // Di luar batas registrasi tidak mungkin cocok dengan akun mana pun. Ditolak sebelum
    // limiter, query akun, hashing, dan audit, sehingga kunci limiter dan actor audit terbatas.
    if (!validEmail(email) || password.length > PASSWORD_MAX_LENGTH) {
      throw new ApiError(422, 'validation_error', 'Email atau kata sandi tidak valid.');
    }
    const ip = clientIp(req);
    // Kunci per alamat dicek lebih dulu: alamat yang kuotanya habis tidak lagi membuat kunci per email baru.
    const ipKey = `login-ip:${ip}`;
    if (!rateLimit({ key: ipKey, limit: LOGIN_FAILURES_PER_IP, windowMs: LOGIN_WINDOW_MS })) {
      throw new ApiError(429, 'rate_limited', LOGIN_RATE_LIMITED);
    }
    // null = kredensial salah; hanya hasil ini yang tetap memakai kuota per alamat.
    let row: LoginRow | null | undefined;
    try {
      if (!rateLimit({ key: `login:${ip}:${email}`, limit: 8, windowMs: LOGIN_WINDOW_MS })) {
        throw new ApiError(429, 'rate_limited', LOGIN_RATE_LIMITED);
      }
      const account = await get<LoginRow>('SELECT * FROM accounts WHERE email = ?', email);
      row = account && (await verifyPassword(password, account.password_hash)) && account.status === 'active' ? account : null;
    } finally {
      if (row !== null) rateLimitRefund(ipKey);
    }
    if (!row) {
      await failLogin(email);
      throw new ApiError(401, 'invalid_credentials', 'Email atau kata sandi tidak cocok.');
    }
    const session = await createSession(row.id);
    res.setHeader('Set-Cookie', sessionCookie(session.token, secureCookie(req)));
    res.setHeader('Cache-Control', 'no-store');
    await run(
      'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      newId('log'),
      row.id,
      'Masuk',
      'akun',
      'berhasil',
      nowIso(),
      null,
      row.id,
    );
    res.json({
      data: {
        account: { id: row.id, email: row.email, display_name: row.display_name, role: row.role, status: row.status },
        expiresAt: session.expiresAt,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

/** Bump ketika isi halaman kebijakan privasi atau ketentuan layanan berubah. */
const CURRENT_CONSENT_VERSION = '2026-11-19';

/**
 * Batas produksi 5 per alamat per 15 menit. Suite uji melakukan lebih dari lima
 * pendaftaran sah dari satu alamat, jadi batasnya dinaikkan hanya saat NODE_ENV=test;
 * pembatas tetap berjalan di uji, hanya ambangnya berbeda.
 */
const REGISTER_RATE_LIMIT = process.env.NODE_ENV === 'test' ? 50 : 5;

authRouter.post('/auth/register', async (req: AuthedRequest, res: Response) => {
  try {
    const displayName = typeof req.body?.name === 'string' ? req.body.name.replace(/\s+/g, ' ').trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const acceptTerms = req.body?.acceptTerms === true;

    if (displayName.length < 2 || displayName.length > 120) {
      throw new ApiError(422, 'validation_error', 'Nama harus 2-120 karakter.');
    }
    if (!validEmail(email)) {
      throw new ApiError(422, 'validation_error', 'Alamat email tidak valid.');
    }
    if (!acceptTerms) {
      throw new ApiError(422, 'terms_required', 'Persetujuan kebijakan privasi dan ketentuan layanan wajib dicentang.');
    }
    const passwordError = passwordPolicyError(password);
    if (passwordError) {
      throw new ApiError(422, 'weak_password', passwordError);
    }
    if (!rateLimit({ key: `register:${clientIp(req)}`, limit: REGISTER_RATE_LIMIT, windowMs: 15 * 60 * 1000 })) {
      throw new ApiError(429, 'rate_limited', 'Terlalu banyak pendaftaran dari alamat ini. Coba lagi beberapa menit lagi.');
    }

    const existing = await get<{ id: string }>('SELECT id FROM accounts WHERE email = ?', email);
    if (existing) {
      throw new ApiError(409, 'email_taken', 'Email sudah terdaftar. Masuk atau gunakan email lain.');
    }

    // Undangan organisasi opsional: kode menentukan organisasi akun, bukan body lain.
    // Kode dicari tanpa filter agar alasan penolakan tidak membocorkan statusnya; semua
    // keadaan selain aktif menghasilkan pesan yang sama dengan kode asing.
    const inviteCode = typeof req.body?.invite_code === 'string' ? req.body.invite_code.trim().toUpperCase() : '';
    const invitation = inviteCode
      ? await get<OrganizationInvitationRow>(
          `SELECT ${ORGANIZATION_INVITATION_COLUMNS} FROM organization_invitations WHERE code = ?`,
          inviteCode,
        )
      : undefined;
    if (inviteCode && (!invitation || invitationStatus(invitation, nowIso()) !== 'active')) {
      throw new ApiError(422, 'invalid_invite_code', 'Kode undangan organisasi tidak berlaku.');
    }

    // Hash di luar transaksi agar koneksi pool tidak tertahan selama scrypt berjalan.
    const passwordHash = await hashPassword(password);
    const accountId = newId('u');
    const acceptedAt = nowIso();
    try {
      await withTx(async () => {
        await run(
          'INSERT INTO accounts (id, email, display_name, role, status, password_hash, created_at, consent_version, consent_accepted_at, organization_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          accountId,
          email,
          displayName,
          'creator',
          'active',
          passwordHash,
          acceptedAt,
          CURRENT_CONSENT_VERSION,
          acceptedAt,
          invitation?.organization_id ?? null,
        );
        if (invitation) {
          // Kode sekali pakai: pemakaian dicatat pada baris undangan. Guard di WHERE
          // menutup balapan dengan pencabutan atau kode yang kedaluwarsa saat transaksi berjalan.
          const consumed = await run(
            `UPDATE organization_invitations SET used_at = ?, used_by = ?
              WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
            acceptedAt,
            accountId,
            invitation.id,
            acceptedAt,
          );
          if (consumed === 0) {
            throw new ApiError(422, 'invalid_invite_code', 'Kode undangan organisasi tidak berlaku.');
          }
        }
        await run(
          'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          newId('log'),
          accountId,
          'Registrasi',
          'akun',
          'berhasil',
          acceptedAt,
          JSON.stringify({ consentVersion: CURRENT_CONSENT_VERSION, acceptedAt }),
          accountId,
        );
      });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code === '23505') {
        throw new ApiError(409, 'email_taken', 'Email sudah terdaftar. Masuk atau gunakan email lain.');
      }
      throw error;
    }

    const session = await createSession(accountId);
    res.setHeader('Set-Cookie', sessionCookie(session.token, secureCookie(req)));
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      data: {
        account: { id: accountId, email, display_name: displayName, role: 'creator', status: 'active' },
        expiresAt: session.expiresAt,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

authRouter.post('/auth/logout', async (req: AuthedRequest, res: Response) => {
  try {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) await destroySession(token);
    if (req.account) {
      await run(
        'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        newId('log'),
        req.account.id,
        'Keluar',
        'akun',
        'berhasil',
        nowIso(),
        null,
        req.account.id,
      );
    }
    res.setHeader('Set-Cookie', clearSessionCookie());
    res.json({ data: { ok: true } });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * Ganti sandi mandiri: wajib sandi lama benar (menutup penyalahgunaan sesi yang tertinggal
 * di perangkat umum) dan sesi lain dicabut — sesi yang dipakai saat ini tetap hidup agar
 * pengguna tidak terlempar keluar tepat setelah memperbarui sandinya.
 */
authRouter.post('/auth/change-password', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const accountId = req.account!.id;
    // Verifikasi sandi lama adalah oracle brute-force bila tidak dibatasi; kunci per akun+alamat.
    if (!rateLimit({ key: `change-password:${clientIp(req)}:${accountId}`, limit: 8, windowMs: 15 * 60 * 1000 })) {
      throw new ApiError(429, 'rate_limited', 'Terlalu banyak percobaan. Coba lagi nanti.');
    }
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
    if (!currentPassword) throw new ApiError(422, 'validation_error', 'Kata sandi saat ini wajib diisi.');
    if (!newPassword || newPassword.length > PASSWORD_MAX_LENGTH) {
      throw new ApiError(422, 'validation_error', 'Kata sandi baru wajib diisi.');
    }
    // Kebijakan kekuatan sandi dicek sebelum verifikasi sandi lama agar percobaan sandi lemah
    // tidak pernah menjadi oracle benar/salahnya sandi saat ini.
    const passwordError = passwordPolicyError(newPassword);
    if (passwordError) throw new ApiError(422, 'weak_password', passwordError);
    const account = await get<{ password_hash: string }>('SELECT password_hash FROM accounts WHERE id = ?', accountId);
    if (!account || !(await verifyPassword(currentPassword, account.password_hash))) {
      throw new ApiError(403, 'invalid_current_password', 'Kata sandi saat ini tidak cocok.');
    }
    const newHash = await hashPassword(newPassword);
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    await withTx(async () => {
      await run('UPDATE accounts SET password_hash = ? WHERE id = ?', newHash, accountId);
      if (token) {
        await run('DELETE FROM sessions WHERE account_id = ? AND token_hash != ?', accountId, sha256(token));
      } else {
        await run('DELETE FROM sessions WHERE account_id = ?', accountId);
      }
      await audit(req, 'Ganti kata sandi', 'akun', 'berhasil');
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { ok: true } });
  } catch (error) {
    sendError(res, error);
  }
});
