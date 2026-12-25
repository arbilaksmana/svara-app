import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request, Response } from 'express';
import { attachSession, clientIp, csrfGuard, requireAuth, trustProxySetting } from './security.ts';
import { auth, googleSignInEnabled } from './auth.ts';
import type { AuthedRequest } from './security.ts';
import { authRouter } from './routes/auth.ts';
import { publicRouter } from './routes/public.ts';
import { surveysRouter } from './routes/surveys.ts';
import { parseImportDraftBody, surveyImportRouter } from './routes/survey-import.ts';
import { adminRouter } from './routes/admin.ts';
import { integrationRouter } from './routes/integration.ts';
import { orgRouter } from './routes/org.ts';
import { exportArtifactsRouter } from './routes/export-artifacts.ts';
import { accountRouter } from './routes/account.ts';
import { get } from './db.ts';
import { sendError } from './http.ts';
import { healthDetail } from './health.ts';
import { HSTS_VALUE, hstsEnabled } from './security-headers.ts';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const app = express();
app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));
app.disable('x-powered-by');
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (hstsEnabled(process.env, req.secure)) {
    res.setHeader('Strict-Transport-Security', HSTS_VALUE);
  }
  next();
});
// Respons API memuat data sesi atau status token; jangan pernah disimpan cache browser/proxy.
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});
// Endpoint Better Auth harus dipasang sebelum express.json: body stream milik fetch handler tidak boleh
// lebih dulu dikonsumsi Express. Nilai x-forwarded-for dinormalisasi dari Express req.ip agar kebijakan
// TRUST_PROXY Svara juga berlaku pada rate limit/session Better Auth.
function betterAuthCsrf(req: Request, res: Response, next: NextFunction): void {
  const readOnly = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  if (!readOnly && req.headers['x-svara-client'] !== 'web') {
    res.status(403).json({ error: 'Permintaan autentikasi ditolak oleh pemeriksaan CSRF.', code: 'csrf_rejected' });
    return;
  }
  next();
}
function betterAuthRateLimitMessage(path: string): string {
  if (path.includes('/sign-in')) return 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.';
  if (path.includes('/sign-up')) return 'Terlalu banyak percobaan pendaftaran. Coba lagi beberapa menit lagi.';
  if (path.includes('/reset-password') || path.includes('/request-password-reset')) {
    return 'Batas permintaan atur ulang kata sandi tercapai (maksimal 5 kali dalam 15 menit). Tunggu beberapa menit sebelum mencoba lagi.';
  }
  if (path.includes('/verify-email') || path.includes('/send-verification-email')) {
    return 'Terlalu banyak percobaan kirim verifikasi email. Coba lagi beberapa menit lagi.';
  }
  return 'Terlalu banyak percobaan autentikasi. Coba lagi beberapa menit lagi.';
}

const BETTER_AUTH_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'Email atau kata sandi tidak cocok.',
  FAILED_TO_CREATE_SESSION: 'Sesi tidak dapat dibuat. Coba lagi.',
  EMAIL_NOT_VERIFIED: 'Email belum diverifikasi. Buka tautan verifikasi di email Anda atau kirim ulang tautan.',
  INVALID_TOKEN: 'Tautan tidak berlaku atau sudah digunakan.',
  TOKEN_EXPIRED: 'Tautan sudah kedaluwarsa. Minta tautan baru.',
  EMAIL_ALREADY_VERIFIED: 'Email sudah terverifikasi.',
  EMAIL_MISMATCH: 'Email tidak cocok dengan akun yang sedang masuk.',
  USER_NOT_FOUND: 'Permintaan autentikasi tidak dapat diselesaikan.',
  INVALID_EMAIL: 'Format email belum benar. Contoh: nama@sekolah.id.',
  INVALID_PASSWORD: 'Kata sandi tidak valid.',
  PASSWORD_TOO_SHORT: 'Kata sandi harus 12-256 karakter.',
  PASSWORD_TOO_LONG: 'Kata sandi harus 12-256 karakter.',
  BODY_MUST_BE_AN_OBJECT: 'Isian belum lengkap atau formatnya belum benar. Periksa lalu kirim lagi.',
  EMAIL_CAN_NOT_BE_UPDATED: 'Email tidak dapat diubah lewat endpoint ini.',
  UNAUTHORIZED: 'Sesi tidak ditemukan atau tidak berlaku.',
  VALIDATION_ERROR: 'Isian belum lengkap atau formatnya belum benar. Periksa lalu kirim lagi.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'Bila email dapat dipakai, tautan verifikasi akan dikirim.',
};

const BETTER_AUTH_EXACT_MESSAGES: Record<string, string> = {
  'No fields to update': 'Tidak ada perubahan profil untuk disimpan.',
  'If this email exists in our system, check your email for the reset link': 'Bila email terdaftar, tautan atur ulang kata sandi sudah dikirim.',
};

function localizeBetterAuthPayload(payload: unknown, path: string, status: number): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const body = { ...(payload as Record<string, unknown>) };
  if (status === 429 || body.message === 'Too many requests. Please try again later.') {
    body.message = betterAuthRateLimitMessage(path);
    return body;
  }
  const code = typeof body.code === 'string' ? body.code : '';
  const message = typeof body.message === 'string' ? body.message : '';
  const translated = BETTER_AUTH_MESSAGES[code] ?? BETTER_AUTH_EXACT_MESSAGES[message];
  if (translated) body.message = translated;
  return body;
}

function responseChunk(chunk: unknown, encoding?: BufferEncoding): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === 'string') return Buffer.from(chunk, encoding);
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  return Buffer.from(String(chunk), encoding);
}

function localizeBetterAuthResponses(req: Request, res: Response, next: NextFunction): void {
  const chunks: Buffer[] = [];
  const originalWrite = res.write.bind(res) as (chunk: string | Uint8Array, encoding?: BufferEncoding, callback?: (error?: Error | null) => void) => boolean;
  const originalEnd = res.end.bind(res) as (chunk?: string | Uint8Array | (() => void), encoding?: BufferEncoding | (() => void), callback?: () => void) => Response;
  res.write = function write(chunk: unknown, encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void), callback?: (error?: Error | null) => void): boolean {
    if (chunk != null) chunks.push(responseChunk(chunk, typeof encodingOrCallback === 'string' ? encodingOrCallback : undefined));
    const writeCallback = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback;
    writeCallback?.();
    return true;
  } as typeof res.write;
  res.end = function end(chunk?: unknown, encodingOrCallback?: BufferEncoding | (() => void), callback?: () => void): Response {
    if (chunk != null && typeof chunk !== 'function') chunks.push(responseChunk(chunk, typeof encodingOrCallback === 'string' ? encodingOrCallback : undefined));
    const endCallback = (typeof chunk === 'function' ? chunk : typeof encodingOrCallback === 'function' ? encodingOrCallback : callback) as (() => void) | undefined;
    const text = Buffer.concat(chunks).toString('utf8');
    let output = text;
    if (text && (res.getHeader('content-type') ?? '').toString().includes('application/json')) {
      try {
        output = JSON.stringify(localizeBetterAuthPayload(JSON.parse(text), req.originalUrl, res.statusCode));
      } catch {
        output = text;
      }
    }
    res.write = originalWrite as typeof res.write;
    res.end = originalEnd as typeof res.end;
    return originalEnd(output, 'utf8', endCallback);
  } as typeof res.end;
  next();
}

app.use('/api/auth', (req: Request, _res: Response, next: NextFunction) => {
  req.headers['x-forwarded-for'] = clientIp(req as AuthedRequest);
  next();
}, betterAuthCsrf, localizeBetterAuthResponses);
app.use('/api/auth/sign-in/social', (_req: Request, res: Response, next: NextFunction) => {
  if (googleSignInEnabled()) {
    next();
    return;
  }
  res.status(422).json({ error: 'Login dengan Google tidak aktif pada deployment ini.', code: 'google_signin_disabled' });
});
app.all('/api/auth/*splat', toNodeHandler(auth));
app.use((req, res, next) => {
  attachSession(req as AuthedRequest, res, next).catch(next);
});
// Akun provisioned boleh masuk, tetapi belum boleh memakai workspace sebelum memilih sandi baru.
// Satu-satunya jalan keluar adalah endpoint ganti sandi kustom; endpoint Better Auth berada di /api/auth.
app.use((req: Request, res: Response, next: NextFunction) => {
  const account = (req as AuthedRequest).account;
  if (!account?.password_change_required || !req.path.startsWith('/api/v1/')) return next();
  if (req.method === 'POST' && req.path === '/api/v1/auth/change-password') return next();
  res.setHeader('Cache-Control', 'no-store');
  res.status(403).json({
    error: 'Anda wajib mengganti kata sandi sebelum melanjutkan.',
    code: 'password_change_required',
  });
});
app.use('/api', csrfGuard);

// The import routes authenticate and take a quota/slot before consuming their bodies.
app.use('/api/v1', surveyImportRouter);
app.post('/api/v1/surveys/import-draft', requireAuth, parseImportDraftBody);
// Susun mengirim seluruh instrumen, termasuk saat memeriksa perubahan sebelum simpan.
const parseSurveySave = express.json({ limit: '4mb' });
app.put('/api/v1/surveys/:id', requireAuth, (req, res, next) => {
  parseSurveySave(req, res, (error?: Error & { type?: string }) => {
    if (error?.type === 'entity.too.large') {
      res.status(413).json({ code: 'payload_too_large', error: 'Isi draf terlalu besar untuk disimpan (maksimal 4 MB).' });
      return;
    }
    next(error);
  });
});
// Unggahan konsen dan gambar juga punya batas sendiri; rute JSON lainnya tetap 512 KB.
app.post('/api/v1/public/surveys/:token/consent', express.json({ limit: '8mb' }));
app.post('/api/v1/surveys/:id/images', express.json({ limit: '8mb' }));
app.use(express.json({ limit: '512kb' }));

app.get('/api/v1/health', async (_req: Request, res: Response) => {
  try {
    await get('SELECT 1 AS ok');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { ok: true } });
  } catch {
    res.status(503).json({ error: 'Basis data tidak siap.', code: 'unavailable' });
  }
});
// Pemeriksaan mendalam untuk pemantauan; bertoken, bukan untuk healthcheck container.
app.get('/api/v1/health/detail', healthDetail);

app.use('/api/v1', authRouter);
app.use('/api/v1', publicRouter);
app.use('/api/v1', integrationRouter);
app.use('/api/v1', exportArtifactsRouter);
// Rute hapus akun memasang requireAuth per handler: pratinjau/konfirmasi token harus tetap
// dapat diakses dari tautan email tanpa sesi.
app.use('/api/v1', accountRouter);
app.use('/api/v1', requireAuth, orgRouter);
app.use('/api/v1', requireAuth, surveysRouter);
app.use('/api/v1', requireAuth, adminRouter);

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan.', code: 'not_found' });
});

/** Galat body-parser yang punya kode sendiri; galat body 4xx lain memakai `invalid_body`. */
const BODY_ERRORS: Record<string, { code: string; message: string }> = {
  'entity.too.large': { code: 'payload_too_large', message: 'Isi permintaan terlalu besar (maksimal 512 KB).' },
  'entity.parse.failed': { code: 'invalid_json', message: 'Isi permintaan bukan JSON yang valid.' },
};

app.use((error: Error & { status?: unknown; type?: unknown }, _req: Request, res: Response, _next: NextFunction) => {
  // body-parser menolak body sebelum route berjalan (http-errors 4xx dengan `type`): kesalahan klien, bukan galat
  // server. Dicatat sebagai peringatan satu baris tanpa stack; path tidak dicatat karena bisa memuat token.
  if (typeof error.type === 'string' && typeof error.status === 'number' && error.status >= 400 && error.status < 500) {
    console.warn(`[api] body permintaan ditolak: ${error.status} ${error.type}`);
    if (res.headersSent) return;
    const known = BODY_ERRORS[error.type];
    let message = known?.message ?? 'Isi permintaan tidak dapat dibaca.';
    if (error.type === 'entity.too.large') {
      if (_req.originalUrl.includes('/org/privacy/file')) message = 'Berkas kebijakan privasi terlalu besar (maksimal 10 MB).';
    }
    res.status(error.status).json({ error: message, code: known?.code ?? 'invalid_body' });
    return;
  }
  console.error('[api] unhandled', error.message);
  if (res.headersSent) return;
  sendError(res, error);
});
