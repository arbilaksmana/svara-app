/**
 * Pemeriksaan kesehatan mendalam untuk pemantauan (docs/deploy.md bagian 13.2). Terpisah dari
 * `/api/v1/health`, yang harus tetap ringan karena dipanggil healthcheck container tiap 30 detik:
 * storage yang rusak tidak boleh membuat container API dianggap mati.
 *
 * Endpoint ini menulis berkas uji ke storage, jadi dibatasi dua lapis: token bearer, lalu hasil yang
 * dipakai ulang selama HEALTH_CACHE_MS berapa pun jumlah permintaannya. Respons hanya memuat ok/gagal per bagian;
 * sebabnya ditulis ke log server.
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { get } from './db.ts';
import { localStorageRoot, objectStorage, storageObjectKey, streamToBuffer, type StorageArea } from './storage.ts';

export type HealthState = 'ok' | 'gagal';
export interface HealthReport {
  ok: boolean;
  checked_at: string;
  checks: { database: HealthState; storage: HealthState; disk: HealthState; email: HealthState };
}

const AREAS: readonly StorageArea[] = ['guardian-evidence', 'org-privacy', 'survey-images', 'export-files'];
const HEALTH_CACHE_MS = 60_000;
const CHECK_TIMEOUT_MS = 8_000;
const TOKEN_MIN_LENGTH = 32;
/** Satu alamat salah ketik bukan gangguan; lima kegagalan akhir dalam sehari adalah pola. */
const EMAIL_FAILED_LIMIT = 5;
const EMAIL_FAILED_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Percobaan ulang normal selesai jauh di bawah satu jam; lebih lama berarti SMTP mati atau kuota harian habis. */
const EMAIL_STUCK_MS = 60 * 60 * 1000;

/** Peringatan startup; token yang terlalu pendek dianggap tidak diisi agar tidak bisa ditebak. */
export function healthTokenWarning(env: NodeJS.ProcessEnv = process.env): string | null {
  const token = env.HEALTH_CHECK_TOKEN?.trim() ?? '';
  return token && token.length < TOKEN_MIN_LENGTH
    ? `[health] HEALTH_CHECK_TOKEN kurang dari ${TOKEN_MIN_LENGTH} karakter; pemeriksaan mendalam dinonaktifkan.`
    : null;
}

function authorized(header: string | undefined, env: NodeJS.ProcessEnv): boolean {
  const token = env.HEALTH_CHECK_TOKEN?.trim() ?? '';
  if (token.length < TOKEN_MIN_LENGTH || !header?.startsWith('Bearer ')) return false;
  const digest = (value: string): Buffer => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header.slice('Bearer '.length).trim()), digest(token));
}

async function checkDatabase(): Promise<void> {
  await get('SELECT 1 AS ok');
}

async function checkStorage(env: NodeJS.ProcessEnv): Promise<void> {
  const storage = objectStorage(env);
  // Driver lokal memakai empat volume terpisah; pada S3 semuanya satu bucket, cukup satu objek uji.
  const areas = env.STORAGE_DRIVER?.trim() === 's3' ? AREAS.slice(0, 1) : AREAS;
  for (const area of areas) {
    const key = storageObjectKey(area, `healthcheck-${randomUUID()}.txt`);
    const body = Buffer.from('svara-healthcheck');
    try {
      await storage.put(key, body, { contentType: 'text/plain' });
      const stored = await storage.get(key);
      if (!stored || !(await streamToBuffer(stored.body)).equals(body)) throw new Error('isi berkas uji berbeda');
    } finally {
      await storage.delete(key);
    }
  }
}

/** Direktori storage baru dibuat saat unggahan pertama; ukur induk terdekat yang sudah ada. */
async function freePercent(path: string): Promise<number> {
  try {
    const info = await statfs(path);
    return info.blocks > 0 ? (info.bavail / info.blocks) * 100 : 100;
  } catch (error) {
    const parent = dirname(path);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw error;
    return freePercent(parent);
  }
}

async function checkDisk(env: NodeJS.ProcessEnv): Promise<void> {
  const raw = env.HEALTH_DISK_MIN_FREE_PERCENT?.trim();
  const configured = Number(raw);
  const minimum = raw && Number.isFinite(configured) && configured >= 0 && configured <= 100 ? configured : 10;
  const free = Math.min(...(await Promise.all(AREAS.map((area) => freePercent(localStorageRoot(area, env))))));
  if (free < minimum) throw new Error(`ruang disk tersisa ${free.toFixed(1)}%, batas ${minimum}%`);
}

async function checkEmail(now: Date): Promise<void> {
  const row = await get<{ failed: number; stuck: number }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'failed' AND updated_at >= ?) AS failed,
            COUNT(*) FILTER (WHERE status IN ('queued', 'sending') AND created_at < ?) AS stuck
       FROM email_outbox
      WHERE status IN ('queued', 'sending', 'failed')`,
    new Date(now.getTime() - EMAIL_FAILED_WINDOW_MS).toISOString(),
    new Date(now.getTime() - EMAIL_STUCK_MS).toISOString(),
  );
  const failed = row?.failed ?? 0;
  const stuck = row?.stuck ?? 0;
  if (failed >= EMAIL_FAILED_LIMIT || stuck > 0) {
    throw new Error(`${failed} email gagal dalam 24 jam, ${stuck} menunggu lebih dari satu jam`);
  }
}

async function outcome(name: string, run: () => Promise<void>): Promise<HealthState> {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(new Error(`tidak selesai dalam ${CHECK_TIMEOUT_MS} ms`)), CHECK_TIMEOUT_MS);
  try {
    await Promise.race([run(), timeout.promise]);
    return 'ok';
  } catch (error) {
    // Pesan galat S3/Postgres bisa memuat nama host atau bucket; cukup untuk log, tidak pernah untuk respons.
    console.warn(`[health] ${name} gagal: ${error instanceof Error ? error.message : String(error)}`);
    return 'gagal';
  } finally {
    clearTimeout(timer);
  }
}

async function runHealthChecks(env: NodeJS.ProcessEnv): Promise<HealthReport> {
  const now = new Date();
  const [database, storage, disk, email] = await Promise.all([
    outcome('database', checkDatabase),
    outcome('storage', () => checkStorage(env)),
    outcome('disk', () => checkDisk(env)),
    outcome('email', () => checkEmail(now)),
  ]);
  const checks = { database, storage, disk, email };
  return { ok: Object.values(checks).every((state) => state === 'ok'), checked_at: now.toISOString(), checks };
}

let cached: { expiresAt: number; report: Promise<HealthReport> } | null = null;

/** Hanya untuk tes. */
export function resetHealthCache(): void {
  cached = null;
}

export async function healthDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Tanpa token yang cocok, permintaan diteruskan sehingga jawabannya sama persis dengan alamat API yang tidak ada.
  if (!authorized(req.headers.authorization, process.env)) {
    next();
    return;
  }
  if (!cached || cached.expiresAt <= Date.now()) {
    cached = { expiresAt: Date.now() + HEALTH_CACHE_MS, report: runHealthChecks(process.env) };
  }
  const report = await cached.report;
  if (report.ok) {
    res.json({ data: report });
    return;
  }
  res.status(503).json({ error: 'Sebagian layanan bermasalah. Lihat log API.', code: 'unhealthy', data: report });
}
