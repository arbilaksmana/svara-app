import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getOAuthState } from 'better-auth/api';
import { verifyJWT } from 'better-auth/crypto';
import { randomBytes } from 'node:crypto';
import { pool, get, nowIso, run } from './db.ts';
import { enqueueEmail } from './email-queue.ts';
import { escapeHtml } from './mailer.ts';
import { hashPassword, verifyPassword, PASSWORD_MAX_LENGTH } from './password.ts';
import { sessionCookieName } from './session-cookie-name.ts';
import { newId } from './http.ts';

const DEV_SECRET = 'svara-development-only-better-auth-secret-32bytes';
const CURRENT_CONSENT_VERSION = '2026-11-19';
const SESSION_HOURS = (() => {
  const value = Number(process.env.SESSION_TTL_HOURS ?? 8);
  return Number.isFinite(value) && value >= 1 && value <= 168 ? value : 8;
})();

function firstAppOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.APP_ORIGIN ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)[0] ?? '';
}

function trustedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = (env.APP_ORIGIN ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured.length > 0) return configured;
  return env.NODE_ENV === 'production' ? [] : ['http://127.0.0.1:3000', 'http://localhost:3000'];
}

function baseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.BETTER_AUTH_URL?.trim() || firstAppOrigin(env) || 'http://127.0.0.1:3000').replace(/\/+$/, '');
}

function secureCookies(env: NodeJS.ProcessEnv = process.env): boolean {
  const forced = env.COOKIE_SECURE?.trim();
  if (forced === '0') return false;
  if (forced === '1') return true;
  if (baseUrl(env).startsWith('https://')) return true;
  const origins = trustedOrigins(env);
  return env.NODE_ENV === 'production' && origins.length > 0 && origins.every((origin) => origin.startsWith('https://'));
}

/** Validasi start produksi; pesan sengaja hanya memuat nama variabel, tidak pernah nilainya. */
export function googleCredentialsProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const hasId = Boolean(env.GOOGLE_CLIENT_ID?.trim());
  const hasSecret = Boolean(env.GOOGLE_CLIENT_SECRET?.trim());
  return hasId === hasSecret
    ? null
    : 'Google OAuth belum lengkap: isi GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET keduanya, atau kosongkan keduanya.';
}

export function betterAuthConfigurationProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const googleProblem = googleCredentialsProblem(env);
  if (googleProblem) return googleProblem;
  if (env.NODE_ENV !== 'production') return null;
  const missing: string[] = [];
  if (!env.BETTER_AUTH_SECRET?.trim()) missing.push('BETTER_AUTH_SECRET');
  if (!env.BETTER_AUTH_URL?.trim() && !firstAppOrigin(env)) missing.push('BETTER_AUTH_URL atau APP_ORIGIN');
  if (missing.length > 0) return `Konfigurasi Better Auth produksi belum lengkap: ${missing.join(', ')}.`;
  const secret = env.BETTER_AUTH_SECRET?.trim() ?? '';
  if (secret.length < 32) return 'BETTER_AUTH_SECRET produksi wajib minimal 32 karakter.';
  if (secret === DEV_SECRET) return 'BETTER_AUTH_SECRET produksi tidak boleh memakai nilai development.';
  return null;
}

function authSecret(): string {
  const configured = process.env.BETTER_AUTH_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    // Jangan bocor/memakai secret fallback produksi. Nilai acak per proses membuat impor modul tetap
    // gagal-tertutup; server/index menolak start lebih awal lewat betterAuthConfigurationProblem.
    return randomBytes(32).toString('hex');
  }
  return DEV_SECRET;
}

function queueAuthEmail(input: { to: string; subject: string; text: string; html: string }): void {
  void enqueueEmail({
    kind: 'auth',
    recipientEmail: input.to,
    subject: input.subject,
    text: input.text,
    html: input.html,
  }).catch((error) => {
    console.error('[auth] gagal mengantrekan email autentikasi', error instanceof Error ? error.message : error);
  });
}

function verificationCallbackUrl(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('callbackURL', '/auth/login?verified=1');
  return parsed.toString();
}

function verificationEmail(url: string): { subject: string; text: string; html: string } {
  const safe = escapeHtml(url);
  return {
    subject: 'Verifikasi email akun Svara',
    text: `Verifikasi alamat email akun Svara Anda dengan membuka tautan ini:\n\n${url}\n\nTautan ini memiliki batas waktu. Bila Anda tidak membuat akun Svara, abaikan email ini.`,
    html: `<p>Verifikasi alamat email akun Svara Anda.</p><p><a href="${safe}">Verifikasi email</a></p><p>Tautan ini memiliki batas waktu. Bila Anda tidak membuat akun Svara, abaikan email ini.</p>`,
  };
}

function resetPasswordEmail(url: string): { subject: string; text: string; html: string } {
  const safe = escapeHtml(url);
  return {
    subject: 'Atur ulang kata sandi Svara',
    text: `Atur ulang kata sandi akun Svara Anda dengan membuka tautan ini:\n\n${url}\n\nTautan ini memiliki batas waktu. Bila Anda tidak meminta atur ulang, abaikan email ini; kata sandi Anda tidak berubah.`,
    html: `<p>Atur ulang kata sandi akun Svara Anda.</p><p><a href="${safe}">Atur ulang kata sandi</a></p><p>Tautan ini memiliki batas waktu. Bila Anda tidak meminta atur ulang, abaikan email ini; kata sandi Anda tidak berubah.</p>`,
  };
}

async function auditAuthEvent(
  actor: string,
  action: string,
  outcome: 'berhasil' | 'gagal',
  accountId: string | null,
  metadata?: Record<string, unknown>,
): Promise<void> {
  await run(
    'INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    newId('log'),
    actor.slice(0, 254),
    action,
    'akun',
    outcome,
    nowIso(),
    metadata ? JSON.stringify(metadata) : null,
    accountId,
  );
}

function endpointPath(context: unknown): string | null {
  const path = (context as { path?: unknown } | null)?.path;
  return typeof path === 'string' ? path : null;
}

// Better Auth melaporkan pola rute (`/callback/:id`), bukan path nyata, ke database hooks.
function isGoogleCallback(context: unknown): boolean {
  const path = endpointPath(context);
  if (path === '/callback/google') return true;
  const id = (context as { params?: { id?: unknown } } | null)?.params?.id;
  return path === '/callback/:id' && (id === undefined || id === 'google');
}

function isGoogleSignIn(context: unknown): boolean {
  if (isGoogleCallback(context)) return true;
  if (endpointPath(context) !== '/sign-in/social') return false;
  const provider = (context as { body?: { provider?: unknown } } | null)?.body?.provider;
  return provider === 'google';
}

function returnedErrorCode(returned: unknown): string | null {
  const value = returned as {
    code?: unknown;
    body?: { code?: unknown };
    headers?: Headers;
  } | null | undefined;
  const direct = value?.body?.code ?? value?.code;
  if (typeof direct === 'string' && direct) return direct;
  const location = value?.headers instanceof Headers ? value.headers.get('location') : null;
  if (!location) return null;
  try {
    return new URL(location, 'http://localhost').searchParams.get('error');
  } catch {
    return null;
  }
}

function endpointFailed(returned: unknown): boolean {
  const value = returned as {
    statusCode?: unknown;
    status?: unknown;
    body?: { code?: unknown; message?: unknown };
    headers?: Headers;
  } | null | undefined;
  if (returnedErrorCode(returned)) return true;
  const statusCode = typeof value?.statusCode === 'number' ? value.statusCode : typeof value?.status === 'number' ? value.status : 0;
  return statusCode >= 400;
}

function queryValue(ctx: unknown, key: string): string {
  const query = (ctx as { query?: Record<string, unknown> } | null)?.query;
  const direct = query?.[key];
  if (typeof direct === 'string') return direct;
  const request = (ctx as { request?: Request } | null)?.request;
  if (!request) return '';
  try {
    return new URL(request.url).searchParams.get(key) ?? '';
  } catch {
    return '';
  }
}

function appendQuery(url: string, key: string, value: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}${key}=${encodeURIComponent(value)}`;
}

async function accountForEmail(email: string): Promise<{ id: string; email: string } | undefined> {
  return get<{ id: string; email: string }>('SELECT id, email FROM accounts WHERE lower(email) = lower(?)', email);
}

function generatedId(model: string): string {
  const suffix = randomBytes(12).toString('hex');
  if (model === 'user') return `u_${suffix.slice(0, 16)}`;
  if (model === 'account') return `ba_acc_${suffix}`;
  if (model === 'session') return `ba_ses_${suffix}`;
  return `ba_ver_${suffix}`;
}

const resolvedAuthSecret = authSecret();
const googleUsersCreatedInRequest = new Set<string>();
const configuredGoogleClientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? '';
const configuredGoogleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
const googleEnabled = Boolean(configuredGoogleClientId && configuredGoogleClientSecret)
  || (process.env.NODE_ENV !== 'production' && !configuredGoogleClientId && !configuredGoogleClientSecret);
const googleClientId = configuredGoogleClientId || 'development-google-client-id';
const googleClientSecret = configuredGoogleClientSecret || 'development-google-client-secret';

export function googleSignInEnabled(): boolean {
  return googleEnabled;
}

export const auth = betterAuth({
  appName: 'Svara',
  baseURL: baseUrl(),
  secret: resolvedAuthSecret,
  database: pool,
  trustedOrigins: trustedOrigins(),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    autoSignIn: false,
    revokeSessionsOnPasswordReset: true,
    minPasswordLength: 12,
    maxPasswordLength: PASSWORD_MAX_LENGTH,
    resetPasswordTokenExpiresIn: 60 * 60,
    password: {
      hash: hashPassword,
      verify: ({ hash, password }) => verifyPassword(password, hash),
    },
    sendResetPassword: async ({ user, url }) => {
      const content = resetPasswordEmail(url);
      queueAuthEmail({ to: user.email, ...content });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: false,
    expiresIn: 60 * 60,
    sendVerificationEmail: async ({ user, url }) => {
      await auditAuthEvent(user.email, 'Kirim verifikasi email', 'berhasil', user.id);
      const content = verificationEmail(verificationCallbackUrl(url));
      queueAuthEmail({ to: user.email, ...content });
    },
  },
  ...(googleEnabled ? {
    socialProviders: {
      google: {
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        requireEmailVerification: true,
      },
    },
  } : {}),
  account: {
    fields: {
      accountId: 'account_id',
      providerId: 'provider_id',
      userId: 'user_id',
      accessToken: 'access_token',
      refreshToken: 'refresh_token',
      idToken: 'id_token',
      accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    accountLinking: {
      enabled: true,
      allowDifferentEmails: false,
    },
  },
  user: {
    modelName: 'accounts',
    fields: {
      name: 'display_name',
      emailVerified: 'email_verified',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    additionalFields: {
      role: {
        type: ['super_admin', 'org_admin', 'creator'],
        required: true,
        defaultValue: 'creator',
        input: false,
      },
      status: {
        type: ['active', 'suspended'],
        required: true,
        defaultValue: 'active',
        input: false,
      },
      organization_id: {
        type: 'string',
        required: false,
        input: false,
      },
      invite_onboarding_dismissed_at: {
        type: 'string',
        required: false,
        input: false,
      },
      password_change_required: {
        type: 'boolean',
        required: true,
        defaultValue: false,
        input: false,
      },
      consent_version: {
        type: 'string',
        required: false,
      },
      consent_accepted_at: {
        type: 'string',
        required: false,
      },
    },
  },
  session: {
    modelName: 'session',
    fields: {
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      ipAddress: 'ip_address',
      userAgent: 'user_agent',
      userId: 'user_id',
    },
    expiresIn: SESSION_HOURS * 60 * 60,
    updateAge: 60 * 60,
  },
  verification: {
    modelName: 'verification',
    fields: {
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  rateLimit: {
    enabled: true,
    storage: 'database',
    modelName: 'rate_limit',
    fields: {
      lastRequest: 'last_request',
    },
    window: 10,
    max: 100,
    customRules: {
      '/sign-in/email': { window: 15 * 60, max: 8 },
      '/sign-up/email': { window: 15 * 60, max: process.env.NODE_ENV === 'test' ? 50 : 5 },
      '/change-password': { window: 15 * 60, max: 8 },
      '/request-password-reset': { window: 15 * 60, max: 5 },
      '/send-verification-email': { window: 15 * 60, max: 5 },
    },
  },
  advanced: {
    cookiePrefix: 'svara',
    useSecureCookies: secureCookies(),
    trustedProxyHeaders: false,
    ipAddress: {
      ipAddressHeaders: ['x-forwarded-for'],
    },
    database: {
      generateId: ({ model }) => generatedId(model),
    },
    cookies: {
      session_token: {
        name: sessionCookieName(),
        attributes: {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
        },
      },
    },
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user, context) => {
          if (isGoogleSignIn(context) && !user.emailVerified) return false;
          return {
            data: {
              ...user,
              role: 'creator',
              status: 'active',
              organization_id: null,
              invite_onboarding_dismissed_at: null,
              password_change_required: false,
            },
          };
        },
        after: async (user, context) => {
          if (isGoogleSignIn(context)) googleUsersCreatedInRequest.add(user.id);
        },
      },
      update: {
        after: async (user, context) => {
          if (endpointPath(context) === '/verify-email' && user.emailVerified) {
            await auditAuthEvent(user.email, 'Verifikasi email', 'berhasil', user.id);
          }
        },
      },
    },
    verification: {
      delete: {
        after: async (verification, context) => {
          if (endpointPath(context) !== '/reset-password') return;
          if (!verification.identifier.startsWith('reset-password:')) return;
          if (new Date(verification.expiresAt).getTime() <= Date.now()) return;
          await run('UPDATE accounts SET password_change_required = false, updated_at = CURRENT_TIMESTAMP WHERE id = ?', verification.value);
          await auditAuthEvent(verification.value, 'Reset sandi', 'berhasil', verification.value, { sessionsRevoked: true });
        },
      },
    },
    account: {
      create: {
        after: async (account, context) => {
          if (account.providerId !== 'google' || !isGoogleSignIn(context)) return;
          let linkedUserId: string | null = null;
          try {
            const state = await getOAuthState() as { link?: { userId?: string } } | null;
            linkedUserId = typeof state?.link?.userId === 'string' ? state.link.userId : null;
          } catch {
            linkedUserId = null;
          }
          const createdUserInThisFlow = googleUsersCreatedInRequest.delete(account.userId);
          if (!createdUserInThisFlow || linkedUserId) {
            await auditAuthEvent(account.userId, 'Tautkan akun Google', 'berhasil', account.userId, { provider: 'google' });
          }
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const account = await get<{ status: string }>('SELECT status FROM accounts WHERE id = ?', session.userId);
          if (!account || account.status !== 'active') return false;
          return true;
        },
        after: async (session, context) => {
          if (endpointPath(context) !== '/sign-in/email' && !isGoogleSignIn(context)) return;
          await auditAuthEvent(session.userId, 'Masuk', 'berhasil', session.userId, {
            provider: isGoogleSignIn(context) ? 'google' : 'email',
          });
        },
      },
      delete: {
        after: async (session, context) => {
          if (endpointPath(context) !== '/sign-out') return;
          await auditAuthEvent(session.userId, 'Keluar', 'berhasil', session.userId);
        },
      },
    },
  },
  hooks: {
    before: async (input) => {
      const ctx = input as typeof input & {
        path?: string;
        body?: { email?: unknown };
        headers?: HeadersInit;
      };
      if (ctx.path === '/verify-email') {
        const token = queryValue(ctx, 'token');
        const payload = token ? await verifyJWT(token, resolvedAuthSecret) : null;
        const payloadUserId = typeof payload?.userId === 'string' ? payload.userId : '';
        const payloadEmail = typeof payload?.email === 'string' ? payload.email : '';
        const account = payloadUserId
          ? await get<{ id: string; email: string; email_verified: boolean }>('SELECT id, email, email_verified FROM accounts WHERE id = ?', payloadUserId)
          : payloadEmail
            ? await get<{ id: string; email: string; email_verified: boolean }>('SELECT id, email, email_verified FROM accounts WHERE lower(email) = lower(?)', payloadEmail)
            : undefined;
        if (account?.email_verified) {
          await auditAuthEvent(account.email, 'Verifikasi email', 'gagal', account.id, { reason: 'already_verified' });
          const callbackURL = queryValue(ctx, 'callbackURL');
          if (callbackURL) {
            const headers = new Headers({ location: appendQuery(callbackURL, 'error', 'EMAIL_ALREADY_VERIFIED') });
            throw new APIError('FOUND', undefined, headers);
          }
          throw APIError.from('BAD_REQUEST', {
            code: 'EMAIL_ALREADY_VERIFIED',
            message: 'Email sudah terverifikasi.',
          });
        }
      }
      if (ctx.path === '/update-user') {
        const body = ctx.body as Record<string, unknown> | undefined;
        if (body && ['consent_version', 'consent_accepted_at'].some((field) => field in body)) {
          throw APIError.from('BAD_REQUEST', {
            code: 'field_not_allowed',
            message: 'Kolom persetujuan tidak dapat diubah lewat endpoint ini.',
          });
        }
      }
      if (ctx.path === '/change-password') {
        throw APIError.from('NOT_FOUND', {
          code: 'endpoint_disabled',
          message: 'Endpoint tidak tersedia. Gunakan /api/v1/auth/change-password.',
        });
      }
      if (ctx.path === '/sign-up/email' || ctx.path === '/reset-password') {
        const body = ctx.body as {
          password?: unknown;
          newPassword?: unknown;
          consent_version?: unknown;
          consent_accepted_at?: unknown;
        } | undefined;
        const candidate = typeof body?.password === 'string' ? body.password : typeof body?.newPassword === 'string' ? body.newPassword : '';
        const { passwordPolicyError } = await import('./password.ts');
        const passwordError = passwordPolicyError(candidate);
        if (passwordError) {
          throw APIError.from('UNPROCESSABLE_ENTITY', {
            code: 'weak_password',
            message: passwordError,
          });
        }
        if (
          ctx.path === '/sign-up/email'
          && (body?.consent_version !== CURRENT_CONSENT_VERSION || typeof body?.consent_accepted_at !== 'string')
        ) {
          throw APIError.from('UNPROCESSABLE_ENTITY', {
            code: 'terms_required',
            message: 'Persetujuan kebijakan privasi dan ketentuan layanan wajib dicentang.',
          });
        }
      }
      if (ctx.path === '/sign-in/email') {
        const body = ctx.body as { email?: unknown } | undefined;
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        const forwarded = ctx.headers ? new Headers(ctx.headers).get('x-forwarded-for') ?? 'unknown' : 'unknown';
        const ip = forwarded.split(',')[0]?.trim() || 'unknown';
        if (!email) return;
        const { rateLimit } = await import('./security.ts');
        if (!rateLimit({ key: `login:${ip}:${email}`, limit: 8, windowMs: 15 * 60 * 1000 })) {
          throw APIError.from('TOO_MANY_REQUESTS', {
            code: 'rate_limited',
            message: 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.',
          });
        }
      }
    },
    after: createAuthMiddleware(async (input) => {
      const ctx = input as typeof input & {
        path?: string;
        body?: { email?: unknown; provider?: unknown };
        context?: {
          returned?: unknown;
          session?: { user?: { id?: string; email?: string } };
        };
      };
      const path = ctx.path ?? '';
      const returned = ctx.context?.returned;
      const failed = endpointFailed(returned);
      const errorCode = returnedErrorCode(returned);
      const errorMetadata = errorCode ? { error: errorCode } : undefined;
      const bodyEmail = typeof ctx.body?.email === 'string' ? ctx.body.email.trim().toLowerCase().slice(0, 254) : '';
      const sessionUser = ctx.context?.session?.user;
      const sessionActor = sessionUser?.email || sessionUser?.id || 'tidak-diketahui';
      const sessionAccountId = sessionUser?.id ?? null;

      if (path === '/sign-in/email') {
        if (!['INVALID_EMAIL_OR_PASSWORD', 'FAILED_TO_CREATE_SESSION', 'EMAIL_NOT_VERIFIED'].includes(errorCode ?? '')) return;
        await auditAuthEvent(bodyEmail || 'tidak-diketahui', 'Masuk', 'gagal', null, { provider: 'email', ...errorMetadata });
        return;
      }

      if (path === '/send-verification-email' && failed) {
        const account = bodyEmail ? await accountForEmail(bodyEmail) : undefined;
        await auditAuthEvent(bodyEmail || 'tidak-diketahui', 'Kirim verifikasi email', 'gagal', account?.id ?? null, errorMetadata);
        return;
      }

      if (path === '/verify-email' && failed) {
        const token = queryValue(ctx, 'token');
        const payload = token ? await verifyJWT(token, resolvedAuthSecret) : null;
        const payloadEmail = typeof payload?.email === 'string' ? payload.email : '';
        const payloadUserId = typeof payload?.userId === 'string' ? payload.userId : '';
        const account = payloadUserId
          ? await get<{ id: string; email: string }>('SELECT id, email FROM accounts WHERE id = ?', payloadUserId)
          : payloadEmail
            ? await accountForEmail(payloadEmail)
            : undefined;
        await auditAuthEvent(account?.email ?? payloadEmail ?? 'tidak-diketahui', 'Verifikasi email', 'gagal', account?.id ?? null, errorMetadata);
        return;
      }

      if (path === '/request-password-reset') {
        const account = bodyEmail ? await accountForEmail(bodyEmail) : undefined;
        await auditAuthEvent(bodyEmail || 'tidak-diketahui', 'Minta reset sandi', failed ? 'gagal' : 'berhasil', account?.id ?? null, errorMetadata);
        return;
      }

      if (path === '/reset-password' && failed) {
        await auditAuthEvent('tidak-diketahui', 'Reset sandi', 'gagal', null, errorMetadata);
        return;
      }

      if (path === '/update-user') {
        const body = (ctx as { body?: Record<string, unknown> }).body ?? {};
        await auditAuthEvent(sessionActor, 'Ubah profil', failed ? 'gagal' : 'berhasil', sessionAccountId, {
          fields: Object.keys(body).slice(0, 20),
          ...errorMetadata,
        });
        return;
      }

      if (['/revoke-session', '/revoke-sessions', '/revoke-other-sessions'].includes(path)) {
        const scope = path === '/revoke-other-sessions' ? 'other' : path === '/revoke-sessions' ? 'all' : 'one';
        await auditAuthEvent(sessionActor, 'Cabut sesi', failed ? 'gagal' : 'berhasil', sessionAccountId, { scope, ...errorMetadata });
        return;
      }

      if (isGoogleSignIn(ctx) && failed) {
        let linkedUserId: string | null = null;
        try {
          const state = await getOAuthState() as { link?: { userId?: string } } | null;
          linkedUserId = typeof state?.link?.userId === 'string' ? state.link.userId : null;
        } catch {
          linkedUserId = null;
        }
        if (linkedUserId) {
          await auditAuthEvent(linkedUserId, 'Tautkan akun Google', 'gagal', linkedUserId, { provider: 'google', ...errorMetadata });
        } else {
          await auditAuthEvent('google-oauth', 'Masuk', 'gagal', null, { provider: 'google', ...errorMetadata });
        }
      }
    }),
  },
});

export type BetterAuthInstance = typeof auth;
