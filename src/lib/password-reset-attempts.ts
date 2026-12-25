export const PASSWORD_RESET_ATTEMPT_LIMIT = 5;
export const PASSWORD_RESET_WINDOW_MS = 15 * 60 * 1000;

const STORAGE_KEY = 'svara.password-reset-attempts.v1';

function defaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Hanya timestamp valid di dalam jendela bergulir 15 menit; maksimal kuota yang ditampilkan server. */
function pruneAttempts(value: unknown, now: number): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((timestamp): timestamp is number => typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0)
    .filter((timestamp) => now - timestamp < PASSWORD_RESET_WINDOW_MS)
    .sort((a, b) => a - b)
    .slice(-PASSWORD_RESET_ATTEMPT_LIMIT);
}

/** Baca percobaan per perangkat. Payload korup atau penyimpanan tidak tersedia dianggap kosong. */
export function readPasswordResetAttempts(now = Date.now(), storage = defaultStorage()): number[] {
  if (!storage) return [];
  try {
    return pruneAttempts(JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null'), now);
  } catch {
    return [];
  }
}

/**
 * Catat satu percobaan yang sudah mencapai server. Kegagalan jaringan lokal tidak dicatat
 * karena belum tentu mengonsumsi kuota; respons 4xx/5xx tetap dicatat oleh pemanggil.
 */
export function recordPasswordResetAttempt(now = Date.now(), storage = defaultStorage()): number[] {
  const next = pruneAttempts([...readPasswordResetAttempts(now, storage), now], now);
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Mode privat/kuota penuh: state di memori pemanggil tetap memakai nilai `next`.
    }
  }
  return next;
}

/**
 * Copy counter sengaja menyebut hitungan perangkat, bukan ketersediaan kuota rolling yang persis.
 * Limiter Better Auth memakai `lastRequest` di server, jadi jeda 15 menit adalah janji paling jujur
 * saat pengguna benar-benar terkena batas.
 */
export function passwordResetAttemptCopy(attempts: number, cooldownSeconds: number): string {
  const quota = attempts >= PASSWORD_RESET_ATTEMPT_LIMIT
    ? `Anda sudah ${attempts} kali meminta tautan. Tunggu 15 menit, lalu coba lagi.`
    : `Anda bisa meminta tautan ${PASSWORD_RESET_ATTEMPT_LIMIT} kali. Setelah itu, tunggu 15 menit.`;
  return cooldownSeconds > 0 ? `Tautan baru dapat dikirim ulang dalam ${cooldownSeconds} detik. ${quota}` : quota;
}
