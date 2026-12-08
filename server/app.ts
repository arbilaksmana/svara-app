import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request, Response } from 'express';
import { attachSession, clientIp, csrfGuard, requireAuth, trustProxySetting } from './security.ts';
import { auth, googleSignInEnabled } from './auth.ts';
import type { AuthedRequest } from './security.ts';
import { authRouter } from './routes/auth.ts';
import { publicRouter } from './routes/public.ts';
import { surveysRouter } from './routes/surveys.ts';
import { adminRouter } from './routes/admin.ts';
import { integrationRouter } from './routes/integration.ts';
import { orgRouter } from './routes/org.ts';
import { get } from './db.ts';
import { sendError } from './http.ts';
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
app.use('/api/auth', (req: Request, _res: Response, next: NextFunction) => {
  req.headers['x-forwarded-for'] = clientIp(req as AuthedRequest);
  next();
}, betterAuthCsrf);
app.use('/api/auth/sign-in/social', (_req: Request, res: Response, next: NextFunction) => {
  if (googleSignInEnabled()) {
    next();
    return;
  }
  res.status(422).json({ error: 'Login dengan Google tidak aktif pada deployment ini.', code: 'google_signin_disabled' });
});
app.all('/api/auth/*splat', toNodeHandler(auth));
// SEC-04: unggahan bukti wali (base64, maksimal 5 MB) hanya pada rute konsen publik; rute lain tetap 512 KB.
app.post('/api/v1/public/surveys/:token/consent', express.json({ limit: '8mb' }));
app.post('/api/v1/surveys/:id/images', express.json({ limit: '8mb' }));
app.use(express.json({ limit: '512kb' }));
app.use((req, res, next) => {
  attachSession(req as AuthedRequest, res, next).catch(next);
});
app.use('/api', csrfGuard);

app.get('/api/v1/health', async (_req: Request, res: Response) => {
  try {
    await get('SELECT 1 AS ok');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { ok: true } });
  } catch {
    res.status(503).json({ error: 'Basis data tidak siap.', code: 'unavailable' });
  }
});

app.use('/api/v1', authRouter);
app.use('/api/v1', publicRouter);
app.use('/api/v1', integrationRouter);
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
    const message = error.type === 'entity.too.large' && _req.originalUrl.includes('/org/privacy/file')
      ? 'Berkas kebijakan privasi terlalu besar (maksimal 10 MB).'
      : known?.message ?? 'Isi permintaan tidak dapat dibaca.';
    res.status(error.status).json({ error: message, code: known?.code ?? 'invalid_body' });
    return;
  }
  console.error('[api] unhandled', error.message);
  if (res.headersSent) return;
  sendError(res, error);
});


